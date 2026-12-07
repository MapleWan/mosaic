---
kind: build_system
name: Mosaic Monorepo 构建与部署体系（pnpm workspace + Docker Compose + Bash 脚本）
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
    - scripts/use-env.sh
    - scripts/verify-api.sh
    - packages/shared/package.json
    - apps/api/package.json
    - apps/web/package.json
    - apps/admin/package.json
    - tsconfig.base.json
---

## 1. 使用的系统与工具

- **包管理**：pnpm 12.10.1（通过 `packageManager` 字段与 `corepack prepare pnpm@12.10.1 --activate` 锁定），仓库根 `pnpm-workspace.yaml` 声明 `apps/*` 与 `packages/*` 为 workspace。
- **运行时**：Node.js 22（`engines.node >= 22.12`，Dockerfile 基于 `node:22-bookworm-slim`）。
- **容器编排**：`docker-compose.yml`（无废弃 `version` 字段），按 profile 区分「仅中间件」与 `app`（api/web/seed/admin）。
- **镜像构建**：每个应用一个 `Dockerfile`，统一采用 `base → manifests → deps → build → runtime` 多阶段结构，共享 `/pnpm/store` 缓存。
- **部署编排**：`scripts/deploy.sh`（Bash，兼容 macOS 自带 bash 3.2）负责 `.env` 生成、数据目录准备、镜像构建、启动、健康检查等待、seed、冒烟验证与备份。
- **数据库迁移**：Prisma（`prisma migrate dev / deploy`，`prisma db seed` 由 `tsx prisma/seed.ts` 执行）。
- **类型检查**：`tsc --noEmit`（各 app 的 `typecheck` 脚本），根 `pnpm typecheck` 先 build `@maple/shared` 再 `-r typecheck`。
- **测试**：NestJS 用 Vitest（`apps/api/package.json` 中 `vitest run`）；端到端冒烟用 `scripts/verify-api.sh`（纯 Bash + curl + python3）。没有 CI YAML 文件，CI 入口即 `pnpm verify:api`。

## 2. 关键文件

- 根级：`package.json`（workspace 脚本）、`pnpm-workspace.yaml`（`allowBuilds` 白名单）、`.nvmrc`、`tsconfig.base.json`、`docker-compose.yml`、`.env.example`。
- API：`apps/api/Dockerfile`（多阶段 + `prisma migrate deploy` 作为 CMD）、`apps/api/package.json`、`apps/api/tsconfig.build.json`、`apps/api/prisma.config.ts`、`apps/api/nest-cli.json`。
- Web：`apps/web/Dockerfile`（Next standalone）、`apps/web/next.config.ts`。
- Admin：`apps/admin/Dockerfile`（nginx 静态托管 + `/api` 反代）、`apps/admin/nginx.conf`。
- Shared：`packages/shared/package.json`（`exports` 指向 `dist/index.js` + `dist/index.d.ts`）。
- 基础设施镜像：`docker/postgres/Dockerfile`（pgvector + zhparser + SCWS 双阶段构建）。
- 部署脚本：`scripts/deploy.sh`、`scripts/deploy-production.sh`、`scripts/prepare-data-dir.sh`、`scripts/use-env.sh`、`scripts/verify-api.sh`。

## 3. 架构与约定

### 3.1 Workspace 依赖顺序
根 `build` 脚本强制顺序：`@maple/shared build` → `@maple/api build` → `@maple/web build` → `@maple/admin build`。API 与 Web/Admin 都通过 `@maple/shared` 的 `exports` 读取 `packages/shared/dist`，因此 shared 必须先编译。

### 3.2 Dockerfile 通用模板
所有应用 Dockerfile 遵循同一模式：
- `base` 阶段：安装 openssl（Prisma 引擎检测需要）、启用 corepack 并固定 pnpm 版本、设置 `PNPM_HOME=/pnpm`、`npm_config_store_dir=/pnpm/store`、`CI=1`、`COREPACK_NPM_REGISTRY`。
- `manifests` 阶段：只拷 `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`、`tsconfig.base.json` 及各 app 的 `package.json`，让依赖层与源码层解耦。
- `deps` 阶段：`pnpm install --frozen-lockfile --store-dir=/pnpm/store --filter "@maple/<app>..." --filter "maple"`。
- `build` 阶段：先 `pnpm --filter @maple/shared build`，再各自构建；并用 `test -f` 断言产物存在。
- `runtime` 阶段：非 root 用户 `uid 1001`（`groupadd maple && useradd ... maple`），`WORKDIR /app/apps/<app>`，暴露端口，定义 `HEALTHCHECK`，CMD 启动。

### 3.3 平台与镜像命名
- `platform: ${DOCKER_PLATFORM:-linux/arm64}`（Apple Silicon 默认 arm64，x86_64 服务器在 `.env` 设 `DOCKER_PLATFORM=linux/amd64`）。
- 镜像命名空间 `${IMAGE_NAMESPACE:-mosaic}`，开发时 `COMPOSE_PROJECT_NAME=maple`，生产时 `mosaic`，避免覆盖。
- `NPM_REGISTRY` 构建参数可替换 npm 源（国内走 npmmirror）。

