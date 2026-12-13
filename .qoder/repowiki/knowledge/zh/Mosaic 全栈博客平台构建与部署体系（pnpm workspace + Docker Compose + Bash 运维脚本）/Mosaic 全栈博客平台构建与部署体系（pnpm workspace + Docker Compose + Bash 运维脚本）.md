---
kind: build_system
name: Mosaic 全栈博客平台构建与部署体系（pnpm workspace + Docker Compose + Bash 运维脚本）
category: build_system
scope:
    - '**'
source_files:
    - package.json
    - pnpm-workspace.yaml
    - .nvmrc
    - docker-compose.yml
    - docker/postgres/Dockerfile
    - apps/api/Dockerfile
    - apps/web/Dockerfile
    - apps/admin/Dockerfile
    - scripts/deploy.sh
    - scripts/reset-prod.sh
    - scripts/prepare-data-dir.sh
    - scripts/use-env.sh
    - scripts/verify-api.sh
    - scripts/deploy-production.sh
---

## 1. 构建系统总览

Mosaic 是一个基于 **pnpm workspace** 的 monorepo，聚合四个包：`@maple/api`（NestJS）、`@maple/web`（Next.js App Router）、`@maple/admin`（Vue3 + Vite）、`@maple/shared`（共享类型/Schema），并通过 **Docker Compose** 编排 PostgreSQL（含 zhparser/pgvector）、RustFS（S3 兼容对象存储）以及三个应用镜像。根 `package.json` 通过 `pnpm --filter` 串联各子包的 build/dev/typecheck/db 命令，所有二进制依赖由 `.nvmrc`（Node 22）与 `packageManager: pnpm@12.10.1` 锁定。

## 2. 关键文件

- 工作区与依赖策略：`pnpm-workspace.yaml`、`.nvmrc`、根 `package.json`
- 容器编排：`docker-compose.yml`、`docker/postgres/Dockerfile`
- 应用镜像：`apps/api/Dockerfile`、`apps/web/Dockerfile`、`apps/admin/Dockerfile`
- 运维脚本：`scripts/deploy.sh`、`scripts/reset-prod.sh`、`scripts/prepare-data-dir.sh`、`scripts/use-env.sh`、`scripts/verify-api.sh`、`scripts/deploy-production.sh`
- 环境模板：`.env.example`、`.env.develop`、`.env.production`（仓库中可见 `.env.develop`）

## 3. 架构与约定

### 3.1 多阶段 Docker 构建
每个 Node 服务镜像遵循统一五阶段模式：`base`（node:22-bookworm-slim + corepack 固定 pnpm 12.10.1）→ `manifests`（仅拷清单）→ `deps`（`--frozen-lockfile` 安装依赖，`--mount=type=cache,id=maple-pnpm-store` 复用缓存）→ `build`（先 `prisma generate` → `@maple/shared build` → 应用 build）→ `runtime`（非 root uid 1001，最小运行面）。API 镜像额外有 `prod-deps` 阶段，用 `pnpm add --save-prod --lockfile-only` 把 prisma CLI 提升为生产依赖，以便运行期执行 `prisma migrate deploy`。

### 3.2 构建顺序约束
- API：`prisma generate` 必须在 tsc 之前（schema 生成到 `src/generated/prisma`，被 `tsc include` 包含）；`@maple/shared` 必须在 api 之前（api 通过 `exports` 读 `packages/shared/dist`）。
- Web：`@maple/shared build` 在 `next build` 之前；`NEXT_PUBLIC_SITE_URL` 与 `API_INTERNAL_URL` 必须作为 `ARG` 在构建期传入，因为 Next 会将其烘焙进客户端产物与 `routes-manifest.json`。
- Admin：`@maple/shared build` 在 `vite build` 之前；`VITE_SITE_URL` 同样需构建期传入。

### 3.3 镜像命名与平台
Compose 中通过 `${IMAGE_NAMESPACE:-mosaic}` 控制镜像前缀（开发 `maple/*`，生产 `mosaic/*`），所有服务的 `platform` 由 `DOCKER_PLATFORM` 决定，默认 `linux/arm64`（Apple Silicon），x86_64 服务器需在 `.env` 设为 `linux/amd64`，禁止靠 QEMU 模拟。

### 3.4 数据持久化策略
所有持久化数据（postgres、rustfs/data、rustfs/logs）都 bind mount 到宿主机 `DATA_DIR`（默认 `~/mosaic/data`），不使用命名卷——注释明确说明理由：数据在宿主机直接可见、可整体拷贝备份，`docker compose down / down -v` 不会误删。首次启动前需执行 `bash scripts/prepare-data-dir.sh` 建目录并修属主（postgres 目录 chown 给 uid 999、权限 0700；rustfs 目录 0777）。

