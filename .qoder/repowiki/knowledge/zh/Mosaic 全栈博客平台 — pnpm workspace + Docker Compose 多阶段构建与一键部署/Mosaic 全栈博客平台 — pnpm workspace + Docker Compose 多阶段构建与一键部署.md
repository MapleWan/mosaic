---
kind: build_system
name: Mosaic 全栈博客平台 — pnpm workspace + Docker Compose 多阶段构建与一键部署
category: build_system
scope:
    - '**'
source_files:
    - package.json
    - pnpm-workspace.yaml
    - tsconfig.base.json
    - docker-compose.yml
    - apps/api/Dockerfile
    - apps/web/Dockerfile
    - apps/admin/Dockerfile
    - apps/api/package.json
    - apps/web/package.json
    - apps/admin/package.json
    - packages/shared/package.json
    - docker/postgres/Dockerfile
    - scripts/deploy.sh
    - scripts/prepare-data-dir.sh
    - scripts/use-env.sh
    - scripts/verify-api.sh
---

## 1. 构建系统总览

Mosaic 是一个基于 **pnpm workspace** 的 monorepo，聚合四个包：`@maple/api`（NestJS）、`@maple/web`（Next.js App Router）、`@maple/admin`（Vue3 + Vite）、`@maple/shared`（共享类型/Schema），并通过 **Docker Compose** 编排 PostgreSQL（含 pgvector、zhparser、SCWS 中文分词）+ RustFS 对象存储。根 `package.json` 通过 `pnpm --filter` 串联各子包的 build/dev/typecheck/db 脚本，是仓库唯一的入口编排点。

## 2. 关键文件

- 根编排：`package.json`（scripts）、`pnpm-workspace.yaml`、`tsconfig.base.json`、`.nvmrc`、`.env.example`、`.env.develop`
- 容器编排：`docker-compose.yml`（postgres / db-init / rustfs / api / seed / web / admin 服务）
- 应用镜像：`apps/api/Dockerfile`、`apps/web/Dockerfile`、`apps/admin/Dockerfile`、`apps/admin/nginx.conf`
- 自定义基础设施镜像：`docker/postgres/Dockerfile`（pgvector + zhparser + SCWS）
- 部署脚本：`scripts/deploy.sh`、`scripts/prepare-data-dir.sh`、`scripts/use-env.sh`、`scripts/verify-api.sh`
- 数据库迁移：`apps/api/prisma/schema.prisma` + `apps/api/prisma/migrations/*`

## 3. 架构与设计决策

### 3.1 pnpm workspace 依赖与构建顺序

