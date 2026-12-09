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
    - scripts/deploy.sh
    - scripts/prepare-data-dir.sh
    - scripts/use-env.sh
    - scripts/verify-api.sh
    - apps/api/package.json
    - apps/web/package.json
    - apps/admin/package.json
    - packages/shared/package.json
    - docker/postgres/Dockerfile
---

## 1. 构建系统总览

Mosaic 是一个 pnpm workspace monorepo，根 `package.json` 通过 `pnpm --filter` 编排四个包：`@maple/shared`（共享 schema/类型）、`@maple/api`（NestJS）、`@maple/web`（Next.js App Router）、`@maple/admin`（Vue3 + Vite）。所有构建、开发、数据库、基础设施编排都集中在仓库根脚本与 `docker-compose.yml` 中，没有 Makefile / CI YAML —— 本地即生产入口。

- 包管理器：`pnpm@12.10.1`（由根 `engines.pnpm` 与 `packageManager` 字段锁定）
- Node 版本：`>=22.12`（`.nvmrc` + `Dockerfile` base image 均为 node:22-bookworm-slim）
- TypeScript：`6.0.3`，根 `tsconfig.base.json` 被各 app 继承
- 容器编排：`docker-compose.yml`（无 `version` 字段），服务按 `profiles: ["app"]` 分组
- 部署脚本：`scripts/deploy.sh`（兼容 bash 3.2，macOS 自带）

## 2. 关键文件

| 文件 | 职责 |
|---|---|
| `package.json` | 根脚本：`build`、`dev`、`typecheck`、`db:*`、`infra:*`、`stack:*`、`deploy*` |
| `pnpm-workspace.yaml` | 声明 `apps/*` + `packages/*`，`allowBuilds` 放行原生包构建脚本 |
| `docker-compose.yml` | 编排 postgres、db-init、rustfs、api、seed、web、admin 七个服务 |
| `apps/api/Dockerfile` | API 多阶段镜像：base → manifests → deps → build → prod-deps → runtime |
| `apps/web/Dockerfile` | Next.js standalone 多阶段镜像 |
| `apps/admin/Dockerfile` | Vue3 静态产物 + nginx 反代 `/api` |
| `scripts/deploy.sh` | 一键部署：生成 .env → 建数据目录 → 构建镜像 → 启动 → 健康检查 → seed → 冒烟验证 |
| `scripts/prepare-data-dir.sh` | 创建 bind mount 目录并修正属主/权限 |
| `scripts/use-env.sh` | 切换宿主机 `.env`（develop ↔ production） |
| `scripts/verify-api.sh` | 冒烟验证 API 健康 |
| `docker/postgres/Dockerfile` | 自建 PG 镜像（pgvector + zhparser/SCWS） |

## 3. 架构与约定

### 3.1 构建顺序（`pnpm build`）

根脚本严格按依赖顺序串行执行：
```
pnpm --filter @maple/shared build && 
pnpm --filter @maple/api build && 
pnpm --filter @maple/web build && 
pnpm --filter @maple/admin build
```
`@maple/shared` 必须先于 api/web/admin 构建，因为三者通过 `workspace:*` 引用其 `dist/index.js`。API 的 `nest build` 内部再触发 `prisma generate` → `shared` → `api` 的顺序（见 `apps/api/Dockerfile` 注释）。

### 3.2 多阶段 Dockerfile 模式

