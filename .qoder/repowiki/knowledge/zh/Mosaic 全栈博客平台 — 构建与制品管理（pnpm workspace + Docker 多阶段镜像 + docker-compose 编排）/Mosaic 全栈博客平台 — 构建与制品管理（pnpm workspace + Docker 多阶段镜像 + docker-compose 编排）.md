---
kind: build_system
name: Mosaic 全栈博客平台 — 构建与制品管理（pnpm workspace + Docker 多阶段镜像 + docker-compose 编排）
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
    - scripts/deploy-production.sh
---

## 1. 使用的系统与工具

- **包管理与工作区**：根 `package.json` 声明 `packageManager: "pnpm@12.10.1"`，配合 `pnpm-workspace.yaml` 把 `apps/*` 与 `packages/*` 纳入同一 workspace。Node 版本由 `.nvmrc` 与 `engines.node >=22.12` 双重约束。
- **应用构建器**：
  - API：NestJS CLI（`nest build`），输出到 `apps/api/dist`。
  - Web：Next.js（`next build`，`output: 'standalone'`），产物为 `.next/standalone`。
  - Admin：Vite（`vite build`），输出到 `apps/admin/dist`。
  - Shared：纯 TypeScript 库，`tsc -p tsconfig.json` 编译到 `dist`，通过 `exports` 暴露类型与 ESM 入口。
- **容器化**：每个可运行服务独立 `Dockerfile`（`apps/{api,web,admin}/Dockerfile`），统一基于 `node:22-bookworm-slim` + corepack 锁定 pnpm 12.10.1；Admin 运行时使用 `nginx:1.29-alpine` 静态托管并反代 `/api`。
- **编排**：`docker-compose.yml` 编排 PostgreSQL 16（含 pgvector、zhparser）、RustFS（S3 兼容对象存储）、api、web、admin、seed、db-init 等服务，按 `COMPOSE_PROFILES=app` 启用应用栈。
- **部署脚本**：`scripts/deploy.sh` 是单入口一键部署（up/down/restart/status/logs/verify/backup），内部封装 `ensure_env` / `ensure_data_dir` / `build_images` / `start_stack` / `wait_healthy` / `verify_stack` / `backup_data`。
- **验证**：`scripts/verify-api.sh` 是端到端冒烟脚本（HTTP + curl + python3），覆盖登录限流、CSRF、分享链接、可见性过滤、分页上限、413 等断言，并通过 `trap` 清理 `verify-*` 前缀的测试数据。

## 2. 关键文件

| 文件 | 作用 |
|---|---|
| `package.json` | 根脚本入口：`dev`、`build`、`typecheck`、`db:*`、`infra:*`、`stack:*`、`deploy*` |
| `pnpm-workspace.yaml` | workspace 定义 + `allowBuilds` 放行原生二进制（sharp、prisma、argon2、esbuild）+ `minimumReleaseAgeExclude` |
| `docker-compose.yml` | 基础设施与服务编排，含 healthcheck、depends_on、profile、platform |
| `apps/api/Dockerfile` | API 多阶段镜像：base → manifests → deps → build → prod-deps → runtime（uid 1001，启动先 `prisma migrate deploy`） |
| `apps/web/Dockerfile` | Web 多阶段镜像：产出 Next standalone，runtime 仅拷贝 `.next/standalone` + `.next/static` + `public` |
| `apps/admin/Dockerfile` | Admin 多阶段镜像：build 用 Node，runtime 用 nginx:alpine 静态托管 |
| `docker/postgres/Dockerfile` | 自建 PG 镜像（pg16 + pgvector + zhparser/SCWS） |
| `scripts/deploy.sh` | 一键部署主脚本（~586 行） |
| `scripts/prepare-data-dir.sh` | 创建 bind mount 目录并修正属主/权限（PG uid 999，RustFS 0777） |
| `scripts/use-env.sh` | 切换宿主机 `.env`（develop ↔ production，自动备份 .env.bak） |
| `scripts/verify-api.sh` | API 端到端验证脚本 |
| `scripts/deploy-production.sh` | 生产环境快捷入口（`--env-file .env.production`） |
| `apps/api/prisma/schema.prisma` | 数据库 schema（migrations 在 `prisma/migrations/`） |

