---
kind: build_system
name: pnpm workspace + Docker Compose 多阶段镜像构建与一键部署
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
    - apps/api/package.json
    - apps/web/package.json
    - apps/admin/package.json
    - packages/shared/package.json
---

## 1. 构建系统总览

Mosaic 是一个基于 **pnpm workspace** 的 monorepo，聚合 `apps/api`（NestJS）、`apps/web`（Next.js App Router）、`apps/admin`（Vue3 + Vite）和 `packages/shared`（共享类型/Schema）。构建、打包、容器化与部署由以下组件共同完成：

- 依赖与工作区编排：`pnpm-workspace.yaml`（`apps/*` + `packages/*`），根 `package.json` 暴露 `dev` / `build` / `typecheck` / `db:*` / `infra:*` / `stack:*` / `deploy*` 等脚本。
- 容器编排：`docker-compose.yml`，按用途区分「开发中间件」与「生产全栈」（通过 `COMPOSE_PROFILES=app` 控制）。
- 每个服务独立 `Dockerfile`（多阶段构建），统一以 `node:22-bookworm-slim` + corepack 锁定 pnpm `12.10.1`。
- 部署脚本：`scripts/deploy.sh`（完整生命周期）、`scripts/reset-prod.sh`（破坏性重建）、`scripts/prepare-data-dir.sh`（数据目录初始化）、`scripts/use-env.sh`（切换 `.env`）、`scripts/verify-api.sh`（端到端冒烟）。

## 2. 关键文件与职责

