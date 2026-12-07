---
kind: configuration_system
name: Mosaic 全栈配置系统：.env + docker-compose + NestJS ConfigModule 分层加载
category: configuration_system
scope:
    - '**'
source_files:
    - .env.example
    - .env.develop
    - docker-compose.yml
    - apps/api/src/app.module.ts
    - apps/api/src/main.ts
    - apps/api/prisma.config.ts
    - apps/web/next.config.ts
    - apps/admin/vite.config.ts
    - scripts/use-env.sh
    - scripts/deploy.sh
---

## 1. 使用的系统与工具

- **环境变量文件**：仓库根 `.env`（由 `scripts/deploy.sh` 从 `.env.example` 生成并补全必填项）、`.env.develop`（开发专用，可提交 Git）、`.env.production`（生产）。
- **编排层**：`docker-compose.yml` 通过 `${VAR:?...}` 语法强制校验必填变量，缺失时直接报错退出；用 `COMPOSE_PROJECT_NAME` / `IMAGE_NAMESPACE` / `COMPOSE_PROFILES` 三个控制变量切换「仅中间件」与「全栈 app profile」两种模式。
- **NestJS API**：使用 `@nestjs/config` 的 `ConfigModule.forRoot()`，并通过 `app.get(ConfigService)` 读取 `TRUST_PROXY`、`THROTTLE_GLOBAL_LIMIT`、`SITE_URL`、`NEXT_PUBLIC_SITE_URL`、`COOKIE_SECURE` 等运行时配置；`main.ts` 中仍直接读 `process.env.API_PREFIX` 设置全局前缀。
- **Prisma CLI**：`apps/api/prisma.config.ts` 显式调用 `process.loadEnvFile()` 加载 `../../.env` 和 `.env`，再读取 `DATABASE_URL`。
- **前端构建期注入**：Next.js 通过 `next.config.ts` 读取 `API_INTERNAL_URL` 固化到 `rewrites`；Vite 通过 `loadEnv(mode, root, '')` 读取 `ADMIN_DEV_PORT`、`API_INTERNAL_URL` 作为 dev server 端口与 `/api` 代理目标。
- **Shell 辅助脚本**：`scripts/use-env.sh` 在 `develop` / `production` 之间把 `.env.$MODE` 同步为 `.env`（已有内容不同时先备份为 `.env.bak`）；`scripts/deploy.sh` 提供 `env_get` / `env_set` 原地读写 `.env`，自动补齐密钥、`DOCKER_PLATFORM`、`COMPOSE_PROFILES`、`DATABASE_URL`、`NEXT_PUBLIC_SITE_URL`、`COOKIE_SECURE` 等键。

## 2. 关键文件

| 文件 | 作用 |
|---|---|
| `.env.example` | 所有环境变量的权威清单与注释说明（含必填标记、生成命令） |
| `.env.develop` | 开发环境固定弱密码配置，可提交 Git |
| `docker-compose.yml` | 服务编排、环境变量注入、`profiles` 开关、`depends_on` 启动顺序 |
| `apps/api/src/app.module.ts` | `ConfigModule.forRoot()` 注册点 |
| `apps/api/src/main.ts` | bootstrap 阶段读取 `TRUST_PROXY`、`PORT`、`THROTTLE_GLOBAL_LIMIT`、`NODE_ENV` |
| `apps/api/prisma.config.ts` | Prisma CLI 手动加载 `.env` 并解析 `DATABASE_URL` |
| `apps/web/next.config.ts` | 构建期 `API_INTERNAL_URL` → `rewrites.destination` |
| `apps/admin/vite.config.ts` | 开发期 `ADMIN_DEV_PORT` + `/api` 代理目标 |
| `scripts/use-env.sh` | `develop` / `production` 环境切换 |
| `scripts/deploy.sh` | `.env` 自动生成/补全、数据目录准备、镜像构建、健康等待、seed、备份 |

## 3. 架构与约定

### 3.1 三层加载顺序

1. **compose 层**：`docker-compose.yml` 中的 `${VAR:-default}` 与 `${VAR:?error}` 决定容器内环境变量；`--env-file .env.develop` 覆盖默认 `.env`。`COMPOSE_PROFILES=app` 决定是否拉起 api/web/admin/seed。
2. **应用层**：NestJS 通过 `ConfigService` 读取运行时配置；Next/Vite 在各自构建期读取 `process.env` 或 `loadEnv` 结果。
3. **CLI 层**：`prisma.config.ts` 主动 `process.loadEnvFile()` 让 Prisma CLI 也能读到宿主机 `.env`。

