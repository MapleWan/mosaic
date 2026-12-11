---
kind: build_system
name: pnpm monorepo + Docker Compose 全栈构建与部署体系
category: build_system
scope:
    - '**'
source_files:
    - package.json
    - pnpm-workspace.yaml
    - docker-compose.yml
    - apps/api/Dockerfile
    - apps/web/Dockerfile
    - apps/admin/Dockerfile
    - docker/postgres/Dockerfile
    - scripts/deploy.sh
    - scripts/prepare-data-dir.sh
    - scripts/use-env.sh
    - scripts/verify-api.sh
---

## 1. 构建系统总览

Mosaic 是一个基于 **pnpm workspace** 的全栈 monorepo，聚合四个包：`apps/web`（Next.js）、`apps/api`（NestJS）、`apps/admin`（Vue3 + Vite）、`packages/shared`（共享类型/Schema），并通过 **Docker Compose** 编排 PostgreSQL、RustFS 对象存储与三端服务。

- 包管理器：`package.json` 中声明 `"packageManager": "pnpm@12.10.1"`，配合根 `pnpm-workspace.yaml` 的 `packages: [apps/*, packages/*]` 与工作区过滤命令。
- Node 版本：`engines.node = ">=22.12"`，所有 Dockerfile 统一使用 `node:22-bookworm-slim` 基底。
- TypeScript：根 `tsconfig.base.json` 被各子项目引用；`build` 脚本按 `shared → api → web → admin` 顺序串行执行。

## 2. 关键文件

| 文件 | 作用 |
|---|---|
| `package.json` | 根脚本入口：`dev`、`build`、`typecheck`、`db:*`、`infra:*`、`stack:*`、`deploy*` |
| `pnpm-workspace.yaml` | 工作区声明 + `allowBuilds` 白名单（`@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp`）+ `minimumReleaseAgeExclude` |
| `docker-compose.yml` | 编排 postgres / db-init / rustfs / api / seed / web / admin 七服务，含 profile 与 healthcheck |
| `apps/api/Dockerfile` | NestJS 多阶段镜像：base → manifests → deps → build → prod-deps → runtime |
| `apps/web/Dockerfile` | Next.js standalone 多阶段镜像 |
| `apps/admin/Dockerfile` | Vue3 静态产物 + nginx 反代 `/api` |
| `docker/postgres/Dockerfile` | 自建 pgvector + zhparser + SCWS 中文分词镜像 |
| `scripts/deploy.sh` | 一键部署主脚本（up/down/restart/status/logs/verify/backup） |
| `scripts/prepare-data-dir.sh` | 数据目录创建与权限修复 |
| `scripts/use-env.sh` | `.env.develop` / `.env.production` 切换 |
| `scripts/verify-api.sh` | API 冒烟验证 |
| `scripts/reset-prod.sh` / `scripts/deploy-production.sh` | 生产专用流程 |

## 3. 架构与约定

### 3.1 开发期（宿主机 pnpm dev）

- `pnpm dev` 通过 `--parallel --filter @maple/web --filter @maple/api --filter @maple/admin dev` 并行启动三端。
- 基础设施由 `pnpm infra:up`（即 `docker compose up -d postgres db-init rustfs`）单独拉起，数据库端口仅绑定 `127.0.0.1:5432`，供宿主机直连。
- `DATABASE_URL` 在 `.env` 中指向 `localhost`，仅供宿主机 `pnpm dev` 使用；容器内由 compose 重新拼装为 `postgresql://...@postgres:5432/...`。

### 3.2 构建期（Dockerfile 多阶段）

三个应用 Dockerfile 遵循同一模式：

1. `base`：Node 22 + corepack 固定 pnpm 12.10.1，设置 `PNPM_HOME=/pnpm`、`CI=1`、`COREPACK_NPM_REGISTRY`、`npm_config_store_dir=/pnpm/store`。
2. `manifests`：只拷贝 `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`、`tsconfig.base.json` 及各子包清单，让依赖层与源码层解耦。
3. `deps`：`pnpm install --frozen-lockfile --store-dir=/pnpm/store --filter "@maple/<app>..." --filter "maple"`，仅装目标 app 及其 workspace 依赖。
4. `build`：先 `pnpm --filter @maple/shared build`，再 `pnpm --filter @maple/<app> build`。API 额外先 `prisma generate`，并断言 `dist/main.js`、`dist/generated/prisma/client.js`、`packages/shared/dist/index.js` 存在。
5. `prod-deps`（仅 API）：用 `PRISMA_CLI_VERSION=$(node -p ...)` 从 package.json 取 prisma 版本，`pnpm add --save-prod --save-exact --lockfile-only` 把 prisma 提升为生产依赖，再 `pnpm install --prod`。
6. `runtime`：非 root（uid/gid 1001，用户 `maple`），只拷贝 `node_modules`（生产依赖）、`dist`、`prisma` 目录；API 的 `WORKDIR` 为 `/app/apps/api`，CMD 先跑 `prisma migrate deploy` 再 `exec node dist/main.js`。

Web 使用 Next.js `output: 'standalone'`，runtime 需手动拷贝 `.next/standalone`、`.next/static`、`public`。
Admin 使用 `nginx:1.29-alpine` 托管 `dist` 并反代 `/api` 到 `api:3001`。

### 3.3 运行期（Compose）

