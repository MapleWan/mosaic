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
    - scripts/reset-prod.sh
    - scripts/prepare-data-dir.sh
    - scripts/use-env.sh
    - scripts/verify-api.sh
    - scripts/deploy-production.sh
    - apps/api/nest-cli.json
    - apps/api/tsconfig.build.json
    - apps/web/next.config.ts
    - apps/admin/vite.config.ts
---

## 1. 构建系统总览

Mosaic 是一个基于 **pnpm workspace** 的 Monorepo，顶层 `package.json` 通过 `scripts` 编排三个应用（`@maple/web`、`@maple/api`、`@maple/admin`）和一个共享包 `@maple/shared` 的构建、类型检查与数据库迁移。容器化由 `docker-compose.yml` 统一编排，每个服务各自维护独立的 `Dockerfile`。

- 包管理器：`pnpm@12.10.1`（由根 `packageManager` 字段锁定），工作区定义在 `pnpm-workspace.yaml`（`apps/*` + `packages/*`）。
- Node 运行时：`node:22-bookworm-slim`，所有镜像通过 `corepack prepare pnpm@12.10.1 --activate` 固定版本。
- TypeScript：`typescript@6.0.3`，根级 `tsconfig.base.json` 被各子项目 `extends`。
- 原生依赖白名单：`pnpm-workspace.yaml` 的 `allowBuilds` 显式放行 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp`，其余包默认阻断 build script。

## 2. 关键文件

| 文件 | 职责 |
|---|---|
| `package.json` | 顶层脚本入口：`dev`、`build`、`typecheck`、`db:migrate`、`db:deploy`、`db:seed`、`infra:*`、`stack:*`、`deploy*` |
| `pnpm-workspace.yaml` | 工作区 + `allowBuilds` + `minimumReleaseAgeExclude` |
| `docker-compose.yml` | 编排 postgres / db-init / rustfs / api / seed / web / admin 七个服务 |
| `apps/api/Dockerfile` | NestJS 多阶段镜像（base → manifests → deps → build → prod-deps → runtime） |
| `apps/web/Dockerfile` | Next.js standalone 多阶段镜像 |
| `apps/admin/Dockerfile` | Vue + Vite 静态产物 + nginx 反代 `/api` |
| `docker/postgres/Dockerfile` | 自定义 PostgreSQL：pgvector + zhparser + SCWS |
| `scripts/deploy.sh` | 一键部署主脚本（env 生成、数据目录、构建、启动、健康等待、冒烟验证、备份） |
| `scripts/reset-prod.sh` | 生产环境破坏性重建（删容器→清数据→重建→启动） |
| `scripts/prepare-data-dir.sh` | 创建 bind mount 目录并修正属主/权限 |
| `scripts/use-env.sh` | 切换 `.env.develop` ↔ `.env.production` → `.env` |
| `scripts/verify-api.sh` | API 端到端冒烟测试（CSRF / 限流 / 分享 / 搜索 / 图片链路） |
| `scripts/deploy-production.sh` | 生产部署包装（调用 `deploy.sh up --env-file .env.production`） |
| `apps/api/nest-cli.json` | Nest CLI 配置（`sourceRoot: src`，`deleteOutDir: true`） |
| `apps/api/tsconfig.build.json` | 构建时排除 `*.spec.ts` / `*.test.ts` |
| `apps/web/next.config.ts` | `output: 'standalone'` + `rewrites` 固化 `API_INTERNAL_URL` |
| `apps/admin/vite.config.ts` | 开发代理 `/api` → `API_INTERNAL_URL`，`changeOrigin: false` |

## 3. 架构与约定

### 3.1 构建顺序

根 `build` 脚本按依赖顺序串行执行：
```
pnpm --filter @maple/shared build && \
pnpm --filter @maple/api build && \
pnpm --filter @maple/web build && \
pnpm --filter @maple/admin build
```
`@maple/shared` 必须先于其他三个应用构建，因为 `api`、`web`、`admin` 都通过 `workspace:*` 引用其 `dist/index.js`。

### 3.2 容器镜像分层策略

三个应用的 Dockerfile 遵循同一模式：**manifests → deps → build → runtime**（API 额外有 `prod-deps` 阶段）。

- `manifests` 阶段只拷贝 `package.json` / `pnpm-lock.yaml` / `pnpm-workspace.yaml` / `tsconfig.base.json` 以及各子项目的 `package.json`，使依赖层与源码层解耦，改代码不重装依赖。
- `deps` 阶段用 `--filter "@maple/<app>..." --filter "maple"` 仅安装当前应用及其 workspace 依赖 + 根工具链（typescript / @types/node），避免把 next/react 或 nestjs 拉进另一个应用的镜像。
- `build` 阶段先 `pnpm --filter @maple/shared build`，再构建目标应用；API 镜像中 `prisma generate` 必须在 `tsc` 之前，否则 `src/generated/prisma` 不会被编译进 `dist`。
- `runtime` 阶段非 root（uid/gid 1001），`WORKDIR` 指向应用目录（`/app/apps/api`、`/app/apps/web`）。

### 3.3 环境变量烘焙时机

- `NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL`：在 `next build` 时写入客户端产物与 `routes-manifest.json`，运行期修改无效。`docker-compose.yml` 通过 `build.args` 传入，运行期同名变量用于 RSC 直连（`lib/api/server.ts`）。
- `VITE_SITE_URL`：在 `vite build` 时烘焙进管理后台客户端产物。
- `NPM_REGISTRY`：作为 `build-arg` 传给 `COREPACK_NPM_REGISTRY` / `npm_config_registry`，影响 corepack 下载 pnpm、`pnpm install` 拉包以及 sharp / argon2 预编译二进制。

### 3.4 数据库与初始化流程

- `docker-compose.yml` 中服务依赖顺序：`postgres` (healthy) → `db-init` (completed) → `rustfs` (healthy) → `api` (healthy) → `web` (healthy)。
- `db-init` 服务以 `image: ${IMAGE_NAMESPACE}/postgres:pg16-zhparser-pgvector` 运行 `psql -f /init/00-extensions.sql`，幂等安装 pgvector / zhparser / SCWS 扩展。
- API 镜像 `CMD` 启动时先执行 `prisma migrate deploy`，失败则容器以非 0 退出，绝不带病启动。
- `seed` 服务复用 API 的 `build` target（含 devDependencies），随 `up` 自动执行一次 `prisma db seed`，并在 `deploy.sh` 中再次幂等补跑。

### 3.5 数据持久化

所有持久化数据（PostgreSQL data、RustFS data/logs）都 **bind mount 到宿主机 `$DATA_DIR`**（默认 `~/mosaic/data`），而非命名卷。理由：数据在宿主机可见、可整体拷走备份，`docker compose down / down -v` 不会误删。首次启动前需执行 `bash scripts/prepare-data-dir.sh` 建目录并修好属主（postgres 目录 uid 999、权限 0700；RustFS 目录 0777）。

### 3.6 平台与架构

- `COMPOSE_PROJECT_NAME` 控制容器/网络名前缀（默认 `mosaic`）。
- `IMAGE_NAMESPACE` 控制自建镜像命名空间（默认 `mosaic`）。
- `DOCKER_PLATFORM` 决定全部服务的 `platform`（默认 `linux/arm64`，x86_64 服务器需在 `.env` 设为 `linux/amd64`，注释明确禁止靠 QEMU 模拟 arm64）。
- `COMPOSE_PROFILES=app` 才启用 `api` / `web` / `seed` 服务；留空只起中间件。

### 3.7 部署脚本约定

`scripts/deploy.sh` 是统一的运维入口，支持 `up` / `down` / `restart` / `status` / `logs` / `verify` / `backup` 子命令，以及 `--no-build`、`--rebuild`、`--env-file <path>` 参数。

- `.env` 不存在时从 `.env.example` 复制，缺失的必填项（`POSTGRES_PASSWORD`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`、`LLM_CONFIG_SECRET`）用 `openssl rand` 随机生成，已存在的值一律不动。
- 自动补齐 `POSTGRES_USER` / `POSTGRES_DB` / `ADMIN_USERNAME` / `S3_REGION` / `S3_BUCKET` / `DATABASE_URL` / `NEXT_PUBLIC_SITE_URL` / `COOKIE_SECURE` / `DOCKER_PLATFORM`。
- `ensure_env` 会检测 `NEXT_PUBLIC_SITE_URL` 为 `http://` 且非 localhost 时自动设置 `COOKIE_SECURE=false`。
- `wait_healthy` 通过 `docker inspect` 轮询 `State.Health.Status`，超时打印诊断命令。
- `verify_stack` 用 curl 探测 `/api/health` 与首页返回 200。
- `backup_data` 用 `pg_dump` + gzip 导出数据库，并用 tar 打包 RustFS 数据。

