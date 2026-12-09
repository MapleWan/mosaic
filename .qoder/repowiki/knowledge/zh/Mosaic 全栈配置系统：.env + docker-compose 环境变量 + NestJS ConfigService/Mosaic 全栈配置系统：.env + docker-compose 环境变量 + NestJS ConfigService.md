---
kind: configuration_system
name: Mosaic 全栈配置系统：.env + docker-compose 环境变量 + NestJS ConfigService
category: configuration_system
scope:
    - '**'
source_files:
    - .env.example
    - .env.develop
    - docker-compose.yml
    - scripts/use-env.sh
    - scripts/deploy-production.sh
    - apps/api/src/main.ts
    - apps/api/prisma.config.ts
    - apps/api/src/common/auth/auth.constants.ts
    - apps/web/next.config.ts
    - apps/admin/vite.config.ts
    - apps/api/src/modules/settings/settings.service.ts
---

## 1. 整体方案

Mosaic 采用「三层环境配置」模式，没有引入 `@nestjs/config` 的 YAML/JSON 配置文件或 feature flag 框架，而是完全基于 `.env` 文件 + Docker Compose 变量注入 + 运行时 `process.env` / `ConfigService` 的组合。

- 顶层 `.env.example` 定义全部可配置项（含必填校验说明）；
- `.env.develop` 提供本地开发弱密码与固定值；
- `docker-compose.yml` 通过 `${VAR:?}` 语法强制缺失即报错，把中间件凭据、数据库 URL、S3 密钥等集中管理；
- NestJS API 启动时通过 `ConfigService` 读取 `TRUST_PROXY`、`THROTTLE_GLOBAL_LIMIT`、`PORT` 等运行期参数；
- Next.js 与 Vite 在构建期通过 `process.env` / `loadEnv` 读取 `API_INTERNAL_URL`、`NEXT_PUBLIC_SITE_URL`、`ADMIN_DEV_PORT` 等。

## 2. 关键文件

| 文件 | 作用 |
|---|---|
| `.env.example` | 全量配置字典，注释标注必填项与生成命令（`openssl rand -hex`） |
| `.env.develop` | 开发环境固定凭据（maple 命名空间），可提交 Git |
| `scripts/use-env.sh` | 把 `.env.develop` / `.env.production` 同步到仓库根 `.env`，已有内容不同则备份为 `.env.bak` 并 `chmod 600` |
| `docker-compose.yml` | 编排 postgres / rustfs / api / web / admin / seed，用 `${VAR:?}` 强制必填 |
| `apps/api/src/main.ts` | NestJS bootstrap，通过 `ConfigService` 读 `TRUST_PROXY`、`THROTTLE_GLOBAL_LIMIT`、`PORT` |
| `apps/web/next.config.ts` | 构建期读 `API_INTERNAL_URL` 写入 rewrites |
| `apps/admin/vite.config.ts` | 通过 `loadEnv(mode, rootDir, '')` 读 `ADMIN_DEV_PORT` / `API_INTERNAL_URL` |
| `apps/api/prisma.config.ts` | Prisma CLI 显式加载 `../../.env` 与 `.env`，再取 `DATABASE_URL` |
| `apps/api/src/common/auth/auth.constants.ts` | 从 `process.env.NODE_ENV` / `COOKIE_SECURE` 推导 Cookie 行为 |
| `scripts/deploy-production.sh` | 生产部署入口，调用 `deploy.sh up --env-file .env.production` |

## 3. 架构与约定

### 3.1 环境分组由 compose 控制
`docker-compose.yml` 顶部注释明确三个控制变量：
- `COMPOSE_PROJECT_NAME`（容器/网络名前缀，默认 `mosaic`）
- `IMAGE_NAMESPACE`（自建镜像命名空间，默认 `mosaic`）
- `COMPOSE_PROFILES`（`app` = 启动 api/web/seed；留空 = 只起中间件）

`.env.develop` 中 `COMPOSE_PROJECT_NAME=maple`、`IMAGE_NAMESPACE=maple`、`COMPOSE_PROFILES=`（空），从而与生产隔离。

### 3.2 必填项强制校验
Compose 使用 `${VAR:?message}` 语法，缺失时直接让 compose 报错拒绝启动，例如：
```
POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?POSTGRES_PASSWORD 未配置，请先在 .env 中设置}
RUSTFS_ACCESS_KEY: ${S3_ACCESS_KEY:?S3_ACCESS_KEY 未配置，请先在 .env 中设置}
SHARE_SECRET: ${SHARE_SECRET:?SHARE_SECRET 未配置（至少 32 个字符）}
```
`.env.example` 第 1 行也写明「所有「必填」项为空时 docker compose 会直接报错拒绝启动」。

### 3.3 数据目录统一挂载
`DATA_DIR` 环境变量（默认 `~/mosaic/data`）被 postgres、rustfs、api 等多个服务 bind mount 到宿主机，避免使用命名卷导致数据不可见或被 `down -v` 误删。首次启动前需执行 `bash scripts/prepare-data-dir.sh`。

