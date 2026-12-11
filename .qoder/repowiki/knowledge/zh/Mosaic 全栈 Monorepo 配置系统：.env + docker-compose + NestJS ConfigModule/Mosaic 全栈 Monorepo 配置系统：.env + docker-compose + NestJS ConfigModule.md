---
kind: configuration_system
name: Mosaic 全栈 Monorepo 配置系统：.env + docker-compose + NestJS ConfigModule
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
    - scripts/deploy.sh
    - scripts/use-env.sh
    - scripts/prepare-data-dir.sh
---

## 1. 使用的系统与工具

- **环境变量文件**：仓库根 `.env`（由 `scripts/deploy.sh` 从 `.env.example` 生成并补全必填密钥）、`.env.develop`（开发专用，可提交 Git）、`.env.production`（生产）。所有键名在 `.env.example` 中集中声明。
- **容器编排**：`docker-compose.yml` 通过 `${VAR:?message}` 语法强制必填变量缺失时直接报错，拒绝使用默认值启动。
- **NestJS API**：`@nestjs/config` 的 `ConfigModule.forRoot({ envFilePath: ['../../.env', '.env'], isGlobal: true })`，本地开发从仓库根 `.env` 读取，容器内以环境变量注入；通过 `ConfigService.get<string>('KEY')` 取值。
- **Next.js Web**：构建期通过 Dockerfile `ARG` / compose `build.args` 传入 `NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL`、`NPM_REGISTRY`，由 `next.config.ts` 在 `rewrites()` 固化进产物；运行期通过 `process.env` 直连 API。
- **Vue Admin**：`vite.config.ts` 用 `loadEnv(mode, rootDir, '')` 读取仓库根 `.env`，取 `ADMIN_DEV_PORT`、`API_PROXY_TARGET`/`API_INTERNAL_URL` 控制 dev server 端口与 `/api` 代理目标。
- **部署脚本**：`scripts/deploy.sh` 提供 `ensure_env()` 自动补全必填密钥（`openssl rand -hex` 生成），`scripts/use-env.sh` 安全切换宿主机 `.env`。

## 2. 关键文件

| 文件 | 作用 |
|---|---|
| `.env.example` | 全部配置项清单与说明（必填/可选、长度要求、生成命令） |
| `.env.develop` | 开发环境固定凭据（可提交） |
| `docker-compose.yml` | 服务编排、环境变量注入、`profiles` 分组、健康检查 |
| `apps/api/src/app.module.ts` | `ConfigModule.forRoot` 注册，全局 `ConfigService` |
| `apps/api/src/main.ts` | 读取 `TRUST_PROXY`、`PORT`、`THROTTLE_GLOBAL_LIMIT`、`NODE_ENV` 等 |
| `apps/web/next.config.ts` | 构建期 `API_INTERNAL_URL` 决定 rewrites destination |
| `apps/admin/vite.config.ts` | `loadEnv` 读 `.env` 控制 dev server 端口与代理 |
| `scripts/deploy.sh` | `.env` 生成/补全、随机密钥、数据目录、镜像构建、启动顺序 |
| `scripts/use-env.sh` | 安全切换宿主机 `.env`（备份 + chmod 600） |
| `scripts/prepare-data-dir.sh` | 创建 `DATA_DIR` 并修属主 |

## 3. 架构与约定

### 3.1 配置分层

1. **模板层**：`.env.example` 是单一权威清单，注释标注必填/可选、默认值、生成命令。
2. **环境层**：`.env.develop`（开发，弱密码，可提交）与 `.env.production`（生产，随机密钥）。
3. **运行时层**：`docker-compose.yml` 把 `.env` 中的键注入各服务 environment；容器内覆盖部分键（如 `DATABASE_URL` 指向 `postgres` 主机名、`S3_ENDPOINT=http://rustfs:9000`）。
4. **应用层**：
   - NestJS 通过 `ConfigService` 统一读取；非生产环境开启 CORS 允许 `http://localhost:3000`。
   - Next.js 构建期固化 `NEXT_PUBLIC_*` 与 `API_INTERNAL_URL`，运行期仅用于 RSC 服务端直连。
   - Vite 管理后台 dev server 从 `.env` 读取端口与代理目标。

### 3.2 必填校验策略

