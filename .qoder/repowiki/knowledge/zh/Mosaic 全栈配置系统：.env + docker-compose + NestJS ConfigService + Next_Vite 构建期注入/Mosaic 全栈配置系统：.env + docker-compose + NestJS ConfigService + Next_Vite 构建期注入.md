---
kind: configuration_system
name: Mosaic 全栈配置系统：.env + docker-compose + NestJS ConfigService + Next/Vite 构建期注入
category: configuration_system
scope:
    - '**'
source_files:
    - .env.example
    - .env.develop
    - docker-compose.yml
    - apps/api/src/main.ts
    - apps/api/src/app.module.ts
    - apps/api/src/common/auth/auth.constants.ts
    - apps/api/prisma.config.ts
    - apps/web/next.config.ts
    - apps/admin/vite.config.ts
    - scripts/use-env.sh
    - scripts/deploy-production.sh
---

## 1. 使用的系统与工具

仓库采用「纯环境变量 + 容器编排」的配置方案，没有引入集中式配置中心或 YAML/TOML 应用配置文件。核心组件包括：

- `.env` / `.env.develop` / `.env.example`：仓库根级 dotenv 文件，作为宿主机与 compose 的统一配置源。
- `docker-compose.yml`：通过 `${VAR:?message}` 语法强制必填项、`${VAR:-default}` 提供默认值，并区分开发/生产 profile（`COMPOSE_PROFILES=app`）。
- `@nestjs/config` 的 `ConfigService`：NestJS API 运行时读取配置（`main.ts`、`prisma.service.ts`、`s3.service.ts`、`csrf.guard.ts` 等）。同时代码中仍大量直接读 `process.env`（如 `NODE_ENV`、`COOKIE_SECURE`、`API_PREFIX`）。
- Prisma CLI：通过 `apps/api/prisma.config.ts` 显式 `process.loadEnvFile()` 加载 `../../.env` 与本地 `.env`，再经 `env('DATABASE_URL')` 取连接串。
- Next.js：`next.config.ts` 在**构建期**读取 `API_INTERNAL_URL` 固化到 `rewrites`；运行期通过 `NEXT_PUBLIC_SITE_URL` 暴露给客户端（RSC 服务端直连也用同名变量）。
- Vite：`apps/admin/vite.config.ts` 用 `loadEnv(mode, rootDir, '')` 读取仓库根 `.env`，决定 dev server 端口与 `/api` 代理目标。
- Shell 脚本：`scripts/use-env.sh` 负责把 `.env.develop` / `.env.production` 同步为 `.env`（带 `.bak` 备份与 `chmod 600`），`scripts/deploy-production.sh` 调用 `deploy.sh up --env-file .env.production`。

## 2. 关键文件

| 文件 | 作用 |
| --- | --- |
| `.env.example` | 完整配置字典，含必填/可选说明与生成命令 |
| `.env.develop` | 开发环境固定弱密码，可提交 Git |
| `docker-compose.yml` | 服务编排、环境变量透传、healthcheck、profile 控制 |
| `apps/api/src/main.ts` | NestJS bootstrap，读取 `TRUST_PROXY`、`THROTTLE_GLOBAL_LIMIT`、`PORT`、`API_PREFIX` |
| `apps/api/src/app.module.ts` | 注册 `ConfigModule` 供 DI 注入 |
| `apps/api/src/common/auth/auth.constants.ts` | `isProduction()`、`isCookieSecure()` 解析 `NODE_ENV` / `COOKIE_SECURE` |
| `apps/api/prisma.config.ts` | Prisma CLI 加载 `.env` 并取 `DATABASE_URL` |
| `apps/web/next.config.ts` | 构建期 `API_INTERNAL_URL` 固化 rewrites |
| `apps/admin/vite.config.ts` | `loadEnv` 读 `ADMIN_DEV_PORT` / `API_INTERNAL_URL` |
| `scripts/use-env.sh` | 切换宿主机 `.env` 环境 |
| `scripts/deploy-production.sh` | 生产部署入口 |

## 3. 架构与约定

### 3.1 分层方式

1. **compose 层**：`docker-compose.yml` 是唯一的编排入口，所有服务的环境变量都从 `.env` 或 `--env-file` 传入，并通过 `${VAR:?}` 在缺失时立即报错，避免静默使用默认值。
2. **应用层**：NestJS 通过 `ConfigService` 统一读取（`main.ts`、`prisma.service.ts`、`s3.service.ts`、`csrf.guard.ts`），但部分逻辑仍直接访问 `process.env`（`auth.constants.ts`、`main.ts` 的 `API_PREFIX`），属于混合模式。
3. **前端构建期**：Next 的 `rewrites` 与 Vite 的 `server.proxy` 都在**构建/启动阶段**读取环境变量，因此 `API_INTERNAL_URL`、`NEXT_PUBLIC_SITE_URL`、`ADMIN_DEV_PORT` 必须在构建前就位。
4. **Prisma 工具链**：CLI 不自动读 `.env`，需 `prisma.config.ts` 手动 `process.loadEnvFile()`。

### 3.2 环境分组策略

