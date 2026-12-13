---
kind: configuration_system
name: Mosaic 全栈配置系统：.env + NestJS ConfigModule + Next/Vite 构建期注入
category: configuration_system
scope:
    - '**'
source_files:
    - .env.example
    - .env.develop
    - docker-compose.yml
    - apps/api/src/app.module.ts
    - apps/api/src/main.ts
    - apps/api/src/common/prisma/prisma.service.ts
    - apps/api/src/common/crypto/secret-box.ts
    - apps/api/src/common/auth/auth.constants.ts
    - apps/api/src/modules/llm/llm-model-config.service.ts
    - packages/shared/src/agents.ts
    - scripts/use-env.sh
    - scripts/prepare-data-dir.sh
    - scripts/deploy-production.sh
---

## 1. 整体方案

Mosaic 是一个 pnpm workspace 多应用仓库（NestJS API、Next.js Web、Vue3 Admin、`packages/shared`），**没有引入统一的配置中心或 YAML/TOML 配置文件**。运行时配置以 `.env` 文件 + Docker Compose `environment:` 注入为主，配合各框架自身的加载机制：

- **API（NestJS）**：`@nestjs/config` 的 `ConfigModule.forRoot({ envFilePath: ['../../.env', '.env'] })` 从仓库根 `.env` 读取；容器内由 `docker-compose.yml` 的 `environment:` 覆盖。
- **Web（Next.js）**：通过 `next.config.ts` / `apps/web/Dockerfile` 的 `NEXT_PUBLIC_*` 构建期参数烘焙进客户端产物；运行期 `process.env.NEXT_PUBLIC_SITE_URL` 供 RSC 服务端直连使用。
- **Admin（Vite）**：通过 `vite.config.ts` 与 `apps/admin/Dockerfile` 的 `VITE_SITE_URL` 构建期注入，运行时经 `import.meta.env.VITE_SITE_URL` 读取。
- **基础设施（PostgreSQL / RustFS）**：全部通过 `docker-compose.yml` 的 `${VAR:?}` 语法强制校验必填项，缺失即拒绝启动。

## 2. 关键文件

| 文件 | 作用 |
| --- | --- |
| `.env.example` | 所有环境变量的完整清单与说明（含必填标记、生成命令） |
| `.env.develop` | 开发环境固定弱凭据，可提交 Git |
| `docker-compose.yml` | 服务编排、环境变量注入、`COMPOSE_PROJECT_NAME` / `IMAGE_NAMESPACE` / `COMPOSE_PROFILES` 三控制变量 |
| `apps/api/src/app.module.ts` | `ConfigModule.forRoot` 注册，`envFilePath` 指向仓库根 `.env` |
| `apps/api/src/main.ts` | 启动时读取 `TRUST_PROXY` / `THROTTLE_GLOBAL_LIMIT` / `PORT` / `NODE_ENV` / `API_PREFIX` |
| `apps/api/src/common/prisma/prisma.service.ts` | 构造 `PrismaPg` adapter 时读取 `DATABASE_URL`，未配置直接抛错 |
| `apps/api/src/common/crypto/secret-box.ts` | `LLM_CONFIG_SECRET` 主密钥解析（HKDF-SHA256 → AES-256-GCM） |
| `apps/api/src/common/auth/auth.constants.ts` | `COOKIE_SECURE` 解析与 `isProduction()` 判定 |
| `apps/api/src/modules/llm/llm-model-config.service.ts` | `LLM_ALLOW_PRIVATE_BASE_URL` 开关、用户级 LLM 凭据加密存储 |
| `packages/shared/src/agents.ts` | `AGENT_LIMITS` / `AGENT_SETTING_BOUNDS` 默认值与合法区间（前后端共用） |
| `scripts/use-env.sh` | `.env.develop` / `.env.production` → `.env` 切换脚本 |
| `scripts/prepare-data-dir.sh` | 依据 `.env` 的 `DATA_DIR` 创建持久化目录 |
| `scripts/deploy-production.sh` | 调用 `deploy.sh up --env-file .env.production` |

## 3. 架构与约定

### 3.1 分层加载顺序

1. **Compose 层**：`docker-compose.yml` 用 `${VAR:-default}` 提供默认值，`${VAR:?message}` 强制必填。`name: ${COMPOSE_PROJECT_NAME:-mosaic}`、`image: ${IMAGE_NAMESPACE:-mosaic}/xxx`、`platform: ${DOCKER_PLATFORM:-linux/arm64}` 是三个全局控制变量。
2. **进程层**：NestJS 在 `app.module.ts` 中 `ConfigModule.forRoot` 指定 `envFilePath`，同时 `main.ts` 直接读 `process.env.API_PREFIX`。
3. **模块层**：各 Service 通过 `ConfigService.get<string>('KEY')` 或 `process.env.KEY` 取值（如 `checkpointer.ts` 读 `AGENT_CHECKPOINT_POOL_MAX`、`s3.service.ts` 读 S3 凭据）。
4. **前端层**：Next 的 `NEXT_PUBLIC_*` 与 Vite 的 `VITE_*` 只在构建期可用，运行期不可变。