三个 `apps/*/Dockerfile` 遵循同一模板：
- `base`：node:22-bookworm-slim + corepack 固定 pnpm 12.10.1，设置 `PNPM_HOME=/pnpm`、`CI=1`、`COREPACK_NPM_REGISTRY`、`npm_config_store_dir=/pnpm/store`。
- `manifests`：只拷贝 `package.json` / `pnpm-lock.yaml` / `pnpm-workspace.yaml` / `tsconfig.base.json` + 各子包 `package.json`，让依赖层与源码层解耦；**必须包含 `pnpm-workspace.yaml`**，否则 `allowBuilds` 不生效，sharp/@node-rs/argon2/prisma 的原生安装脚本会被忽略。
- `deps`：`pnpm install --frozen-lockfile --store-dir=/pnpm/store --filter "@maple/<app>..." --filter "maple"`，用 BuildKit cache mount 复用 `/pnpm/store`。
- `build`：先 `pnpm --filter @maple/shared build`，再 `pnpm --filter @maple/<app> build`；API 额外 `prisma generate`（必须在 tsc 之前，因为 generator 输出到 `src/generated/prisma`）。
- `prod-deps`（仅 API）：用 `PRISMA_CLI_VERSION="$(node -p ...devDependencies.prisma)"` 从源码取版本，`env CI= pnpm add --save-prod --lockfile-only prisma@${PRISMA_CLI_VERSION}` 把 Prisma CLI 提升为生产依赖（`--prod` 会跳过 devDependency），然后 `pnpm install --prod --filter "@maple/api..."`。
- `runtime`：非 root 用户 `maple`（uid/gid 1001），`WORKDIR /app/apps/<app>`，`COPY --from=build` 产物，`HEALTHCHECK` 用 `node fetch` 打健康端点（不装 curl），`CMD` 以 `exec` 方式启动进程保证 PID 1。

### 3.3 环境变量在构建期 vs 运行期

- **构建期烘焙**：`NEXT_PUBLIC_SITE_URL`（Next）、`API_INTERNAL_URL`（Next rewrites destination 固化进 `routes-manifest.json`）、`VITE_SITE_URL`（Vite 客户端产物）—— 这些变量必须作为 `--build-arg` 传入 `docker build`，运行期修改无效。
- **运行期注入**：`DATABASE_URL`、`S3_*`、`ADMIN_USERNAME/PASSWORD`、`SHARE_SECRET`、`COOKIE_SECURE`、`TRUST_PROXY`、`THROTTLE_GLOBAL_LIMIT` 等通过 compose `environment` 注入。
- `docker-compose.yml` 使用 `${VAR:?message}` 语法强制必填项缺失时报错，绝不静默回退。

### 3.4 数据持久化策略

所有持久化数据（postgres、rustfs/data、rustfs/logs）bind mount 到宿主机 `$DATA_DIR`（默认 `~/mosaic/data`），**不使用命名卷**。理由（见 compose 注释）：数据在宿主机可见、可整体拷走备份，`docker compose down / down -v` 不会误删。首次启动前必须跑 `bash scripts/prepare-data-dir.sh` 建目录并修好属主（postgres 目录 uid 999、权限 0700；rustfs 目录 0777）。

### 3.5 平台与镜像命名

- `platform: ${DOCKER_PLATFORM:-linux/arm64}`，x86_64 服务器需设 `DOCKER_PLATFORM=linux/amd64`，禁止靠 QEMU 模拟 arm64。
- `COMPOSE_PROJECT_NAME`（默认 `mosaic`）决定容器/网络名前缀；`IMAGE_NAMESPACE`（默认 `mosaic`）决定镜像命名空间。开发时可通过 `COMPOSE_PROJECT_NAME=maple` 区分。
- `NPM_REGISTRY` 构建参数覆盖 npm 源（国内可用 `https://registry.npmmirror.com`）。

### 3.6 启动顺序与健康检查

compose 通过 `depends_on.condition` 串联：`postgres (healthy)` → `db-init (completed_successfully)` → `rustfs (healthy)` → `api (healthy)` → `web (healthy)`。`seed` 服务复用 api 的 `build` target（带 devDependencies 才能跑 `tsx prisma/seed.ts`），并在 api 健康后执行。

`scripts/deploy.sh` 的 `wait_healthy()` 轮询 `docker inspect` 的健康状态，超时分别设为 postgres 180s、rustfs 120s、api 240s、web 180s，失败时打印诊断命令。

### 3.7 环境配置管理