- 通过 `COMPOSE_PROJECT_NAME` 与 `IMAGE_NAMESPACE` 区分 `maple`（开发）与 `mosaic`（生产）两组镜像/网络。
- `COMPOSE_PROFILES=app` 决定是否启动 api/web/admin/seed；留空则只起 postgres/db-init/rustfs 中间件。
- `.env.develop` 明确注释“凭据是固定的本地开发弱密码，禁止用于任何生产环境”，而 `.env.example` 要求必填项为空时 compose 拒绝启动。

### 3.3 密钥与敏感信息

- `SHARE_SECRET`：分享链接签名密钥，至少 32 字符，启动时校验长度，不足直接退出；更换后已发出的 Cookie 失效。
- `LLM_CONFIG_SECRET`：用户 LLM API Key 加密密钥，留空返回 503 `LLM_SECRET_UNAVAILABLE`；更换后旧 Key 无法解密。
- `POSTGRES_PASSWORD`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`、`ADMIN_PASSWORD` 均为必填，compose 中以 `${VAR:?}` 强制非空。
- `COOKIE_SECURE` 支持 `true/false/yes/no/on/off` 字符串，留空跟随 `NODE_ENV`。

### 3.4 安全相关默认值

- `TRUST_PROXY` 默认空 = 不信任任何代理头，防止伪造 XFF 绕过限流。
- `LLM_ALLOW_PRIVATE_BASE_URL` 默认关闭，阻止 SSRF 探测内网地址。
- `DATA_DIR` 默认 `~/mosaic/data`，持久化数据 bind mount 到宿主机，`docker compose down -v` 不会误删。
- `ADMIN_BIND` 默认 `127.0.0.1:5173`，后台仅回环暴露。

## 4. 约定与约束

- **必填项校验**：`docker-compose.yml` 对 `POSTGRES_USER/PASSWORD/DB`、`S3_ACCESS_KEY/SECRET_KEY`、`ADMIN_USERNAME/PASSWORD`、`SHARE_SECRET` 等使用 `${VAR:?message}`，缺失时 compose 直接报错退出（由 compose 强制执行）。
- **`.env` 切换保护**：`scripts/use-env.sh` 在覆盖 `.env` 前先 `cmp -s` 比较，不同则先 `cp -p .env .env.bak`，并以 `chmod 600` 限制权限（由脚本强制执行）。
- **域名一致性**：`NEXT_PUBLIC_SITE_URL` 同时被 Next 构建期（CSRF Origin 校验）、web 运行期（RSC 直连）和 api 运行期（`SITE_URL`）使用，compose 中三者同源取值，注释明确要求“必须与 web 构建期的 NEXT_PUBLIC_SITE_URL 完全一致”。
- **构建期固化**：`next.config.ts` 注释指出 `rewrites` 在 `next build` 时固化，容器构建必须传入 `API_INTERNAL_URL=http://api:3001`，否则镜像内会代理到 `localhost`（由 Next 行为强制执行）。
- **Vite 代理 Host 保持**：`vite.config.ts` 设置 `changeOrigin: false`，注释说明不改写 Host 才能让浏览器 Origin 与 API Host 一致从而通过 CSRF 守卫（由 CSRF 守卫逻辑强制执行）。
- **Cookie Secure 语义**：`auth.constants.ts` 的 `isCookieSecure()` 将 `COOKIE_SECURE` 的多种真/假字符串归一化，留空回退 `NODE_ENV === 'production'`；`.env.example` 警告公网 http 域名下带 Secure 的 Cookie 会被浏览器丢弃导致登录失败。
- **数据库 URL 双份**：`.env` 中的 `DATABASE_URL` 指向 `localhost:5432` 仅供宿主机 `pnpm dev` / prisma 使用；compose 中 api 服务重新拼装为 `postgresql://...@postgres:5432/...`（由 compose environment 覆盖）。
- **Prisma CLI 需显式加载 env**：`prisma.config.ts` 循环尝试 `../../.env` 与 `.env` 并 `process.loadEnvFile()`，因为 Prisma CLI 不自动读取 dotenv（由该文件逻辑强制执行）。
- **默认值约定**：`PORT` 默认 3001、`THROTTLE_GLOBAL_LIMIT` 默认 100、`ADMIN_DEV_PORT` 默认 5173、`DOCKER_PLATFORM` 默认 `linux/arm64`、`NPM_REGISTRY` 默认 `https://registry.npmjs.org`、`DATA_DIR` 默认 `~/mosaic/data`，均在 `.env.example` 与 compose 中成对出现。

## 5. 观察到的不一致点

- NestJS 内部存在两套配置读取方式并存：`main.ts`、`auth.constants.ts` 直接读 `process.env`，而 `prisma.service.ts`、`s3.service.ts`、`csrf.guard.ts` 通过 `ConfigService` 注入。两者来源相同（dotenv → process.env），但风格不统一。
- `main.ts` 中 `API_PREFIX` 直接从 `process.env` 读取，未走 `ConfigService`，与其他模块不一致。
- 没有统一的 schema 校验层（如 zod/env-schema）来集中校验必填项，校验分散在 `.env.example` 注释、compose `${VAR:?}` 与个别运行时检查中。