### 3.2 安全敏感配置

- **`LLM_CONFIG_SECRET`**：至少 32 字符，通过 HKDF-SHA256 派生 DEK，再用 AES-256-GCM 加密用户 API Key；缺失时返回 `SecretBoxUnavailableError`，接口返回 503 `LLM_SECRET_UNAVAILABLE`，绝不静默明文落库。
- **`SHARE_SECRET`**：分享链接签名密钥，长度不足 32 时 compose 报错退出。
- **`ADMIN_USERNAME` / `ADMIN_PASSWORD`**：seed 时写入，与站点用户隔离。
- **`DATABASE_URL`**：`PrismaService` 构造函数未配置即抛错，避免后续请求报模糊连接错误。
- **`LLM_ALLOW_PRIVATE_BASE_URL`**：默认关闭，阻止 SSRF 探测内网；仅自建本地模型（Ollama）时显式开启。
- **`COOKIE_SECURE`**：支持 `true/false/yes/no/on/off/1/0` 及空值跟随 `NODE_ENV`。

### 3.3 智能体预算配置的多级回退

`packages/shared/src/agents.ts` 中的 `AGENT_LIMITS` 是前后端共用的默认值；`docker-compose.yml` 的 `AGENT_*` 环境变量作为「引导默认值」；管理后台可覆盖到 `site_settings.agent_*` 列；再未设置才回落到 `AGENT_LIMITS`。越界值（非整数 / 超出 `AGENT_SETTING_BOUNDS`）被忽略并回落，不会变成「零预算」。

### 3.4 数据目录

`DATA_DIR` 默认 `~/mosaic/data`，PostgreSQL 与 RustFS 均 bind mount 到该目录下对应子目录；`scripts/prepare-data-dir.sh` 负责建目录与修属主。

## 4. 约定与约束

- **`.env` 是宿主机开发入口**：`apps/api/src/app.module.ts` 的 `envFilePath` 为 `['../../.env', '.env']`，因此 `pnpm dev` 必须从仓库根执行，且依赖 `scripts/use-env.sh` 把 `.env.develop` / `.env.production` 同步到 `.env`。
- **Compose 不叠加 `.env`**：`docker-compose.yml` 注释明确「`--env-file` 会替换默认 `.env`，不叠加」，开发用 `--env-file .env.develop`，生产用 `--env-file .env.production`。
- **必填项强制校验**：`POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` / `S3_ACCESS_KEY` / `S3_SECRET_KEY` / `ADMIN_USERNAME` / `ADMIN_PASSWORD` / `SHARE_SECRET` 等使用 `${VAR:?...}`，缺失时 compose 直接报错拒绝启动。
- **`NEXT_PUBLIC_*` 必须在构建期传入**：`docker-compose.yml` 中 web 服务的 build args 与 runtime environment 都传了 `NEXT_PUBLIC_SITE_URL`，因为 rewrite destination 会被固化进 `routes-manifest.json`。
- **`ADMIN_BIND` 默认只绑回环**：`127.0.0.1:5173`，公网部署需显式改为 PORT-only 形式并由宿主反代。
- **`TRUST_PROXY` 默认不信任任何代理头**：Next rewrites 只透传客户端自带 XFF，信任它等于把限流键交给攻击者；仅前置反向代理会覆盖 XFF 时才设为 `1`。
- **`AGENT_CHECKPOINT_POOL_MAX` 保持纯 env**：它是进程内连接池容量，不可热改，所以不进管理后台。
- **Cookie Secure 行为**：带 `Secure` 的 Cookie 仅在 https 或 localhost 下允许浏览器回传，公网 http 域名下必须显式设 `COOKIE_SECURE=false`，否则登录态无法建立。
- **`LLM_CONFIG_SECRET` 轮换影响**：更换后已保存的 API Key 全部无法解密，需用户重新填写。
- **`SHARE_SECRET` 更换后**：已发出的分享解锁 Cookie 全部失效。
- **`DATA_DIR` 首次启动前需手动初始化**：`pnpm data:init` / `bash scripts/prepare-data-dir.sh` 建目录并修属主，否则容器内无写权限。
- **`COMPOSE_PROFILES=app`** 决定是否启动 api/web/seed；留空则只起 postgres/db-init/rustfs 中间件。
- **镜像命名空间**：`IMAGE_NAMESPACE` 区分开发（`maple/*`）与生产（`mosaic/*`），`COMPOSE_PROJECT_NAME` 随之变化，两套容器可同时存在但端口相同不能同时启动。
