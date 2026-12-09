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
    - scripts/use-env.sh
    - scripts/verify-api.sh
    - apps/api/package.json
    - apps/web/package.json
    - apps/admin/package.json
    - packages/shared/package.json
---

## 1. 构建系统总览

本项目是一个 pnpm workspace monorepo，聚合三个应用（`apps/api` NestJS、`apps/web` Next.js、`apps/admin` Vue3）与一个共享契约包 `packages/shared`。构建与编排由三层组成：

- **依赖与脚本层**：根 `package.json` 通过 `pnpm --filter` 串联各子包的 `build` / `dev` / `typecheck`；`pnpm-workspace.yaml` 声明 `apps/*` 与 `packages/*` 为 workspace，并通过 `allowBuilds` 白名单放行 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp` 的原生安装脚本。
- **容器镜像层**：每个应用独立 `Dockerfile`，统一采用 `base → manifests → deps → build → runtime` 五阶段结构，Node 基镜像固定为 `node:22-bookworm-slim`，pnpm 版本通过 `corepack prepare "pnpm@12.10.1"` 锁定（与根 `packageManager` 一致）。
- **编排与部署层**：`docker-compose.yml` 编排 PostgreSQL（自建 `docker/postgres/Dockerfile`）、RustFS、api、web、admin、seed、db-init 共 7 个服务；`scripts/deploy.sh` 提供 `up/down/restart/status/logs/verify/backup` 等子命令，负责 `.env` 生成、数据目录准备、镜像构建、健康等待与冒烟验证。

## 2. 关键文件

| 文件 | 作用 |
|---|---|
| `package.json` | 根脚本入口：`build`、`dev`、`typecheck`、`db:*`、`infra:*`、`stack:*`、`deploy*` |
| `pnpm-workspace.yaml` | workspace 定义 + `allowBuilds` 原生包白名单 + `minimumReleaseAgeExclude` |
| `docker-compose.yml` | 全栈服务编排，含 profile 控制（`app`）与平台变量 `DOCKER_PLATFORM` |
| `apps/api/Dockerfile` | NestJS 多阶段镜像，runtime 内执行 `prisma migrate deploy` |
| `apps/web/Dockerfile` | Next.js standalone 产物镜像，构建期注入 `NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL` |
| `apps/admin/Dockerfile` | Vite 静态产物 + nginx 反代 `/api` |
| `docker/postgres/Dockerfile` | pgvector + zhparser + SCWS 中文分词扩展 |
| `scripts/deploy.sh` | 一键部署主脚本（~586 行） |
| `scripts/deploy-production.sh` | 生产环境包装（仅一行） |
| `scripts/prepare-data-dir.sh` | 创建并授权 `DATA_DIR` |
| `scripts/use-env.sh` | 切换 `.env.develop` / `.env.production` |
| `scripts/verify-api.sh` | API 冒烟测试 |

## 3. 架构与约定

### 3.1 构建顺序
根 `build` 脚本强制顺序：`@maple/shared build` → `@maple/api build` → `@maple/web build` → `@maple/admin build`。在 Dockerfile 中同样要求先 `pnpm --filter @maple/shared build` 再编译应用，因为 api/web 通过 `@maple/shared` 的 `exports` 字段读取 `packages/shared/dist`。

### 3.2 多阶段镜像模式
所有 Dockerfile 遵循同一模板：
- `base`：安装 openssl、启用 corepack 并固定 pnpm 版本，设置 `CI=1`、`COREPACK_NPM_REGISTRY`、`npm_config_store_dir=/pnpm/store`。
- `manifests`：只拷 `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`、`tsconfig.base.json` 及各子包 `package.json`，使依赖层与源码层解耦。
- `deps`：`pnpm install --frozen-lockfile --store-dir=/pnpm/store --filter "@maple/<app>..." --filter "maple"`，利用 BuildKit cache mount 复用缓存。
- `build`：按依赖顺序执行 `prisma generate` → `shared build` → 应用 build，并用 `test -f` 断言产物存在。
- `runtime`：非 root 用户（uid/gid 1001），仅拷贝 `node_modules`（prod-deps 阶段产出）+ `dist` + prisma 目录。

### 3.3 环境变量与构建期烘焙
- `NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL` 在 `next build` 时写入 `routes-manifest.json`，必须在构建期以 `ARG` 传入；运行期同名变量仅影响 RSC 服务端直连。
- `VITE_SITE_URL` 在 vite build 时烘焙进客户端产物。
- `NPM_REGISTRY` 作为 `--build-arg` 透传到 `COREPACK_NPM_REGISTRY` 与 `npm_config_registry`，用于国内镜像加速。
- `DATABASE_URL` 在容器内被 compose 重新拼装为 `postgresql://...@postgres:5432/...`，`.env` 中的 `localhost` 版本仅供宿主机 `pnpm dev` 使用。

