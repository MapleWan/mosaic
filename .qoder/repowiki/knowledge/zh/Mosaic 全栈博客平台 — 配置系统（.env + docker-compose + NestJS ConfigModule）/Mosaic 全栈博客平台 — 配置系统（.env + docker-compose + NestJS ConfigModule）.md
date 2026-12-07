---
kind: configuration_system
name: Mosaic 全栈博客平台 — 配置系统（.env + docker-compose + NestJS ConfigModule）
category: configuration_system
scope:
    - '**'
source_files:
    - .env.example
    - .env.develop
    - docker-compose.yml
    - apps/api/src/app.module.ts
    - apps/api/src/main.ts
    - apps/api/src/common/auth/auth.constants.ts
    - apps/web/next.config.ts
    - apps/admin/vite.config.ts
    - scripts/deploy.sh
    - scripts/use-env.sh
    - scripts/deploy-production.sh
---

## 1. 使用的系统与工具

- **环境变量文件**：仓库根 `.env`、`.env.example`、`.env.develop`，由 `docker compose --env-file` 或 `scripts/deploy.sh` 注入。
- **Docker Compose**：`docker-compose.yml` 通过 `${VAR:?...}` 语法强制必填项缺失即报错，用 `profiles: ["app"]` 区分「仅中间件」与「全栈」两种启动形态。
- **NestJS 配置层**：`@nestjs/config` 的 `ConfigModule.forRoot({ envFilePath: ['../../.env', '.env'] })` 在 API 进程内加载 `.env`，并通过 `ConfigService.get()` 读取；其余模块直接读 `process.env`。
- **构建期注入**：Next.js 通过 `next.config.ts` 中的 `process.env.API_INTERNAL_URL` 固化 rewrites；Vite 通过 `loadEnv(mode, root, '')` 读取仓库根 `.env`；Dockerfile build args 把 `NEXT_PUBLIC_SITE_URL` / `API_INTERNAL_URL` / `VITE_SITE_URL` 等编译进产物。
- **Shell 辅助脚本**：`scripts/use-env.sh` 在宿主机侧切换 `.env`；`scripts/deploy.sh` 负责生成/补全 `.env`、随机密钥、解析 `DATA_DIR`、等待健康检查。

## 2. 关键文件

| 文件 | 作用 |
| --- | --- |
| `.env.example` | 所有键的文档与默认值来源，注释标注必填/可选及生成命令 |
| `.env.develop` | 开发环境固定弱密码、`maple` 项目名、`COMPOSE_PROFILES=`（只起中间件） |
| `docker-compose.yml` | 服务编排、环境变量注入、`depends_on` 顺序、`profiles` 控制 |
| `apps/api/src/app.module.ts` | `ConfigModule.forRoot` 注册，全局 `THROTTLE_GLOBAL_LIMIT` 注入 |
| `apps/api/src/main.ts` | 从 `ConfigService` 取 `TRUST_PROXY` / `PORT` / `THROTTLE_GLOBAL_LIMIT`，`process.env.API_PREFIX` 设全局前缀 |
| `apps/api/src/common/auth/auth.constants.ts` | `isProduction()`、`isCookieSecure()` 基于 `NODE_ENV` / `COOKIE_SECURE` |
| `apps/web/next.config.ts` | 构建期 `API_INTERNAL_URL` 决定 `/api/*` rewrite 目标 |
| `apps/admin/vite.config.ts` | `loadEnv(...)` 读取 `ADMIN_DEV_PORT` / `API_INTERNAL_URL` 作为 dev proxy target |
| `scripts/deploy.sh` | `ensure_env()` 生成/补全 `.env`，`rand_hex()` 生成密钥，`wait_healthy()` 轮询健康状态 |
| `scripts/use-env.sh` | 安全切换宿主机 `.env`（备份为 `.env.bak`，`chmod 600`） |
| `scripts/deploy-production.sh` | 生产入口，调用 `deploy.sh up --env-file .env.production` |

## 3. 架构与约定

### 3.1 分层模型

1. **声明层**：`.env.example` 是单一真相源，每个变量都有中文注释说明用途、默认值、必填性。
2. **编排层**：`docker-compose.yml` 用 `${VAR:-default}` 提供默认值，用 `${VAR:?error}` 强制必填；通过 `COMPOSE_PROJECT_NAME` / `IMAGE_NAMESPACE` / `COMPOSE_PROFILES` 三个变量切换开发/生产形态。
3. **应用层**：API 使用 `@nestjs/config` 的 `ConfigService`；Web/Admin 通过各自的构建配置读取 `process.env`。
4. **运维层**：`scripts/deploy.sh` 在首次部署时自动补齐缺失的必填项并生成随机密钥。

### 3.2 环境变量命名约定

