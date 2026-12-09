---
kind: configuration_system
name: Mosaic 全栈配置系统：.env + docker-compose 环境变量分层与构建期/运行期分离
category: configuration_system
scope:
    - '**'
source_files:
    - .env.example
    - .env.develop
    - docker-compose.yml
    - apps/api/src/main.ts
    - apps/api/prisma.config.ts
    - apps/web/next.config.ts
    - apps/admin/vite.config.ts
    - apps/api/src/common/http/trust-proxy.ts
    - apps/api/src/common/throttle/throttle-policy.ts
    - scripts/deploy.sh
    - scripts/use-env.sh
---

## 1. 使用的系统与工具

- **环境变量文件**：仓库根目录的 `.env`、`.env.develop`、`.env.example`（以及部署时由脚本生成的 `.env.production`）。
- **容器编排**：`docker-compose.yml`，通过 `${VAR:?message}` 语法在 compose 启动阶段强制校验必填项。
- **NestJS API**：使用 `@nestjs/config` 的 `ConfigService` 读取运行时环境变量（`TRUST_PROXY`、`THROTTLE_GLOBAL_LIMIT`、`PORT`、`NODE_ENV`、`API_PREFIX`、`SITE_URL`、`COOKIE_SECURE`、`ADMIN_USERNAME/PASSWORD`、`SHARE_SECRET`、`S3_*`、`DATABASE_URL` 等），并在 `apps/api/src/main.ts` 中集中消费。
- **Next.js Web**：仅使用构建期常量 `NEXT_PUBLIC_SITE_URL` 和 `API_INTERNAL_URL`（`next.config.ts` 中 `process.env.API_INTERNAL_URL ?? 'http://localhost:3001'`），通过 `next.config.ts` 的 `rewrites()` 固化到产物；运行期 RSC 服务端直连 API 也依赖同名环境变量。
- **Vue Admin**：`vite.config.ts` 用 `loadEnv(mode, root, '')` 从仓库根 `.env` 读取 `ADMIN_DEV_PORT`、`API_INTERNAL_URL` / `API_PROXY_TARGET`。
- **Prisma CLI**：`apps/api/prisma.config.ts` 显式 `process.loadEnvFile()` 加载 `../../.env` 与本地 `.env`，再通过 `prisma/config` 的 `env('DATABASE_URL')` 取数据库连接串。
- **部署脚本**：`scripts/deploy.sh` 负责生成/补全 `.env`（随机密钥、架构自动纠正、`COMPOSE_PROFILES` 补齐）、准备数据目录、按健康检查顺序启动服务。
- **环境切换脚本**：`scripts/use-env.sh develop|production` 将 `.env.develop` / `.env.production` 复制为 `.env`，已有内容不同则备份为 `.env.bak` 并 `chmod 600`。

## 2. 关键文件

- `/.env.example` — 所有可配置项的权威清单与注释说明
- `/.env.develop` — 开发环境固定弱密码示例（可提交 Git）
- `/docker-compose.yml` — 服务定义、环境变量注入、`profiles: ["app"]` 控制是否启动 api/web/admin/seed
- `/apps/api/src/main.ts` — NestJS bootstrap，集中读取 `TRUST_PROXY`、`THROTTLE_GLOBAL_LIMIT`、`PORT`、`API_PREFIX`
- `/apps/api/prisma.config.ts` — Prisma CLI 的 `.env` 加载与 `DATABASE_URL` 解析
- `/apps/web/next.config.ts` — 构建期 `API_INTERNAL_URL` → rewrites
- `/apps/admin/vite.config.ts` — Vite dev server 端口与 `/api` 代理目标
- `/scripts/deploy.sh` — `.env` 自动生成/补全、数据目录、健康等待、seed
- `/scripts/use-env.sh` — 宿主机侧 `.env` 切换

## 3. 架构与约定

### 3.1 三层配置来源（优先级从高到低）

1. **compose 环境变量**（最高）：`docker-compose.yml` 中每个 service 的 `environment:` 块覆盖 `.env` 中的值。例如 `api` 服务的 `DATABASE_URL` 会基于 `POSTGRES_USER/PASSWORD/DB` 重新拼装为 `postgresql://...@postgres:5432/...`，而 `.env` 里的是指向 `localhost` 的版本，仅供宿主机 `pnpm dev` 使用。
2. **`.env` 文件**：compose 通过 `--env-file .env`（或 `--env-file .env.develop`）传入；宿主机 pnpm dev / prisma 直接读仓库根 `.env`。
3. **代码默认值**：各模块对缺失变量提供安全默认值（如 `PORT=3001`、`DEFAULT_GLOBAL_THROTTLE_LIMIT=100`、`parseTrustProxy` 返回 `false`）。

### 3.2 构建期 vs 运行期严格分离