## 3. 架构与约定

### 3.1 构建顺序与依赖链

根 `build` 脚本严格按依赖顺序执行：`shared build → api build → web build → admin build`。各 Dockerfile 内同样遵循该顺序（例如 API 的 `build` 阶段先 `prisma generate`，再 `pnpm --filter @maple/shared build`，最后 `pnpm --filter @maple/api build`），并在 `RUN` 末尾用 `test -f` 断言产物存在。

### 3.2 多阶段镜像模式

三个应用的 Dockerfile 采用一致的 stages 命名：
- `base`：安装 openssl、corepack + 固定 pnpm 版本，设置 `PNPM_HOME=/pnpm`、`CI=1`、`COREPACK_NPM_REGISTRY`、`npm_config_store_dir=/pnpm/store`。
- `manifests`：只拷 `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`、`tsconfig.base.json` 及各子包清单，让依赖层与源码层解耦。
- `deps`：`pnpm install --frozen-lockfile --store-dir=/pnpm/store --filter "@maple/<app>..." --filter "maple"`。
- `build`：编译 shared → app，缓存 pnpm store 与 next cache。
- `prod-deps`（API 独有）：用 `pnpm add --save-prod --lockfile-only prisma@<version>` 把 Prisma CLI 提升为生产依赖，再 `pnpm install --prod`。
- `runtime`：非 root 用户（`useradd maple --uid 1001`），最小依赖树 + dist。

### 3.3 环境变量注入策略

- **构建期常量**：`NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL`（Web）、`VITE_SITE_URL`（Admin）通过 `ARG` 传入 `next build` / `vite build`，烘焙进客户端产物；compose 中通过 `build.args` 注入。
- **运行期变量**：`DATABASE_URL`、`S3_*`、`ADMIN_USERNAME/PASSWORD`、`SHARE_SECRET`、`COOKIE_SECURE` 等在 compose 的 `environment` 中注入，缺失时用 `${VAR:?}` 强制报错。
- **`.env` 生成**：`deploy.sh` 的 `ensure_env` 在 `.env` 不存在时从 `.env.example` 复制，然后对 `POSTGRES_PASSWORD`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY` 用 `openssl rand -hex` 随机填充，其余键保留默认值；`DOCKER_PLATFORM` 根据 `uname -m` 自动纠正为 `linux/arm64` 或 `linux/amd64`。

### 3.4 数据持久化

所有持久化数据（PostgreSQL data、RustFS data/logs）通过 bind mount 落到宿主机 `$DATA_DIR`（默认 `~/mosaic/data`），而非命名卷。`prepare-data-dir.sh` 负责创建目录并把 PG 目录 chown 给 uid 999、chmod 0700，RustFS 目录 chmod 0777；已存在数据时只修权限不动数据。`docker-compose.yml` 注释明确说明不用命名卷的原因：数据在宿主机上直接可见、能整体拷走备份，`docker compose down / down -v` 都不会误删。

### 3.5 健康检查与启动顺序

- `postgres`：`pg_isready`。
- `rustfs`：`curl -fsS http://127.0.0.1:9000/health`。
- `api`：`node -e "fetch('http://127.0.0.1:3001/api/health')"`，只看 `status === 'ok'`，`storage=down` 不触发重启。
- `web`：`fetch('http://127.0.0.1:3000/')`，只认 200。
- `admin`：`wget -q -O /dev/null http://127.0.0.1/`。
- 依赖顺序：`postgres` → `db-init`（一次性跑 `00-extensions.sql`）→ `rustfs` → `api` → `web` / `admin`；`seed` 复用 api 的 `build` target，随 `up` 幂等执行一次。

### 3.6 平台与网络

- 全部服务的 `platform` 由 `DOCKER_PLATFORM` 决定，默认 `linux/arm64`（Apple Silicon 开发机）；x86_64 服务器需在 `.env` 设为 `linux/amd64`，避免 QEMU 模拟。
- 所有端口默认只绑定 `127.0.0.1`（postgres 5432、rustfs 9000/9001、api 3001、admin 5173），对外由宿主 Caddy/Nginx 转发。

