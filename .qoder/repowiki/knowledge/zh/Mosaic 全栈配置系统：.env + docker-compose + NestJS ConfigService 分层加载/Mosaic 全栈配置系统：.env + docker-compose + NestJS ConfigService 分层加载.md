---
kind: configuration_system
name: Mosaic 全栈配置系统：.env + docker-compose + NestJS ConfigService 分层加载
category: configuration_system
scope:
    - '**'
source_files:
    - .env.example
    - .env.develop
    - docker-compose.yml
    - apps/api/src/main.ts
    - apps/api/src/app.module.ts
    - apps/web/next.config.ts
    - apps/admin/vite.config.ts
    - scripts/deploy.sh
    - scripts/use-env.sh
    - scripts/deploy-production.sh
    - apps/api/src/common/http/trust-proxy.ts
    - apps/api/src/common/throttle/throttle-policy.ts
---

## 1. 整体方案

本项目采用「环境变量文件 + Docker Compose + 运行时进程内读取」的分层配置体系，没有引入 `.yaml` / `.toml` / `application.properties` 等结构化配置文件。配置来源按优先级分为三层：

- **仓库根 `.env` 文件**（由 `.env.example` 模板生成，或由 `scripts/deploy.sh` 自动补全密钥）。
- **`docker-compose.yml`** 中通过 `${VAR:?}` 语法强制必填、`${VAR:-default}` 提供默认值，并覆盖容器内的运行期变量。
- **各应用进程内**：NestJS API 使用 `@nestjs/config` 的 `ConfigService`；Next.js 与 Vite 直接读 `process.env`。

## 2. 关键文件

| 文件 | 作用 |
| --- | --- |
| `.env.example` | 所有环境变量的权威清单与注释说明，含必填/可选标记与生成命令 |
| `.env.develop` | 开发环境固定凭据（可提交 Git），供 `pnpm env:dev` 同步到 `.env` |
| `docker-compose.yml` | 编排 postgres / rustfs / api / web / admin / seed，注入环境变量、健康检查、依赖顺序 |
| `apps/api/src/main.ts` | NestJS bootstrap，读取 `TRUST_PROXY` / `PORT` / `THROTTLE_GLOBAL_LIMIT` / `API_PREFIX` |
| `apps/api/src/app.module.ts` | 注册 `ConfigModule.forRoot()`，把 `ConfigService` 注入 Prisma / S3 / Share 等服务 |
| `apps/web/next.config.ts` | 构建期读取 `API_INTERNAL_URL`，固化 Next rewrites 目标 |
| `apps/admin/vite.config.ts` | 开发期从仓库根 `.env` 读取 `ADMIN_DEV_PORT` / `API_INTERNAL_URL` 做 `/api` 代理 |
| `scripts/deploy.sh` | 部署脚本：自动生成/补全 `.env`、解析 `DATA_DIR`、等待健康、执行 seed |
| `scripts/use-env.sh` | 安全切换宿主机 `.env`（develop ↔ production），不同则先备份为 `.env.bak` |
| `scripts/deploy-production.sh` | 生产入口，仅转发到 `deploy.sh up --env-file .env.production` |
| `apps/api/src/common/http/trust-proxy.ts` | 解析 `TRUST_PROXY` 字符串为 Express trust proxy 取值 |
| `apps/api/src/common/throttle/throttle-policy.ts` | 解析 `THROTTLE_GLOBAL_LIMIT`，定义登录/分享解锁限流策略常量 |

## 3. 架构与约定

### 3.1 环境变量命名空间

- **Compose 控制变量**：`COMPOSE_PROJECT_NAME`、`IMAGE_NAMESPACE`、`COMPOSE_PROFILES`、`DOCKER_PLATFORM`、`NPM_REGISTRY`、`GITHUB_CODELOAD_BASE`、`DEBIAN_MIRROR`。
- **数据库**：`POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` / `DATABASE_URL`。
- **管理员账号**：`ADMIN_USERNAME` / `ADMIN_PASSWORD`（与站点用户隔离，seed 写入）。
- **密钥**：`SHARE_SECRET`（≥32 字符，启动时校验长度，更换后分享 Cookie 失效）。
- **Cookie 安全**：`COOKIE_SECURE`（留空跟随 `NODE_ENV`，http 域名需显式 `false`）。
- **反向代理 / 限流**：`TRUST_PROXY`（默认不信任任何代理头）、`THROTTLE_GLOBAL_LIMIT`（默认 100/min）。
- **对象存储**：`S3_ENDPOINT` / `S3_REGION` / `S3_BUCKET` / `S3_ACCESS_KEY` / `S3_SECRET_KEY` / `RUSTFS_CONSOLE_ENABLE`。
- **服务地址**：`API_INTERNAL_URL`、`NEXT_PUBLIC_SITE_URL`、`ADMIN_DEV_PORT`、`ADMIN_BIND`。
- **数据目录**：`DATA_DIR`（默认 `~/mosaic/data`，bind mount 到宿主机，`down -v` 不删）。

### 3.2 分层加载流程