`scripts/reset-prod.sh` 要求 `sudo`，对 `DATA_DIR` 做路径护栏（拒绝 `/`、`$HOME`、`/opt`、`/srv`、`/var`、`/usr` 及层级过浅的路径），然后 `compose down --remove-orphans` → 清空数据目录 → 重建目录 → `compose up -d --build` → 健康等待 → seed 补跑。

`scripts/prepare-data-dir.sh` 解析优先级：位置参数 > `DATA_DIR` 环境变量 > `.env` 的 `DATA_DIR` > `~/mosaic/data`，并处理 `~` / `~/` 展开。

`scripts/use-env.sh` 将 `.env.develop` 或 `.env.production` 复制到 `.env`，内容不同时先备份为 `.env.bak`，并以 `chmod 600` 保护。

### 3.8 端到端验证

`scripts/verify-api.sh` 是完整的 API 冒烟测试，覆盖：
- CSRF token 获取与回传（Cookie + `X-CSRF-Token` + `Origin`）
- 登录限流（5 次 401 → 第 6 次 429，使用一次性假用户名 `verify-nope-<ts>`）
- 管理员登录 + 邀请注册站点用户
- 匿名可见性过滤（公开/私密空间、草稿、sitemap）
- 分页上限与 413（13MB 请求体）
- 分享链接全生命周期（创建 / 错密 / 解锁 / 图片重写 / 撤销）
- 图片可读性与 Cache-Control
- 自愈：所有资源带 `verify-<ts>` 前缀，`trap on_exit` 清理残留

