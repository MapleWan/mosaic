---
kind: build_system
name: pnpm monorepo + Docker Compose 全栈构建与部署体系
category: build_system
scope:
    - '**'
source_files:
    - package.json
    - pnpm-workspace.yaml
    - apps/api/package.json
    - apps/web/package.json
    - apps/admin/package.json
    - packages/shared/package.json
    - apps/api/Dockerfile
    - apps/web/Dockerfile
    - apps/admin/Dockerfile
    - docker/postgres/Dockerfile
    - docker-compose.yml
    - scripts/deploy.sh
    - scripts/deploy-production.sh
    - scripts/prepare-data-dir.sh
    - scripts/verify-api.sh
---

## 1. 构建系统总览

本项目是一个基于 **pnpm workspace** 的 Node.js 全栈 monorepo，统一编排 NestJS API（`apps/api`）、Next.js 主站（`apps/web`）、Vue3 管理后台（`apps/admin`）与共享 SDK（`packages/shared`）。构建、测试、打包、容器化与部署由以下组件协同完成：

- 包管理与工作区：`package.json`（根脚本入口）、`pnpm-workspace.yaml`（workspace 声明 + `allowBuilds` / `minimumReleaseAgeExclude` 白名单）。
- 应用级构建：各 `apps/*/package.json` 中的 `dev/build/start/typecheck` 脚本分别调用 `nest build`、`next build`、`vite build`、`tsc --noEmit` / `vue-tsc --noEmit`。
- 容器镜像：每个应用一个多阶段 `Dockerfile`（`apps/{api,web,admin}/Dockerfile`），PostgreSQL 扩展镜像 `docker/postgres/Dockerfile`。
- 服务编排：`docker-compose.yml` 定义 postgres / db-init / rustfs / api / seed / web / admin 七个服务，通过 `profiles: ["app"]` 区分「仅中间件」与「全栈」两种形态。
- 部署脚本：`scripts/deploy.sh` 封装 .env 生成、数据目录准备、镜像构建、健康等待、seed 与冒烟验证；`scripts/deploy-production.sh` 作为生产环境入口。

## 2. 关键文件

| 文件 | 作用 |
| --- | --- |
| `package.json` | 根脚本：`build`、`dev`、`typecheck`、`db:*`、`infra:*`、`stack:*`、`deploy*`、`verify:api` |
| `pnpm-workspace.yaml` | workspace 路径 + `allowBuilds`（@node-rs/argon2、prisma、sharp、esbuild 等原生包）+ `minimumReleaseAgeExclude`（@aws-sdk/client-s3@3.1181.0） |
| `apps/api/package.json` | NestJS 构建脚本、Prisma CLI（devDependency）、`prisma.seed` 指向 `tsx prisma/seed.ts` |
| `apps/web/package.json` | Next.js 构建脚本，依赖 `next.config.ts`（standalone） |
| `apps/admin/package.json` | Vite 构建脚本，产物由 nginx 托管 |
| `packages/shared/package.json` | 纯 TS 库，`files: ["dist"]` + `exports` 暴露 types/import |
| `apps/api/Dockerfile` | 5 阶段：base → manifests → deps → build → prod-deps → runtime（非 root uid 1001，启动先 `prisma migrate deploy`） |
| `apps/web/Dockerfile` | base → manifests → deps → build → runtime（Next standalone 产物） |
| `apps/admin/Dockerfile` | base → manifests → deps → build → runtime（nginx:alpine 静态托管 + `/api` 反代） |
| `docker/postgres/Dockerfile` | builder/runtime 两阶段：编译 SCWS 1.2.3 + zhparser（固定 commit），runtime 只拷运行时文件 |
| `docker-compose.yml` | 全部服务编排、环境变量校验 `${VAR:?}`、`platform: ${DOCKER_PLATFORM:-linux/arm64}`、`depends_on` 健康顺序 |
| `scripts/deploy.sh` | 一键部署主流程（up/down/restart/status/logs/verify/backup） |
| `scripts/deploy-production.sh` | 生产环境入口（`--env-file .env.production`） |
| `scripts/prepare-data-dir.sh` | 创建 `DATA_DIR` 并修正属主 |
| `scripts/verify-api.sh` | API 冒烟验证 |

