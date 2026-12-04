---
kind: build_system
name: pnpm workspace + Docker Compose 全栈构建与部署编排
category: build_system
scope:
    - '**'
source_files:
    - package.json
    - pnpm-workspace.yaml
    - docker-compose.yml
    - scripts/deploy.sh
    - scripts/prepare-data-dir.sh
    - scripts/use-env.sh
    - scripts/verify-api.sh
    - apps/api/Dockerfile
    - apps/web/Dockerfile
    - docker/postgres/Dockerfile
    - apps/api/package.json
    - apps/web/package.json
    - packages/shared/package.json
---

## 1. 整体方案

仓库采用 **pnpm workspace monorepo**（`pnpm-workspace.yaml`）聚合三个子包：
- `@maple/api`（NestJS，`apps/api`）
- `@maple/web`（Next.js App Router，`apps/web`）
- `@maple/shared`（zod schema 契约库，`packages/shared`）

顶层 `package.json` 通过 `pnpm --filter` 统一编排脚本，所有依赖版本在根 `pnpm-lock.yaml` 中锁定；Node 引擎要求 `>=22.12`，pnpm 固定为 `12.10.1`（由 `packageManager` 字段与 `.nvmrc` 共同约束）。

容器化与编排全部走 `docker-compose.yml`，定义 postgres、db-init、rustfs、api、seed、web 六个服务，按 profile `app` 区分「仅中间件」和「全栈运行」两种模式。

## 2. 关键文件

| 文件 | 作用 |
|---|---|
| `package.json` | 根脚本入口：`dev`/`build`/`typecheck`/`db:*`/`infra:*`/`stack:*`/`deploy*` |
| `pnpm-workspace.yaml` | workspace 声明 + `allowBuilds` 白名单（sharp / prisma / argon2 等原生二进制）+ 供应链冷却期豁免 |
| `docker-compose.yml` | 全栈编排，含 healthcheck、depends_on、profile、platform、DATA_DIR bind mount |
| `scripts/deploy.sh` | 一键部署脚本：生成 .env → 准备数据目录 → 构建镜像 → 启动 → 健康等待 → seed → 冒烟验证 → 备份 |
| `apps/api/Dockerfile` | API 多阶段镜像（base → manifests → deps → build → prod-deps → runtime），非 root uid 1001 |
| `apps/web/Dockerfile` | Next.js standalone 多阶段镜像，构建期注入 `NEXT_PUBLIC_SITE_URL` / `API_INTERNAL_URL` |
| `docker/postgres/Dockerfile` | 基于 `pgvector/pgvector:pg16`，编译安装 zhparser 2.4（固定 commit）与 SCWS 1.2.3 |
| `apps/api/prisma/schema.prisma` + `migrations/` | Prisma 数据库迁移（`prisma migrate dev` / `deploy`） |
| `apps/api/prisma/seed.ts` | 初始站点/用户种子数据 |
| `scripts/prepare-data-dir.sh` | 创建并赋权 `DATA_DIR`（默认 `~/mosaic/data`） |
| `scripts/use-env.sh` | 切换 `.env.develop` / `.env.production` 到 `.env` |
| `scripts/verify-api.sh` | API 冒烟测试 |

## 3. 架构与约定

### 3.1 构建顺序
根 `build` 脚本强制顺序：`@maple/shared build` → `@maple/api build` → `@maple/web build`。Dockerfile 的 build 阶段也遵循同一顺序（shared 先于 api/web），因为 api/web 都通过 `@maple/shared` 的 `exports` 读 `dist/index.js`。

### 3.2 多阶段镜像设计
- **API**：`prod-deps` 阶段用 `pnpm add --lockfile-only` 把 `prisma` 从 devDependency 提升为生产依赖，以便运行时执行 `prisma migrate deploy`；最终 `runtime` 阶段只拷贝 `node_modules`（生产依赖）、`dist`、`prisma/` 目录。
- **Web**：使用 Next.js `output: 'standalone'`，产物为 `apps/web/.next/standalone`，再手动拷贝 `.next/static` 与 `public`。
- 两个 Dockerfile 共享 base 层（`node:22-bookworm-slim` + corepack 激活 pnpm 12.10.1），并通过 `--mount=type=cache,id=maple-pnpm-store,target=/pnpm/store` 复用包缓存。

### 3.3 环境变量与构建期注入
- `NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL` 作为 `ARG` 传入 `next build`，因为 Next 会把它们烘焙进客户端产物与 `routes-manifest.json`。
- API 的 `DATABASE_URL`、`S3_*`、`ADMIN_USERNAME/PASSWORD`、`SHARE_SECRET` 等全部通过 compose `environment` 注入，缺失时 `${VAR:?}` 直接让 compose 报错。
- `COMPOSE_PROJECT_NAME`、`IMAGE_NAMESPACE`、`DOCKER_PLATFORM`、`DATA_DIR` 是跨环境控制变量。