- `pnpm-workspace.yaml` 声明 `apps/*` 与 `packages/*` 为 workspace；`allowBuilds` 显式放行 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp` 的原生安装脚本，其余默认阻断。
- `minimumReleaseAgeExclude` 豁免 `@aws-sdk/client-s3@3.1181.0` 的供应链冷却期检查。
- 根 `package.json` 的 `build` 脚本按固定顺序串行执行：`@maple/shared` → `@maple/api` → `@maple/web` → `@maple/admin`；`typecheck` 先 build shared 再 `-r typecheck`。
- 所有子包通过 `"@maple/shared": "workspace:*"` 引用共享包，shared 包以 `dist/index.js` + `dist/index.d.ts` 暴露（`exports` 字段）。shared 的 `build` 即 `tsc -p tsconfig.json`。

### 3.2 多阶段 Docker 镜像（API / Web / Admin 三件套）

三个应用的 `Dockerfile` 遵循统一模式：

1. `base`：`node:22-bookworm-slim` + `corepack enable` + 固定 `pnpm@12.10.1`（对齐根 `packageManager`），设置 `PNPM_HOME=/pnpm`、`CI=1`、`COREPACK_NPM_REGISTRY`、`npm_config_store_dir=/pnpm/store`。
2. `manifests`：只拷贝 `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`、`tsconfig.base.json` 及各子包 `package.json`，让依赖层与源码层解耦。
3. `deps`：`pnpm install --frozen-lockfile --store-dir=/pnpm/store --filter "@maple/<app>..." --filter "maple"`，仅装目标 app 及其 workspace 依赖 + 根工具链（typescript/@types/node）。
4. `build`：先 `pnpm --filter @maple/shared build`，再构建目标 app；Web 使用 Next standalone 输出，Admin 用 Vite 静态产物。
5. `runtime`：非 root 用户（uid/gid 1001，home `/home/maple`），仅拷贝生产依赖树 + dist + 必要配置。

差异点：
- API 额外有 `prod-deps` 阶段：用 `PRISMA_CLI_VERSION="$(node -p ...devDependencies.prisma)"` 从源码读取版本，`env CI= pnpm add --save-prod --lockfile-only prisma@${PRISMA_CLI_VERSION}` 把 Prisma CLI 提升为生产依赖（否则 `--prod` 会跳过 devDependency），供运行期 `prisma migrate deploy` 使用。
- API runtime 启动命令为 `sh -c "set -e; ./node_modules/.bin/prisma migrate deploy; exec node dist/main.js"`，迁移失败直接退出，绝不带病启动。
- Web runtime 入口为 `node server.js`（standalone 产物），并手动 COPY `.next/static` 与 `public`。
- Admin runtime 基于 `nginx:1.29-alpine`，COPY `dist` 到 `/usr/share/nginx/html` 并挂载 `nginx.conf` 反代 `/api` 到 `api:3001`。

### 3.3 自定义 PostgreSQL 镜像

`docker/postgres/Dockerfile` 以 `pgvector/pgvector:${PGVECTOR_TAG}` 为基底，在 `builder` 阶段编译安装 SCWS 1.2.3（主源 xunsearch.com，回退 GitHub tag）和 zhparser 2.4（固定 commit `21ee29212e9f3b3c34bafb096e184f26c84111b5`），并在 `runtime` 阶段只拷入运行时所需文件（`zhparser.so`、`zhparser.control`、`dict.utf8.xdb`、`rules.utf8.ini`、`libscws.so.1.1.0` 及符号链接），同时断言 `pg_trgm.control` 存在。构建参数 `GITHUB_CODELOAD_BASE`、`DEBIAN_MIRROR` 可覆盖下载源。

### 3.4 docker-compose 编排与服务间依赖

- `name: ${COMPOSE_PROJECT_NAME:-mosaic}`，全部服务的 `platform` 由 `DOCKER_PLATFORM` 决定（默认 `linux/arm64`，x86_64 服务器需改为 `linux/amd64`）。
- 数据持久化全部 bind mount 到宿主机 `DATA_DIR`（默认 `${HOME}/mosaic/data`），不用命名卷以便整体备份。
- 服务启动顺序：`postgres`（healthcheck 用 `pg_isready`）→ `db-init`（一次性跑 `00-extensions.sql`，`restart: no`）→ `rustfs`（healthcheck 打 `/health`）→ `api`（healthcheck 调 `/api/health`，只看 `status=ok`，忽略 `storage=down`）→ `web`（healthcheck 打首页）→ `admin`。
- `seed` 服务复用 `apps/api/Dockerfile` 的 `build` target，独立 image name `mosaic/api-seed`，随 `up` 自动幂等执行一次 `prisma db seed`。
- 环境变量强制校验：`${VAR:?message}` 语法在缺失时直接让 compose 报错（如 `POSTGRES_USER`、`S3_ACCESS_KEY`、`SHARE_SECRET` 等）。
- 开发态（项目名 `maple`）与生产态（项目名 `mosaic`）通过 `COMPOSE_PROJECT_NAME` / `IMAGE_NAMESPACE` 区分，`profiles: ["app"]` 控制是否拉起 api/web/seed。

### 3.5 一键部署脚本

`scripts/deploy.sh` 提供 `up / down / restart / status / logs / verify / backup` 子命令：

- `ensure_env`：若 `.env` 不存在则从 `.env.example` 复制；对必填项（`POSTGRES_PASSWORD`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`）随机生成十六进制串写入；对可选项（`POSTGRES_USER`、`POSTGRES_DB`、`ADMIN_USERNAME`、`S3_REGION`、`S3_BUCKET`）补默认值；根据 `uname -m` 自动纠正 `DOCKER_PLATFORM`；若 `NEXT_PUBLIC_SITE_URL` 是 http 域名且非 localhost，自动设 `COOKIE_SECURE=false`。
- `ensure_data_dir`：调用 `scripts/prepare-data-dir.sh` 创建 `$DATA_DIR/postgres`、`$DATA_DIR/rustfs/data`、`$DATA_DIR/rustfs/logs`，并把 postgres 目录 chown 给 uid/gid 999（权限 0700），RustFS 目录 chmod 0777。
- `start_stack`：`compose up -d` 后轮询 healthcheck（postgres 180s、rustfs 120s、api 240s、web 180s），最后再显式跑一次 seed。
- `backup_data`：`pg_dump` gzip 导出数据库 + tar 打包 rustfs 图片到 `$DATA_DIR/backups`。
- 兼容 bash 3.2（macOS 自带），不使用 mapfile / 关联数组。

