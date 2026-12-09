---
kind: build_system
name: pnpm workspace + Docker Compose 多应用 Monorepo 构建与部署体系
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
    - scripts/deploy.sh
    - scripts/prepare-data-dir.sh
    - scripts/use-env.sh
    - scripts/verify-api.sh
    - scripts/deploy-production.sh
    - apps/api/package.json
    - apps/web/package.json
    - apps/admin/package.json
    - packages/shared/package.json
    - docker/postgres/Dockerfile
---

## 1. 构建系统总览

本项目是一个基于 **pnpm workspace** 的三端 Monorepo，通过 `pnpm-workspace.yaml` 声明 `apps/*` 与 `packages/*` 两个包目录。根 `package.json` 中的脚本是唯一的编排入口，所有构建、类型检查、数据库迁移、环境切换、基础设施启动与部署都经由它转发到各子包或 shell 脚本。

- 包管理器：`pnpm@12.10.1`（由根 `packageManager` 字段锁定，Dockerfile 中通过 `corepack prepare "pnpm@${PNPM_VERSION}" --activate` 在镜像内对齐）
- Node 版本：`>=22.12`（`engines.node`），基础镜像统一为 `node:22-bookworm-slim`
- TypeScript：`6.0.3`，共享 `tsconfig.base.json`
- 依赖安装策略：`pnpm install --frozen-lockfile`，配合 `pnpm-workspace.yaml` 的 `allowBuilds` 白名单放行原生二进制（`@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp`）

## 2. 关键文件与职责

| 文件 | 职责 |
| --- | --- |
| `package.json` | 根脚本编排：`dev`（并行启动 web/api/admin）、`build`（按 shared→api→web→admin 顺序）、`typecheck`、`db:*`、`env:*`、`infra:*`、`stack:*`、`deploy*`、`verify:api` |
| `pnpm-workspace.yaml` | 声明 workspace 包；`allowBuilds` 白名单控制原生包构建脚本；`minimumReleaseAgeExclude` 豁免供应链冷却期 |
| `docker-compose.yml` | 编排 postgres、db-init、rustfs、api、seed、web、admin 七个服务，含健康检查、端口绑定、profile 开关、平台变量 |
| `apps/api/Dockerfile` | NestJS API 多阶段镜像：base → manifests → deps → build → prod-deps → runtime（uid 1001，先 `migrate deploy` 再 `exec node dist/main.js`） |
| `apps/web/Dockerfile` | Next.js standalone 多阶段镜像：base → manifests → deps → build → runtime（拷贝 `.next/standalone` + `.next/static` + `public`） |
| `apps/admin/Dockerfile` | Vue + Vite 静态产物 + nginx:alpine 反代 `/api` 到 `api:3001` |
| `scripts/deploy.sh` | 一键部署主脚本：生成/补全 `.env`、准备数据目录、构建镜像、`compose up`、等待 healthy、seed、冒烟验证、备份 |
| `scripts/prepare-data-dir.sh` | 创建并授权 bind mount 目录（postgres uid 999 / RustFS 0777），兼容 bash 3.2 |
| `scripts/use-env.sh` | 切换宿主机侧 `.env`（`.env.develop` / `.env.production` → `.env`），冲突时自动备份为 `.env.bak` |
| `scripts/verify-api.sh` | 端到端冒烟脚本：CSRF、限流、管理员/站点会话隔离、可见性过滤、分享链接生命周期、图片链路、413 体积上限等断言 |
| `scripts/deploy-production.sh` | 生产部署入口，仅调用 `scripts/deploy.sh up --env-file .env.production` |
| `docker/postgres/Dockerfile` | 自建 PostgreSQL 16 + pgvector + zhparser/SCWS 扩展镜像 |
| `apps/api/prisma/schema.prisma` | 数据库 schema，迁移位于 `apps/api/prisma/migrations/` |

## 3. 架构与约定

### 3.1 构建顺序（硬约束）

`build` 脚本强制顺序：`@maple/shared` → `@maple/api` → `@maple/web` → `@maple/admin`。API 的 Dockerfile 同样要求 `prisma generate` 必须在 `tsc` 之前、`@maple/shared` 必须在 `@maple/api` 之前，因为 `dist/generated/prisma/client.js` 与 `packages/shared/dist/index.js` 会被后续步骤校验存在。

### 3.2 容器化模式

三个应用的 Dockerfile 遵循同一模板：
- `base`：Node 22 + corepack 固定 pnpm 版本 + `CI=1` + npm registry 环境变量
- `manifests`：只拷 `package.json` / `pnpm-lock.yaml` / `pnpm-workspace.yaml` / `tsconfig.base.json` 及全部子包清单，使依赖层与源码层解耦
- `deps`：`--filter "@maple/<app>..." --filter "maple"` 只装目标应用及其 workspace 依赖，缓存到 `/pnpm/store`
- `build`：编译 shared → 目标应用
- `runtime`：非 root（uid/gid 1001），最小运行面

Web 使用 Next.js `output: 'standalone'`，运行时只需 `.next/standalone` + `.next/static` + `public`，不再需要 `node_modules`。

### 3.3 环境变量注入点

