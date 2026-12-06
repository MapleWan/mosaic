---
kind: configuration_system
name: Mosaic 全栈配置系统：.env + docker-compose + NestJS ConfigModule
category: configuration_system
scope:
    - '**'
source_files:
    - .env.example
    - .env.develop
    - scripts/use-env.sh
    - docker-compose.yml
    - apps/api/src/app.module.ts
    - apps/api/src/main.ts
    - apps/web/next.config.ts
    - apps/api/src/common/auth/csrf.guard.ts
    - apps/api/src/common/auth/auth.constants.ts
    - apps/api/src/modules/images/s3.service.ts
    - apps/api/src/modules/share/share.service.ts
    - apps/api/src/common/prisma/prisma.service.ts
---

## 1. 使用的系统与工具

- **环境变量文件**：仓库根目录使用 `.env`（运行时）、`.env.example`（模板）、`.env.develop`（开发环境，可提交到 Git），由 `scripts/use-env.sh` 在 `develop` / `production` 之间切换并备份为 `.env.bak`。
- **Docker Compose**：`docker-compose.yml` 通过 `${VAR:?message}` 语法强制必填项缺失时直接报错拒绝启动；通过 `COMPOSE_PROJECT_NAME`、`IMAGE_NAMESPACE`、`COMPOSE_PROFILES` 三个变量控制项目名、镜像命名空间与是否启动应用服务。
- **NestJS 配置加载**：`apps/api/src/app.module.ts` 中 `ConfigModule.forRoot({ isGlobal: true, envFilePath: ['../../.env', '.env'] })` 从 monorepo 根 `.env` 或当前目录 `.env` 读取，并通过 `@nestjs/config` 的 `ConfigService` 注入到各模块。
- **Next.js 构建期配置**：`apps/web/next.config.ts` 通过 `process.env.API_INTERNAL_URL` 决定 rewrites 目标，该值在 `next build` 时被烘焙进产物（standalone 模式）。
- **管理后台 Vite**：`apps/admin/vite.config.ts` 读取 `ADMIN_DEV_PORT`、`API_INTERNAL_URL` 等环境变量。

## 2. 关键文件

- `.env.example` — 所有环境变量的完整清单与说明（含必填标记、生成命令、默认值）。
- `.env.develop` — 开发环境固定凭据（弱密码，明确禁止用于生产）。
- `scripts/use-env.sh` — 在 `develop` / `production` 间切换宿主机 `.env`，带内容比对与 `.env.bak` 备份。
- `docker-compose.yml` — 编排 postgres、db-init、rustfs、api、seed、web、admin 七类服务，集中声明环境变量映射与依赖顺序。
- `apps/api/src/app.module.ts` — NestJS 全局 `ConfigModule` 注册点，同时注入限流策略。
- `apps/api/src/main.ts` — bootstrap 阶段读取 `TRUST_PROXY`、`PORT`、`THROTTLE_GLOBAL_LIMIT`、`NODE_ENV` 等配置。
- `apps/web/next.config.ts` — Next.js 构建期 rewrites 配置。
- `apps/api/src/common/auth/csrf.guard.ts`、`auth.constants.ts` — 读取 `COOKIE_SECURE`、`NODE_ENV` 决定 Cookie 安全属性。
- `apps/api/src/modules/images/s3.service.ts`、`modules/share/share.service.ts`、`common/prisma/prisma.service.ts` — 通过 `ConfigService` 读取 S3、数据库、分享密钥等配置。

## 3. 架构与约定

### 3.1 分层加载

- **Compose 层**：`docker-compose.yml` 是唯一的编排入口，所有服务的环境变量统一来自 `.env`（或通过 `--env-file` 指定）。必填字段使用 `${VAR:?错误信息}` 形式，缺失即失败，避免静默回退到不安全默认值（如 RustFS 的 `rustfsadmin`）。
- **容器内 vs 宿主机**：`.env` 中的 `DATABASE_URL` 指向 `localhost`，仅供宿主机 `pnpm dev` / Prisma CLI 使用；容器内的 `api` 服务在 compose 中重新拼装 `DATABASE_URL=postgresql://...@postgres:5432/...`，注释明确说明两套 URL 并存的原因。
- **应用层**：NestJS 通过 `ConfigService` 获取配置，而非直接读 `process.env`。但 `main.ts` 中仍直接读取 `process.env.API_PREFIX`（作为全局前缀），属于遗留写法。

### 3.2 配置项分组