### 3.4 数据持久化策略
不使用 Docker named volume，全部 bind mount 到宿主机 `$DATA_DIR`（默认 `~/mosaic/data`），子目录 `postgres`、`rustfs/data`、`rustfs/logs`。`scripts/prepare-data-dir.sh` 负责创建目录、`chown postgres:postgres (999)` 且 `chmod 0700`、RustFS 目录 `0777`，并在 SELinux 环境给出 `chcon` 提示。`docker compose down` 不会删除数据。

### 3.5 环境变量与 .env 治理
- `scripts/use-env.sh <develop|production>` 把 `.env.develop` / `.env.production` 复制到 `.env`，内容不同时先备份为 `.env.bak`，绝不静默覆盖。
- `scripts/deploy.sh ensure_env`：若 `.env` 不存在则从 `.env.example` 复制；对 `POSTGRES_PASSWORD`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY` 等必填项，缺失时用 `openssl rand -hex` 随机生成；`DATABASE_URL`、`DOCKER_PLATFORM`、`NEXT_PUBLIC_SITE_URL`、`COOKIE_SECURE` 按需补齐；`COMPOSE_PROFILES` 缺失时补 `app`。
- 所有服务通过 `docker-compose.yml` 中的 `${VAR:?未配置}` 语法强制校验，缺失即报错退出。

### 3.6 启动顺序与依赖
`docker-compose.yml` 用 `depends_on` + `condition: service_healthy` 保证：`postgres` → `db-init`（幂等执行 `00-extensions.sql`）→ `rustfs` → `api` → `web` / `admin`。`seed` 服务复用 api 的 `build` target（带 devDependencies 才能跑 prisma/seed.ts），随 `up` 自动执行一次，deploy 脚本随后再显式跑一次确保幂等。

### 3.7 运行期迁移
API 镜像的 `CMD` 为 `sh -c 'set -e; prisma migrate deploy; exec node dist/main.js'`，迁移失败以非 0 退出，绝不带病启动；`exec` 保证 PID 1 是 node，SIGTERM 可优雅退出。

### 3.8 健康检查
- API：`node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/health')"`，只认 `status === 'ok'`（`storage=down` 不判失败，避免无限重启）。
- Web：`fetch('/')` 要求 HTTP 200。
- Admin：`wget -q -O /dev/null http://127.0.0.1/`。
- Postgres：`pg_isready`。
- RustFS：`curl -fsS http://127.0.0.1:9000/health`。

### 3.9 构建期常量烘焙
`NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL`（Web）、`VITE_SITE_URL`（Admin）通过 `--build-arg` 传入，因为 Next rewrites 与 Vite 客户端代码在构建期固化，运行期改无效。

## 4. 约定与约束

- **pnpm 工作区**：所有包名以 `@maple/` 前缀（`@maple/api`、`@maple/web`、`@maple/admin`、`@maple/shared`），workspace 依赖写为 `workspace:*`。
- **原生包构建白名单**：`pnpm-workspace.yaml` 的 `allowBuilds` 显式允许 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp`，其余依赖默认阻断构建脚本。
- **供应链冷却豁免**：`minimumReleaseAgeExclude` 豁免 `@aws-sdk/client-s3@3.1181.0`。
- **Node 版本**：`engines.node >= 22.12`，Dockerfile 固定 `node:22-bookworm-slim`，pnpm 固定 `12.10.1`。
- **TypeScript**：`tsconfig.base.json` 开启 `strict`、`isolatedModules`、`esModuleInterop`、`resolveJsonModule`、`forceConsistentCasingInFileNames`，`noUncheckedIndexedAccess` 关闭。
- **镜像最小化**：runtime 阶段只拷贝 `node_modules`（生产依赖）、`dist`、`prisma` 目录；Web 使用 Next standalone 输出；Admin 用 nginx:alpine 托管静态资源。
- **安全**：API runtime 以 uid/gid 1001 运行；`COOKIE_SECURE` 在 http 站点下自动设为 `false`；CSRF 守卫要求 `X-CSRF-Token` 头等于 `maple_csrf` Cookie；限流默认 100 次/分钟（图片与 `/health` 豁免）。
- **数据不可变**：`prepare-data-dir.sh` 检测到已有 `PG_VERSION` 时只修权限不动数据；`docker compose down` 不删数据。
- **部署脚本兼容性**：`deploy.sh` 与 `prepare-data-dir.sh` 明确兼容 bash 3.2（macOS 自带），不使用 `mapfile` / `${var^^}` / 关联数组。
- **Compose 项目名隔离**：开发 `COMPOSE_PROJECT_NAME=maple`，生产 `mosaic`，避免镜像与网络冲突。
- **验证脚本契约**：`scripts/verify-api.sh` 要求 `.env` 提供 `ADMIN_USERNAME` / `ADMIN_PASSWORD`，所有自建数据带 `verify-<ts>` 前缀，退出时清理；错误密码断言使用一次性假用户名以避免污染真实账号桶；遇到 429 自动重试最多 2 次。
