---
kind: configuration_system
name: Maple 全栈博客平台配置系统（.env + docker-compose + NestJS ConfigModule）
category: configuration_system
scope:
    - '**'
source_files:
    - .env.example
    - .env.develop
    - docker-compose.yml
    - apps/api/src/app.module.ts
    - apps/api/src/main.ts
    - apps/api/prisma.config.ts
    - apps/web/next.config.ts
    - apps/admin/vite.config.ts
    - scripts/use-env.sh
---

## 1. 使用的系统与工具

- **环境变量文件**：仓库根目录的 `.env`、`.env.example`、`.env.develop` 作为配置源；生产环境通过 `docker compose --env-file .env.production` 切换。
- **Docker Compose**：`docker-compose.yml` 是唯一的编排入口，用 `${VAR:?message}` 语法强制必填项缺失时直接报错，拒绝静默回退到默认值。
- **NestJS 运行时配置**：`@nestjs/config` 的 `ConfigModule.forRoot({ envFilePath: ['../../.env', '.env'], isGlobal: true })` 在 API 进程内加载 `.env`，并通过 `ConfigService` 注入到各模块。
- **Prisma CLI 配置**：`apps/api/prisma.config.ts` 显式调用 `process.loadEnvFile()` 加载 `../../.env` 与本地 `.env`，再读取 `DATABASE_URL`。
- **前端构建期配置**：Next.js 通过 `next.config.ts` 读取 `process.env.API_INTERNAL_URL`；Vite 通过 `loadEnv(mode, root, '')` 读取仓库根 `.env`；两者都在 `next build` / `vite build` 阶段把值烘焙进产物。
- **脚本辅助**：`scripts/use-env.sh` 提供 `develop | production` 两种模式，把 `.env.develop` / `.env.production` 同步为 `.env`，并在覆盖前备份为 `.env.bak`，同时 `chmod 600` 保护权限。

## 2. 关键文件

| 文件 | 作用 |
|---|---|
| `.env.example` | 完整配置清单，含必填/可选标记与生成命令（`openssl rand -hex`） |
| `.env.develop` | 开发环境固定弱密码配置，可提交 Git |
| `docker-compose.yml` | 服务编排、环境变量注入、健康检查、依赖顺序 |
| `apps/api/src/app.module.ts` | `ConfigModule.forRoot` 注册，全局 `ConfigService` |
| `apps/api/src/main.ts` | bootstrap 中读取 `TRUST_PROXY`、`THROTTLE_GLOBAL_LIMIT`、`PORT`、`API_PREFIX` |
| `apps/api/prisma.config.ts` | Prisma CLI 手动加载 `.env` 并解析 `DATABASE_URL` |
| `apps/web/next.config.ts` | 构建期 `API_INTERNAL_URL` → rewrites destination |
| `apps/admin/vite.config.ts` | 开发期 `ADMIN_DEV_PORT`、`API_INTERNAL_URL` → proxy target |
| `scripts/use-env.sh` | 宿主机侧 `.env` 切换脚本 |

## 3. 架构与约定

### 3.1 三层配置来源

1. **Compose 层**：`docker-compose.yml` 中的 `environment:` 段把 `.env` 变量注入容器进程。所有敏感项使用 `${VAR:?错误提示}` 形式，缺失即中止启动。
2. **应用层**：NestJS 通过 `ConfigService` 读取 `TRUST_PROXY`、`THROTTLE_GLOBAL_LIMIT`、`PORT`、`NODE_ENV`、`COOKIE_SECURE`、`SITE_URL`、`ADMIN_USERNAME`、`ADMIN_PASSWORD`、`SHARE_SECRET` 等键；Prisma 通过 `prisma.config.ts` 读取 `DATABASE_URL`。
3. **构建期层**：Next.js 与 Vite 在 `build` 阶段从 `process.env` 取值并固化进产物（`NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL`、`VITE_SITE_URL`），因此这些值必须在镜像构建时传入，运行期修改无效。

### 3.2 环境变量命名约定

