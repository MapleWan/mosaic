---
kind: build_system
name: Mosaic 全栈构建与部署体系（pnpm monorepo + Docker Compose + Bash 脚本）
category: build_system
scope:
    - '**'
source_files:
    - package.json
    - pnpm-workspace.yaml
    - .nvmrc
    - docker-compose.yml
    - apps/api/Dockerfile
    - apps/web/Dockerfile
    - apps/admin/Dockerfile
    - docker/postgres/Dockerfile
    - scripts/deploy.sh
    - scripts/deploy-production.sh
    - scripts/prepare-data-dir.sh
    - scripts/use-env.sh
    - scripts/verify-api.sh
    - apps/api/package.json
    - apps/web/package.json
    - apps/admin/package.json
    - packages/shared/package.json
---

## 1. 构建系统总览

本项目是一个 Node.js 全栈 monorepo，采用 **pnpm workspaces** 管理 `apps/*` 与 `packages/*` 四个包：`@maple/api`（NestJS）、`@maple/web`（Next.js App Router）、`@maple/admin`（Vue3 + Vite）、`@maple/shared`（共享 TS 类型/Schema）。根 `package.json` 通过 `pnpm --filter` 编排跨包构建、开发、类型检查与数据库迁移；容器化由 `docker-compose.yml` 统一编排，生产部署由 `scripts/deploy.sh` 驱动。

