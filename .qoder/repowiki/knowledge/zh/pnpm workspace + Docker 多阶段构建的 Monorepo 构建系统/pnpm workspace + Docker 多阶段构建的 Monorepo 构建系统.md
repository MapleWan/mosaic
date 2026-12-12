---
kind: build_system
name: pnpm workspace + Docker 多阶段构建的 Monorepo 构建系统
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
    - apps/api/package.json
    - apps/web/package.json
    - apps/admin/package.json
    - packages/shared/package.json
    - scripts/deploy.sh
    - scripts/prepare-data-dir.sh
    - scripts/use-env.sh
    - scripts/verify-api.sh
    - apps/api/prisma.config.ts
---

## 1. 使用的系统与工具

- **包管理 / Monorepo**：pnpm workspace（`pnpm-workspace.yaml`），根 `package.json` 通过 `--filter` 编排 `@maple/shared`、`@maple/api`、`@maple/web`、`@maple/admin` 四个 package。
- **Node 版本锁定**：`.nvmrc` + 根 `package.json` 的 `engines.node >=22.12` + `packageManager: pnpm@12.10.1`，Dockerfile 内用 `corepack prepare "pnpm@${PNPM_VERSION}"` 固定到同一版本。
- **编译/类型检查**：TypeScript 6.0.3；`@maple/shared` 用 `tsc -p tsconfig.json` 产出 `dist`；API 用 NestJS CLI (`nest build`)；Web 用 Next.js (`next build`, output: standalone)；Admin 用 Vite (`vite build`)。
- **容器化**：每个应用一个 `apps/*/Dockerfile`，全部采用 base → manifests → deps → build → runtime 的多阶段结构；PostgreSQL 自定义镜像在 `docker/postgres/Dockerfile`。
- **编排**：`docker-compose.yml` 定义 postgres、db-init、rustfs、api、seed、web、admin 七个服务，按 `depends_on` + healthcheck 顺序启动。
- **部署脚本**：`scripts/deploy.sh` 封装 .env 生成、数据目录准备、镜像构建、健康等待、seed、备份、verify 等流程；`scripts/prepare-data-dir.sh`、`scripts/use-env.sh`、`scripts/verify-api.sh` 为辅助脚本。
- **数据库迁移**：Prisma 7.10.1，`prisma migrate dev` / `prisma migrate deploy` / `prisma db seed`，由 API 镜像 entrypoint 在启动时执行 `migrate deploy`。

## 2. 关键文件

- 根：`package.json`、`pnpm-workspace.yaml`、`tsconfig.base.json`、`.nvmrc`、`.env.example`、`.env.develop`
- 编排：`docker-compose.yml`
- 应用 Dockerfile：`apps/api/Dockerfile`、`apps/web/Dockerfile`、`apps/admin/Dockerfile`、`docker/postgres/Dockerfile`
- 应用清单：`apps/api/package.json`、`apps/web/package.json`、`apps/admin/package.json`、`packages/shared/package.json`
- 部署脚本：`scripts/deploy.sh`、`scripts/prepare-data-dir.sh`、`scripts/use-env.sh`、`scripts/verify-api.sh`
- 其他：`apps/api/prisma.config.ts`、`apps/api/tsconfig.build.json`、`apps/web/next.config.ts`、`apps/admin/nginx.conf`、`deploy/nginx/admin.mwan.com.cn.conf`

## 3. 架构与约定

### 3.1 Workspace 依赖图
`@maple/shared` 是纯契约包（Zod schema + DTO），被 api/web/admin 三方通过 `workspace:*` 引用。构建顺序强制为 shared → 各 app，Dockerfile 中显式 `RUN pnpm --filter @maple/shared build` 后再 build 应用。

### 3.2 构建流水线（根脚本）
`pnpm build` 依次执行：`@maple/shared build` → `@maple/api build` → `@maple/web build` → `@maple/admin build`。
`pnpm typecheck` 先 build shared，再 `-r typecheck` 全量跑。
开发并行启动：`pnpm dev` = `pnpm --parallel --filter @maple/web --filter @maple/api --filter @maple/admin dev`。

### 3.3 Docker 多阶段镜像
三个应用 Dockerfile 结构一致：
- `base`：node:22-bookworm-slim + corepack 安装固定 pnpm 12.10.1，设置 `CI=1`、`COREPACK_NPM_REGISTRY`、`npm_config_store_dir=/pnpm/store`。
- `manifests`：只拷 `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`、`tsconfig.base.json` 及各子包 `package.json`，让依赖层与源码层解耦。
- `deps`：`pnpm install --frozen-lockfile --store-dir=/pnpm/store --filter "@maple/<app>..." --filter "maple"`，仅装目标 app 及其 workspace 依赖。
- `build`：先 `prisma generate`（必须在 tsc 前，因为输出到 `src/generated`），再 `shared build`，再 app build；最后用 `test -f` 断言产物存在。
- `runtime`：非 root 用户 `maple` (uid 1001)，只拷贝生产依赖树 + dist + prisma 目录；API 镜像额外把 `prisma` 提升为 prod 依赖以便运行期 `migrate deploy`。