- **构建期常量**：`NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL`、`VITE_SITE_URL` 在 `next.config.ts` / `vite.config.ts` 中读取，编译进客户端产物，修改后必须重新构建镜像（见 `docker-compose.yml` 中 web/admin 的 `build.args` 与 `environment` 双写）。
- **运行期常量**：NestJS 通过 `ConfigService.get<string>('X')` 在启动时读取，不信任任何未显式声明的值。

### 3.3 必填项强制校验

`docker-compose.yml` 大量使用 `${VAR:?错误信息}` 语法，缺失时 compose 直接报错退出，绝不静默回退到不安全默认值。涉及字段包括 `POSTGRES_USER/PASSWORD/DB`、`S3_ACCESS_KEY/SECRET_KEY`、`S3_REGION/BUCKET`、`ADMIN_USERNAME/PASSWORD`、`SHARE_SECRET`。

### 3.4 安全相关配置的默认行为

- `TRUST_PROXY`：**默认 false**。`apps/api/src/common/http/trust-proxy.ts` 的 `parseTrustProxy` 把空串/false/0/off/no 归一化为 `false`，仅当上游反向代理会「覆盖」XFF 时才设为 `1` 或 CIDR。
- `COOKIE_SECURE`：留空跟随 `NODE_ENV`；生产默认加 Secure，但 http 域名下浏览器会丢弃，因此 `deploy.sh` 检测到 `http://` 站点且非 localhost 时会主动写入 `COOKIE_SECURE=false`。
- `SHARE_SECRET`：长度不足 32 字符时应用启动即失败（`.env.example` 注释说明）。
- `ADMIN_PASSWORD` / `POSTGRES_PASSWORD` / `S3_SECRET_KEY`：`deploy.sh` 的 `ensure_env()` 用 `openssl rand -hex 24/32` 生成，绝不用示例值。

### 3.5 限流策略的配置化

`apps/api/src/common/throttle/throttle-policy.ts` 导出纯函数 `resolveGlobalThrottleLimit(raw)`，只接受纯十进制正整数，非法值一律回落到 `DEFAULT_GLOBAL_THROTTLE_LIMIT = 100`，避免配置写错导致限流失效。登录按 `username:<trim+lowercase>` 分桶、分享解锁按 `token:<token>` 分桶，均不依赖 IP，以规避伪造 XFF 绕过限流的问题。

### 3.6 数据持久化位置

所有持久化数据（PostgreSQL data、RustFS data/logs、日志）统一 bind mount 到宿主机 `$DATA_DIR`（默认 `~/mosaic/data`），`docker-compose.yml` 中 `volumes:` 使用 `${DATA_DIR:-${HOME}/mosaic/data}` 形式，`deploy.sh` 还会根据 `SUDO_USER` 反查真实 home 展开 `~` 前缀。

## 4. 约定与约束

- **`.env` 不被版本控制**：`.gitignore` 忽略 `.env`，唯一模板是 `.env.example`；`.env.develop` 因含固定弱密码被允许提交，明确禁止用于生产。
- **`COMPOSE_PROFILES=app` 决定全栈启动**：为空时 compose 只启动 postgres/db-init/rustfs 中间件，api/web/admin/seed 因 `profiles: ["app"]` 被跳过。
- **`docker-compose.yml` 不使用已废弃的 `version` 字段**（文件顶部注释明确要求）。
- **`DOCKER_PLATFORM` 必须匹配本机架构**：`deploy.sh` 检测 `uname -m` 自动纠正为 `linux/arm64` 或 `linux/amd64`，避免 QEMU 模拟导致构建极慢失败。
- **`.env` 权限**：`use-env.sh` 与 `deploy.sh` 都执行 `chmod 600 .env`。
- **`deploy.sh` 的 `.env` 补全是幂等的**：已存在的键一律不动，只新增缺失的必填项；`COMPOSE_PROFILES` 为空时自动补 `app`。
- **`trust proxy` 默认关闭**：这是经过实测的安全决策（代码注释标记为「残余风险 F1」），除非前置代理会覆盖 XFF 头。
- **`THROTTLE_GLOBAL_LIMIT` 非法值兜底**：非正整数一律回退 100，保证限流不会因配置错误被关闭。
- **`NEXT_PUBLIC_SITE_URL` 必须与 `SITE_URL` 一致**：`docker-compose.yml` 中两者同源取值，因为前者烘焙进前端产物、后者作为 API 的 CSRF Origin 校验依据。
- **`DATABASE_URL` 有两份语义**：`.env` 中指向 `localhost` 供宿主机 pnpm dev 使用；compose 中 `api` 服务重新拼装为 `@postgres:5432` 供容器内使用。
- **`admin` 服务默认只绑定回环**：`ADMIN_BIND=127.0.0.1:5173`，公网部署需显式改为 PORT-only 形式并由宿主 Caddy/Nginx 反代。