### 3.5 环境变量与 .env 管理
- 宿主机侧通过 `pnpm env:dev` / `pnpm env:prod`（即 `scripts/use-env.sh`）切换 `.env.develop` / `.env.production` 到 `.env`，已有不同内容时自动备份为 `.env.bak`。
- `scripts/deploy.sh` 的 `ensure_env()` 会在 `.env` 不存在时从 `.env.example` 复制，并为缺失的密钥字段（`POSTGRES_PASSWORD`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`、`LLM_CONFIG_SECRET`）调用 `rand_hex` 随机生成，已存在的值一律不动；同时补全 `COMPOSE_PROFILES=app`、`DATABASE_URL`、`DOCKER_PLATFORM`（按 `uname -m` 自动纠正）、`NEXT_PUBLIC_SITE_URL`、`COOKIE_SECURE`（http 域名且非 localhost 时自动置 false）。
- 敏感变量在 compose 中使用 `${VAR:?错误提示}` 语法强制校验，缺失时直接让 compose 报错。

### 3.6 服务依赖与健康检查
`docker-compose.yml` 用 `depends_on` + `condition: service_healthy` 保证启动顺序：`postgres` → `db-init` → `rustfs` → `api` → `web`。各服务 healthcheck 均用 `node -e "fetch(...)"` 或 `curl` 探测真实 HTTP 端点；API 的 healthcheck 只看 `status === 'ok'`，忽略 `storage=down`（避免 S3 故障导致无限重启）。

### 3.7 部署与验证流程
- `scripts/deploy.sh` 是统一入口，支持 `up` / `down` / `restart` / `status` / `logs` / `verify` / `backup` 子命令，内部依次执行：前置检查 → `ensure_env` → `ensure_data_dir` → `compose up -d` → `wait_healthy`（轮询 `docker inspect` 健康状态）→ seed 幂等补跑 → `verify_stack`（curl 打 `/api/health` 与首页）。
- `scripts/reset-prod.sh` 是破坏性重建脚本，要求 sudo，带 `--wipe-only` / `--rmi` / `--no-build` 选项，并对 `DATA_DIR` 做路径白名单校验（拒绝 `/`、`$HOME`、`/opt` 等危险路径）。
- `scripts/verify-api.sh` 是端到端冒烟测试，覆盖 CSRF、限流（429 自动重试）、管理员登录、邀请注册、匿名可见性过滤、分页上限、分享链接生命周期、图片链路、agents 开关等阶段，所有测试数据以 `verify-<ts>` 前缀创建并在 EXIT trap 中清理。

### 3.8 基础设施镜像
`docker/postgres/Dockerfile` 基于 `pgvector/pgvector:pg16`，在 builder 阶段编译安装 SCWS 1.2.3（主源 xunsearch.com，失败回退 GitHub tag）与 zhparser 2.4（固定 commit `21ee29212e9f3b3c34bafb096e184f26c84111b5`），runtime 阶段只拷贝必要的 `.so`、`.control`、`.sql`、词典文件并重建 soname 链接；`DEBIAN_MIRROR` 与 `GITHUB_CODELOAD_BASE` 可覆盖用于国内加速。

## 4. 约定与约束

- **Node 版本**：`.nvmrc` 固定为 22，`package.json` 的 `engines.node` 为 `>=22.12`，镜像 base 使用 `node:22-bookworm-slim`。
- **包管理器**：`packageManager: pnpm@12.10.1`，镜像内通过 `corepack prepare "pnpm@${PNPM_VERSION}" --activate` 固定版本。
- **原生依赖构建豁免**：`pnpm-workspace.yaml` 的 `allowBuilds` 显式放行 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp`，其余保持默认阻断。
- **供应链冷却期豁免**：`minimumReleaseAgeExclude` 对 `@aws-sdk/client-s3@3.1181.0`、`@langchain/langgraph-sdk@1.18.1`、`@langchain/langgraph@1.8.0` 放行。
- **构建缓存**：所有镜像的 `pnpm install` 使用 `--mount=type=cache,id=maple-pnpm-store,target=/pnpm/store` 共享 pnpm store；Web 镜像额外挂载 `/app/apps/web/.next/cache`。
- **镜像用户**：所有 runtime 阶段创建 `maple` 用户（uid/gid 1001），`USER 1001:1001` 运行，Prisma CLI 需要 HOME 可写，故设置 `HOME=/home/maple`。
- **数据库迁移**：API 镜像 CMD 先执行 `prisma migrate deploy`，失败则非 0 退出（`set -e`），绝不带病启动。
- **端口绑定**：postgres、rustfs、api 默认只绑定 `127.0.0.1`，不对外暴露；web 暴露 3000，admin 通过 `ADMIN_BIND` 默认 `127.0.0.1:5173`。
- **脚本兼容性**：`deploy.sh`、`reset-prod.sh`、`prepare-data-dir.sh`、`use-env.sh`、`verify-api.sh` 均声明兼容 bash 3.2（macOS 自带），不使用 `mapfile` / `${var^^}` / 关联数组。
- **sudo 行为**：`deploy.sh` 与 `reset-prod.sh` 在检测到 `SUDO_USER` 时反查真实 home，避免 `~` 展开到 `/root`；`prepare-data-dir.sh` 尝试 `sudo -n` 提权，无提权能力时降级为 `chmod 0700` 并提示手动处理。
- **备份**：`scripts/deploy.sh backup` 通过 `compose exec postgres pg_dump | gzip` 导出数据库到 `$DATA_DIR/backups/db-<ts>.sql.gz`，并用 tar 打包 rustfs 数据。
- **CI/CD**：仓库未发现 GitHub Actions / GitLab CI 等流水线配置，构建与部署由本地 Bash 脚本驱动；`verify-api.sh` 设计为可在交付验收 / CI 冒烟场景下直接调用（见其头部用法注释）。