### 3.4 数据库与迁移
- Prisma migrations 位于 `apps/api/prisma/migrations/`，schema 为 `schema.prisma`。
- 开发：`pnpm db:migrate`（`prisma migrate dev`）；生产：`prisma migrate deploy`，由 API 容器 entrypoint 在启动前执行，失败则容器以非 0 退出。
- seed 通过 compose 的 `seed` 服务（复用 api Dockerfile 的 `build` target）执行 `prisma db seed`，依赖 api 健康后运行。
- 自定义 PG 镜像 `docker/postgres/Dockerfile` 编译 zhparser 与 SCWS，`docker-compose.yml` 中 `db-init` 服务幂等执行 `00-extensions.sql`。

### 3.5 数据持久化策略
所有持久化数据（`postgres`、`rustfs/data`、`rustfs/logs`）均 bind mount 到宿主机 `DATA_DIR`（默认 `${HOME}/mosaic/data`），不使用命名卷，以便直接备份与迁移。首次启动前需执行 `scripts/prepare-data-dir.sh`。

### 3.6 平台与架构
- `docker-compose.yml` 中所有服务的 `platform` 由 `DOCKER_PLATFORM` 决定，默认 `linux/arm64`（Apple Silicon）；x86_64 服务器需在 `.env` 设为 `linux/amd64`，避免 QEMU 模拟。
- `scripts/deploy.sh` 的 `ensure_env` 会检测本机 `uname -m` 自动纠正 `DOCKER_PLATFORM`。

### 3.7 部署脚本流程
`scripts/deploy.sh up` 依次执行：`check_prereqs` → `ensure_env` → `ensure_data_dir` → `start_stack`（compose build + up）→ `wait_healthy`（postgres/rustfs/api/web）→ `compose run seed` → `show_status` → `verify_stack`（curl 打 `/api/health` 与首页）。支持 `--no-build`、`--rebuild`、`--env-file` 参数。

## 4. 约定与约束

- **pnpm 版本锁定**：根 `package.json` 的 `packageManager` 与所有 Dockerfile 的 `PNPM_VERSION` 必须保持一致（当前均为 `12.10.1`）。
- **原生构建白名单**：`pnpm-workspace.yaml` 的 `allowBuilds` 是硬性约束——未列入的包（如 sharp、prisma、@node-rs/argon2）在 `manifests` 阶段会因缺少 `pnpm-workspace.yaml` 而静默跳过构建脚本，导致运行时报错，因此新增原生依赖时必须同步更新该列表。
- **锁文件冻结**：所有 `pnpm install` 均带 `--frozen-lockfile`，禁止增量变更依赖。
- **构建期常量不可变**：`NEXT_PUBLIC_*`、`API_INTERNAL_URL`、`VITE_SITE_URL` 必须在 `docker build` 的 `--build-arg` 中传入，运行时修改无效。
- **必填环境变量校验**：compose 中使用 `${VAR:?}` 语法，缺失时直接报错退出，绝不回退默认值（如 `S3_ACCESS_KEY`、`ADMIN_USERNAME`、`SHARE_SECRET`）。
- **端口绑定**：postgres、rustfs、api 默认只绑定 `127.0.0.1`，不对外暴露；web 暴露 3000，admin 默认 `127.0.0.1:5173:80`，由宿主反向代理按需转发。
- **健康检查**：api 用 node fetch 打 `/api/health`（只看 `status==='ok'`，忽略 `storage=down`）；web 检查首页返回 200；admin 用 wget 检查根路径；postgres 用 `pg_isready`；rustfs 用 curl 查 `/health`。
- **数据目录权限**：`scripts/prepare-data-dir.sh` 负责创建目录并修正属主，compose 注释明确要求首次启动前执行。
- **Compose profile 控制**：`COMPOSE_PROFILES=app` 才启动 api/web/seed；仅起中间件时留空。`scripts/deploy.sh` 会在 `.env` 缺失时补上 `COMPOSE_PROFILES=app`。
- **镜像命名空间**：`IMAGE_NAMESPACE` 默认 `mosaic`，开发场景可改为 `maple`，确保开发与生产镜像名不冲突。
- **安全默认值**：`COOKIE_SECURE` 对 http 域名自动置 `false`；`TRUST_PROXY` 默认关闭，防止限流键被伪造 XFF 劫持；`NODE_OPTIONS=--enable-source-maps` 仅在 API 镜像开启。
- **备份策略**：`scripts/deploy.sh backup` 调用 `pg_dump` 导出 gz 文件，并将 `rustfs/data` 打包为 tar.gz，输出到 `$DATA_DIR/backups`。
