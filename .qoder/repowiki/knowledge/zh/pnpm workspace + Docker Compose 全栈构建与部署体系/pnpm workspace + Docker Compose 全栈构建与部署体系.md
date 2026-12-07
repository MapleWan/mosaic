---
kind: build_system
name: pnpm workspace + Docker Compose 全栈构建与部署体系
category: build_system
scope:
    - '**'
source_files:
    - package.json
    - pnpm-workspace.yaml
    - .nvmrc
    - docker-compose.yml
    - apps/api/package.json
    - apps/api/Dockerfile
    - apps/api/prisma.config.ts
    - apps/web/package.json
    - apps/web/Dockerfile
    - apps/admin/package.json
    - apps/admin/Dockerfile
    - packages/shared/package.json
    - docker/postgres/Dockerfile
    - scripts/deploy.sh
    - scripts/prepare-data-dir.sh
    - scripts/use-env.sh
    - scripts/verify-api.sh
---

## 1. 整体方案

Mosaic 是一个基于 **pnpm workspace** 的 monorepo，聚合四个包：`@maple/api`（NestJS）、`@maple/web`（Next.js App Router）、`@maple/admin`（Vue3 + Vite）和 `@maple/shared`（共享类型/Schema）。根 `package.json` 通过 `--filter` 编排跨包脚本；容器化由 `docker-compose.yml` 统一编排 PostgreSQL、RustFS、API、Web、Admin 与 seed 服务；生产部署由 `scripts/deploy.sh` 一键完成。

## 2. 关键文件

- 仓库级：`package.json`、`pnpm-workspace.yaml`、`.nvmrc`、`.env.example`、`.env.develop`、`docker-compose.yml`
- API：`apps/api/package.json`、`apps/api/Dockerfile`、`apps/api/tsconfig.build.json`、`apps/api/prisma.config.ts`、`apps/api/prisma/schema.prisma`
- Web：`apps/web/package.json`、`apps/web/Dockerfile`、`apps/web/next.config.ts`
- Admin：`apps/admin/package.json`、`apps/admin/Dockerfile`、`apps/admin/nginx.conf`
- Shared：`packages/shared/package.json`、`packages/shared/src/index.ts`
- 基础设施镜像：`docker/postgres/Dockerfile`（pgvector + zhparser + SCWS）
- 运维脚本：`scripts/deploy.sh`、`scripts/prepare-data-dir.sh`、`scripts/use-env.sh`、`scripts/verify-api.sh`

## 3. 构建流程与约定

### 3.1 pnpm workspace 与依赖安装