## 3. 架构与约定

### 3.1 工作区构建顺序
根 `build` 脚本按依赖顺序串行执行：
```
pnpm --filter @maple/shared build && pnpm --filter @maple/api build && pnpm --filter @maple/web build && pnpm --filter @maple/admin build
```
`@maple/shared` 必须先于所有消费者构建，因为 API/Web/Admin 都通过 `@maple/shared` 的 `exports` 读取 `dist/index.js`。

### 3.2 容器镜像分层策略（三个应用一致）
- `base`：`node:22-bookworm-slim` + corepack 锁定 `pnpm@12.10.1`（对齐根 `packageManager`），设置 `PNPM_HOME=/pnpm`、`CI=1`、`COREPACK_NPM_REGISTRY`、`npm_config_store_dir=/pnpm/store`。
- `manifests`：只拷贝 `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`、`tsconfig.base.json` 及各 app 的 `package.json`。`pnpm-workspace.yaml` 必须存在，否则 `allowBuilds` 不生效，原生包安装脚本会被忽略。
- `deps`：`pnpm install --frozen-lockfile --store-dir=/pnpm/store --filter "@maple/<app>..." --filter "maple"`，用 BuildKit cache mount 复用 `/pnpm/store`。
- `build`：先 `prisma generate`（schema 输出到 `src/generated`，必须在 tsc 之前），再 `pnpm --filter @maple/shared build`，最后 `pnpm --filter @maple/<app> build`，并用 `test -f` 断言产物存在。
- `prod-deps`（仅 api）：用 `PRISMA_CLI_VERSION="$(node -p ...)"` 从源码取版本，`env CI= pnpm add --save-prod --lockfile-only prisma@${PRISMA_CLI_VERSION}`，再以 `--prod` 安装生产依赖树。
- `runtime`：非 root 用户 `maple`（uid 1001），`WORKDIR /app/apps/<app>`，`HEALTHCHECK` 使用 `node fetch` 或 `wget`，`CMD` 以 `exec` 保证 PID 1 为业务进程。

### 3.3 构建期注入 vs 运行期变量
- **构建期**：`NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL`、`VITE_SITE_URL`、`NPM_REGISTRY` 通过 `ARG` 在 `next build` / `vite build` 时烘焙进客户端产物与 `routes-manifest.json`，运行期修改无效。
- **运行期**：`NODE_ENV`、`PORT`、`DATABASE_URL`、`S3_*`、`ADMIN_USERNAME/PASSWORD`、`SHARE_SECRET`、`COOKIE_SECURE`、`TRUST_PROXY`、`THROTTLE_GLOBAL_LIMIT` 等通过 compose `environment` 注入。

### 3.4 数据库与迁移
- Prisma schema 位于 `apps/api/prisma/schema.prisma`，migrations 位于 `apps/api/prisma/migrations/`。
- `api` 镜像 `CMD` 启动前先执行 `./node_modules/.bin/prisma migrate deploy`，失败则非 0 退出，绝不带病启动。
- `docker-compose.yml` 中 `db-init` 服务在 `postgres` healthy 后幂等重跑 `00-extensions.sql`（pgvector / zhparser / SCWS）。
- `seed` 服务复用 api 的 `build` target（含 devDependencies），在 `api` healthy 后执行 `pnpm --filter @maple/api exec prisma db seed`。

### 3.5 平台与网络
- 所有服务的 `platform` 由 `DOCKER_PLATFORM` 决定，默认 `linux/arm64`（Apple Silicon 开发机）；x86_64 服务器需在 `.env` 设为 `linux/amd64`，避免 QEMU 模拟。
- 所有端口默认只绑定 `127.0.0.1`（postgres 5432、rustfs 9000/9001、api 3001、web 3000、admin 5173），对外由宿主机 Nginx/Caddy 反向代理。
- RustFS 凭据强制复用 `.env` 的 `S3_ACCESS_KEY` / `S3_SECRET_KEY`，`${VAR:?}` 缺失时直接让 compose 报错。

