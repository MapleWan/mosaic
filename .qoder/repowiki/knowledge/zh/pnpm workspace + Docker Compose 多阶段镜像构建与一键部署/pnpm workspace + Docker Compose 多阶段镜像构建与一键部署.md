---
kind: build_system
name: pnpm workspace + Docker Compose 多阶段镜像构建与一键部署
category: build_system
scope:
    - '**'
source_files:
    - package.json
    - pnpm-workspace.yaml
    - docker-compose.yml
    - apps/api/package.json
    - apps/web/package.json
    - apps/admin/package.json
    - packages/shared/package.json
    - apps/api/Dockerfile
    - apps/web/Dockerfile
    - apps/admin/Dockerfile
    - docker/postgres/Dockerfile
    - scripts/deploy.sh
    - scripts/deploy-production.sh
    - scripts/prepare-data-dir.sh
    - scripts/use-env.sh
---

## 1. 构建系统总览

Mosaic 是一个基于 **pnpm workspace** 的 monorepo，包含四个包：`@maple/api`（NestJS）、`@maple/web`（Next.js App Router）、`@maple/admin`（Vue3 + Vite）和 `@maple/shared`（Zod schema 共享库）。根 `package.json` 通过 `pnpm --filter` 编排所有包的 build/dev/typecheck/db 命令，Docker Compose 负责编排 PostgreSQL、RustFS、API、Web、Admin 五个服务。

- 包管理器：`pnpm@12.10.1`（由根 `packageManager` 字段锁定，并通过 `corepack prepare pnpm@12.10.1 --activate` 在 Docker 中固定）
- Node 版本：`>=22.12`（`.nvmrc` / `engines.node`），Docker 使用 `node:22-bookworm-slim`
- TypeScript：`6.0.3`，各包独立 `tsconfig.json`，根有 `tsconfig.base.json`
- 测试：`vitest`（api 包）+ `vue-tsc --noEmit`（admin 包 typecheck）
- 数据库迁移：Prisma（`apps/api/prisma/schema.prisma` + `migrations/`），`prisma migrate dev/deploy` / `prisma db seed`

## 2. 关键文件

- 根编排：`package.json`（scripts）、`pnpm-workspace.yaml`、`docker-compose.yml`、`.env.example`、`.nvmrc`
- API 镜像：`apps/api/Dockerfile`（多阶段 base → manifests → deps → build → prod-deps → runtime）
- Web 镜像：`apps/web/Dockerfile`（base → manifests → deps → build → runtime，Next standalone）
- Admin 镜像：`apps/admin/Dockerfile`（base → manifests → deps → build → nginx runtime）
- Postgres 自定义镜像：`docker/postgres/Dockerfile`（pgvector + zhparser + SCWS）
- 部署脚本：`scripts/deploy.sh`、`scripts/deploy-production.sh`、`scripts/prepare-data-dir.sh`、`scripts/use-env.sh`、`scripts/verify-api.sh`

## 3. 架构与约定

### 3.1 pnpm workspace 依赖策略

`pnpm-workspace.yaml` 声明 `apps/*` 与 `packages/*` 为工作区，并通过 `allowBuilds` 显式放行原生二进制安装脚本（`@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp`），其余默认阻断。`minimumReleaseAgeExclude` 豁免了 `@aws-sdk/client-s3`、`@langchain/langgraph-sdk`、`@langchain/langgraph` 的供应链冷却期检查。

### 3.2 构建顺序约定

根 `build` 脚本严格按依赖顺序执行：`shared build → api build → web build → admin build`。每个 Dockerfile 的 `build` 阶段都遵循同一顺序：先 `pnpm --filter @maple/shared build`，再构建目标应用。API 的 `build` 阶段还要求 `prisma generate` 必须在 tsc 之前（因为 generator 输出到 `src/generated/prisma`，被 `include: src/**/*.ts` 编译进 dist）。

### 3.3 Docker 多阶段镜像模式