- `pnpm-workspace.yaml` 声明 `apps/*` 与 `packages/*` 为 workspace 包，并通过 `allowBuilds` 白名单放行 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp` 的原生构建脚本；`minimumReleaseAgeExclude` 豁免 `@aws-sdk/client-s3@3.1181.0` 的供应链冷却期。
- 根 `package.json` 的 `scripts` 是统一入口：`dev` 并行启动 web/api/admin；`build` 按顺序 `shared → api → web → admin`；`typecheck` 先 build shared 再 `-r typecheck`；`db:*` 转发到 `@maple/api`；`infra:up/down`、`stack:up:prod`、`deploy*` 等封装 docker compose 与 shell 脚本。
- Node 版本由 `.nvmrc`（`22`）与根 `engines.node >=22.12` 双重约束，Dockerfile 中固定 `node:22-bookworm-slim` 与 `PNPM_VERSION=12.10.1`（对齐 `packageManager`）。

### 3.2 各应用构建脚本

- `@maple/api`：`nest build` 输出 `dist/main.js`；`prisma generate` 生成 `src/generated/prisma`；`tsx prisma/seed.ts` 作为 seed 入口。
- `@maple/web`：`next build`，`next.config.ts` 配置 `output: 'standalone'`，产物为 `.next/standalone/apps/web/server.js`。
- `@maple/admin`：`vite build` 产出 `apps/admin/dist`，由 nginx 静态托管并反代 `/api` 到 `api:3001`。
- `@maple/shared`：`tsc -p tsconfig.json`，仅发布 `dist`，通过 `exports` 暴露 types + ESM。

### 3.3 多阶段 Docker 镜像

每个应用都有独立的 `apps/*/Dockerfile`，遵循同一模式：

- `base`：Node 22 + corepack 激活固定 pnpm 12.10.1，设置 `CI=1`、`COREPACK_NPM_REGISTRY`、`npm_config_store_dir=/pnpm/store`。
- `manifests`：只拷贝 `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`、`tsconfig.base.json` 及各子包 `package.json`，使依赖层与源码层解耦。
- `deps`：`pnpm install --frozen-lockfile --store-dir=/pnpm/store --filter "@maple/<app>..." --filter "maple"`，利用 BuildKit cache mount 复用 `/pnpm/store`。
- `build`：先 `pnpm --filter @maple/shared build`，再构建目标应用；API 额外执行 `prisma generate`。
- `runtime`：最小运行面。API 用非 root uid 1001，COPY 生产依赖树 + dist + `prisma.config.ts` + `prisma/`，WORKDIR 切到 `/app/apps/api`，ENTRYPOINT 先跑 `prisma migrate deploy` 再 `exec node dist/main.js`；Web 使用 Next standalone 产物；Admin 使用 `nginx:1.29-alpine` 托管静态资源。

所有镜像均通过 `platform: ${DOCKER_PLATFORM:-linux/arm64}` 支持 arm64/amd64 双架构，默认针对 Apple Silicon 开发机。

### 3.4 自定义基础镜像

`docker/postgres/Dockerfile` 以 `pgvector/pgvector:${PGVECTOR_TAG}` 为基底，在 builder 阶段编译安装 SCWS 1.2.3（主源 xunsearch.com，失败回退 GitHub tag）与 zhparser 2.4（固定 commit `21ee29212e9f3b3c34bafb096e184f26c84111b5`），并在 runtime 阶段精确 COPY `.so`、`.control`、`.sql`、词典文件，手工重建 soname 链接并 `ldconfig`。

### 3.5 数据持久化策略

`docker-compose.yml` 注释明确说明：**不使用命名卷**，所有持久化数据（postgres、rustfs/data、rustfs/logs）都 bind mount 到宿主机 `$DATA_DIR`（默认 `~/mosaic/data`），可通过 `.env` 的 `DATA_DIR` 覆盖。`scripts/prepare-data-dir.sh` 负责创建目录、设置属主（postgres 目录 `uid:gid=999:999`、权限 `0700`；RustFS 目录 `0777`），并提示 SELinux 标签处理。`docker compose down / down -v` 不会误删数据。

### 3.6 环境配置与 .env 管理

- `.env.example` 提供模板，`scripts/deploy.sh` 的 `ensure_env()` 在 `.env` 不存在时复制它，然后对必填密钥（`POSTGRES_PASSWORD`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`）用 `openssl rand` 随机生成，缺失项补默认值，已存在的键一律不覆盖。
- `scripts/use-env.sh` 用于切换宿主机侧 `.env`（`develop` / `production`），已有内容不同时自动备份为 `.env.bak`。
- `COMPOSE_PROFILES` 控制是否启用 `app` profile（api/web/seed），部署脚本强制设为 `app`。
- `DATABASE_URL` 在 `.env` 中指向 `localhost`（供宿主机 `pnpm dev` 使用），compose 内会重新拼装为 `postgresql://...@postgres:5432/...`。

### 3.7 服务编排与启动顺序

`docker-compose.yml` 定义 `postgres` → `db-init` → `rustfs` → `api` → `web` 的依赖链（`depends_on` + `condition`），`seed` 服务复用 api 的 `build` target 以便携带 devDependencies 执行 `prisma db seed`。`api` 的 healthcheck 调用 `/api/health` 且只看 `status=ok`（忽略 `storage=down`，避免 S3 故障导致无限重启）；`web` 健康检查请求首页；`admin` 用 wget 探测 80 端口。

### 3.8 部署脚本

`scripts/deploy.sh` 是生产部署的统一入口，支持 `up` / `down` / `restart` / `status` / `logs` / `verify` / `backup` 子命令，以及 `--no-build`、`--rebuild` 参数。其设计要点（见脚本头部注释）：

1. `.env` 不存在则自动生成，密钥全部随机，绝不使用示例值；已存在只补缺失项。
2. 启动顺序交给 compose 的 `depends_on`，脚本只等待健康检查通过，超时报错并打印诊断命令。
3. seed 在 api 健康后单独显式跑一次，保证幂等补齐。
4. 数据落在宿主机 `$DATA_DIR`，`down` 不删数据。
5. 任何一步失败都打印「怎么查日志」，不吞错误。

脚本兼容 bash 3.2（macOS 自带），不使用 mapfile / `${var^^}` / 关联数组。

### 3.9 端到端验证

`scripts/verify-api.sh` 是面向交付验收 / CI 的冒烟测试脚本，通过 curl 手工构造 Cookie（绕过 Secure Cookie 限制）、携带 CSRF Token 与 Origin，断言登录限流（5 次/分钟）、管理员会话隔离、分享链接生命周期、匿名可见性过滤、分页上限、413 体积上限、中文搜索高亮等。脚本自带自愈：所有测试数据带 `verify-<ts>` 前缀，退出时（含失败/Ctrl-C）由 `trap` 清理；命中非预期 429 时读取 `Retry-After` 自动重试最多 2 次。

## 4. 规则与约束（来自权威来源）

- **Node/pnpm 版本锁定**：`.nvmrc` 写 `22`，根 `package.json` 声明 `engines.node >=22.12` 与 `packageManager: pnpm@12.10.1`，所有 Dockerfile 固定 `PNPM_VERSION=12.10.1`。（来源：`.nvmrc`、`package.json`、各 `Dockerfile`）
- **原生构建白名单**：`pnpm-workspace.yaml` 的 `allowBuilds` 仅放行 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp`，其余保持默认阻断。（来源：`pnpm-workspace.yaml`）
- **镜像构建缓存**：所有 Dockerfile 使用 `--mount=type=cache,id=maple-pnpm-store,target=/pnpm/store` 共享 pnpm store，且 `manifests` 阶段必须包含 `pnpm-workspace.yaml`（否则 pnpm 会忽略构建脚本）。（来源：各 `Dockerfile` 注释）
- **Prisma 生成顺序**：`prisma generate` 必须在 `tsc` 之前执行，因为 schema generator 输出到 `src/generated/prisma`，被 `include: src/**/*.ts` 纳入编译。（来源：`apps/api/Dockerfile` 注释）
- **Workspace 依赖顺序**：`@maple/shared` 必须先于 api/web/admin 构建，因为它们通过 `exports` 读 `packages/shared/dist`。（来源：各 `Dockerfile` 注释）
- **数据库迁移时机**：API 镜像 ENTRYPOINT 先执行 `prisma migrate deploy`，失败则以非 0 退出，绝不带病启动；`seed` 服务依赖 `api` 健康，因为迁移在 entrypoint 里跑。（来源：`apps/api/Dockerfile`、`docker-compose.yml`）
- **平台架构**：所有服务 `platform: ${DOCKER_PLATFORM:-linux/arm64}`；x86_64 服务器需在 `.env` 设 `DOCKER_PLATFORM=linux/amd64`，不得靠 QEMU 模拟 arm64。（来源：`docker-compose.yml` 注释）
- **RustFS 凭据**：`RUSTFS_ACCESS_KEY` / `RUSTFS_SECRET_KEY` 强制复用 `.env` 的 `S3_ACCESS_KEY` / `S3_SECRET_KEY`，`${VAR:?}` 在缺失时直接让 compose 报错，绝不回退到 rustfsadmin 默认值。（来源：`docker-compose.yml` 注释）
- **数据目录归属**：postgres 目录属主给 uid 999、权限 `0700`；RustFS 目录 `0777`；`docker compose down / down -v` 不会误删数据。（来源：`scripts/prepare-data-dir.sh`、`docker-compose.yml` 注释）
- **.env 生成策略**：`scripts/deploy.sh` 的 `ensure_env()` 对必填密钥用 `openssl rand` 随机生成，已存在的键一律不动；`COMPOSE_PROFILES` 缺失或为空时补 `app`。（来源：`scripts/deploy.sh`）
- **脚本兼容性**：`deploy.sh`、`prepare-data-dir.sh`、`verify-api.sh` 均声明兼容 bash 3.2，不使用 mapfile / `${var^^}` / 关联数组。（来源：各脚本头部注释）
- **安全边界**：管理员与会话完全独立（`maple_admin_session` vs `maple_session`），`verify-api.sh` 断言管理员会话在主站 `authenticated=false`。（来源：`docker-compose.yml` 注释、`scripts/verify-api.sh`）
- **CSRF 与限流**：全局守卫要求 `X-CSRF-Token` 头等于 `maple_csrf` Cookie；登录按 username 5 次/分钟、分享解锁按 token 10 次/分钟、其余按 IP 100 次/分钟（`THROTTLE_GLOBAL_LIMIT`）。（来源：`scripts/verify-api.sh` 设计约束）
- **Trusted Proxy**：默认不信任代理，仅当 API 前有会「覆盖」XFF 的反向代理时才设 `TRUST_PROXY=1`。（来源：`docker-compose.yml` 注释）
- **Cookie Secure**：站点走 http 域名时必须显式设 `COOKIE_SECURE=false`，否则浏览器丢弃 Secure Cookie 导致登录态无法建立。（来源：`docker-compose.yml` 注释、`scripts/deploy.sh`）