- 包管理器：`pnpm@12.10.1`（`packageManager` 字段锁定），Node 版本由 `.nvmrc` = `22` 与 `engines.node >= 22.12` 共同约束。
- 工作区声明：`pnpm-workspace.yaml` 中 `packages: [apps/*, packages/*]`，并通过 `allowBuilds` 显式放行 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp` 的原生安装脚本；`minimumReleaseAgeExclude` 豁免 `@aws-sdk/client-s3@3.1181.0` 的供应链冷却期。
- 构建顺序强制：`@maple/shared` 必须先于 `api` / `web` / `admin` 编译（见各 Dockerfile 的 `pnpm --filter @maple/shared build` 步骤），因为三者均通过 `exports` 读取 `packages/shared/dist`。

## 2. 关键文件

- 根编排：`package.json`（顶层 scripts）、`pnpm-workspace.yaml`、`.nvmrc`、`.env.example`、`.env.develop`、`.gitignore`、`.editorconfig`。
- 服务定义：`docker-compose.yml`（postgres、db-init、rustfs、api、seed、web、admin 七个 service）。
- 镜像定义：`apps/api/Dockerfile`、`apps/web/Dockerfile`、`apps/admin/Dockerfile`、`docker/postgres/Dockerfile`。
- 部署脚本：`scripts/deploy.sh`（完整生命周期）、`scripts/deploy-production.sh`（包装器）、`scripts/prepare-data-dir.sh`、`scripts/use-env.sh`、`scripts/verify-api.sh`。
- 各包清单：`apps/{api,web,admin}/package.json`、`packages/shared/package.json`。

## 3. 架构与约定

### 3.1 多阶段 Docker 镜像
三个应用镜像遵循同一模板：
1. `base`：`node:22-bookworm-slim` + corepack 固定 pnpm 12.10.1，设置 `PNPM_HOME=/pnpm`、`CI=1`、`COREPACK_NPM_REGISTRY`、`npm_config_store_dir=/pnpm/store`。
2. `manifests`：仅拷贝 `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`、`tsconfig.base.json` 及各子包 `package.json`，使依赖层与源码层解耦。
3. `deps`：`pnpm install --frozen-lockfile --store-dir=/pnpm/store --filter "@maple/<app>..." --filter "maple"`，利用 BuildKit `--mount=type=cache` 复用 `/pnpm/store`。
4. `build`：先 `prisma generate`（schema → `src/generated/prisma`），再 `@maple/shared build`，最后 `@maple/<app> build`；每个阶段末尾用 `test -f` 断言产物存在。
5. `runtime`：最小镜像。API 额外有 `prod-deps` 阶段用 `pnpm add --save-prod --lockfile-only prisma@<version>` 把 Prisma CLI 提升为生产依赖，以便运行期执行 `prisma migrate deploy`。

所有 runtime 阶段以非 root 用户 `maple`（uid/gid 1001）运行，`WORKDIR` 指向 `apps/<app>`，并内置 `HEALTHCHECK`。

### 3.2 docker-compose 编排
- 项目名 `name: ${COMPOSE_PROJECT_NAME:-mosaic}`，默认 `mosaic`；开发时可通过 `COMPOSE_PROJECT_NAME=maple` 切换前缀。
- 平台：全部 service 的 `platform: ${DOCKER_PLATFORM:-linux/arm64}`，x86_64 服务器需在 `.env` 设为 `linux/amdamd64`，禁止靠 QEMU 模拟 arm64。
- profile：`api`、`web`、`seed`、`admin` 均挂在 `profiles: ["app"]`，只起中间件时不启用 app profile。
- 数据持久化：全部 bind mount 到宿主机 `${DATA_DIR:-${HOME}/mosaic/data}`（postgres、rustfs/data、rustfs/logs），不使用命名卷，保证 `docker compose down` 不丢数据。
- 启动顺序：`depends_on` + `condition: service_healthy` 保证 `postgres → db-init → rustfs → api → web`；`seed` 依赖 `api` healthy 后执行 `prisma db seed`。
- 环境变量：所有密钥使用 `${VAR:?错误提示}` 语法强制校验，缺失即让 compose 报错退出。

### 3.3 自定义 PostgreSQL 镜像
`docker/postgres/Dockerfile` 基于 `pgvector/pgvector:${PGVECTOR_TAG}`（pg16 + vector 0.8.5 + contrib），在 builder 阶段编译安装 SCWS 1.2.3（主源 xunsearch.com，回退 GitHub tag）与 zhparser 2.4（固定 commit `21ee29212e9f3b3c34bafb096e184f26c84111b5`），并在 runtime 阶段手工重建 soname 链接、写入 `ld.so.conf.d/scws.conf` 并 `ldconfig`，同时断言 `pg_trgm.control`、`zhparser.control`、`zhparser.so`、词典文件齐全。

### 3.4 部署脚本 `scripts/deploy.sh`
- 支持动作：`up`、`down`、`restart`、`status`、`logs [service]`、`verify`、`backup`，以及 `--no-build`、`--rebuild`、`--env-file <path>`。
- `.env` 生成：不存在则从 `.env.example` 复制；必填项（`POSTGRES_PASSWORD`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`）为空时用 `openssl rand -hex` 随机生成，已存在的值绝不覆盖。
- 自动补齐：`POSTGRES_USER`/`POSTGRES_DB`/`ADMIN_USERNAME`/`S3_REGION`/`S3_BUCKET` 缺失补默认值；`DATABASE_URL` 按 `localhost:5432` 拼装供宿主机 `pnpm dev` 使用；`DOCKER_PLATFORM` 按 `uname -m` 自动纠正为 `linux/amd64` 或 `linux/arm64`；`NEXT_PUBLIC_SITE_URL` 缺失补 `http://localhost:3000`；若站点是 http 域名且非 localhost，自动设 `COOKIE_SECURE=false`。
- 健康等待：`wait_healthy` 轮询 `docker inspect` 的 Health.Status，超时打印诊断命令。
- 备份：`pg_dump | gzip` 导出数据库，`tar czf` 打包 rustfs 数据，输出到 `$DATA_DIR/backups`。
- 兼容 bash 3.2（macOS 自带），未使用 `mapfile` / `${var^^}` / 关联数组。

### 3.5 辅助脚本
- `scripts/prepare-data-dir.sh`：创建 `postgres`、`rustfs/data`、`rustfs/logs` 目录，chown postgres uid 999（权限 0700），RustFS 目录 0777；检测 SELinux 并给出 `chcon` 或 `:z` 后缀建议；支持 `--env-file` 与位置参数指定 DATA_DIR。
- `scripts/use-env.sh`：在 `.env.develop` 与 `.env.production` 之间切换宿主机的 `.env`，内容不同时先备份为 `.env.bak`，并以 `chmod 600` 保护。
- `scripts/verify-api.sh`：端到端冒烟测试，覆盖 CSRF、限流（含 429 自动重试）、管理员登录、邀请注册、匿名可见性过滤、分页上限、413、分享链接生命周期、图片链路等数十条断言；所有测试数据带 `verify-<ts>` 前缀，`trap on_exit EXIT` 保证崩溃也清理。