- `.env.example` 是模板，`deploy.sh` 的 `ensure_env()` 首次运行时复制它生成 `.env`，并用 `openssl rand` 随机生成 `POSTGRES_PASSWORD`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`，已存在的键一律不动。
- `use-env.sh` 在 `develop` / `production` 之间切换宿主机 `.env`（已有内容不同时备份为 `.env.bak`，绝不静默覆盖）。
- `COMPOSE_PROFILES` 默认为空，`deploy.sh` 若缺失则补 `app`，确保带 profile 的 api/web/seed 被启动。

### 3.8 数据库迁移与种子

- 开发：`pnpm db:migrate` → `prisma migrate dev`；`pnpm db:deploy` → `prisma migrate deploy`。
- 容器 API 启动时自动执行 `./node_modules/.bin/prisma migrate deploy`（`set -e`，失败则容器退出，绝不带病启动）。
- 种子：`pnpm db:seed` → `tsx prisma/seed.ts`；compose 的 `seed` 服务随 `up` 自动执行一次，幂等。

## 4. 约定与约束

- **构建顺序不可颠倒**：`shared` → `api` → `web` → `admin`（根 `package.json` `build` 脚本强制执行）。
- **pnpm-workspace.yaml 必须存在**：`allowBuilds` 决定 sharp/@node-rs/argon2/prisma/esbuild 的原生安装脚本能否执行，缺少时 pnpm 会「忽略构建脚本」，运行期才报错（见 `apps/api/Dockerfile` manifests 阶段注释）。
- **`--frozen-lockfile` 全局使用**：所有 `pnpm install` 均加该标志，锁文件漂移即失败。
- **镜像内非 root**：所有 runtime 阶段创建 `maple` 用户（uid/gid 1001），`HOME=/home/maple`（Prisma CLI 需要可写临时目录）。
- **健康检查统一用 `node fetch`**：避免在镜像里装 curl/wget（admin 除外，用 wget）。
- **API 启动前先迁移**：`CMD ["sh", "-c", "set -e; ... prisma migrate deploy; exec node dist/main.js"]`，迁移失败即终止。
- **数据目录权限**：postgres 目录必须 uid 999、权限 0700（initdb 拒绝 group/world 可访问）；rustfs 目录 0777（不同版本运行用户不一致）。
- **SELinux 提示**：当 `/sys/fs/selinux/enforce` 存在时，脚本提示需 `chcon -Rt svirt_sandbox_file_t` 或 volumes 追加 `:z`。
- **Compose 项目名隔离**：开发用 `COMPOSE_PROJECT_NAME=maple`，生产默认 `mosaic`，避免容器/网络名冲突。
- **端口绑定回环**：postgres 127.0.0.1:5432、rustfs 127.0.0.1:9000/9001、api 127.0.0.1:3001 仅暴露给宿主，对外由 Nginx/Caddy 反代。
- **`COOKIE_SECURE` 处理 http 域名**：`deploy.sh` 检测到 `NEXT_PUBLIC_SITE_URL` 为 `http://` 且非 localhost 时，自动写入 `COOKIE_SECURE=false`，否则浏览器丢弃 Secure Cookie 导致登录态无法建立。
- **`TRUST_PROXY` 默认关闭**：注释明确说明信任 XFF 等于把限流键交给攻击者，仅在前面有覆盖 XFF 的反向代理时才开启。
- **`minimumReleaseAgeExclude`**：`pnpm-workspace.yaml` 豁免 `@aws-sdk/client-s3@3.1181.0` 的供应链冷却期检查（注释说明因锁定了较新精确版本）。
- **脚本兼容 bash 3.2**：`deploy.sh` 与 `prepare-data-dir.sh` 注释明确要求不使用 `mapfile` / `${var^^}` / 关联数组，以兼容 macOS 自带 bash。
- **`NODE_OPTIONS=--enable-source-maps`**：API runtime 镜像显式设置，便于线上排查。
- **`NEXT_TELEMETRY_DISABLED=1`**：Web 镜像禁用 Next 遥测。
- **`PRISMA_HIDE_UPDATE_MESSAGE=1`、`CHECKPOINT_DISABLE=1`**：抑制 Prisma 更新提示与 checkpoint 网络请求。