| 文件 | 职责 |
|---|---|
| `pnpm-workspace.yaml` | 声明 workspace 包；`allowBuilds` 放行 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp` 的原生安装脚本；`minimumReleaseAgeExclude` 豁免供应链冷却期 |
| `package.json`（根） | 顶层脚本入口：`build` 顺序为 `shared → api → web → admin`；`dev` 用 `--parallel --filter` 同时启动三端 |
| `apps/api/package.json` | NestJS 构建：`nest build`；Prisma seed 走 `tsx prisma/seed.ts`；测试 `vitest run` |
| `apps/web/package.json` | Next.js：`next build`（standalone 输出） |
| `apps/admin/package.json` | Vite：`vite build`，`vue-tsc` 做 typecheck |
| `packages/shared/package.json` | 纯 TS 库，`tsc -p tsconfig.json` 产出 `dist/index.js` + `.d.ts`，通过 `exports` 暴露 |
| `apps/api/Dockerfile` | 5 阶段：`base → manifests → deps → build → prod-deps → runtime`；runtime 非 root（uid 1001），ENTRYPOINT 先 `prisma migrate deploy` 再 `exec node dist/main.js` |
| `apps/web/Dockerfile` | 4 阶段：`base → manifests → deps → build → runtime`；产物为 Next standalone + `.next/static` + `public` |
| `apps/admin/Dockerfile` | 4 阶段：`base → manifests → deps → build → runtime`；runtime 为 `nginx:alpine`，静态托管并反代 `/api` 到 `api:3001` |
| `docker/postgres/Dockerfile` | 基于 `pgvector/pgvector:pg16`，编译 SCWS 1.2.3 与 zhparser（固定 commit），提供 pgvector + zhparser + vector 扩展 |
| `docker-compose.yml` | 编排 postgres、db-init、rustfs、api、web、admin、seed；所有服务 `platform` 由 `DOCKER_PLATFORM` 决定（默认 `linux/arm64`） |
| `scripts/deploy.sh` | 生成/补全 `.env`、准备数据目录、构建镜像、`compose up`、等待健康检查、跑 seed、冒烟验证、备份 |
| `scripts/prepare-data-dir.sh` | 创建 `$DATA_DIR/{postgres,rustfs/data,rustfs/logs}`，设置属主（postgres uid 999, 0700）与权限（RustFS 0777） |
| `scripts/use-env.sh` | 安全切换 `.env.develop` ↔ `.env.production`，冲突时先写 `.env.bak` |
| `scripts/verify-api.sh` | 端到端验证：登录限流、CSRF、可见性过滤、分享链接、图片链路、搜索高亮、agents 开关等 |
| `scripts/reset-prod.sh` | 破坏性重建：删容器 → 清数据 → 重建目录 → 重新构建并启动（需 sudo） |

## 3. 架构与设计约定

### 3.1 工作区构建顺序
根 `build` 脚本强制顺序：`@maple/shared` → `@maple/api` → `@maple/web` → `@maple/admin`。API 与 Web 都通过 `workspace:*` 引用 shared，因此 shared 必须先 build。

### 3.2 多阶段镜像分层策略
三个服务的 Dockerfile 遵循同一模式：
- `base`：Node 22 + corepack 固定 pnpm 版本，设置 `PNPM_HOME=/pnpm`、`CI=1`、`COREPACK_NPM_REGISTRY`。
- `manifests`：只拷 `package.json` / `pnpm-lock.yaml` / `pnpm-workspace.yaml` / `tsconfig.base.json`，让依赖层与源码层解耦。
- `deps`：`pnpm install --frozen-lockfile --store-dir=/pnpm/store --filter "@maple/<pkg>..." --filter "maple"`，仅装目标包及其 workspace 依赖。
- `build`：先 `prisma generate`（在 tsc 之前），再 `pnpm --filter @maple/shared build`，最后 `pnpm --filter @maple/<pkg> build`。
- `prod-deps`（仅 API）：用 `pnpm add --save-prod --lockfile-only` 把 Prisma CLI 提升为生产依赖，再 `pnpm install --prod`。
- `runtime`：非 root 用户（uid 1001），只拷贝 `node_modules`（生产依赖）+ `dist` + 必要配置。

### 3.3 环境变量注入时机
- **构建期**：`NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL`（Web）、`VITE_SITE_URL`（Admin）、`NPM_REGISTRY` 必须作为 `--build-arg` 传入，因为会被烘焙进客户端产物或 `routes-manifest.json`。
- **运行期**：`DATABASE_URL`、`S3_*`、`ADMIN_USERNAME/PASSWORD`、`SHARE_SECRET`、`LLM_CONFIG_SECRET`、`AGENT_*` 等通过 compose `environment` 注入。
- 所有必填变量使用 `${VAR:?message}` 语法，缺失时 compose 直接报错退出。

### 3.4 平台与镜像命名
- `COMPOSE_PROJECT_NAME`（默认 `mosaic`）决定容器/网络名前缀。
- `IMAGE_NAMESPACE`（默认 `mosaic`）决定镜像前缀，使开发与生产镜像互不覆盖。
- `DOCKER_PLATFORM` 默认 `linux/arm64`；x86_64 服务器需在 `.env` 中改为 `linux/amd64`，禁止依赖 QEMU 模拟。

### 3.5 数据持久化
所有持久化数据（PostgreSQL、RustFS 数据与日志）bind mount 到宿主机 `DATA_DIR`（默认 `~/mosaic/data`），不使用命名卷，以便整体拷贝备份且 `docker compose down -v` 不误删。

### 3.6 启动顺序与健康检查
compose 通过 `depends_on` + `condition: service_healthy` 保证 `postgres → db-init → rustfs → api → web` 顺序。各服务 HEALTHCHECK 均用内嵌 `node -e "fetch(...)"` 或 `curl`/`wget` 探测自身端口，避免额外依赖。

### 3.7 数据库迁移与种子
- API 镜像 ENTRYPOINT 先执行 `prisma migrate deploy`，失败则容器以非 0 退出（`set -e`），绝不带病启动。
- `seed` 服务复用 API 的 `build` 阶段（含 devDependencies），命令为 `pnpm --filter @maple/api exec prisma db seed`。
- `scripts/deploy.sh` 在 api 健康后显式再跑一次 seed，确保幂等补齐管理员账号。

### 3.8 环境切换与 .env 管理
- `scripts/use-env.sh develop|production` 将 `.env.develop` 或 `.env.production` 复制到 `.env`，冲突时先备份为 `.env.bak`。
- `scripts/deploy.sh` 的 `ensure_env` 会按需从 `.env.example` 复制并补全密钥（`POSTGRES_PASSWORD`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`、`LLM_CONFIG_SECRET` 用 `openssl rand` 随机生成），已存在的值一律不动。
- `DOCKER_PLATFORM` 会根据 `uname -m` 自动纠正为 `linux/amd64` 或 `linux/arm64`。
- `COOKIE_SECURE` 在站点为 http 域名（非 localhost）时自动设为 `false`。

### 3.9 原生依赖与构建缓存
- `pnpm-workspace.yaml` 的 `allowBuilds` 明确放行需要编译的原生包。
- Dockerfile 使用 BuildKit `--mount=type=cache,id=maple-pnpm-store,target=/pnpm/store` 跨阶段复用 pnpm store。
- Web 构建缓存挂载到 `/app/apps/web/.next/cache`。

## 4. 约定与约束（规则级）

