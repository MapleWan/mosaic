---
kind: configuration_system
name: Mosaic Monorepo 配置系统：.env + docker-compose + NestJS ConfigModule 分层
category: configuration_system
scope:
    - '**'
source_files:
    - .env.example
    - .env.develop
    - docker-compose.yml
    - apps/api/src/app.module.ts
    - apps/api/src/main.ts
    - apps/api/src/common/http/trust-proxy.ts
    - apps/api/src/common/throttle/throttle-policy.ts
    - apps/api/prisma.config.ts
    - apps/web/next.config.ts
    - scripts/use-env.sh
---

## 1. 使用的系统与工具

- **环境变量文件**：`.env`（运行时）、`.env.example`（模板）、`.env.develop`（开发固定凭据，可提交）。
- **容器编排**：`docker-compose.yml` 通过 `${VAR:?msg}` 语法强制必填项缺失时直接报错退出，不静默回退。
- **NestJS 配置加载**：`@nestjs/config` 的 `ConfigModule.forRoot({ envFilePath: ['../../.env', '.env'] })`，本地从仓库根 `.env` 读取，容器内以注入的环境变量为准。
- **Prisma CLI 配置**：`apps/api/prisma.config.ts` 显式 `process.loadEnvFile()` 加载 `../../.env` 与本地 `.env`，再通过 `env('DATABASE_URL')` 取数据库连接串。
- **Next.js 构建期常量**：`apps/web/next.config.ts` 在 build 时读取 `API_INTERNAL_URL`，把 rewrites destination 固化进产物；`NEXT_PUBLIC_SITE_URL` 同时作为构建参数与运行期环境变量。
- **切换脚本**：`scripts/use-env.sh <develop|production>` 安全地把 `.env.develop` / `.env.production` 复制为 `.env`，已有内容不同则先备份为 `.env.bak`，并 `chmod 600`。

## 2. 关键文件

- `.env.example` — 全量可选/必填字段清单与生成命令说明。
- `.env.develop` — 开发环境固定值（项目名 `maple`、弱密码、`DATA_DIR=~/mosaic/data-develop`）。
- `docker-compose.yml` — 服务定义、`COMPOSE_PROJECT_NAME` / `IMAGE_NAMESPACE` / `COMPOSE_PROFILES` 三控制变量、`platform: ${DOCKER_PLATFORM:-linux/arm64}`。
- `apps/api/src/app.module.ts` — `ConfigModule.forRoot` 注册全局 ConfigService。
- `apps/api/src/main.ts` — bootstrap 阶段读取 `TRUST_PROXY`、`PORT`、`THROTTLE_GLOBAL_LIMIT`、`API_PREFIX`。
- `apps/api/src/common/http/trust-proxy.ts` — `parseTrustProxy()` 纯函数解析代理信任策略。
- `apps/api/src/common/throttle/throttle-policy.ts` — `resolveGlobalThrottleLimit()` 等限流策略常量与解析逻辑。
- `apps/api/prisma.config.ts` — Prisma CLI 的 `.env` 加载与 datasource URL。
- `apps/web/next.config.ts` — 构建期 `API_INTERNAL_URL` 与 `outputFileTracingRoot`。
- `scripts/use-env.sh` — 宿主机侧 `.env` 切换脚本。

## 3. 架构与约定

### 3.1 三层配置来源（按优先级）

1. **compose 层**：`docker-compose.yml` 用 `${VAR:?message}` 强制必填，并通过 `environment:` 覆盖容器内进程的环境变量（如 `api` 服务把 `DATABASE_URL` 从 `localhost` 改写为 `postgres` 服务名）。
2. **进程层**：NestJS 通过 `ConfigService.get<string>('X')` 取值；部分硬编码分支仍直读 `process.env.NODE_ENV`（见 `auth.constants.ts`）。
3. **构建期层**：Next.js 的 `API_INTERNAL_URL`、`NEXT_PUBLIC_SITE_URL`、`NPM_REGISTRY` 通过 Dockerfile `ARG` 传入 `next.config.ts`，在 `next build` 时固化到产物中，因此修改域名后必须重新构建 web 镜像。