- 服务名：`postgres`、`db-init`、`rustfs`、`api`、`seed`、`web`、`admin`。
- 依赖顺序：`depends_on` + `condition: service_healthy` / `service_completed_successfully`，保证 `postgres → db-init → rustfs → api → web`。
- `profiles: ["app"]` 控制是否启用 api/web/seed；留空时只起中间件。
- 所有持久化数据 bind mount 到宿主机 `$DATA_DIR`（默认 `~/mosaic/data`），不用命名卷以便整体备份。
- 平台：`platform: ${DOCKER_PLATFORM:-linux/arm64}`，x86_64 服务器需在 `.env` 设为 `linux/amd64`。
- 健康检查：API 调用 `/api/health` 且要求 `status === 'ok'`；Web 请求首页要求 HTTP 200；Admin 用 `wget`；postgres/rustfs 分别用 `pg_isready` 与 `curl /health`。
- `IMAGE_NAMESPACE` 默认 `mosaic`，开发态可改为 `maple`，使镜像名区分 `mosaic/*` 与 `maple/*`。

### 3.4 部署脚本（`scripts/deploy.sh`）

- 支持动作：`up`、`down`、`restart`、`status`、`logs [service]`、`verify`、`backup`。
- 参数：`--no-build`、`--rebuild`、`--env-file <path>`。
- `.env` 自动生成：缺失时复制 `.env.example`，必填项（`POSTGRES_PASSWORD`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`）用 `openssl rand` 随机生成；已有值一律不覆盖。
- 自动补齐：`POSTGRES_USER`/`POSTGRES_DB`/`ADMIN_USERNAME`/`S3_REGION`/`S3_BUCKET` 缺省时补默认值；`COMPOSE_PROFILES` 缺省补 `app`；`DATABASE_URL` 按 `POSTGRES_*` 生成；`DOCKER_PLATFORM` 按 `uname -m` 自动纠正；`NEXT_PUBLIC_SITE_URL` 缺省补 `http://localhost:3000`；若站点是 http 域名则补 `COOKIE_SECURE=false`。
- 数据目录：调用 `scripts/prepare-data-dir.sh`，创建 `postgres`、`rustfs/data`、`rustfs/logs`，postgres 目录 chown 给 uid 999 并 chmod 0700，RustFS 目录 chmod 0777。
- 等待健康：`wait_healthy` 轮询 `docker inspect` 的 Health.Status，超时打印诊断命令。
- 备份：`pg_dump` gzip 导出 + `tar czf` 打包 rustfs 数据到 `$DATA_DIR/backups`。

### 3.5 自定义基础镜像

`docker/postgres/Dockerfile` 以 `pgvector/pgvector:${PGVECTOR_TAG}` 为基底，编译安装 SCWS 1.2.3（优先 xunsearch.com，回退 GitHub tag）与 zhparser 2.4（固定 commit `21ee29212e9f3b3c34bafb096e184f26c84111b5`），并在 runtime 阶段校验 `pg_trgm.control`、`zhparser.so`、`dict.utf8.xdb`、`rules.utf8.ini` 齐全。

## 4. 约定与约束

- **pnpm 版本锁定**：根 `package.json` 的 `packageManager` 与 Dockerfile 中的 `PNPM_VERSION=12.10.1` 必须保持一致，否则 corepack 会下载不同版本。
- **原生构建白名单**：`pnpm-workspace.yaml` 的 `allowBuilds` 显式放行 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp`，其余包默认阻断安装脚本。
- **供应链冷却期豁免**：`minimumReleaseAgeExclude` 仅对 `@aws-sdk/client-s3@3.1181.0` 豁免，其余仍受 pnpm 冷却策略保护。
- **构建缓存**：所有 Dockerfile 使用 `--mount=type=cache,id=maple-pnpm-store,target=/pnpm/store` 共享 pnpm store，Web 额外缓存 `.next/cache`。
- **镜像分层**：`manifests` 阶段只拷清单，任何源码改动都不会重算依赖层。
- **构建参数**：`NPM_REGISTRY` 影响 corepack 下载 pnpm、pnpm install 拉包以及 sharp/@node-rs/argon2 预编译二进制；`GITHUB_CODELOAD_BASE` 与 `DEBIAN_MIRROR` 用于国内加速 PostgreSQL 镜像构建。
- **环境变量注入时机**：`NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL`、`VITE_SITE_URL` 必须在 `next build` / `vite build` 的构建期传入（ARG），运行期修改无效；`SITE_URL`、`NEXT_PUBLIC_SITE_URL` 在 API 侧也必须与 Web 一致，因为 CSRF Origin 校验与分享链接依赖它。
- **安全基线**：所有 runtime 阶段以非 root 用户（uid 1001）运行；PostgreSQL 数据目录强制 0700；RustFS 凭据使用 `${VAR:?}` 语法，缺失时 compose 直接报错而非静默回退。
- **端口暴露**：postgres、rustfs、api 均只绑定 `127.0.0.1`，admin 默认 `127.0.0.1:5173:80`，对外访问需经宿主反向代理。
- **迁移与种子**：API 容器 CMD 先执行 `prisma migrate deploy`，失败则非零退出；`seed` 服务复用 api 的 `build` target（含 devDependencies），随 `docker compose up` 幂等执行一次。
- **脚本兼容性**：`deploy.sh` 与 `prepare-data-dir.sh` 明确兼容 bash 3.2（macOS 自带），不使用 `mapfile`、`${var^^}`、关联数组。
- **数据保留语义**：`docker compose down` / `down -v` 不会删除 `$DATA_DIR` 下的数据，备份由 `scripts/deploy.sh backup` 显式触发。