## 4. 约束与规则

- **Node 版本**：根 `package.json` 的 `engines.node = ">=22.12"`，所有 Dockerfile 基于 `node:22-bookworm-slim`。
- **pnpm 版本**：`packageManager: "pnpm@12.10.1"`，镜像内通过 `corepack prepare pnpm@12.10.1 --activate` 固定。
- **原生依赖必须白名单**：`pnpm-workspace.yaml` 的 `allowBuilds` 显式列出 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp`，其余包默认阻断 build script。
- **构建期必须传入的 env**：`NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL`（Next）、`VITE_SITE_URL`（Vite）、`NPM_REGISTRY`（corepack/npm registry）。这些变量在构建期写入产物，运行期修改无效。
- **数据库连接串**：`.env` 中的 `DATABASE_URL` 指向 `localhost`（仅供宿主机 `pnpm dev`），容器内由 compose 重拼为 `postgresql://...@postgres:5432/...`。
- **RustFS 凭据强制校验**：`RUSTFS_ACCESS_KEY` / `RUSTFS_SECRET_KEY` 使用 `${VAR:?}` 语法，缺失时 compose 直接报错，绝不回退到默认值。
- **端口绑定**：postgres、rustfs、api 均只绑定 `127.0.0.1`，不对外网暴露；web 绑定 `3000`，admin 默认 `127.0.0.1:5173`。
- **健康检查**：API 只看 `status === 'ok'`（忽略 `storage=down`，避免无限重启）；web 只看 HTTP 200；admin 用 wget 探测 `/`。
- **镜像标签**：默认 `IMAGE_NAMESPACE=mosaic`，开发形态（`COMPOSE_PROJECT_NAME=maple`）与生产形态（`mosaic`）分别落到不同命名空间，避免互相覆盖。
- **数据目录安全**：`reset-prod.sh` 拒绝危险目录与层级过浅的路径；`prepare-data-dir.sh` 对已有 `PG_VERSION` 的文件只修权限不动数据。
- **脚本兼容性**：`deploy.sh`、`reset-prod.sh`、`prepare-data-dir.sh` 均声明兼容 bash 3.2（macOS 自带），不使用 `mapfile` / `${var^^}` / 关联数组。
- **Compose 版本**：注释明确不使用已废弃的 `version` 字段；同时兼容 `docker compose` v2 插件与 `docker-compose` v1 二进制。
- **CI 相关**：仓库未检出 GitHub Actions / GitLab CI 等流水线配置文件，构建与部署通过本地 `pnpm` 脚本与 `scripts/deploy.sh` 驱动。