### 3.4 平台与镜像参数
`DOCKER_PLATFORM` 决定 `platform:`（默认 `linux/arm64`），`NPM_REGISTRY`、`GITHUB_CODELOAD_BASE`、`DEBIAN_MIRROR` 作为 build arg 透传到各 Dockerfile，用于国内服务器现场构建加速。

### 3.5 运行时配置读取路径
- **NestJS**：`main.ts` 中 `const config = app.get(ConfigService)`，随后 `config.get<string>('TRUST_PROXY')`、`config.get<string>('THROTTLE_GLOBAL_LIMIT')`、`config.get<string>('PORT')`。
- **Auth 常量**：`auth.constants.ts` 中 `process.env.NODE_ENV === 'production'` 与 `process.env.COOKIE_SECURE` 决定 Cookie Secure 标记。
- **Prisma CLI**：`prisma.config.ts` 循环尝试 `../../.env` 和 `.env`，调用 `process.loadEnvFile(file)` 后取 `env('DATABASE_URL')`。
- **Next.js**：`next.config.ts` 中 `process.env.API_INTERNAL_URL ?? 'http://localhost:3001'`，rewrites 在 `next build` 时固化。
- **Vite**：`vite.config.ts` 中 `loadEnv(mode, fileURLToPath(new URL('../../', import.meta.url)), '')` 读取仓库根 `.env`，端口取自 `env.ADMIN_DEV_PORT ?? 5173`，代理目标优先 `env.API_PROXY_TARGET ?? env.API_INTERNAL_URL ?? 'http://localhost:3001'`。

### 3.6 站点设置（业务级配置）
除环境变量外，站点标题、描述、About Markdown、头像、社交链接等运行时配置存储在 PostgreSQL 的 `site_setting` 表（主键固定为 `'site'`），由 `SettingsService` 通过 `upsert` 维护，并通过 `/api/settings` 暴露给前端。这是「应用内配置」而非「部署配置」。

## 4. 约定与约束

- **`.env` 不入库**：`.env` 由 `scripts/use-env.sh` 从 `.env.develop` / `.env.production` 复制而来，已有内容不同时自动备份为 `.env.bak`，绝不静默覆盖。
- **敏感凭据必须非空**：`POSTGRES_PASSWORD`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY` 在 `.env.example` 中标注为必填，compose 中以 `${VAR:?}` 强制校验。
- **`SHARE_SECRET` 长度校验**：`.env.example` 注释写明「至少 32 个字符，不足会直接退出；更换后已发出的分享解锁 Cookie 全部失效」。
- **Cookie Secure 语义**：`COOKIE_SECURE` 留空 = 跟随 `NODE_ENV`（production 即加 Secure）；走 http 域名时必须显式设为 `false`，否则浏览器丢弃带 Secure 的 Cookie。
- **`TRUST_PROXY` 默认关闭**：`.env.example` 注释说明「留空（推荐默认）= 不信任任何代理头」；仅当前置反向代理会覆盖 XFF 时才设 `1`。
- **`NEXT_PUBLIC_SITE_URL` 构建期烘焙**：该值在 `next build` 时写入客户端产物，并作为 API 的 CSRF Origin 校验依据，改域名后必须重新构建 web 镜像。
- **`API_INTERNAL_URL` 双用途**：Next.js 构建期用于 rewrites destination；容器内运行期用于 RSC 服务端直连 API，两者必须一致。
- **`ADMIN_DEV_PORT` 与 `ADMIN_BIND` 两套机制**：前者是 vite dev server 端口（宿主机 `pnpm dev`），后者是 nginx 容器对宿主绑定（启用 app profile 时生效），但端口统一取 5173。
- **`DATA_DIR` 默认 `~/mosaic/data`**：postgres/rustfs 数据都 bind mount 到该目录，`docker compose down / down -v` 不会删除。
- **`COMPOSE_PROFILES` 控制应用层启停**：留空时 compose 只启动 postgres/db-init/rustfs，不启动 api/web/admin/seed。
- **`NODE_ENV` 影响 CORS**：`main.ts` 中仅在 `NODE_ENV !== 'production'` 时开启 CORS，允许 `http://localhost:3000`。
- **`COOKIE_SECURE` 默认空**：compose 中写为 `COOKIE_SECURE: ${COOKIE_SECURE:-}`，交由 NestJS 逻辑按 `NODE_ENV` 推导。

## 5. 结论

本仓库的配置系统以 `.env` + docker-compose 环境变量为核心，配合 `@nestjs/config` 的 `ConfigService` 在 NestJS 中读取运行期参数，Next/Vite 在构建期读取 `process.env`。没有独立的配置文件格式（YAML/TOML/properties）或 feature flag 框架；业务级站点设置则下沉到 PostgreSQL 的 `site_setting` 表。所有关键凭据通过 compose 的 `${VAR:?}` 语法强制校验，形成「缺失即失败」的硬性约束。