### 3.7 安全与凭据

- RustFS 凭据强制复用 `.env` 的 `S3_ACCESS_KEY` / `S3_SECRET_KEY`，`${VAR:?}` 在缺失时直接让 compose 报错，绝不回退到 rustfsadmin 默认值。
- API 默认 `TRUST_PROXY` 为空（不信任代理），仅当前面有会「覆盖」XFF 的反向代理时才开启。
- Cookie 的 `Secure` 标记留空跟随 `NODE_ENV=production`；站点走 http 域名时必须显式设 `COOKIE_SECURE=false`，否则浏览器丢弃 Secure Cookie。
- `deploy.sh` 生成的 `.env` 权限为 `600`。

## 4. 约定与约束

- **pnpm 版本锁定**：根 `package.json` 的 `packageManager` 与三个 Dockerfile 的 `PNPM_VERSION` 必须保持一致（当前均为 12.10.1）。
- **原生构建白名单**：`pnpm-workspace.yaml` 的 `allowBuilds` 显式放行 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp`；缺少它会导致 pnpm 忽略构建脚本，运行期才报错。
- **构建上下文**：所有 Dockerfile 的构建上下文都是仓库根目录（monorepo），因此 COPY 路径形如 `COPY apps/api ./apps/api`。
- **Prisma 迁移时机**：API 镜像的 `CMD` 先执行 `prisma migrate deploy`，失败则容器以非 0 退出（`set -e`），绝不带病启动；`seed` 必须在 `api` 健康之后运行，因为迁移在 entrypoint 里跑。
- **Next standalone 产物**：Web 镜像必须手动拷贝 `.next/static` 与 `public`（standalone 不会自动包含），且 `next.config.ts` 的 `rewrites.destination` 在构建期固化，`API_INTERNAL_URL` 必须作为 ARG 传入。
- **Admin 反代目标**：`apps/admin/nginx.conf` 把 `/api` 反代到 `http://api:3001`，依赖 compose 网络中的服务名解析。
- **数据目录不可变语义**：`prepare-data-dir.sh` 检测到已有数据（`PG_VERSION` 存在）时只修权限不动数据；`deploy.sh` 的 `ensure_env` 绝不清空已有 `.env` 值。
- **验证脚本自愈**：`verify-api.sh` 的所有测试数据带 `verify-<ts>` 前缀，通过 `trap on_exit EXIT` 与 `on_exit` 函数在异常退出时也清理，保证连续重跑干净。
- **Compose profile 控制**：`api`、`web`、`seed`、`admin` 均声明 `profiles: ["app"]`，未传 `COMPOSE_PROFILES=app` 时只起中间件（postgres、db-init、rustfs）。
- **镜像命名空间**：`IMAGE_NAMESPACE` 默认 `mosaic`，开发形态下可通过 `COMPOSE_PROJECT_NAME` 改为 `maple`，使镜像名区分 `mosaic/*` 与 `maple/*`。
- **构建缓存共享**：三个 Dockerfile 都使用 `--mount=type=cache,id=maple-pnpm-store,target=/pnpm/store`，让不同阶段的 pnpm store 复用同一份缓存。
- **Node 版本**：`engines.node >=22.12`，Dockerfile base 使用 `node:22-bookworm-slim`，两者需保持对齐。
- **TypeScript 版本**：根与子包统一使用 `typescript@6.0.3`，`typecheck` 脚本通过 `pnpm -r typecheck` 递归执行。
- **数据库扩展初始化**：`docker/postgres/init/00-extensions.sql` 被挂载到 `/docker-entrypoint-initdb.d`，并由独立的 `db-init` 服务在已有卷上再次幂等执行。
- **备份**：`deploy.sh backup` 调用 `pg_dump` 导出 gzip 到 `$DATA_DIR/backups/db-*.sql.gz`，并用 tar 打包 `rustfs/data` 到 `rustfs-*.tar.gz`。