三个应用镜像统一采用五阶段结构：
- `base`：Node 22 + corepack 固定 pnpm 12.10.1，设置 `CI=1`、`COREPACK_NPM_REGISTRY`、`npm_config_store_dir=/pnpm/store` 等环境变量
- `manifests`：仅拷贝 `package.json` / `pnpm-lock.yaml` / `pnpm-workspace.yaml` / `tsconfig.base.json` 与各子包 `package.json`，让依赖层与源码层解耦
- `deps`：`pnpm install --frozen-lockfile --store-dir=/pnpm/store --filter "<pkg>..." --filter "maple"`，只装目标包及其 workspace 依赖 + 根工具链
- `build`：编译 shared → 目标应用；产物校验用 `test -f` 断言
- `runtime`：非 root 用户（uid/gid 1001），仅拷贝生产依赖树、dist、必要配置；API 额外拷贝 `prisma.config.ts` 与 `prisma/` 目录以支持运行期 `prisma migrate deploy`

### 3.4 构建参数与环境注入

- `NPM_REGISTRY`：通过 `--build-arg` 传入，影响 corepack 下载 pnpm、pnpm install 拉包以及 sharp/@node-rs/argon2 预编译二进制
- `NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL`、`VITE_SITE_URL`：必须在构建期作为 ARG 传入，因为会被烘焙进客户端产物或 `routes-manifest.json`，运行期修改无效
- `DOCKER_PLATFORM`：默认 `linux/arm64`（Apple Silicon），x86_64 服务器需设为 `linux/amd64`，避免 QEMU 模拟
- `COMPOSE_PROJECT_NAME`、`IMAGE_NAMESPACE`：控制 compose 项目名与镜像命名空间，使开发（`maple/*`）与生产（`mosaic/*`）镜像互不覆盖

### 3.5 数据持久化约定

所有持久化数据（PostgreSQL、RustFS 对象存储、日志）通过 bind mount 落到宿主机 `$DATA_DIR`（默认 `~/mosaic/data`），不使用命名卷。`scripts/prepare-data-dir.sh` 负责创建目录并修正属主：postgres 目录 chown 给 uid 999 且权限 0700，RustFS 目录 chmod 0777。`docker-compose.yml` 注释明确说明 `docker compose down / down -v` 不会误删数据。

### 3.6 启动与健康检查

- `docker-compose.yml` 中 `depends_on` 定义顺序：`postgres` → `db-init` → `rustfs` → `api` → `web`，`seed` 依赖 `api` 健康后执行
- API 容器 CMD 先执行 `prisma migrate deploy`（失败则非 0 退出，绝不带病启动），再 `exec node dist/main.js` 保证 PID 1 是 node
- 各服务均定义 `HEALTHCHECK`：postgres 用 `pg_isready`，rustfs 用 `curl /health`，api 用 `fetch('/api/health')` 且只看 `status=='ok'`（storage=down 不触发重启），web 用 `fetch('/')` 判断 200

### 3.7 部署脚本流程

`scripts/deploy.sh` 提供 `up/down/restart/status/logs/verify/backup` 子命令，核心流程：
1. `check_prereqs`：检查 docker、docker compose、compose 文件、`.env.example`
2. `ensure_env`：若 `.env` 不存在则从 `.env.example` 复制，然后补齐必填项（`POSTGRES_PASSWORD`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`、`LLM_CONFIG_SECRET` 随机生成；`POSTGRES_USER`、`POSTGRES_DB`、`ADMIN_USERNAME`、`S3_REGION`、`S3_BUCKET` 补默认值；`COMPOSE_PROFILES` 缺省补 `app`；`DATABASE_URL` 按 POSTGRES_* 拼装；`DOCKER_PLATFORM` 按 `uname -m` 自动纠正；`NEXT_PUBLIC_SITE_URL` 缺省补 `http://localhost:3000`；HTTP 站点自动设 `COOKIE_SECURE=false`）
3. `ensure_data_dir`：调用 `prepare-data-dir.sh`
4. `start_stack`：可选跳过构建（`--no-build`），否则 `compose build`，再 `compose up -d`，逐服务 `wait_healthy`（postgres 180s、rustfs 120s、api 240s、web 180s），最后 `compose run --rm seed`
5. `verify_stack`：curl 检查 `/api/health` 与首页 200
6. `backup_data`：`pg_dump | gzip` + tar 打包 rustfs data