- **数据库**：`POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` / `DATABASE_URL`。
- **对象存储**：`S3_ENDPOINT` / `S3_REGION` / `S3_BUCKET` / `S3_ACCESS_KEY` / `S3_SECRET_KEY` / `RUSTFS_CONSOLE_ENABLE`。
- **站点地址**：`NEXT_PUBLIC_SITE_URL`（同时被 web 构建期和 api 运行期使用）、`API_INTERNAL_URL`（容器内 `http://api:3001`）、`ADMIN_DEV_PORT`、`ADMIN_BIND`。
- **安全**：`SHARE_SECRET`（≥32 字符，用于分享链接签名）、`COOKIE_SECURE`、`TRUST_PROXY`。
- **限流**：`THROTTLE_GLOBAL_LIMIT`（默认 100 次/分钟）。
- **构建**：`DOCKER_PLATFORM`、`NPM_REGISTRY`、`GITHUB_CODELOAD_BASE`、`DEBIAN_MIRROR`。
- **数据目录**：`DATA_DIR`（默认 `~/mosaic/data`），compose 与 deploy.sh 都支持 `~` 展开。

### 3.3 运行时行为

- `ConfigModule.forRoot` 的 `envFilePath` 为 `['../../.env', '.env']`，本地开发从 monorepo 根 `.env` 读取，容器内从自身 `.env` 读取。
- `main.ts` 中 `config.get('TRUST_PROXY')` 经 `parseTrustProxy()` 解析为空/false/CIDR；`config.get('PORT')` 默认 3001；`config.get('THROTTLE_GLOBAL_LIMIT')` 经 `resolveGlobalThrottleLimit()` 校验。
- `auth.constants.ts` 中 `isCookieSecure()` 接受 `true/1/yes/on` 与 `false/0/no/off`，留空则跟随 `NODE_ENV === 'production'`。
- `isProduction()` 仅判断 `process.env.NODE_ENV === 'production'`。

### 3.4 构建期 vs 运行期分离

- Next.js 的 `NEXT_PUBLIC_*` 和 `API_INTERNAL_URL` 在 `next.config.ts` 构建期被固化到 `routes-manifest.json`，因此容器构建时必须以 build arg 传入。
- Vite 的 `loadEnv(mode, root, '')` 第三个参数为空表示不加前缀过滤，直接读取仓库根 `.env` 全部键。
- `SITE_URL` 与 `NEXT_PUBLIC_SITE_URL` 在 compose 中同源取值，保证 CSRF Origin 与分享链接一致。

## 4. 约定与约束

- **必填项校验**：`docker-compose.yml` 中所有敏感变量使用 `${VAR:?错误提示}`，缺失时 compose 直接拒绝启动，不静默回退到镜像默认值（见注释“绝不回退到 rustfsadmin 默认值”）。
- **密钥生成规则**：`scripts/deploy.sh` 的 `ensure_env()` 对 `POSTGRES_PASSWORD` / `ADMIN_PASSWORD` 生成 24 位 hex，对 `SHARE_SECRET` / `S3_SECRET_KEY` 生成 32 位 hex；`POSTGRES_USER` / `POSTGRES_DB` / `ADMIN_USERNAME` / `S3_REGION` / `S3_BUCKET` 缺失时补默认值 `mosaic` / `us-east-1`。
- **`.env` 不可覆盖已有值**：`use-env.sh` 在 `.env` 已存在且内容不同时先备份为 `.env.bak`，再 `cp` 覆盖；`deploy.sh` 的 `env_set()` 原地替换行，键不存在才追加。
- **权限约束**：`use-env.sh` 与 `deploy.sh` 写入后执行 `chmod 600 .env`。
- **`COMPOSE_PROFILES` 默认 `app`**：`deploy.sh` 检测到为空时自动补 `app`，否则带 profile 的 api/web/seed 不会被启动。
- **`DOCKER_PLATFORM` 按架构纠正**：x86_64 自动设为 `linux/amd64`，arm64 设为 `linux/arm64`，避免 QEMU 模拟。
- **`COOKIE_SECURE` 自动推断**：当 `NEXT_PUBLIC_SITE_URL` 以 `http://` 开头且非 localhost/127.0.0.1 时，`deploy.sh` 自动设置 `COOKIE_SECURE=false`。
- **`TRUST_PROXY` 默认关闭**：`main.ts` 注释明确说明 Next rewrites 不追加真实 IP，信任它等于把限流键交给攻击者，因此默认不信任。
- **`THROTTLE_GLOBAL_LIMIT` 默认 100**：图片读取与 `/health` 豁免计数。
- **`DATA_DIR` 持久化策略**：compose 将 postgres/rustfs 数据 bind mount 到宿主机 `DATA_DIR`，`docker compose down -v` 不会误删；`deploy.sh` 会创建目录并修属主。
- **`NODE_ENV` 决定 Cookie Secure**：`isCookieSecure()` 在 `COOKIE_SECURE` 未显式设置时回退到 `NODE_ENV === 'production'`。
- **`API_PREFIX` 默认 `api`**：`main.ts` 中 `process.env.API_PREFIX ?? 'api'` 决定全局路由前缀。