`scripts/prepare-data-dir.sh` 支持 `--env-file` 与位置参数指定 DATA_DIR，优先级：命令行 > 环境变量 > env 文件 > `~/mosaic/data`；已存在数据目录时只修权限不动数据；检测 SELinux 并给出 `chcon` 或 `:z` 后缀建议。

## 4. 约定与约束

- **Node 版本**：根 `package.json` 的 `engines.node >= 22.12`，`pnpm` 固定 `12.10.1`（`packageManager` 字段 + `corepack prepare pnpm@12.10.1 --activate`）。
- **TypeScript**：根 `tsconfig.base.json` 启用 `strict`、`isolatedModules`、`esModuleInterop`、`resolveJsonModule`、`forceConsistentCasingInFileNames`，`noEmit: true`；各子包各自 `tsc` 或框架内置编译器产出。
- **构建顺序不可颠倒**：API Dockerfile 注释明确要求 `prisma generate` 必须在 tsc 之前（因为 generator 输出到 `src/generated`），`@maple/shared` 必须在 `@maple/api` 之前（api 通过 exports 读 `packages/shared/dist`）。
- **镜像缓存策略**：所有 Dockerfile 共用 `--mount=type=cache,id=maple-pnpm-store,target=/pnpm/store`，使 base/manifests/deps/build/runtime 各阶段复用同一份 pnpm store。
- **npm 源可覆盖**：`NPM_REGISTRY` build arg 同时影响 corepack 下载 pnpm、`pnpm install`、以及 sharp/@node-rs/argon2 预编译二进制；Prisma 引擎走 binaries.prisma.sh，不受此变量影响。
- **构建上下文**：三个应用的 Dockerfile 都以仓库根为 context，因此 `COPY packages/shared ./packages/shared` 能跨包拷贝。
- **健康检查**：API 只看 `status=ok`（不检查 storage），Web 只看 HTTP 200，Admin 用 wget 打根路径，Postgres 用 `pg_isready`，RustFS 用 curl 打 `/health`。
- **安全**：API runtime 以非 root 用户（uid 1001）运行；`.env` 生成后 `chmod 600`；数据库端口只绑定 `127.0.0.1`；RustFS 控制台默认关闭（`RUSTFS_CONSOLE_ENABLE=false`）。
- **环境变量契约**：`NEXT_PUBLIC_SITE_URL` 必须在构建期传入（烘焙进客户端产物与 routes-manifest），运行期同名变量仅用于 RSC 服务端直连；`SITE_URL` 与 `NEXT_PUBLIC_SITE_URL` 必须同源，否则 CSRF Origin 校验失败。
- **数据目录**：`docker-compose.yml` 注释明确说明首次启动前必须先跑 `bash scripts/prepare-data-dir.sh`，否则 bind mount 目录不存在导致 compose 失败。
- **Compose profile**：`COMPOSE_PROFILES=app` 才拉起 api/web/seed；deploy.sh 会自动补齐该键，避免老 .env 遗漏导致全栈起不来。
- **Prisma 迁移**：API 启动时 `prisma migrate deploy`，失败则容器以非 0 退出；seed 服务依赖 api 健康后才执行，避免 `relation does not exist`。
- **原生依赖白名单**：`pnpm-workspace.yaml` 的 `allowBuilds` 是硬性约束——未列出的包（如 sharp、prisma）在 CI 或非 allowBuilds 环境下会因「忽略构建脚本」而在运行期才报错，因此新增原生依赖时必须同步更新该列表。
