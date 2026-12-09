---
kind: configuration_system
name: Mosaic 全栈配置系统：.env + docker-compose + NestJS ConfigModule 分层加载
category: configuration_system
scope:
    - '**'
source_files:
    - docker-compose.yml
    - .env.example
    - .env.develop
    - apps/api/src/app.module.ts
    - apps/api/src/main.ts
    - apps/web/next.config.ts
    - apps/admin/vite.config.ts
    - apps/api/package.json
---

## 1. 使用的系统与工具

- **环境变量文件**：仓库根目录的 `.env` / `.env.example` / `.env.develop`，通过 `docker compose --env-file` 或脚本 `pnpm env:dev` 选择。
- **容器编排**：`docker-compose.yml` 使用 `${VAR:?}` 语法强制必填变量缺失时直接报错拒绝启动；通过 `COMPOSE_PROJECT_NAME`、`IMAGE_NAMESPACE`、`COMPOSE_PROFILES` 三个控制变量切换「开发（maple）/生产（mosaic）」两套环境。
- **NestJS API**：`@nestjs/config` 的 `ConfigModule.forRoot({ isGlobal: true, envFilePath: ['../../.env', '.env'] })` 作为全局配置源，模块内通过 `ConfigService.get<string>('X')` 读取。
- **Next.js Web**：构建期通过 `process.env.API_INTERNAL_URL`、`NEXT_PUBLIC_SITE_URL` 注入 `next.config.ts` 的 `rewrites`，产物为 standalone 模式。
- **Vue3 管理后台**：Vite 用 `loadEnv(mode, root, '')` 从仓库根 `.env` 读取 `ADMIN_DEV_PORT`、`API_INTERNAL_URL` 等，生产由 nginx 反代 `/api → api:3001`。
- **Prisma**：数据库连接字符串来自 `DATABASE_URL`，迁移与 seed 在 `apps/api/prisma/seed.ts` 中执行。

## 2. 关键文件

- `docker-compose.yml` — 所有服务的环境变量来源，含强制校验与 profile 隔离。
- `.env.example` — 全部可配项清单及注释说明（必填标记、生成命令、安全注意事项）。
- `.env.develop` — 开发环境固定弱密码与 `maple` 命名空间，可提交 Git。
- `apps/api/src/app.module.ts` — `ConfigModule.forRoot` 注册，`envFilePath` 指向仓库根 `.env`。
- `apps/api/src/main.ts` — bootstrap 阶段读取 `TRUST_PROXY`、`THROTTLE_GLOBAL_LIMIT`、`PORT`、`API_PREFIX`。
- `apps/web/next.config.ts` — 构建期 `API_INTERNAL_URL` 固化到 rewrites。
- `apps/admin/vite.config.ts` — Vite 用 `loadEnv` 读取 `ADMIN_DEV_PORT`、`API_INTERNAL_URL`。
- `apps/api/package.json` — Prisma seed 入口 `tsx prisma/seed.ts`。

## 3. 架构与约定

### 3.1 三层加载顺序

1. **compose 层**：`docker-compose.yml` 中的 `${VAR:?}` 先做存在性校验，再通过 `environment:` 把变量注入容器进程。`COMPOSE_PROFILES=app` 决定是否拉起 api/web/admin/seed。
2. **应用层**：NestJS 的 `ConfigModule` 从 `../../.env` 和 `.env` 加载；容器运行时则直接读进程环境变量（`process.env` 或 `ConfigService`）。`main.ts` 中 `process.env.API_PREFIX ?? 'api'` 是少数直接读 `process.env` 的地方。
3. **前端构建层**：Next 的 `next.config.ts` 与 Vite 的 `vite.config.ts` 都在构建期读取环境变量并烘焙进产物（standalone 输出、rewrites、代理目标）。

### 3.2 开发 vs 生产双环境

- 开发：`.env.develop` 定义 `COMPOSE_PROJECT_NAME=maple`、`IMAGE_NAMESPACE=maple`、`DATA_DIR=~/mosaic/data-develop`，`COMPOSE_PROFILES` 留空只启动 postgres/db-init/rustfs，api/web/admin 在宿主机通过 `pnpm dev` 运行。
- 生产：`.env`（或 `.env.production`）定义 `mosaic` 命名空间，`COMPOSE_PROFILES=app` 拉起整栈，`NODE_ENV=production` 关闭 CORS 并启用 Cookie Secure 默认行为。

### 3.3 密钥与敏感项

- `POSTGRES_PASSWORD`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`、`SHARE_SECRET`、`ADMIN_PASSWORD` 均为必填，compose 中用 `${VAR:?}` 强制非空。
- `SHARE_SECRET` 至少 32 字符，更换后已发出的分享解锁 Cookie 失效（见 `.env.example` 注释）。
- `COOKIE_SECURE` 留空跟随 `NODE_ENV`；http 域名部署时必须显式设为 `false`，否则浏览器丢弃 Secure Cookie。

### 3.4 反向代理与限流

- `TRUST_PROXY` 默认空（不信任任何代理头），仅当前置 Caddy/Nginx 会覆盖 XFF 时才设为 `1`；`parseTrustProxy` 解析为 `false` / `'loopback'` / CIDR。
- `THROTTLE_GLOBAL_LIMIT` 默认 100 次/分钟，图片读取与 `/health` 豁免；登录按 username、分享解锁按 token 单独计数。

### 3.5 数据持久化

- 所有持久化数据 bind mount 到宿主机 `DATA_DIR`（默认 `~/mosaic/data`），不用 Docker 命名卷，便于备份与整体拷贝。

## 4. 约定与约束

- **必填变量必须非空**：`docker-compose.yml` 中所有关键变量使用 `${VAR:?错误信息}` 语法，缺失时 compose 直接报错退出，不会回退到镜像默认值（如 RustFS 的 `rustfsadmin`）。
- **`DATABASE_URL` 双份**：`.env` 中指向 `localhost:5432` 供宿主机 `pnpm dev` 使用；容器内 `api` 服务重新拼装为 `postgresql://...@postgres:5432/...?schema=public`。
- **`NEXT_PUBLIC_SITE_URL` 同源**：API 的 `SITE_URL` 与 web 的 `NEXT_PUBLIC_SITE_URL` 取同一值，用于 CSRF Origin 校验与分享链接签名；修改域名后必须重新构建 web 镜像。
- **`API_INTERNAL_URL` 构建期固化**：`next.config.ts` 的 `rewrites` 在 `next build` 时写入 `routes-manifest.json`，容器构建必须传入 `API_INTERNAL_URL=http://api:3001`，否则降级到 `localhost:3001`（容器内不可达）。
- **Admin 端口统一**：`ADMIN_DEV_PORT`（vite dev）与 `ADMIN_BIND`（nginx 容器）都固定为 5173，两者互斥，不会同时监听。
- **Cookie Secure 语义**：`COOKIE_SECURE` 留空 = 跟随 `NODE_ENV`；生产即加 `Secure`，但 http 域名下浏览器会丢弃，需显式 `false`。
- **`envFilePath` 顺序**：`['../../.env', '.env']`，优先仓库根 `.env`，其次应用目录 `.env`。
- **Seed 依赖健康探针**：`seed` 服务 `depends_on.api.condition: service_healthy`，因为迁移在 api entrypoint 中执行，seed 必须在表建好后才跑。
- **平台变量**：所有服务的 `platform` 由 `DOCKER_PLATFORM` 决定，默认 `linux/arm64`；x86_64 云服务器需显式设为 `linux/amd64`，禁止靠 QEMU 模拟。