- **构建期烘焙**：`NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL`（Next rewrites destination 固化进 `routes-manifest.json`）、`VITE_SITE_URL`（Vite 客户端常量）——这些必须作为 `--build-arg` 传入，运行期修改无效。
- **运行期配置**：`DATABASE_URL`、`S3_*`、`ADMIN_USERNAME/PASSWORD`、`SHARE_SECRET`、`COOKIE_SECURE`、`TRUST_PROXY`、`THROTTLE_GLOBAL_LIMIT` 等通过 compose `environment` 注入。
- `.env` 缺失键会由 `scripts/deploy.sh` 的 `ensure_env()` 自动生成随机值（`POSTGRES_PASSWORD`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY` 用 `openssl rand -hex`），已存在的键一律不覆盖。

### 3.4 数据持久化

所有持久化数据（PostgreSQL、RustFS 数据与日志）通过 bind mount 落到宿主机 `$DATA_DIR`（默认 `~/mosaic/data`），不使用命名卷。`scripts/prepare-data-dir.sh` 负责建目录、设置属主（postgres 目录 uid 999、权限 0700；RustFS 目录 0777）。`docker-compose.yml` 注释明确说明：`docker compose down / down -v` 不会误删数据。

### 3.5 服务启动顺序

Compose 通过 `depends_on` + `condition` 保证：`postgres` (healthy) → `db-init` (completed) → `rustfs` (healthy) → `api` (healthy) → `web` (healthy)。`seed` 服务复用 api 的 `build` target（带 devDependencies），在 api 健康后执行 `prisma db seed`。

### 3.6 健康检查

- postgres：`pg_isready`
- rustfs：`curl http://127.0.0.1:9000/health`
- api：`node -e "fetch('http://127.0.0.1:'+PORT+'/api/health')"`，仅判断 `status === 'ok'`，忽略 `storage=down`（避免无限重启）
- web：`fetch('/')` 判断 HTTP 200
- admin：`wget -q -O /dev/null http://127.0.0.1/`

### 3.7 部署流程

`scripts/deploy.sh` 支持 `up` / `down` / `restart` / `status` / `logs [service]` / `verify` / `backup` 子命令，以及 `--no-build`、`--rebuild`、`--env-file` 参数。完整 `up` 流程：前置检查 → `ensure_env` → `ensure_data_dir` → `build_images` → `compose up -d` → 逐个 `wait_healthy` → `compose run --rm seed` → `show_status` → `verify_stack`。

`scripts/verify-api.sh` 是独立的端到端验收脚本，通过 `pnpm verify:api` 触发。它手工处理 Secure Cookie（`curl` 不走 https 时不保存 Cookie，需从响应头解析 `maple_admin_session` / `maple_csrf` / `maple_share_*` 回传）、CSRF Token、限流 429 自动重试（读 `Retry-All` 头）、以及以 `verify-<ts>` 前缀创建的全部资源并在退出时清理。

### 3.8 平台与镜像命名

- `COMPOSE_PROJECT_NAME`（默认 `mosaic`）决定容器/网络名前缀
- `IMAGE_NAMESPACE`（默认 `mosaic`）决定镜像命名空间
- `DOCKER_PLATFORM`（默认 `linux/arm64`）决定 `platform`，x86_64 服务器由 `deploy.sh` 自动纠正为 `linux/amd64`
- 开发形态项目名 `maple`，生产形态 `mosaic`，通过不同 `--env-file` 区分

## 4. 约定与约束

- **pnpm 严格模式**：`pnpm install --frozen-lockfile` 在所有 Dockerfile 与 CI 路径中使用；`pnpm-workspace.yaml` 的 `allowBuilds` 是原生包构建脚本的唯一放行通道，缺少该配置会导致 `pnpm` 忽略构建脚本。
- **Node 版本锁定**：根 `engines.node = ">=22.12"`，Dockerfile base 镜像固定 `node:22-bookworm-slim`，两者必须保持一致。
- **pnpm 版本锁定**：`packageManager: "pnpm@12.10.1"`，Dockerfile 通过 `corepack prepare "pnpm@${PNPM_VERSION}" --activate` 对齐。
- **构建期常量不可变**：`NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL`、`VITE_SITE_URL` 必须在 `docker build --build-arg` 时传入，运行期同名变量对已烘焙产物无效。
- **API 启动即迁移**：API 容器的 CMD 先执行 `prisma migrate deploy`，失败则非零退出，绝不带病启动；`set -e` 保证迁移失败立即终止。
- **非 root 运行**：所有应用镜像均创建 uid/gid 1001 的 `maple` 用户，`HOME=/home/maple`（Prisma CLI 需要可写临时目录）。
- **数据目录归属**：postgres 目录必须属主 uid 999 且权限 0700（initdb 拒绝 group/world 可访问的数据目录）；RustFS 目录给 0777 兜底。
- **安全默认值**：`.env` 中必填项为空时由 `deploy.sh` 生成随机值；`COOKIE_SECURE` 在 `http://` 域名下自动设为 `false`；`TRUST_PROXY` 默认关闭，仅在前面有覆盖 XFF 的反向代理时才开启。
- **端口只绑回环**：postgres (`127.0.0.1:5432`)、rustfs (`127.0.0.1:9000/:9001`)、api (`127.0.0.1:3001`) 默认只暴露给宿主机，对外由宿主 Caddy/Nginx 反代。
- **Profile 开关**：`api`、`web`、`seed`、`admin` 均声明 `profiles: ["app"]`，未传 `COMPOSE_PROFILES=app` 时只起中间件（postgres/db-init/rustfs）。
- **脚本兼容性**：`deploy.sh`、`prepare-data-dir.sh`、`use-env.sh`、`verify-api.sh` 均显式兼容 macOS 自带 bash 3.2，不使用 `mapfile` / `${var^^}` / 关联数组。
- **无 CI 流水线文件**：仓库未发现 GitHub Actions / GitLab CI 等配置文件，持续集成依赖外部（如 `scripts/verify-api.sh` 被设计为可在 CI 中直接运行）。
- **无 Makefile**：构建与部署完全由 `package.json` scripts 与 `scripts/*.sh` 承担，未见 Makefile 或类似工具。