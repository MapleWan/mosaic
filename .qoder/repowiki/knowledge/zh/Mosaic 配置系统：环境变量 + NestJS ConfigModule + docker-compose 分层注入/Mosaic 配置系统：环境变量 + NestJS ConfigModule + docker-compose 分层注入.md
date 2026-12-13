---
kind: configuration_system
name: Mosaic 配置系统：环境变量 + NestJS ConfigModule + docker-compose 分层注入
category: configuration_system
scope:
    - '**'
source_files:
    - .env.example
    - .env.develop
    - docker-compose.yml
    - apps/api/src/app.module.ts
    - apps/api/src/main.ts
    - apps/api/src/common/config/agent-defaults.ts
    - packages/shared/src/agents.ts
    - apps/web/next.config.ts
    - apps/web/lib/api/server.ts
    - apps/admin/vite.config.ts
    - apps/api/prisma.config.ts
    - apps/api/prisma/seed.ts
    - scripts/use-env.sh
---

## 1. 使用的系统与工具

- **NestJS 应用**：通过 `@nestjs/config` 的 `ConfigModule.forRoot` 加载 `.env`，并作为全局 Provider 暴露 `ConfigService`。
- **Next.js（web）**：使用 `NEXT_PUBLIC_*` 前缀在构建期烘焙进客户端产物；服务端 RSC 代码直接读 `process.env`。
- **Vue3 管理后台（admin）**：Vite 通过 `loadEnv(mode, root, '')` 读取根目录 `.env`，并以 `VITE_*` 前缀暴露给前端。
- **容器编排**：`docker-compose.yml` 集中声明所有服务的环境变量，使用 `${VAR:?error}` 语法强制必填项非空。
- **Prisma**：`prisma.config.ts` 与 `prisma/seed.ts` 调用 `process.loadEnvFile(file)` 显式加载 `.env`。
- **脚本辅助**：`scripts/use-env.sh` 提供 `develop | production` 两种模式，把 `.env.develop` / `.env.production` 同步为仓库根 `.env`，并在覆盖前备份为 `.env.bak`、设置权限 `600`。

## 2. 关键文件

| 文件 | 作用 |
| --- | --- |
| `.env.example` | 全量配置清单（含必填标记、生成命令、默认值说明） |
| `.env.develop` | 开发环境固定凭据（可提交到 Git） |
| `docker-compose.yml` | 服务编排 + 环境变量注入 + 健康检查 |
| `apps/api/src/app.module.ts` | `ConfigModule.forRoot({ envFilePath: ['../../.env', '.env'] })` |
| `apps/api/src/main.ts` | bootstrap 阶段读取 `TRUST_PROXY`、`THROTTLE_GLOBAL_LIMIT`、`PORT`、`NODE_ENV` |
| `apps/api/src/common/config/agent-defaults.ts` | `AGENT_*` 环境变量解析（纯函数，带区间校验） |
| `packages/shared/src/agents.ts` | `AGENT_LIMITS` / `AGENT_SETTING_BOUNDS` 前后端共享默认值与边界 |
| `apps/web/next.config.ts` | 读取 `API_INTERNAL_URL` 构造 rewrites |
| `apps/web/lib/api/server.ts` | RSC 服务端直连 API 时读 `API_INTERNAL_URL` |
| `apps/admin/vite.config.ts` | Vite `loadEnv` 读取根 `.env` |
| `apps/api/prisma.config.ts` | Prisma CLI 加载 `.env` |
| `scripts/use-env.sh` | 切换宿主机侧 `.env` 的脚本 |

## 3. 架构与约定

### 3.1 三层配置来源（按优先级从低到高）

1. **代码内默认值**：`packages/shared/src/agents.ts` 中的 `AGENT_LIMITS`、`AGENT_SETTING_BOUNDS` 是前后端共用的展示默认与合法边界。
2. **环境变量引导默认值**：`apps/api/src/common/config/agent-defaults.ts` 的 `resolveAgentEnvDefaults()` 把 `AGENT_MAX_STEPS`、`AGENT_TOKEN_BUDGET`、`AGENT_WALL_CLOCK_MS`、`AGENT_DAILY_TOKEN_LIMIT`、`AGENT_USER_CONCURRENCY`、`AGENT_GLOBAL_CONCURRENCY`、`AGENT_BUSY_RETRY_AFTER_SECONDS` 等解析为数字，并用 `readBounded()` 做整数 + `[min, max]` 区间校验；越界一律忽略并回落到 `AGENT_LIMITS` 默认。`AGENT_CHECKPOINT_POOL_MAX` 例外——它不经过该函数，直接在 `checkpointer.ts` 中由 `process.env` 直接读取，因为连接池创建后不可热改。
3. **数据库运行时配置**：`site_settings` 表（字段 `site_settings.agent_*`）是真正生效值；只有对应字段为 `null`（未自定义）时才回落到环境变量，再未设置才落到 `AGENT_LIMITS`。站点级 tokenBudget / dailyTokenLimit 同时充当「用户上限 cap」。

### 3.2 启动期配置读取点