### 3.2 默认值与安全默认

- `TRUST_PROXY` 未设置 → `false`（`trust-proxy.ts` 对空串返回 false），即**默认不信任任何代理头**；仅当上游反向代理会「覆盖」XFF 时才设为 `1`。
- `THROTTLE_GLOBAL_LIMIT` 非纯十进制正整数 → 回落到 `DEFAULT_GLOBAL_THROTTLE_LIMIT = 100`，避免写错配置导致站点或限流被关掉。
- `COOKIE_SECURE` 留空 → 跟随 `NODE_ENV`（生产加 Secure）；走 http 域名时必须显式设为 `false`。
- `DATA_DIR` 留空 → `~/mosaic/data`；所有持久化数据（postgres、rustfs）都 bind mount 到该目录而非命名卷。
- `S3_ACCESS_KEY` / `S3_SECRET_KEY` 缺失时 compose 直接报错，绝不使用 rustfsadmin 默认值。

### 3.3 环境与 profile 划分

- `COMPOSE_PROJECT_NAME`（默认 `mosaic`）与 `IMAGE_NAMESPACE`（默认 `mosaic`）决定容器/网络名前缀与镜像命名空间。
- `COMPOSE_PROFILES=app` 才启动 api/web/seed；开发模式留空只起 postgres/db-init/rustfs。
- 开发镜像组 `maple/*`，生产镜像组 `mosaic/*`，两套可同时存在但端口冲突不能同时启动。

### 3.4 密钥与敏感项

- `SHARE_SECRET` 至少 32 字符，长度不足时 API 启动即退出；更换后已发出的分享解锁 Cookie 全部失效。
- `ADMIN_USERNAME` / `ADMIN_PASSWORD` 由 seed 写入，无注册入口。
- `.env` 由 `use-env.sh` 以 `chmod 600` 落盘。

## 4. 约束与规则

- **必填校验**：`docker-compose.yml` 中所有 `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` / `S3_ACCESS_KEY` / `S3_SECRET_KEY` / `ADMIN_USERNAME` / `ADMIN_PASSWORD` / `SHARE_SECRET` 均使用 `${VAR:?...}`，缺失时 compose 拒绝启动。
- **域名一致性**：`SITE_URL`（API）与 `NEXT_PUBLIC_SITE_URL`（web 构建期）必须同源取值，否则 CSRF Origin 校验失败。
- **构建期不可变**：`API_INTERNAL_URL` 与 `NEXT_PUBLIC_SITE_URL` 在 `next.config.ts` 中于 build 时固化，改域名后必须重新构建 web 镜像。
- **代理信任默认关闭**：`main.ts` 与 `trust-proxy.ts` 共同保证 `TRUST_PROXY` 为空时 `trust proxy = false`；注释明确说明 Next rewrites 不追加真实 IP，信任 XFF 会把限流键交给攻击者。
- **限流键不依赖 IP**：`throttle-policy.ts` 注释声明登录按 username、分享解锁按 token 计数，其余写操作以 IP 兜底，图片与 `/health` 豁免全局限流。
- **`.env` 切换安全**：`scripts/use-env.sh` 在目标 `.env` 与源文件内容不同时先备份为 `.env.bak`，绝不静默覆盖。
- **Prisma CLI 需手动加载 .env**：`prisma.config.ts` 显式遍历 `['../../.env', '.env']` 调用 `process.loadEnvFile()`，因为 Prisma CLI 不自动读取 `.env`。
- **Cookie Secure 行为约束**：`.env.example` 注释说明带 Secure 的 Cookie 仅在 https 或 localhost 下允许浏览器回传，公网 http 域名下会被丢弃表现为「密码正确却弹回登录页」，此时必须显式设 `COOKIE_SECURE=false`。