| 分组 | 关键字段 | 用途 |
| --- | --- | --- |
| Compose 控制 | `COMPOSE_PROJECT_NAME`、`IMAGE_NAMESPACE`、`COMPOSE_PROFILES`、`DOCKER_PLATFORM` | 项目名、镜像命名空间、是否启动 app profile、平台架构 |
| PostgreSQL | `POSTGRES_USER`、`POSTGRES_PASSWORD`、`POSTGRES_DB`、`DATABASE_URL` | 数据库连接（必填） |
| 管理员账号 | `ADMIN_USERNAME`、`ADMIN_PASSWORD` | seed 写入初始管理员（必填） |
| 密钥 | `SHARE_SECRET`（≥32 字符） | 分享链接签名，长度不足直接退出 |
| Cookie | `COOKIE_SECURE` | 留空跟随 `NODE_ENV`；http 域名需显式 false |
| 代理/限流 | `TRUST_PROXY`、`THROTTLE_GLOBAL_LIMIT` | 信任 XFF 范围、全局限流阈值 |
| 对象存储 | `S3_ENDPOINT`、`S3_REGION`、`S3_BUCKET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`、`RUSTFS_CONSOLE_ENABLE` | RustFS 连接（必填） |
| 服务地址 | `API_INTERNAL_URL`、`NEXT_PUBLIC_SITE_URL`、`ADMIN_DEV_PORT`、`ADMIN_BIND` | API 内部地址、站点 URL、后台端口 |
| 数据目录 | `DATA_DIR` | 持久化数据 bind mount 路径，默认 `~/mosaic/data` |
| 构建 | `NPM_REGISTRY`、`GITHUB_CODELOAD_BASE`、`DEBIAN_MIRROR` | 国内服务器构建加速 |

### 3.3 前端构建期 vs 运行期

- `NEXT_PUBLIC_SITE_URL` 在 `next build` 时传入（`docker-compose.yml` 的 `web` 服务 args），被烘焙进客户端产物；同时作为 API 侧 CSRF Origin 校验依据，因此必须与 `SITE_URL` 保持一致。
- `API_INTERNAL_URL` 同样在构建期传入，决定 rewrites 目标；容器内运行时也提供同名环境变量供 RSC 服务端直连 API。
- 管理后台的 `VITE_SITE_URL` 在构建期传入，用于 About 预览与邀请链接文案跳转主站。

### 3.4 安全约束

- 所有「必填」项为空时，compose 会直接报错拒绝启动（`${VAR:?}` 语义）。
- `SHARE_SECRET` 长度不足 32 字符时应用直接退出；更换后已发出的分享解锁 Cookie 全部失效。
- `COOKIE_SECURE` 默认跟随 `NODE_ENV`，但 http 域名下必须显式设为 false，否则浏览器丢弃 Secure Cookie 导致登录态无法建立。
- `TRUST_PROXY` 默认不信任任何代理头；仅当存在会覆盖 XFF 的反向代理时才设为 `1`，否则限流键会被伪造 IP 绕过。
- `.env.develop` 中的凭据为固定弱密码，明确禁止用于生产。

## 4. 约定与约束

- **环境变量来源优先级**：容器内以 `docker-compose.yml` 中 `environment:` 注入为准；宿主机 `pnpm dev` 读取仓库根 `.env`（由 `scripts/use-env.sh` 从 `.env.develop` / `.env.production` 复制而来）。
- **必填校验位置**：`docker-compose.yml` 中用 `${VAR:?}` 做 compose 级校验；`SHARE_SECRET` 在应用启动时做长度校验。
- **数据持久化**：所有持久化数据（postgres、rustfs）bind mount 到 `DATA_DIR`（默认 `~/mosaic/data`），不使用 Docker 命名卷，以便整体拷贝备份。
- **端口约定**：API 默认 3001、Web 默认 3000、Admin 默认 5173、Postgres 5432、RustFS 9000/9001，均通过环境变量覆盖。
- **前后端地址一致性**：`NEXT_PUBLIC_SITE_URL` 必须与 API 侧 `SITE_URL` 一致，否则 CSRF 校验失败。
- **构建期常量不可热更新**：`NEXT_PUBLIC_*`、rewrites destination、`VITE_SITE_URL` 均在构建期固化，修改后必须重新构建镜像。
- **`process.env` 混用**：除 `ConfigService` 外，`main.ts` 仍直接读取 `process.env.API_PREFIX`，`auth.constants.ts` 读取 `process.env.NODE_ENV`，属于未完全迁移的遗留写法。