`apps/api/src/main.ts` 的 `bootstrap()` 是 Nest 应用唯一入口，负责：
- 通过 `ConfigService.get('TRUST_PROXY')` 调用 `parseTrustProxy()` 设置 `app.set('trust proxy', ...)`；
- 通过 `ConfigService.get('NODE_ENV')` 决定是否启用 CORS（仅非 production 允许 `http://localhost:3000`）；
- 通过 `process.env.API_PREFIX ?? 'api'` 设置全局路由前缀；
- 通过 `ConfigService.get('PORT') ?? 3001` 决定监听端口；
- 通过 `resolveGlobalThrottleLimit(ConfigService.get('THROTTLE_GLOBAL_LIMIT'))` 计算全局限流阈值。

### 3.3 各模块对 ConfigService 的使用

- `common/prisma/prisma.service.ts`：构造函数注入 `ConfigService`，用于拼装 `DATABASE_URL`。
- `common/auth/csrf.guard.ts`：注入 `ConfigService` 读取 CSRF 相关配置。
- `modules/agents/runtime/checkpointer.ts`：注入 `ConfigService` 读取 `AGENT_CHECKPOINT_POOL_MAX`。
- `modules/images/s3.service.ts`：注入 `ConfigService` 读取 S3 凭据。
- `modules/llm/*`：`LlmModelConfigService` / `EmbeddingModelConfigService` 读取 `LLM_CONFIG_SECRET`、`LLM_ALLOW_PRIVATE_BASE_URL` 等。

### 3.4 前端配置

- **web (Next)**：`NEXT_PUBLIC_SITE_URL` 在 `docker-compose.yml` 的 `web` 服务中以 `args.NEXT_PUBLIC_SITE_URL` 传入构建期，同时以 `environment.NEXT_PUBLIC_SITE_URL` 传给运行期；`API_INTERNAL_URL` 同样双传（构建期用于 rewrites destination，运行期供 `lib/api/server.ts` 直连）。`next.config.ts` 与 `lib/seo.ts` 直接读 `process.env`。
- **admin (Vite)**：`vite.config.ts` 用 `loadEnv(mode, fileURLToPath(new URL('../../', import.meta.url)), '')` 从仓库根 `.env` 读取，并以 `VITE_SITE_URL` 暴露给前端；`docker-compose.yml` 的 `admin` 服务以 `build.args.VITE_SITE_URL` 传入。

### 3.5 密钥与敏感信息

- `SHARE_SECRET`：分享链接签名密钥，至少 32 字符；长度不足时在启动时退出。
- `LLM_CONFIG_SECRET`：用户 LLM API Key 的加密密钥；留空时接口返回 503 `LLM_SECRET_UNAVAILABLE`。
- `POSTGRES_PASSWORD`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`、`ADMIN_PASSWORD`：compose 中用 `${VAR:?...}` 强制必填，缺失即报错拒绝启动。

## 4. 约定与约束

- **`.env` 只存在于宿主机**：`apps/api/src/app.module.ts` 的 `envFilePath` 指向 `['../../.env', '.env']`，即仓库根 `.env`；容器内一律通过 `docker-compose.yml` 的 `environment:` 注入，不依赖镜像内的 `.env`。
- **必填项强制校验**：`docker-compose.yml` 中所有必填变量使用 `${VAR:?错误消息}` 语法，Compose 会在启动阶段直接失败，而不是静默使用空值。
- **代理信任默认关闭**：`TRUST_PROXY` 默认空串 → `parseTrustProxy` 返回 `false`；只有在前置反向代理会「覆盖」XFF 头时才设为 `'1'` 或 CIDR。
- **Cookie Secure 跟随 NODE_ENV**：`COOKIE_SECURE` 留空时跟随 `NODE_ENV=production`；但公网 http 域名必须显式设为 `false`，否则浏览器丢弃 Secure Cookie。
- **AGENT_* 越界安全回落**：`readBounded()` 要求值为整数且落在 `AGENT_SETTING_BOUNDS` 区间内，否则静默回落到 `AGENT_LIMITS` 默认，不会导致「没有预算」。
- **AGENT_CHECKPOINT_POOL_MAX 保持纯 env**：不在管理后台暴露，因为进程内连接池容量不可热改。
- **tokenBudget / dailyTokenLimit 双重语义**：既是站点默认额度，也是用户可自定义值的上限（cap），用户只能在 `[floor, cap]` 区间内调紧，不能放宽。
- **use-env.sh 保护 .env**：切换环境前先 `cmp -s` 比较，内容不同时先备份为 `.env.bak`，绝不静默覆盖；写入后执行 `chmod 600`。
- **NEXT_PUBLIC_* 必须在构建期传入**：`docker-compose.yml` 注释明确说明 `NEXT_PUBLIC_SITE_URL` 会被 Next build 烘焙进产物，改域名后必须重新构建 web 镜像。
- **API 路由统一前缀**：`main.ts` 中 `app.setGlobalPrefix(process.env.API_PREFIX ?? 'api')`，浏览器侧经 Next rewrites 同源转发。
- **限流默认 100 次/分钟**：`THROTTLE_GLOBAL_LIMIT` 默认 100；图片读取与 `/health` 已豁免，登录按 username 计数、分享解锁按 token 单独计数。