---
kind: configuration_system
name: Mosaic 全栈配置系统：.env + docker-compose + NestJS ConfigModule + Next/Vite 构建期注入
category: configuration_system
scope:
    - '**'
source_files:
    - .env.example
    - .env.develop
    - docker-compose.yml
    - apps/api/src/app.module.ts
    - apps/api/src/main.ts
    - apps/web/next.config.ts
    - apps/admin/vite.config.ts
    - apps/api/prisma.config.ts
    - scripts/use-env.sh
---

## 1. 使用的系统与工具

仓库采用「纯环境变量 + 容器编排」的配置方式，没有引入 `.yaml`/`.toml` 形式的运行时配置文件。核心组件包括：

- **dotenv**：通过 `process.loadEnvFile()`（Prisma）与 Vite 的 `loadEnv` 读取 `.env*`。
- **docker-compose.yml**：作为唯一的编排入口，用 `${VAR:?message}` 语法强制必填项非空，缺失即拒绝启动。
- **@nestjs/config**：NestJS API 侧通过 `ConfigModule.forRoot({ envFilePath: ['../../.env', '.env'] })` 加载环境变量，并以 `ConfigService` 注入到各模块。
- **Next.js / Vite 构建期注入**：前端通过 `process.env.NEXT_PUBLIC_*`、`VITE_*` 在 build 时烘焙进产物。
- **scripts/use-env.sh**：在宿主机侧把 `.env.develop` / `.env.production` 同步为根 `.env`，供 `pnpm dev`、`prisma` CLI 使用。

## 2. 关键文件

| 文件 | 作用 |
| --- | --- |
| `.env.example` | 所有环境变量的权威清单，含必填标记与生成命令说明 |
| `.env.develop` | 开发环境固定凭据（可提交），项目名 `maple`，数据目录 `~/mosaic/data-develop` |
| `docker-compose.yml` | 编排 postgres / rustfs / api / web / admin / seed，强制校验必填变量 |
| `apps/api/src/app.module.ts` | `ConfigModule.forRoot` 注册，`envFilePath` 指向 monorepo 根 `.env` |
| `apps/api/src/main.ts` | 从 `ConfigService` 读取 `TRUST_PROXY`、`THROTTLE_GLOBAL_LIMIT`、`PORT` |
| `apps/web/next.config.ts` | 构建期读 `API_INTERNAL_URL` 固化 rewrites |
| `apps/admin/vite.config.ts` | 用 `loadEnv` 读 `ADMIN_DEV_PORT`、`API_INTERNAL_URL` |
| `apps/api/prisma.config.ts` | 显式 `process.loadEnvFile(['../../.env', '.env'])` 再取 `DATABASE_URL` |
| `scripts/use-env.sh` | 切换宿主机 `.env`，已有不同内容时备份为 `.env.bak` 并 `chmod 600` |

## 3. 架构与约定

### 3.1 三层配置来源（按优先级叠加）

1. **compose 层**：`docker-compose.yml` 中每个 service 的 `environment:` 段把 `.env` 中的键映射为容器内环境变量；缺失时用 `${VAR:-default}` 提供默认值，必填项用 `${VAR:?error}` 直接报错。
2. **应用层**：NestJS 通过 `ConfigService.get('KEY')` 读取（如 `TRUST_PROXY`、`THROTTLE_GLOBAL_LIMIT`、`PORT`、`SITE_URL`、`ADMIN_USERNAME`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`COOKIE_SECURE`）。这些值全部由 compose 注入，不硬编码。
3. **构建期层**：Next 的 `rewrites()` 和 Vite 的 `server.proxy` 在 build 时读取 `process.env`，因此 `API_INTERNAL_URL`、`NEXT_PUBLIC_SITE_URL`、`ADMIN_DEV_PORT` 必须在构建阶段传入（compose 的 `build.args` 或 `environment` 同名变量同时覆盖运行期）。

### 3.2 环境分组策略

- 通过 `COMPOSE_PROJECT_NAME`、`IMAGE_NAMESPACE`、`COMPOSE_PROFILES` 三个变量区分「开发（maple，只起中间件）」与「生产（mosaic，启用 app profile 拉起全栈）」。
- `.env.develop` 中 `COMPOSE_PROFILES=` 留空 → compose 只启动 postgres / db-init / rustfs；宿主机跑 `pnpm dev`。
- 生产形态用 `--env-file .env.production`（示例未提交，需自行创建）。

### 3.3 密钥与敏感项处理