`scripts/use-env.sh` 用于切换宿主机侧 `.env`（`develop` / `production`），内容不同时先备份为 `.env.bak`，绝不静默覆盖。

### 3.8 自定义 Postgres 镜像

`docker/postgres/Dockerfile` 以 `pgvector/pgvector:${PGVECTOR_TAG}` 为基底，分 builder/runtime 两阶段：builder 编译安装 SCWS 1.2.3（优先 xunsearch.com，回退 GitHub tag）与 zhparser 2.4（固定 commit `21ee29212e9f3b3c34bafb096e184f26c84111b5`），runtime 仅拷贝 `.so`、`.control`、`.sql`、词典文件并重建 soname 链接。`GITHUB_CODELOAD_BASE` 与 `DEBIAN_MIRROR` 可覆盖以适配国内网络。

## 4. 约定与约束

- **pnpm 版本锁定**：根 `packageManager` 指定 `pnpm@12.10.1`，所有 Dockerfile 通过 `corepack prepare "pnpm@${PNPM_VERSION}" --activate` 对齐，禁止随意升级。
- **依赖安装必须加 `--frozen-lockfile`**：所有 `pnpm install` 调用均带此标志，确保锁文件与源码严格一致。
- **原生包构建脚本必须显式放行**：`pnpm-workspace.yaml` 的 `allowBuilds` 列表决定哪些包可执行安装脚本，缺失会导致运行期报错。
- **构建期必须传 NEXT_PUBLIC_* / VITE_* 变量**：这些变量在构建时被烘焙进产物，运行期修改无效（见 `apps/web/Dockerfile` 与 `apps/admin/Dockerfile` 注释）。
- **API 运行前必须完成迁移**：容器 CMD 先执行 `prisma migrate deploy`，失败即退出；`docker-compose.yml` 中 `seed` 依赖 `api` 健康，确保表已就绪。
- **数据目录权限不可忽略**：postgres 目录必须 chown 给 uid 999 且权限 0700（initdb 拒绝 group/world 可访问），RustFS 目录 chmod 0777；`prepare-data-dir.sh` 会检测已有数据（`PG_VERSION` 存在）时只修权限不动数据。
- **平台必须显式指定**：`DOCKER_PLATFORM` 默认 `linux/arm64`，x86_64 服务器必须设为 `linux/amd64`，否则走 QEMU 模拟导致构建极慢易失败。
- **`.env` 生成规则**：`deploy.sh` 绝不用示例值作为密钥，所有密钥用 `openssl rand` 随机生成；已存在的 `.env` 只补缺失项，不覆盖用户值。
- **Compose profile 控制**：`api`、`web`、`seed`、`admin` 均声明 `profiles: ["app"]`，未传 `COMPOSE_PROFILES=app` 时只启动中间件（postgres、db-init、rustfs）。
- **端口绑定限制**：postgres、rustfs、api 默认只绑定 `127.0.0.1`，不对外暴露；admin 默认 `127.0.0.1:5173:80`，由宿主反代按需转发。
- **健康检查语义**：api 的 healthcheck 只看 `status=='ok'`，`storage=down` 不触发重启，避免无限重启循环。
- **脚本兼容性**：`deploy.sh` 与 `prepare-data-dir.sh` 兼容 bash 3.2（macOS 自带），不使用 `mapfile`、`${var^^}`、关联数组。
- **镜像缓存复用**：所有 Dockerfile 将 pnpm store 指向 `/pnpm/store` 并通过 `--mount=type=cache,id=maple-pnpm-store` 跨阶段复用，同时 `manifests` 阶段仅拷清单文件以最大化利用依赖层缓存。