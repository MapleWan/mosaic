---
kind: build_system
name: pnpm workspace + Docker Compose 多阶段构建与一键部署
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
    - scripts/deploy-production.sh
    - scripts/prepare-data-dir.sh
    - apps/api/package.json
    - apps/web/package.json
    - apps/admin/package.json
    - packages/shared/package.json
---

## 1. 构建系统总览

Mosaic 是一个基于 **pnpm workspace** 的 monorepo，包含三个应用（`apps/web` Next.js、`apps/api` NestJS、`apps/admin` Vue3）和一个共享包 `packages/shared`。根 `package.json` 通过 `pnpm --filter` 编排各子包的 build/dev/typecheck/db 脚本；容器化由每个 `apps/*/Dockerfile` 独立负责，服务编排集中在 `docker-compose.yml`，生产部署入口是 `scripts/deploy.sh`。

Node 版本由 `.nvmrc` 与根 `package.json` 的 `engines.node >=22.12` 共同约束，pnpm 版本通过 `packageManager: "pnpm@12.10.1"` 锁定并由 Dockerfile 中的 `corepack prepare pnpm@12.10.1` 固定。

## 2. 关键文件

- 根级：`package.json`（顶层脚本）、`pnpm-workspace.yaml`（workspace 声明 + `allowBuilds`/`minimumReleaseAgeExclude`）、`.env.example`、`.env.develop`、`.env.production`、`docker-compose.yml`、`tsconfig.base.json`、`.nvmrc`。
- API：`apps/api/package.json`、`apps/api/Dockerfile`（5 阶段 base→manifests→deps→build→prod-deps→runtime）、`apps/api/nest-cli.json`、`apps/api/tsconfig.build.json`、`apps/api/prisma.config.ts`、`apps/api/prisma/schema.prisma`。
- Web：`apps/web/package.json`、`apps/web/Dockerfile`（base→manifests→deps→build→runtime，Next standalone）、`apps/web/next.config.ts`。
- Admin：`apps/admin/package.json`、`apps/admin/Dockerfile`（base→manifests→deps→build→nginx runtime）、`apps/admin/nginx.conf`。
- Shared：`packages/shared/package.json`（`exports` + `files: ["dist"]`）、`packages/shared/src/index.ts`。
- 基础设施镜像：`docker/postgres/Dockerfile`（pgvector + zhparser + SCWS，builder/runtime 两阶段）。
- 部署脚本：`scripts/deploy.sh`、`scripts/deploy-production.sh`、`scripts/prepare-data-dir.sh`、`scripts/use-env.sh`、`scripts/verify-api.sh`、`scripts/reset-prod.sh`。

## 3. 架构与约定