- **compose 层**：`${POSTGRES_PASSWORD:?POSTGRES_PASSWORD 未配置，请先在 .env 中设置}` —— 缺失即失败。
- **脚本层**：`deploy.sh` 的 `ensure_env()` 对 `POSTGRES_PASSWORD`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`、`LLM_CONFIG_SECRET` 为空时自动生成随机值；对 `POSTGRES_USER`、`POSTGRES_DB`、`ADMIN_USERNAME`、`S3_REGION`、`S3_BUCKET` 缺失时补默认值；`COMPOSE_PROFILES` 缺失时补 `app`。
- **应用层**：`main.ts` 中 `TRUST_PROXY` 空值 = false（默认不信任代理头）；`PORT` 空值 = 3001；`THROTTLE_GLOBAL_LIMIT` 空值 = 100。

### 3.3 敏感信息处理

- `SHARE_SECRET`、`LLM_CONFIG_SECRET`、`S3_SECRET_KEY`、`ADMIN_PASSWORD`、`POSTGRES_PASSWORD` 必须 ≥ 32 字节（`SHARE_SECRET`、`S3_SECRET_KEY`、`LLM_CONFIG_SECRET` 为 32 字节 hex，其余 24 字节 hex），由 `rand_hex()` 生成。
- `LLM_CONFIG_SECRET` 留空时 LLM API Key 保存返回 503 `LLM_SECRET_UNAVAILABLE`。
- `COOKIE_SECURE` 默认跟随 `NODE_ENV`；`deploy.sh` 检测到 `NEXT_PUBLIC_SITE_URL` 为 `http://` 且非 localhost 时自动设为 `false`。

### 3.4 多环境隔离

- `COMPOSE_PROJECT_NAME`（默认 `mosaic`）与 `IMAGE_NAMESPACE`（默认 `mosaic`）区分项目；`.env.develop` 改为 `maple`。
- `COMPOSE_PROFILES=app` 控制是否启动 api/web/seed；`.env.develop` 留空只起中间件。
- `DATA_DIR` 默认 `~/mosaic/data`，`.env.develop` 指向 `~/mosaic/data-develop`，两套数据完全隔离。
- `DOCKER_PLATFORM` 按本机架构自动纠正（x86_64 → `linux/amd64`，arm64 → `linux/arm64`）。

### 3.5 启动顺序与健康检查

`docker-compose.yml` 通过 `depends_on` + `condition: service_healthy` 保证 `postgres → db-init → rustfs → api → web`；`deploy.sh` 的 `wait_healthy()` 轮询健康状态，超时打印诊断命令。`seed` 服务在 api 健康后单独执行一次，幂等补齐管理员账号。

## 4. 约定与约束

- **规则 1**：新增配置项必须在 `.env.example` 中声明，否则 `deploy.sh` 不会为其生成默认值或随机密钥。（来源：`.env.example` 注释“复制为 .env 后填写；所有「必填」项为空时 docker compose 会直接报错拒绝启动”）
- **规则 2**：compose 中所有必填变量使用 `${VAR:?message}` 形式，缺失时 compose 直接报错退出，绝不静默回退到默认值。（来源：`docker-compose.yml` 中 `POSTGRES_USER`、`POSTGRES_PASSWORD`、`POSTGRES_DB`、`S3_ACCESS_KEY`、`S3_SECRET_KEY` 等）
- **规则 3**：`deploy.sh ensure_env()` 只补缺失的必填项，绝不覆盖用户已填的值；已有 `.env` 时保留现有配置。（来源：`scripts/deploy.sh` 第 286–397 行）
- **规则 4**：`NEXT_PUBLIC_SITE_URL` 在 next build 时烘焙进客户端产物，改域名后必须重新构建 web 镜像；该值同时作为 API 的 CSRF Origin 校验依据，因此 API 侧 `SITE_URL` 必须与之同源取值。（来源：`.env.example` 注释、`docker-compose.yml` 中 `web` 与 `api` 服务的 `NEXT_PUBLIC_SITE_URL` 同取自 `${NEXT_PUBLIC_SITE_URL:-...}`）
- **规则 5**：`TRUST_PROXY` 默认空值 = false，不信任任何代理头；仅在前置反向代理会「覆盖」XFF 时才设为 `1`。（来源：`apps/api/src/main.ts` 与 `docker-compose.yml` 中 `api` 服务注释）
- **规则 6**：`COOKIE_SECURE` 留空 = 跟随 `NODE_ENV`；站点走 http 域名时必须显式设为 `false`，否则浏览器丢弃带 Secure 的 Cookie。（来源：`.env.example` 注释）
- **规则 7**：`use-env.sh` 切换宿主机 `.env` 时会先备份为 `.env.bak`，并以 `chmod 600` 限制权限。（来源：`scripts/use-env.sh` 第 36–48 行）
- **规则 8**：Next.js `rewrites()` 在构建期固化，容器构建必须传入 `API_INTERNAL_URL=http://api:3001`，否则镜像内会代理到 `localhost`。（来源：`apps/web/next.config.ts` 注释）
- **规则 9**：Vite 管理后台 dev server 的 `changeOrigin: false`，不改写 Host，以保证浏览器 Origin 与 API 收到的 Host 一致从而通过全局 CSRF 守卫的同源判定。（来源：`apps/admin/vite.config.ts` 注释）
- **规则 10**：`LLM_ALLOW_PRIVATE_BASE_URL` 默认关闭，防止 SSRF 探测内网；仅在自建本地模型（如 Ollama）时设为 `true`。（来源：`.env.example` 注释）