### 3.4 构建期注入变量
- Web：`NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL` 通过 ARG 传入 `next build`（烘焙进客户端与 routes-manifest）。
- Admin：`VITE_SITE_URL` 通过 ARG 传入 `vite build`。
- 所有镜像支持 `NPM_REGISTRY` 覆盖 npm 源，用于国内服务器。

### 3.5 平台与网络
- `platform: ${DOCKER_PLATFORM:-linux/arm64}`，默认 arm64（Apple Silicon 开发机），x86_64 服务器需在 `.env` 设为 `linux/amd64`。
- 所有端口默认只绑定 `127.0.0.1`，对外由宿主机 Nginx/Caddy 反代。
- 持久化数据 bind mount 到宿主机 `$DATA_DIR`（默认 `~/mosaic/data`），不用命名卷。

### 3.6 服务启动顺序
compose 中：postgres → db-init（幂等执行 `00-extensions.sql`）→ rustfs → api（entrypoint 先 `prisma migrate deploy`）→ web / admin（依赖 api 健康）。seed 服务复用 api 的 `build` target 单独运行 `prisma db seed`。

### 3.7 部署脚本流程
`scripts/deploy.sh up`：检查 docker/compose → 生成/补全 `.env`（随机密钥、自动纠正 `DOCKER_PLATFORM`、`COOKIE_SECURE`）→ `prepare-data-dir.sh` 建目录并修权限 → `docker compose build` → `up -d` → 轮询 healthcheck 等待 → 执行 seed → 冒烟验证 `/api/health` 与首页。

### 3.8 端到端验证
`scripts/verify-api.sh` 是一个自包含的 bash 冒烟测试：读取 `.env` 中的 `ADMIN_USERNAME`/`ADMIN_PASSWORD`，手工处理 CSRF Cookie、限流 429 重试、资源前缀 `verify-<ts>` 隔离与退出清理，断言登录、邀请注册、可见性过滤、搜索高亮、分享链接生命周期、图片缓存头、分页上限、413 等场景。

## 4. 约定与约束

- **pnpm 工作区必须包含 `pnpm-workspace.yaml`**：`apps/api/Dockerfile` 注释说明 `allowBuilds` 决定 sharp/@node-rs/argon2/prisma 的原生安装脚本能否执行，缺了会静默失败。
- **`pnpm install` 使用 `--frozen-lockfile`**：所有 Dockerfile 的 deps 阶段都带该标志，锁文件变更即失败。
- **构建顺序不可颠倒**：`prisma generate` 必须在 `tsc` 之前；`@maple/shared build` 必须在应用 build 之前（应用通过 `exports` 读 `dist/index.js`）。
- **Prisma CLI 需在生产镜像可用**：`apps/api/Dockerfile` 通过 `pnpm add --save-prod --lockfile-only` 把 prisma 提升为 prod 依赖，否则 `--prod` 安装会跳过它。
- **工作目录必须是 `apps/api`**：`prisma.config.ts` 用相对路径定位 `schema.prisma` 与 `migrations`，且 `node dist/main.js` 从该目录解析 `@maple/shared`。
- **容器以非 root 运行**：所有 runtime 阶段创建 uid/gid 1001 的 `maple` 用户，HOME 可写（Prisma CLI 需要临时目录）。
- **数据库连接串区分环境**：`.env` 里的 `DATABASE_URL` 指向 `localhost` 仅供宿主机 `pnpm dev`；容器内 compose 自行拼装 `postgresql://...@postgres:5432/...`。
- **RustFS 凭据强制校验**：`RUSTFS_ACCESS_KEY`/`RUSTFS_SECRET_KEY` 使用 `${VAR:?}` 语法，缺失时 compose 直接报错，不回退默认值。
- **数据目录权限**：`prepare-data-dir.sh` 将 postgres 目录 chown 给 uid 999 且 chmod 0700；RustFS 目录 chmod 0777；已存在数据时只修权限不动数据。
- **`.env` 生成策略**：`deploy.sh` 首次复制 `.env.example`，后续只补缺失必填项（POSTGRES_PASSWORD、ADMIN_PASSWORD、SHARE_SECRET、S3_ACCESS_KEY、S3_SECRET_KEY、LLM_CONFIG_SECRET 随机生成），绝不覆盖已有值。
- **`COMPOSE_PROFILES=app` 为部署必需**：`deploy.sh` 会在 `.env` 缺失时自动补齐，否则带 profile 的 api/web/seed 不会被启动。
- **健康检查**：API 用 node fetch 打 `/api/health` 且只看 `status==='ok'`（忽略 storage=down）；Web 打首页要求 200；Admin 用 wget 打 `/`。
- **`verify-api.sh` 的设计约束**：Secure Cookie 下 curl 不保存 Cookie，需手工解析响应头；CSRF 要求 `X-CSRF-Token` 头等于 `maple_csrf` Cookie；限流桶需假用户名避免污染；所有自建数据带 `verify-<ts>` 前缀并在 EXIT trap 清理。
- **Node 引擎要求**：根 `package.json` 声明 `engines.node >=22.12`，Dockerfile 基于 `node:22-bookworm-slim`。
- **`minimumReleaseAgeExclude`**：`pnpm-workspace.yaml` 豁免 `@aws-sdk/client-s3@3.1181.0` 的供应链冷却期检查。