---
kind: build_system
name: pnpm monorepo 构建与容器化体系
category: build_system
scope:
    - '**'
source_files:
    - package.json
    - pnpm-workspace.yaml
    - apps/api/package.json
    - apps/web/package.json
    - packages/shared/package.json
    - docker-compose.yml
    - apps/api/Dockerfile
    - apps/web/Dockerfile
    - docker/postgres/Dockerfile
    - scripts/verify-api.sh
    - tsconfig.base.json
    - apps/api/tsconfig.build.json
    - packages/shared/tsconfig.json
    - .nvmrc
---

## 1. 总体方案

项目采用 **pnpm workspace** 管理的 Node.js monorepo，聚合三个子包：
- `@maple/shared`（共享 zod schema + z.infer 类型契约）
- `@maple/api`（NestJS 后端）
- `@maple/web`（Next.js App Router 前端）

根 `package.json` 通过 `pnpm --filter` 编排跨包脚本；Docker Compose 编排 PostgreSQL、RustFS、API、Web 四服务；每个应用各自维护独立的多阶段 Dockerfile。

Node 版本由 `.nvmrc`（22）与根 `engines.node >=22.12` 双重约束，`packageManager` 字段锁定 pnpm `12.10.1`，并通过 `corepack enable` 在 Docker 中固定安装。

## 2. 关键文件

| 文件 | 职责 |
|---|---|
| `pnpm-workspace.yaml` | 声明 `apps/*`、`packages/*` 两个工作区目录，并显式 `allowBuilds` 允许 sharp / @node-rs/argon2 / prisma / esbuild 等原生包执行安装脚本 |
| `package.json`（根） | 统一入口：`dev`、`build`、`typecheck`、`db:*`、`infra:*`、`verify:api` |
| `apps/api/package.json` | NestJS 构建 (`nest build`)、Prisma 迁移、Vitest 测试 |
| `apps/web/package.json` | Next.js 构建 (`next build`)，依赖 `output: 'standalone'` |
| `packages/shared/package.json` | 仅导出 `dist/index.js` + `dist/index.d.ts`，作为前后端唯一契约源 |
| `docker-compose.yml` | 编排 postgres、db-init、rustfs、api、web 五服务，含 healthcheck 与端口绑定策略 |
| `apps/api/Dockerfile` | API 多阶段镜像：base → manifests → deps → build → prod-deps → runtime |
| `apps/web/Dockerfile` | Web 多阶段镜像：基于 Next standalone 产物 |
| `docker/postgres/Dockerfile` | 自建 pgvector+zhparser+SCWS 镜像，builder/runtime 两阶段 |
| `scripts/verify-api.sh` | Bash 端到端冒烟脚本，覆盖认证、限流、可见性、分享、图片、系列等场景 |
| `tsconfig.base.json` | 共享 TS 编译选项（ES2023、strict、isolatedModules） |
| `apps/api/tsconfig.build.json` | 构建时排除 spec/test 文件 |

## 3. 架构与约定

### 3.1 依赖与构建顺序

根 `build` 脚本强制顺序：`@maple/shared build` → `@maple/api build` → `@maple/web build`。这是因为 api/web 都通过 `@maple/shared` 的 `exports` 字段读取 `packages/shared/dist` 产物，shared 必须先产出 JS + d.ts。

Dockerfile 同样遵循该顺序：先 `prisma generate`（生成 TypeScript client），再 `pnpm --filter @maple/shared build`，最后 `pnpm --filter @maple/api build` / `next build`。

### 3.2 多阶段镜像设计

两个应用的 Dockerfile 采用相同的五阶段模式：

1. **base**：`node:22-bookworm-slim` + corepack 固定 pnpm 12.10.1，设置 `CI=1`、`npm_config_store_dir=/pnpm/store` 复用缓存。
2. **manifests**：只拷贝 `package.json` / `pnpm-lock.yaml` / `pnpm-workspace.yaml` / `tsconfig.base.json`，让依赖层与源码层解耦。
3. **deps**：`pnpm install --frozen-lockfile`，用 `--filter "@maple/<app>..."` 仅拉取当前应用及其 workspace 依赖，避免把 next/react 或 nestjs 混入对方镜像。
4. **build**：拷贝源码并执行构建；API 额外执行 `prisma generate`。
5. **prod-deps**：对 API 单独用 `pnpm add --save-prod --lockfile-only` 把 Prisma CLI 提升为生产依赖（因为运行期需要 `prisma migrate deploy`）。
6. **runtime**：非 root 用户（uid/gid 1001），仅拷贝 `node_modules`（生产依赖）、`dist`、`prisma/` 目录。

### 3.3 环境变量注入策略

- `NEXT_PUBLIC_SITE_URL` 和 `API_INTERNAL_URL` 通过 `ARG` 在 `next build` 时烘焙进客户端产物与 `routes-manifest.json`（rewrites destination 是构建期固化的），运行期同名变量仅影响 RSC 服务端直连。
- API 的 `DATABASE_URL`、`S3_*`、`SITE_URL` 等通过 docker-compose `environment` 注入，且使用 `${VAR:?message}` 语法在缺失时直接报错，不静默回退。
- RustFS 凭据强制复用 `.env` 的 `S3_ACCESS_KEY` / `S3_SECRET_KEY`，compose 注释明确说明 `${VAR:?}` 缺失时直接报错。