- **数据库**：`POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` / `DATABASE_URL`。
- **对象存储**：`S3_ENDPOINT` / `S3_REGION` / `S3_BUCKET` / `S3_ACCESS_KEY` / `S3_SECRET_KEY` / `RUSTFS_CONSOLE_ENABLE`。
- **站点地址**：`NEXT_PUBLIC_SITE_URL`（对外站点，CSRF Origin 校验依据）、`API_INTERNAL_URL`（容器内 api 服务名）、`ADMIN_DEV_PORT`、`ADMIN_BIND`。
- **安全**：`SHARE_SECRET`（≥32 字符，长度不足时退出）、`COOKIE_SECURE`、`TRUST_PROXY`、`THROTTLE_GLOBAL_LIMIT`。
- **管理员账号**：`ADMIN_USERNAME` / `ADMIN_PASSWORD`（由 seed 写入，与站点用户隔离）。
- **构建**：`DOCKER_PLATFORM`、`NPM_REGISTRY`、`GITHUB_CODELOAD_BASE`、`DEBIAN_MIRROR`。

### 3.3 必填项强制策略

`docker-compose.yml` 对以下键使用 `${VAR:?...}` 占位符，compose 解析失败即拒绝启动：
`POSTGRES_USER`、`POSTGRES_PASSWORD`、`POSTGRES_DB`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`、`S3_REGION`、`S3_BUCKET`、`ADMIN_USERNAME`、`ADMIN_PASSWORD`、`SHARE_SECRET`。
此外 `.env.example` 注释明确说明「所有必填项为空时 docker compose 会直接报错拒绝启动」。

### 3.4 开发/生产双环境

- 开发：`COMPOSE_PROJECT_NAME=maple`、`IMAGE_NAMESPACE=maple`、`COMPOSE_PROFILES=`（空，只起中间件）、`DATA_DIR=~/mosaic/data-develop`、`COOKIE_SECURE=false`。
- 生产：`COMPOSE_PROJECT_NAME=mosaic`、`IMAGE_NAMESPACE=mosaic`、`COMPOSE_PROFILES=app`、`DATA_DIR` 指向持久化目录。
- 宿主机侧通过 `bash scripts/use-env.sh develop|production` 切换 `.env`，已有内容会被备份为 `.env.bak`。

### 3.5 前后端同源代理约定

- Next.js 的 `rewrites` 把 `/api/:path*` 转发到 `API_INTERNAL_URL`，该值在 `next build` 时固化，容器内必须传 `http://api:3001`。
- Vite dev server 的 proxy target 优先取 `API_PROXY_TARGET`，其次 `API_INTERNAL_URL`，最后 `http://localhost:3001`，且 `changeOrigin: false` 以保持 CSRF 同源判定。
- API 默认不信任代理（`TRUST_PROXY` 为空 = false），仅当前置反向代理会覆盖 XFF 时才启用。

## 4. 约定与约束

- **必填项缺失即失败**：`docker-compose.yml` 中 `${VAR:?...}` 强制要求，见第 50–52、103–104、153–163 行。
- **`SHARE_SECRET` 至少 32 字符**：`.env.example` 注释写明「启动时校验长度，不足会直接退出」。
- **`NEXT_PUBLIC_SITE_URL` 与 `SITE_URL` 必须一致**：`docker-compose.yml` 注释指出「必须与 web 构建期的 NEXT_PUBLIC_SITE_URL 完全一致，故同源取值」。
- **Cookie Secure 与 http 域名冲突**：`.env.example` 注释说明带 Secure 的 Cookie 只在 https/localhost 下允许回传，公网 http 域名下必须显式设为 `false`。
- **`TRUST_PROXY` 默认关闭**：`main.ts` 与 `docker-compose.yml` 注释均强调 Next rewrites 不追加真实 IP，信任它等于把限流键交给攻击者。
- **数据目录 bind mount**：`docker-compose.yml` 注释说明所有持久化数据（postgres/rustfs/logs）都 bind mount 到宿主机 `DATA_DIR`，不用命名卷以便整体拷走备份。
- **`.env` 切换不静默覆盖**：`scripts/use-env.sh` 在目标已存在且内容不同时先备份为 `.env.bak`，否则退出。
- **Prisma CLI 需手动加载 `.env`**：`prisma.config.ts` 注释说明 Prisma CLI 不自动读取 `.env`，需显式 `process.loadEnvFile()`。
- **构建期变量不可运行期更改**：`next.config.ts` 与 `docker-compose.yml` 注释指出 `rewrites` 在 `next build` 时固化，改域名后必须重新构建 web 镜像。
- **`COOKIE_SECURE` 留空跟随 `NODE_ENV`**：`docker-compose.yml` 注释说明留空 = 跟随 `NODE_ENV=production`。
- **`COMPOSE_PROFILES` 控制 app 服务启停**：`docker-compose.yml` 顶部注释说明 `COMPOSE_PROFILES=app` 才启动 api/web/seed，留空只起中间件。
