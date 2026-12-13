---
kind: configuration_system
name: Mosaic 全栈配置系统：环境变量 + NestJS ConfigModule + docker-compose 分层注入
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
    - apps/web/next.config.ts
    - apps/api/package.json
---

## 1. 使用的系统与工具

- **NestJS 应用**：通过 `@nestjs/config` 的 `ConfigModule.forRoot({ envFilePath: ['../../.env', '.env'], isGlobal: true })` 加载 `.env`，并通过 `ConfigService.get<string>(...)` 读取；同时大量模块直接读 `process.env.*`（如 `PORT`、`NODE_ENV`、`API_PREFIX`、`AGENT_CHECKPOINT_POOL_MAX`、`AGENT_LLM_TIMEOUT_MS`）。
- **Next.js 主站**：构建期通过 `next.config.ts` 读取 `process.env.API_INTERNAL_URL` 固化到 `rewrites`；运行期通过 `NEXT_PUBLIC_*` 前缀变量暴露给客户端。
- **Vue3 管理后台**：Vite 构建期通过 `VITE_SITE_URL` 等 `VITE_` 前缀变量烘焙进产物。
- **容器编排**：`docker-compose.yml` 集中声明所有服务的 `environment:`，使用 `${VAR:?message}` 语法在缺失时直接报错退出，不静默回退。
- **脚本层**：`scripts/use-env.sh`、`scripts/deploy*.sh`、`scripts/prepare-data-dir.sh` 负责环境切换与数据目录初始化。

## 2. 关键文件

- `.env.example` — 全部可选/必填环境变量的权威清单与说明（含生成命令 `openssl rand -hex ...`）
- `.env.develop` — 开发环境固定凭据（可提交 Git），镜像组 `maple/*`，项目名 `maple`
- `docker-compose.yml` — 服务级环境变量注入、依赖顺序、健康检查、profile 控制
- `apps/api/src/app.module.ts` — `ConfigModule.forRoot` 注册，`envFilePath` 指向仓库根 `.env`
- `apps/api/src/main.ts` — bootstrap 阶段读取 `TRUST_PROXY`、`PORT`、`THROTTLE_GLOBAL_LIMIT`、`NODE_ENV`、`API_PREFIX`
- `apps/api/src/common/http/trust-proxy.ts` — `parseTrustProxy` 纯函数解析代理信任策略
- `apps/api/src/common/throttle/throttle-policy.ts` — 限流默认值与 `resolveGlobalThrottleLimit` 解析
- `apps/web/next.config.ts` — 构建期 `API_INTERNAL_URL` 决定 rewrites destination
- `apps/admin/vite.config.ts` — 管理后台 dev server 端口与 `/api` 反代目标

## 3. 架构与约定

### 3.1 三层配置来源（按优先级叠加）

1. **compose 注入的环境变量**（最高优先级）：`docker-compose.yml` 中每个 service 的 `environment:` 覆盖 `.env` 同名项。例如 `DATABASE_URL` 在 compose 中被重新拼装为 `postgresql://...@postgres:5432/...`，而 `.env` 中的 `localhost` 版本仅用于宿主机 `pnpm dev`。
2. **`.env` / `.env.develop`**：由 `ConfigModule.forRoot({ envFilePath: ['../../.env', '.env'] })` 加载，供本地 `pnpm dev` 与 prisma CLI 使用。
3. **代码内硬编码默认值**：当环境变量为空时回退，如 `PORT ?? 3001`、`API_PREFIX ?? 'api'`、`DEFAULT_GLOBAL_THROTTLE_LIMIT = 100`、`AGENT_LIMITS`（来自 `packages/shared`）。

### 3.2 配置文件组织

- 无独立 `config/*.ts` 或 `application.yaml`；配置以**环境变量键名**为中心，散落在各模块构造函数与 bootstrap 中。
- 共享常量集中在 `packages/shared/src/agents.ts`（`AGENT_LIMITS`）、`common/throttle/throttle-policy.ts`（限流常量）、`common/http/trust-proxy.ts`（代理解析）。
- 数据库 schema 与迁移位于 `apps/api/prisma/schema.prisma` + `migrations/`，由 Prisma CLI 驱动。

### 3.3 敏感信息与密钥