### 3.4 基础设施编排

`docker-compose.yml` 定义五个服务：
- `postgres`：自建镜像 `maple/postgres:pg16-zhparser-pgvector`，端口只绑 `127.0.0.1:5432`。
- `db-init`：一次性服务，健康检查通过后以 `psql -f /init/00-extensions.sql` 幂等初始化 zhparser/vector 扩展。
- `rustfs`：S3 兼容对象存储，控制台默认关闭（`RUSTFS_CONSOLE_ENABLE=${RUSTFS_CONSOLE_ENABLE:-false}`）。
- `api`：依赖 postgres(db-init) 健康、rustfs 健康，healthcheck 调用 `/api/health` 仅校验 `status=ok`（storage=down 不判失败）。
- `web`：依赖 api 健康，healthcheck 仅要求首页返回 200（动态页即使 API 不可达也降级渲染 200）。

所有服务均声明 `platform: linux/arm64`，适配 Apple Silicon 开发机。

### 3.5 端到端验证

`scripts/verify-api.sh` 是一个自包含的 Bash 冒烟脚本，被根脚本 `pnpm verify:api` 调用。它：
- 从 `.env` 读取 `ADMIN_USERNAME` / `ADMIN_PASSWORD`（绝不打印密码）。
- 手工解析 `Set-Cookie` 头获取 `maple_session` / `maple_csrf` / `maple_share_*`，绕过 curl 的 Secure Cookie 限制。
- 自动处理 429 限流（重试最多 2 次，按 `Retry-After` 等待）。
- 所有数据带 `verify-<timestamp>` 前缀，退出时 `trap on_exit EXIT` 清理。
- 断言编号 `[01]`–`[101]` + `[S01]`–`[S18]`，汇总 PASS/FAIL 计数。

## 4. 约定与约束

- **Node/pnpm 版本锁定**：`.nvmrc` = 22，根 `engines.node >=22.12`，`packageManager` = `pnpm@12.10.1`，Dockerfile 通过 `corepack prepare "pnpm@${PNPM_VERSION}" --activate` 固定安装。
- **workspace 原生构建白名单**：`pnpm-workspace.yaml` 的 `allowBuilds` 必须显式列出 sharp、@node-rs/argon2、prisma、esbuild 等，否则 pnpm 会忽略其安装脚本（Dockerfile 注释明确指出缺了 `pnpm-workspace.yaml` 会导致运行期才报错）。
- **构建顺序不可颠倒**：shared 必须在 api/web 之前构建；API 的 `prisma generate` 必须在 tsc 之前，因为 generator 输出到 `src/generated/prisma`，tsc include 是 `src/**/*.ts`。
- **数据库连接隔离**：compose 中 API 的 `DATABASE_URL` 使用容器内主机名 `postgres`，而 `.env` 中的 `localhost` 仅供宿主机 `pnpm dev` 使用（compose 注释明确区分）。
- **安全默认值**：`TRUST_PROXY` 默认空（不信任代理），`RUSTFS_CONSOLE_ENABLE` 默认 false，`NODE_ENV=production` 下 Set-Cookie 带 Secure 标志。
- **最小权限运行**：所有镜像 runtime 阶段创建 uid/gid 1001 的 `maple` 用户，`USER 1001:1001` 切换。
- **镜像可复现**：API Dockerfile 用 `--mount=type=cache,id=maple-pnp-store,target=/pnpm/store` 共享 pnpm store 缓存；Web 镜像额外用 `--mount=type=cache,id=maple-next-cache,target=/app/apps/web/.next/cache` 缓存 Next 构建缓存。
- **PostgreSQL 镜像构建**：zhparser 固定 commit `21ee29212e9f3b3c34bafb096e184f26c84111b5`（master 会漂移，V2.3 tag 存在 bug），SCWS 主源失败时回退 GitHub tag 1.2.3。
- **TypeScript 基线**：`tsconfig.base.json` 启用 `strict`、`isolatedModules`、`target ES2023`；`packages/shared` 单独覆盖 `noEmit=false`、`declaration=true`、`outDir=dist` 以产出发布包。
- **API 启动即迁移**：Dockerfile CMD 执行 `set -e; prisma migrate deploy; exec node dist/main.js`，迁移失败直接终止容器，不启动有风险的进程。
- **健康检查差异化**：API 只看 `status=ok`（storage=down 不触发重启），Web 只看 HTTP 200（动态页可降级），postgres/rustfs 分别用 `pg_isready` 和 `curl /health`。
- **端到端脚本兼容性**：`verify-api.sh` 兼容 bash 3.2（macOS 自带），不使用 mapfile / ${var^^} / 关联数组，python3 可选（无 python3 时用 sed/grep 回退）。