### 3.6 各包构建脚本
- `@maple/api`：`dev=nest start --watch`、`build=nest build`、`start=node dist/main.js`、`typecheck=tsc --noEmit`、`db:{generate|migrate|deploy|seed}=prisma ...`。
- `@maple/web`：`dev=next dev`、`build=next build`、`start=next start`、`typecheck=tsc --noEmit`。
- `@maple/admin`：`dev=vite`、`build=vite build`、`preview=vite preview`、`typecheck=vue-tsc --noEmit`。
- `@maple/shared`：`build=tsc -p tsconfig.json`、`typecheck=tsc --noEmit`，`files: ["dist"]`，`exports` 暴露 `./dist/index.js` 与 `./dist/index.d.ts`。

## 4. 约定与约束

- **pnpm 严格模式**：`pnpm install` 必须加 `--frozen-lockfile`（Dockerfile 与 CI 场景），`pnpm-workspace.yaml` 的 `allowBuilds` 白名单决定哪些包可执行原生安装脚本。
- **Node 版本**：`.nvmrc` = `22`，`engines.node >= 22.12`，Dockerfile 使用 `node:22-bookworm-slim`，三者保持一致。
- **pnpm 版本**：`packageManager: pnpm@12.10.1`，Dockerfile 通过 `corepack prepare "pnpm@${PNPM_VERSION}" --activate` 固定。
- **构建顺序不可颠倒**：`prisma generate` → `@maple/shared build` → `@maple/api build`（API 镜像注释明确说明原因）；`@maple/shared build` → `next build` / `vite build`（Web/Admin 同理）。
- **环境变量注入时机**：`NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL`、`VITE_SITE_URL` 必须在 `next build` / `vite build` 构建期传入 ARG，运行期修改无效（Web/Admin Dockerfile 注释强调）。
- **数据落盘策略**：所有持久化数据 bind mount 到宿主机 `DATA_DIR`，`docker compose down` 不会删除；首次启动前需先跑 `bash scripts/prepare-data-dir.sh`。
- **密钥安全**：`.env` 由 `deploy.sh` 用 `openssl rand -hex` 生成，`env_set` 后 `chmod 600`；`verify-api.sh` 读取 `.env` 键但从不打印值。
- **平台选择**：`DOCKER_PLATFORM` 默认 `linux/arm64`（Apple Silicon），x86_64 服务器必须显式设为 `linux/amd64`，禁止依赖 QEMU 模拟。
- **Compose profile**：`COMPOSE_PROFILES` 默认为空（只起中间件），`deploy.sh` 会在 `.env` 缺失时补 `app`，确保 api/web/seed 被拉起。
- **健康检查**：API 用 `node fetch('/api/health')` 判断 `status === 'ok'`（storage=down 不触发重启）；Web 用 `fetch('/')` 判断 HTTP 200；Admin 用 `wget`；Postgres 用 `pg_isready`；RustFS 用 `curl /health`。
- **Prisma 迁移**：API 镜像 CMD 先执行 `prisma migrate deploy`，失败则非零退出，绝不带病启动。
- **备份保留**：`deploy.sh backup` 将数据库与图片分别归档到 `$DATA_DIR/backups`，文件名带时间戳。
- **脚本兼容性**：`deploy.sh`、`prepare-data-dir.sh`、`use-env.sh`、`verify-api.sh` 均声明兼容 bash 3.2，避免使用现代 shell 特性。

## 5. 无 CI 流水线
仓库未发现 `.github/workflows`、`.gitlab-ci.yml`、Jenkinsfile 等 CI 配置；验证入口是 `pnpm verify:api`（调用 `scripts/verify-api.sh`）与 `pnpm deploy`（调用 `scripts/deploy.sh up`），可作为外部 CI 的集成点。