### 3.1 依赖与工作区
- `pnpm-workspace.yaml` 将 `apps/*` 与 `packages/*` 纳入工作区；`allowBuilds` 显式放行 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp` 的原生安装脚本，其余默认阻断。
- 所有跨包引用使用 `workspace:*`（如 `@maple/shared`），不发布到 npm registry。
- 根 `package.json` 的 `build` 顺序为 `shared → api → web → admin`，保证 shared 先产出 `dist`。

### 3.2 各应用的构建方式
- **API (NestJS)**：`nest build` 输出 `apps/api/dist`；Prisma client 在 `tsc` 之前执行 `prisma generate`，产物写入 `src/generated` 被 tsc 一并编译。运行期镜像额外拷贝 `prisma/` 目录并在 entrypoint 中执行 `prisma migrate deploy`。
- **Web (Next.js)**：`next build` 产出 `.next/standalone`，`next.config.ts` 配置 `output: 'standalone'` 与 `outputFileTracingRoot` 指向仓库根；`NEXT_PUBLIC_SITE_URL` 与 `API_INTERNAL_URL` 作为 `--build-arg` 传入，因为 rewrites destination 会固化进 `routes-manifest.json`。
- **Admin (Vue3 + Vite)**：`vite build` 产出静态资源，由 nginx:alpine 托管并反代 `/api` 到 `api:3001`；`VITE_SITE_URL` 在构建期烘焙进客户端。
- **Shared**：纯 TypeScript，`tsc -p tsconfig.json` 输出 `dist`，通过 `exports` 暴露类型与 ESM 入口。

### 3.3 Docker 多阶段镜像
三个应用 Dockerfile 遵循统一模式：
- `base`：`node:22-bookworm-slim` + corepack 固定 pnpm 12.10.1，设置 `CI=1`、`COREPACK_NPM_REGISTRY`、`npm_config_store_dir=/pnpm/store`。
- `manifests`：仅拷入 `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`、`tsconfig.base.json` 及各子包 `package.json`，使依赖层与源码层解耦。
- `deps`：`pnpm install --frozen-lockfile --store-dir=/pnpm/store --filter "@maple/<app>..." --filter "maple"`，只装目标 app 及其 workspace 依赖。
- `build`：按 `shared → app` 顺序构建，并用 `test -f` 断言产物存在。
- `runtime`：非 root 用户 `maple` (uid 1001)，仅拷贝运行时所需文件；API 额外拷贝 `prisma/` 与 `prisma.config.ts`。

所有镜像均支持 `--platform linux/arm64|linux/amd64`，默认 `linux/arm64`，由 `DOCKER_PLATFORM` 环境变量覆盖。

### 3.4 服务编排与启动顺序
`docker-compose.yml` 定义 `postgres` → `db-init` → `rustfs` → `api` → `web` → `admin` 的依赖链，全部服务置于 `profiles: ["app"]`，仅中间件（postgres/rustfs）可单独启动。
- `postgres`：自建镜像 `docker/postgres/Dockerfile`，bind mount `${DATA_DIR}/postgres`，端口仅绑定 `127.0.0.1:5432`。
- `db-init`：一次性服务，以 `restart: "no"` 执行 `00-extensions.sql`（幂等）。
- `rustfs`：S3 兼容对象存储，凭据强制复用 `.env` 的 `S3_ACCESS_KEY`/`S3_SECRET_KEY`（`${VAR:?}` 缺失即报错）。
- `api`：`NODE_ENV=production`，`DATABASE_URL` 用容器内主机名 `postgres` 重拼；`HEALTHCHECK` 调用 `/api/health`，`storage=down` 不判失败。
- `seed`：复用 api 的 `build` target，`command: ["pnpm", "--filter", "@maple/api", "exec", "prisma", "db", "seed"]`，依赖 api 健康后执行。
- `web`：`API_INTERNAL_URL=http://api:3001` 同时作为构建参数与运行环境变量。
- `admin`：nginx 静态托管，默认绑定 `127.0.0.1:5173:80`。

### 3.5 数据持久化策略
所有持久化数据（postgres、rustfs/data、rustfs/logs）通过 bind mount 落到宿主机 `$DATA_DIR`（默认 `~/mosaic/data`），不使用命名卷——注释明确说明原因：数据在宿主机可见、可整体拷走备份，`docker compose down / down -v` 不会误删。