### 3.6 部署脚本约定
`scripts/deploy.sh` 支持 `up` / `down` / `restart` / `status` / `logs` / `verify` / `backup`，以及 `--no-build`、`--rebuild`、`--env-file <path>` 参数。
- `.env` 不存在时从 `.env.example` 复制，必填项（`POSTGRES_PASSWORD`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`）为空时用 `openssl rand -hex` 随机生成，已存在的值一律不动。
- 自动补齐 `COMPOSE_PROFILES=app`、`DATABASE_URL`、`DOCKER_PLATFORM`（按 `uname -m` 推断）、`NEXT_PUBLIC_SITE_URL`、`COOKIE_SECURE`（http 域名自动置 false）。
- 数据目录解析：优先 `--env-file`，其次仓库根 `.env`；`sudo` 下按 `SUDO_USER` 反查真实 home，最终 `export DATA_DIR`。
- 启动顺序交给 compose `depends_on`（postgres → db-init → rustfs → api → web），脚本用 `wait_healthy` 轮询 `docker inspect` 的 Health.Status，超时打印诊断命令。
- `verify_stack` 用 curl 检查 `/api/health` 与首页返回 200；`backup_data` 用 `pg_dump | gzip` 导出数据库、tar 打包 `rustfs/data`。

## 4. 约定与约束

- **Node 版本**：根 `engines.node = ">=22.12"`，Dockerfile 使用 `node:22-bookworm-slim`，pnpm 固定 `12.10.1`（`corepack prepare pnpm@12.10.1 --activate`）。
- **pnpm 原生构建白名单**：`pnpm-workspace.yaml` 的 `allowBuilds` 显式放行 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp`，其余依赖默认阻断安装脚本。
- **供应链冷却期豁免**：`minimumReleaseAgeExclude` 仅对 `@aws-sdk/client-s3@3.1181.0` 豁免。
- **锁文件严格模式**：所有 `pnpm install` 均带 `--frozen-lockfile`，构建失败即视为不可复现。
- **镜像缓存**：`--mount=type=cache,id=maple-pnpm-store,target=/pnpm/store` 跨阶段复用 pnpm store；web 额外使用 `id=maple-next-cache,target=/app/apps/web/.next/cache`。
- **registry 可覆盖**：`NPM_REGISTRY` 通过 `--build-arg` 传入，同时设置 `COREPACK_NPM_REGISTRY` 与 `npm_config_registry`，影响 corepack 下载 pnpm、pnpm install 拉包及 sharp/@node-rs/argon2 预编译二进制。
- **Prisma 引擎**：`base` 阶段显式 `apt-get install openssl`，避免 `@prisma/engines` 检测不到 openssl 而退到旧版引擎导致迁移失败。
- **非 root 运行**：api/web 镜像创建 `maple` 用户（uid/gid 1001），`HOME=/home/maple`（Prisma CLI 需要临时目录）。
- **健康检查**：api 用 `node fetch('http://127.0.0.1:${PORT}/api/health')` 且只看 `status==='ok'`（storage=down 不判失败）；web 检查首页 200；admin 用 `wget`；postgres/rustfs 用官方探针。
- **Compose profile 控制**：`api`/`web`/`seed`/`admin` 均声明 `profiles: ["app"]`，未传 `COMPOSE_PROFILES=app` 时只起 postgres/db-init/rustfs 中间件。
- **数据持久化**：postgres、rustfs 数据 bind mount 到宿主机 `$DATA_DIR`（默认 `~/mosaic/data`），不用命名卷，`docker compose down` 不会误删。
- **备份**：`scripts/deploy.sh backup` 将数据库导出为 `db-YYYYMMDD-HHMMSS.sql.gz`、图片打包为 `rustfs-YYYYMMDD-HHMMSS.tar.gz`，输出到 `$DATA_DIR/backups`。
- **兼容 bash 3.2**：`deploy.sh` 注释明确说明不使用 `mapfile` / `${var^^}` / 关联数组，以兼容 macOS 自带 bash。
- **TypeScript 类型检查**：根 `typecheck` 先 `pnpm --filter @maple/shared build` 再生成 `tsc --noEmit` / `vue-tsc --noEmit`。
- **测试**：api 使用 vitest（`vitest run`），部分模块带 `*.spec.ts` 单元测试；无全局 test 脚本，由各 app 自行维护。