- 所有密码/密钥（`POSTGRES_PASSWORD`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`）在 `.env.example` 中标注「必填」，并在 compose 中用 `${VAR:?...}` 强制非空。
- `SHARE_SECRET` 长度不足 32 字符时 API 启动即退出（见 `.env.example` 注释）。
- `scripts/use-env.sh` 在写入 `.env` 后执行 `chmod 600`，限制文件权限。
- 管理后台账号与站点用户完全隔离（`ADMIN_USERNAME`/`ADMIN_PASSWORD` 仅用于 `/admin/*`）。

### 3.4 安全相关配置

- `TRUST_PROXY`：默认空 = 不信任任何代理头；仅在前置反向代理会「覆盖」XFF 时才设为 `1` 或 CIDR。
- `COOKIE_SECURE`：留空跟随 `NODE_ENV=production`；http 域名部署时必须显式设为 `false`，否则浏览器丢弃 Secure Cookie。
- `THROTTLE_GLOBAL_LIMIT`：默认 100 次/分钟，图片读取与 `/health` 豁免。
- `NEXT_PUBLIC_SITE_URL`：既用于 Next 构建期 rewrites，也作为 API 侧 CSRF Origin 校验依据，两者必须一致。

### 3.5 数据持久化

- 所有持久化数据（postgres 数据卷、rustfs 数据与日志）都 bind mount 到宿主机 `DATA_DIR`（默认 `~/mosaic/data`），而非命名卷，便于整体备份。
- `docker/postgres/init/00-extensions.sql` 由 `db-init` 服务幂等执行一次。

## 4. 约定与约束

- **规则 1**：所有必填环境变量（`POSTGRES_USER/PASSWORD/DB`、`S3_ACCESS_KEY/SECRET_KEY`、`ADMIN_USERNAME/PASSWORD`、`SHARE_SECRET`）在 compose 中用 `${VAR:?...}` 声明，缺失时 `docker compose up` 直接失败，绝不回退到镜像默认值。（来源：`docker-compose.yml` 中各 service 的 `environment:` 段）
- **规则 2**：`SHARE_SECRET` 长度至少 32 字符，不足则 API 启动即退出；更换后已发出的分享解锁 Cookie 全部失效。（来源：`.env.example` 注释）
- **规则 3**：`NEXT_PUBLIC_SITE_URL` 与 API 侧 `SITE_URL` 必须保持一致，否则 CSRF Origin 校验失败。（来源：`docker-compose.yml` 中 api 服务对 `SITE_URL: ${NEXT_PUBLIC_SITE_URL}` 的赋值及注释）
- **规则 4**：`API_INTERNAL_URL` 在 Next 构建期被固化进 `routes-manifest.json`，容器构建必须传入 `API_INTERNAL_URL=http://api:3001`，否则 rewrites 退化为 `localhost:3001`。（来源：`apps/web/next.config.ts` 注释）
- **规则 5**：宿主机侧 `pnpm dev` / `prisma` 依赖根 `.env`，通过 `bash scripts/use-env.sh <develop|production>` 切换；脚本检测到目标与现有 `.env` 不同时先备份为 `.env.bak`，绝不静默覆盖。（来源：`scripts/use-env.sh`）
- **规则 6**：`.env` 文件权限在切换后被设置为 `600`。（来源：`scripts/use-env.sh` 末尾 `chmod 600`）
- **规则 7**：NestJS 的 `ConfigModule.forRoot` 显式指定 `envFilePath: ['../../.env', '.env']`，优先读取 monorepo 根 `.env`，其次 apps/api 本地 `.env`。（来源：`apps/api/src/app.module.ts`）
- **规则 8**：Prisma CLI 不自动读取 `.env`，需在 `prisma.config.ts` 中手动 `process.loadEnvFile` 后再取 `DATABASE_URL`。（来源：`apps/api/prisma.config.ts` 注释）
- **规则 9**：`TRUST_PROXY` 默认不信任任何代理头；Next rewrites 只透传客户端自带的 X-Forwarded-For，信任它等于把限流键交给攻击者。（来源：`apps/api/src/main.ts` 与 `docker-compose.yml` 注释）
- **规则 10**：Cookie 的 `Secure` 标记在 http 域名下必须显式设为 `false`，否则浏览器丢弃 Cookie 导致登录态无法建立。（来源：`.env.example` 与 `docker-compose.yml` 注释）
- **规则 11**：`COMPOSE_PROFILES` 为空时 compose 只启动中间件（postgres/db-init/rustfs），app profile 才拉起 api/web/admin/seed。（来源：`docker-compose.yml` 顶部注释）
- **规则 12**：`DOCKER_PLATFORM` 决定镜像平台，默认 `linux/arm64`；x86_64 云服务器必须显式设为 `linux/amd64`，避免 QEMU 模拟导致构建缓慢失败。（来源：`.env.example` 与 `docker-compose.yml` 注释）