### 3.6 部署流程
`scripts/deploy.sh` 提供 `up/down/restart/status/logs/verify/backup` 子命令：
- 前置检查 docker 与 docker compose 可用性。
- `ensure_env`：若 `.env` 不存在则从 `.env.example` 复制，再对必填密钥（`POSTGRES_PASSWORD`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`）随机生成（`openssl rand -hex`），对可选键补默认值；自动根据 `uname -m` 纠正 `DOCKER_PLATFORM`；若站点 URL 为 http 且非 localhost，自动设 `COOKIE_SECURE=false`。
- `ensure_data_dir`：调用 `scripts/prepare-data-dir.sh` 创建 postgres/rustfs 目录并修正属主（postgres uid 999, 权限 0700；rustfs 0777）。
- `start_stack`：`compose up -d`，然后轮询 `wait_healthy`（postgres 180s、rustfs 120s、api 240s、web 180s），最后 `compose run --rm seed`。
- `verify_stack`：curl 探测 `/api/health` 与首页返回 200。
- `backup_data`：`pg_dump | gzip` 导出数据库，tar 打包 rustfs 数据。

`scripts/deploy-production.sh` 只是 `scripts/deploy.sh up --env-file .env.production` 的薄封装。

### 3.7 开发体验
- `pnpm dev` 并行启动 web/api/admin 三个 dev server。
- `pnpm infra:up:dev` / `infra:down:dev` 仅起中间件（postgres/rustfs）。
- `pnpm data:init:dev` / `data:init:prod` 准备数据目录。
- `pnpm env:dev` / `env:prod` 切换 `.env` 文件。
- `pnpm typecheck` 先 build shared 再全局 `tsc --noEmit`。

## 4. 约定与约束

- **pnpm 版本锁定**：根 `package.json` 的 `packageManager` 字段与 Dockerfile 的 `PNPM_VERSION` ARG 必须保持一致（均为 12.10.1）。
- **原生依赖白名单**：`pnpm-workspace.yaml` 的 `allowBuilds` 是硬性要求——缺少它时 pnpm 会忽略 sharp/@node-rs/argon2/prisma 的安装脚本，直到运行期才报错（见 `apps/api/Dockerfile` manifests 阶段的注释）。
- **构建期注入变量**：`NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL`、`VITE_SITE_URL` 必须在 `docker build` 的 `--build-arg` 中传入，因为它们会被烘焙进客户端产物或 `routes-manifest.json`，运行期修改无效。
- **镜像平台**：所有服务的 `platform` 由 `DOCKER_PLATFORM` 决定，默认 `linux/arm64`；x86_64 服务器需在 `.env` 中设为 `linux/amd64`，禁止依赖 QEMU 模拟。
- **RustFS 凭据**：`RUSTFS_ACCESS_KEY`/`RUSTFS_SECRET_KEY` 使用 `${VAR:?}` 语法，缺失时 compose 直接报错，绝不回退到默认值。
- **API 启动前迁移**：API 镜像 CMD 以 `set -e` 执行 `prisma migrate deploy`，失败则容器以非 0 退出，绝不带病启动。
- **健康检查语义**：API 的 HEALTHCHECK 只看 `status=ok`，`storage=down` 不触发重启；web 的 HEALTHCHECK 只看 HTTP 200（动态页即使 API 不可达也降级返回 200）。
- **数据目录权限**：postgres 目录需 uid 999 且权限 0700（initdb 拒绝 group/world 可访问）；rustfs 目录给 0777 兜底（不同发行版运行用户不一致）。`scripts/prepare-data-dir.sh` 已内置 SELinux 提示。
- **Compose profile**：生产部署必须启用 `COMPOSE_PROFILES=app`，否则 api/web/seed 不会被启动（deploy.sh 会自动补齐）。
- **数据库连接**：`.env` 中的 `DATABASE_URL` 指向 `localhost`，仅供宿主机 `pnpm dev` 使用；容器内由 compose 重拼为 `postgresql://...@postgres:5432/...`。
- **镜像缓存**：所有 Dockerfile 使用 `--mount=type=cache,id=maple-pnpm-store,target=/pnpm/store` 共享 pnpm store，API 与 Web 镜像可复用同一份缓存。
- **Node 版本**：`engines.node >=22.12`，基础镜像统一为 `node:22-bookworm-slim`。
- **安全最小化**：runtime 阶段使用非 root 用户 `maple` (uid 1001)，`HOME=/home/maple`，`NODE_OPTIONS=--enable-source-maps` 仅在 API 镜像开启。
- **备份保留**：`docker compose down / down -v` 不会删除 `$DATA_DIR` 中的数据，备份由 `scripts/deploy.sh backup` 生成到 `$DATA_DIR/backups`。