### 3.4 数据持久化策略
所有持久化数据（postgres、rustfs、logs）bind mount 到宿主机 `$DATA_DIR`（默认 `~/mosaic/data`），不使用命名卷，保证 `docker compose down -v` 不会误删数据，且可直接拷走备份。

### 3.5 启动与健康检查
- compose 内 `depends_on` 顺序：`postgres` (healthy) → `db-init` (completed) → `rustfs` (healthy) → `api` (healthy) → `web` (healthy)。
- `deploy.sh` 额外轮询 `docker inspect` 的健康状态，超时打印诊断命令。
- API HEALTHCHECK 调用 `/api/health` 且只看 `status=='ok'`（忽略 `storage=down`，避免 S3 不可用时无限重启）。
- Web HEALTHCHECK 只检查首页返回 200。

### 3.6 部署流程
`scripts/deploy.sh` 支持 `up`/`down`/`restart`/`status`/`logs`/`verify`/`backup` 子命令：
1. 检查 docker / docker compose 可用。
2. 若 `.env` 不存在则复制 `.env.example`，并为必填项（`POSTGRES_PASSWORD`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`）随机生成值，其余缺失键补默认值。
3. 自动检测本机 `uname -m` 写入 `DOCKER_PLATFORM`（x86_64→linux/amd64，arm64→linux/arm64）。
4. 调用 `prepare-data-dir.sh` 创建 `DATA_DIR`。
5. `docker compose build`（可 `--no-build` 跳过，`--rebuild` 强制 `--no-cache`）。
6. `docker compose up -d`，逐个 wait_healthy，再 `compose run --rm seed` 初始化站长账号。
7. 冒烟验证 `/api/health` 与首页 200。
8. `backup` 子命令用 `pg_dump` + `tar` 打包到 `$DATA_DIR/backups`。

### 3.7 本地开发 vs 整栈运行
- 开发：`pnpm infra:up:dev` 只起 postgres/db-init/rustfs，前端/后端在宿主机跑 `pnpm dev`（`DATABASE_URL` 指向 `localhost:5432`）。
- 整栈：`pnpm stack:up:prod` 或 `pnpm deploy`，构建镜像并以 `mosaic/*` 命名空间运行全栈。
- compose 通过 `COMPOSE_PROFILES=app` 控制是否拉起 api/web/seed 服务。

## 4. 观察到的约定与约束

- Node 版本被 `engines.node >=22.12` 与 `.nvmrc` 双重约束，pnpm 版本由 `packageManager` 字段锁定为 `12.10.1`。
- 原生二进制依赖（sharp、@node-rs/argon2、prisma、esbuild）必须显式列入 `pnpm-workspace.yaml` 的 `allowBuilds`，否则 pnpm 会阻断安装脚本。
- 所有镜像以非 root 用户（uid/gid 1001，`maple` 组）运行，`HOME=/home/maple` 供 Prisma CLI 写临时文件。
- 镜像构建上下文为仓库根目录，而非各 app 目录，以支持 workspace 解析与 `--filter`。
- `DATABASE_URL` 在 `.env` 中指向 `localhost:5432`（供宿主机 `pnpm dev`），compose 内重新拼装为 `postgresql://...@postgres:5432`。
- RustFS 凭据强制复用 `.env` 的 `S3_ACCESS_KEY`/`S3_SECRET_KEY`，`${VAR:?}` 在缺失时直接让 compose 报错，不回退默认值。
- 数据目录首次使用前需执行 `scripts/prepare-data-dir.sh`，compose 不会自动创建。
- 部署脚本兼容 bash 3.2（macOS 自带），未使用 mapfile / 关联数组。
- 数据库扩展（zhparser、SCWS、vector、pg_trgm）通过 `docker/postgres/init/00-extensions.sql` 幂等初始化，`db-init` 服务在 postgres healthy 后再次执行一遍。
- 镜像平台默认 `linux/arm64`（Apple Silicon 开发机），x86_64 服务器需在 `.env` 设置 `DOCKER_PLATFORM=linux/amd64`，注释明确禁止靠 QEMU 模拟 arm64。
- 根 `typecheck` 脚本先 build shared，再 `-r typecheck` 对所有 workspace 执行 `tsc --noEmit`。
- 测试框架：API 侧使用 vitest（`vitest run`），前端无独立 test 脚本。
- 数据库迁移：`pnpm db:migrate` 对应 `prisma migrate dev`，`pnpm db:deploy` 对应 `prisma migrate deploy`，后者在 API 容器 entrypoint 中自动执行。

## 5. 未发现的 CI/CD

仓库根未发现 GitHub Actions / GitLab CI / Jenkins 等 CI 配置文件（`.github/workflows`、`.gitlab-ci.yml`、`Jenkinsfile` 等均不存在）。发布与部署完全由 `scripts/deploy.sh` 驱动，属于本地/SSH 触发的一键部署流程。