### 3.2 开发 vs 生产隔离

- 开发：`.env.develop` 定义 `COMPOSE_PROJECT_NAME=maple`、`IMAGE_NAMESPACE=maple`、`DATA_DIR=~/mosaic/data-develop`，`COMPOSE_PROFILES` 留空只起 postgres/db-init/rustfs；宿主机跑 `pnpm dev`。
- 生产：`.env.production`（或部署生成的 `.env`）定义 `COMPOSE_PROJECT_NAME=mosaic`、`IMAGE_NAMESPACE=mosaic`、`COMPOSE_PROFILES=app`，完整拉起全部服务。
- `scripts/use-env.sh` 是两者之间的唯一切换入口，避免误改 `.env`。

### 3.3 安全约束（由实现强制）

- `docker-compose.yml` 对 `POSTGRES_USER`、`POSTGRES_PASSWORD`、`POSTGRES_DB`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`、`S3_REGION`、`S3_BUCKET`、`ADMIN_USERNAME`、`ADMIN_PASSWORD`、`SHARE_SECRET` 使用 `${VAR:?...}`，缺失即失败。
- `SHARE_SECRET` 长度不足 32 字符时分享链接 Cookie 失效（`.env.example` 注释说明）。
- `COOKIE_SECURE` 默认跟随 `NODE_ENV`；若站点走 http 域名必须显式设为 `false`，否则浏览器丢弃 Secure Cookie 导致登录态无法建立。
- `TRUST_PROXY` 默认不信任任何代理头；只有前置反向代理会「覆盖」X-Forwarded-For 时才设 `1`，否则限流键会被伪造 XFF 劫持。
- `deploy.sh` 对 `POSTGRES_PASSWORD`、`ADMIN_PASSWORD`、`SHARE_SECRET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY` 使用 `openssl rand -hex` 随机生成，绝不使用示例值。
- `.env` 写入后执行 `chmod 600`（`use-env.sh` 与 `deploy.sh` 均如此）。

### 3.4 构建期 vs 运行期分离

- `NEXT_PUBLIC_SITE_URL` 在 Next build 时被烘焙进客户端产物，同时作为 API 的 CSRF Origin 校验依据；修改域名后必须重新构建 web 镜像。
- `API_INTERNAL_URL` 同样在 Next build 期固化到 `rewrites`，容器构建时必须传入 `http://api:3001`，否则回退到 `localhost:3001`（容器内不可达）。
- `VITE_SITE_URL` 在 admin 构建期注入，用于 About 预览与邀请链接文案跳转主站。

### 3.5 数据持久化约定

- 所有持久化数据（postgres、rustfs）bind mount 到宿主机 `DATA_DIR`（默认 `~/mosaic/data`），而非 Docker 命名卷；`docker compose down` / `down -v` 不会删除数据。
- `scripts/prepare-data-dir.sh` 负责首次创建目录并修正属主。

## 4. 观察到的约定与约束

- **环境变量命名**：数据库相关统一为 `POSTGRES_*` + `DATABASE_URL`；对象存储统一为 `S3_*`；站点地址统一为 `NEXT_PUBLIC_SITE_URL`；管理后台端口统一为 `ADMIN_DEV_PORT`。
- **必填项集中声明**：所有必填变量都在 `.env.example` 中以注释标注「必填」，并在 `docker-compose.yml` 中用 `${VAR:?...}` 双重校验。
- **Compose profiles 控制服务集合**：`COMPOSE_PROFILES=app` 才拉起 api/web/admin/seed，留空只起中间件——这是开发/生产模式切换的核心开关。
- **`deploy.sh` 是唯一允许写 `.env` 的入口**：它保留已有值不动，只补齐缺失的必填项；`use-env.sh` 则只在 `develop` / `production` 两个模板间复制。
- **Prisma 不依赖自动加载 `.env`**：`prisma.config.ts` 显式 `process.loadEnvFile()` 加载 `../../.env` 与 `.env`，因为 Prisma CLI 不会自动读取 monorepo 根 `.env`。
- **Next/Vite 都从仓库根 env 读取**：`next.config.ts` 直接读 `process.env.API_INTERNAL_URL`；`vite.config.ts` 用 `loadEnv(mode, fileURLToPath(new URL('../../', import.meta.url)), '')` 读取仓库根 `.env` 的全部键（无前缀过滤）。
- **`NODE_ENV` 影响行为**：API 仅在非 production 开启 CORS；Cookie Secure 默认跟随 `NODE_ENV`；`auth.constants.ts` 用 `process.env.NODE_ENV === 'production'` 判断是否启用严格模式。