- `SHARE_SECRET`（≥32 字符）、`LLM_CONFIG_SECRET`（≥32 字符）、`POSTGRES_PASSWORD`、`S3_ACCESS_KEY`/`S3_SECRET_KEY`、`ADMIN_PASSWORD` 均为必填密钥类变量。
- `.env.example` 提供 `openssl rand -hex 24/32` 生成命令；`.env.develop` 使用固定弱密码仅供本地。
- LLM API Key 由用户提交后使用 `LLM_CONFIG_SECRET` 派生数据密钥加密入库（`modules/llm/llm-model-config.service.ts`），密钥更换后旧 Key 不可解密。

### 3.4 前端构建期 vs 运行期分离

- Next.js：`NEXT_PUBLIC_SITE_URL` 在 `next build` 时烘焙进产物；`API_INTERNAL_URL` 同样在构建期写入 `rewrites`（`next.config.ts` 注释明确“rewrites 在 next build 时固化”）。运行时再读同名变量供 RSC 服务端直连 API。
- Vue admin：`VITE_SITE_URL` 在 Vite 构建期注入。

### 3.5 Profile 与环境分组

- `COMPOSE_PROJECT_NAME`（默认 `mosaic`）与 `IMAGE_NAMESPACE`（默认 `mosaic`）区分开发/生产命名空间。
- `COMPOSE_PROFILES=app` 决定是否启动 api/web/admin/seed；留空则只起 postgres/db-init/rustfs。
- `.env.develop` 设置 `COMPOSE_PROJECT_NAME=maple`、`IMAGE_NAMESPACE=maple`、`COMPOSE_PROFILES=`，实现与生产数据目录完全隔离。

## 4. 约定与约束（规则）

- **必填变量强制校验**：`docker-compose.yml` 使用 `${VAR:?错误信息}` 语法，缺失时 compose 直接报错退出，绝不静默使用默认值（见 POSTGRES_USER/PASSWORD/DB、S3_ACCESS_KEY/SECRET_KEY、ADMIN_USERNAME/PASSWORD、SHARE_SECRET 等）。
- **代理信任默认关闭**：`TRUST_PROXY` 未设置时 `parseTrustProxy` 返回 `false`，Express 不信任任何 X-Forwarded-For；只有前置反向代理会「覆盖」该头时才显式设为 `'1'` 或 CIDR（`trust-proxy.ts` 注释说明此安全决策）。
- **Cookie Secure 跟随 NODE_ENV**：`COOKIE_SECURE` 留空时生产自动加 `Secure`，但 http 域名部署必须显式设为 `false`，否则浏览器丢弃 Cookie（`.env.example` 有详细说明）。
- **限流默认值不可被非法配置破坏**：`resolveGlobalThrottleLimit` 仅接受纯十进制正整数，其余（空/0/负数/小数/乱码）一律回落 `DEFAULT_GLOBAL_THROTTLE_LIMIT = 100`。
- **Agent 配置回退链**：`AGENT_*` 环境变量 → 库字段 `site_settings.agent_*` → `packages/shared/src/agents.ts` 的 `AGENT_LIMITS` 默认；非整数或越界值被忽略并回落。
- **AGENT_CHECKPOINT_POOL_MAX 保持纯 env**：注释明确“它是进程内连接池容量，不可热改，所以保持纯 env：不进管理后台”。
- **CSRF Origin 与站点地址一致**：`SITE_URL` 与 `NEXT_PUBLIC_SITE_URL` 同源取值（compose 中均取自 `${NEXT_PUBLIC_SITE_URL:-http://localhost:3000}`），保证 CSRF Origin 校验正确。
- **数据持久化走宿主机 bind mount**：`DATA_DIR` 默认 `~/mosaic/data`，postgres/rustfs 日志都落在此处，`docker compose down -v` 不会误删。
- **Next rewrites 必须在构建期传入 API_INTERNAL_URL**：`next.config.ts` 注释指出容器构建必须传 `API_INTERNAL_URL=http://api:3001`，否则镜像内会代理到 localhost。
- **Prisma 迁移与 seed**：`prisma/migrations/` 下的 SQL 迁移由 `prisma migrate deploy` 执行；`prisma/seed.ts` 由 `pnpm db:seed` 触发，写入管理员账号与初始站点设置。