1. **新增 workspace 包必须加入 `pnpm-workspace.yaml` 的 `packages` 列表**，否则无法被 `--filter` 解析（`pnpm-workspace.yaml` 是权威清单）。
2. **原生二进制包必须在 `pnpm-workspace.yaml` 的 `allowBuilds` 中显式放行**，否则 pnpm 会忽略其安装脚本（见 `pnpm-workspace.yaml` 注释）。
3. **Dockerfile 必须采用 base → manifests → deps → build → runtime 的多阶段结构**，且 `manifests` 阶段必须拷入 `pnpm-workspace.yaml`（否则 `--frozen-lockfile` 校验 importer 失败）。
4. **API 镜像的 `build` 阶段必须先在 tsc 之前执行 `prisma generate`**，否则 `src/generated/prisma` 不会被编译进 `dist`（`apps/api/Dockerfile` 第 82-86 行有断言）。
5. **API 运行时必须以非 root 用户（uid 1001）运行**，且 WORKDIR 必须是 `/app/apps/api`（`prisma.config.ts` 用相对路径定位 schema/migrations）。
6. **API 镜像 ENTRYPOINT 必须先用 `set -e; prisma migrate deploy` 再 `exec node dist/main.js`**，迁移失败不得启动应用（`apps/api/Dockerfile` 第 165-167 行）。
7. **构建期环境变量（`NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL`、`VITE_SITE_URL`）必须通过 `--build-arg` 传入**，运行期同名变量无效（`apps/web/Dockerfile` 第 12-17 行）。
8. **compose 中所有必填环境变量必须使用 `${VAR:?message}` 形式**，缺失时立即报错（`docker-compose.yml` 多处）。
9. **所有服务 `platform` 必须通过 `DOCKER_PLATFORM` 控制**，默认 `linux/arm64`；x86_64 服务器必须显式设为 `linux/amd64`（`docker-compose.yml` 顶部注释）。
10. **数据目录必须经 `scripts/prepare-data-dir.sh` 初始化**，postgres 目录属主须为 uid 999、权限 0700；RustFS 目录权限 0777（`scripts/prepare-data-dir.sh`）。
11. **`.env` 只能通过 `scripts/use-env.sh` 切换**，已有内容不同时先备份为 `.env.bak`（`scripts/use-env.sh`）。
12. **`scripts/deploy.sh` 生成的 `.env` 中密钥一律随机**，绝不用示例值；已存在的键不被覆盖（`scripts/deploy.sh` 的 `ensure_env`）。
13. **`scripts/reset-prod.sh` 要求 sudo，并对 `DATA_DIR` 做白名单校验**，拒绝 `/`、`/home`、`/root`、`/opt`、`/srv`、`/var`、`/usr` 及层级过浅的路径（`scripts/reset-prod.sh` 第 104-111 行）。
14. **`scripts/verify-api.sh` 的所有测试数据必须带 `verify-<ts>` 前缀**，并通过 `trap on_exit EXIT` 清理残留（脚本头部设计约束）。
15. **API 健康检查只看 `status === 'ok'`，`storage=down` 不判失败**，避免 S3 不可用时容器无限重启（`docker-compose.yml` 第 185-192 行）。
16. **Web 首页健康检查只认 HTTP 200**，因为动态页在 API 不可达时仍可能返回 200（`apps/web/Dockerfile` 第 127-129 行）。
17. **Admin 镜像 runtime 使用 nginx:alpine**，静态托管 `apps/admin/dist` 并将 `/api` 反代到 `api:3001`（`apps/admin/Dockerfile` 第 79-85 行）。
18. **PostgreSQL 镜像基于 `pgvector/pgvector:pg16`**，zhparser 固定 commit（`21ee29212e9f3b3c34bafb096e184f26c84111b5`），SCWS 固定 1.2.3（`docker/postgres/Dockerfile`）。
19. **Node 版本由 `.nvmrc` 与 `package.json` 的 `engines.node >= 22.12` 双重约束**，Dockerfile 统一使用 `node:22-bookworm-slim`。
20. **pnpm 版本由 `packageManager: "pnpm@12.10.1"` 与 Dockerfile ARG `PNPM_VERSION=12.10.1` 对齐**，corepack 负责激活。

## 5. 无 CI 流水线
仓库未包含 GitHub Actions / GitLab CI 等 CI 配置文件；端到端验证入口为 `pnpm verify:api`（即 `bash scripts/verify-api.sh`），可作为外部 CI 调用的验收步骤。