1. **部署阶段**：`scripts/deploy.sh` 的 `ensure_env()` 检查 `.env` 是否存在，不存在则复制 `.env.example`；随后对 `POSTGRES_PASSWORD` / `ADMIN_PASSWORD` / `SHARE_SECRET` / `S3_ACCESS_KEY` / `S3_SECRET_KEY` 五个必填项做「为空即随机生成」，对 `POSTGRES_USER` / `POSTGRES_DB` / `ADMIN_USERNAME` / `S3_REGION` / `S3_BUCKET` 做「缺失才补默认值」，并对 `COMPOSE_PROFILES`、`DATABASE_URL`、`DOCKER_PLATFORM`、`NEXT_PUBLIC_SITE_URL`、`COOKIE_SECURE` 做智能补全。
2. **Compose 阶段**：`docker-compose.yml` 用 `${VAR:?错误提示}` 在缺失时直接让 compose 报错拒绝启动（如 `POSTGRES_PASSWORD`、`S3_ACCESS_KEY`、`SHARE_SECRET`），用 `${VAR:-default}` 提供默认值；同时根据 `COMPOSE_PROFILES=app` 决定是否拉起 api/web/seed。
3. **运行时阶段**：`apps/api/src/main.ts` 通过 `ConfigService` 读取 `TRUST_PROXY`、`PORT`、`THROTTLE_GLOBAL_LIMIT`、`NODE_ENV`，并调用 `parseTrustProxy()` 与 `resolveGlobalThrottleLimit()` 做严格解析；`next.config.ts` 与 `vite.config.ts` 在构建/开发期直接读 `process.env`。

### 3.3 前端构建期 vs 运行期分离

- `NEXT_PUBLIC_SITE_URL` 在 `next.config.ts` 中被用于 `rewrites`，**在 `next build` 时烘焙进客户端产物**，因此修改域名后必须重新构建 web 镜像。
- `API_INTERNAL_URL` 同样在构建期固化到 `routes-manifest.json`，容器构建时必须传入 `http://api:3001`，否则退化为 `localhost:3001`。
- `VITE_SITE_URL` 由 `docker-compose.yml` 作为 build arg 传给 admin 镜像，用于管理后台跳转主站。

### 3.4 安全默认值

- `TRUST_PROXY` 默认 `false`：因为 Next rewrites（httpxy）只透传客户端自带的 `X-Forwarded-For`，无条件信任等于把限流键交给攻击者。
- `THROTTLE_GLOBAL_LIMIT` 非法值（空/0/负数/小数/乱码）一律回落到默认 100，避免配置写错把站点或限流本身关掉。
- `SHARE_SECRET` 长度不足直接退出；`COOKIE_SECURE` 在 http 域名下自动被 `deploy.sh` 设为 `false`。

## 4. 约定与约束

- **`.env` 是单一事实源**：`scripts/use-env.sh` 以 `develop` / `production` 为模式，把 `.env.develop` 或 `.env.production` 复制到 `.env`；若已有 `.env` 且内容不同，先备份为 `.env.bak`，绝不静默覆盖。
- **compose 不叠加 env 文件**：`--env-file` 会替换默认 `.env`，不叠加，因此 compose 必须显式传 `--env-file .env.develop` 或 `.env.production`。
- **必填项缺失即失败**：`docker-compose.yml` 中所有必填变量都使用 `${VAR:?...}` 语法，缺失时 compose 直接报错，不会静默使用空值。
- **数据持久化走 bind mount**：postgres / rustfs 数据全部挂载到 `$DATA_DIR`，`docker compose down` / `down -v` 不会删除。
- **`NODE_ENV` 决定行为分支**：`main.ts` 中非 `production` 才启用 CORS（允许 `http://localhost:3000`）；`auth.constants.ts` 用 `NODE_ENV === 'production'` 判断是否启用 cookie secure。
- **`API_PREFIX` 默认 `api`**：`main.ts` 中 `process.env.API_PREFIX ?? 'api'` 设置全局前缀，浏览器经 Next rewrites 同源转发。
- **`ADMIN_BIND` 默认 `127.0.0.1:5173`**：管理后台容器默认只绑回环，公网部署需显式改为 PORT-only 形式。
- **`DATA_DIR` 支持 `~` 展开**：`deploy.sh` 的 `env_get` + case 逻辑把 `~` 展开为 `USER_HOME`（sudo 场景按 `SUDO_USER` 反查真实 home），默认 `~/mosaic/data`。
- **`DOCKER_PLATFORM` 按本机架构自动纠正**：x86_64 → `linux/amd64`，aarch64/arm64 → `linux/arm64`，避免 QEMU 模拟导致构建缓慢失败。
- **`COOKIE_SECURE` 与站点协议联动**：当 `NEXT_PUBLIC_SITE_URL` 为 `http://` 且不是 localhost/127.0.0.1 时，`deploy.sh` 自动补 `COOKIE_SECURE=false`，否则浏览器会丢弃带 Secure 的 Cookie。
- **限流键不依赖 IP**：`throttle-policy.ts` 明确说明登录按 `username:` 前缀计数、分享解锁按 `token:` 前缀计数，伪造 XFF 无法分桶；其余写操作仍以 IP 兜底，图片与 `/health` 豁免全局限流。
- **`trust-proxy.ts` 的解析规则**：未设置/''/false/0/off/no → false；true/on/yes → true；纯数字 → 信任最近 N 跳；其余字符串原样交给 Express（如 `loopback`、CIDR）。