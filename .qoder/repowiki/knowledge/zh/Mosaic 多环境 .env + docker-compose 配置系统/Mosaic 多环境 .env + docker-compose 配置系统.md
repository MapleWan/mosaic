---
kind: configuration_system
name: Mosaic 多环境 .env + docker-compose 配置系统
category: configuration_system
scope:
    - '**'
source_files:
    - .env.example
    - .env.develop
    - docker-compose.yml
    - apps/api/src/app.module.ts
    - apps/api/src/main.ts
    - apps/api/prisma/schema.prisma
    - apps/web/next.config.ts
    - scripts/use-env.sh
---

## 1. 使用的系统与工具

本项目采用 **纯环境变量驱动** 的配置方案，没有引入运行时配置文件（如 YAML/JSON/TOML）或专门的 feature flag 框架。核心组件包括：

- `.env` / `.env.develop` / `.env.production` 等 dotenv 文件（由 `dotenv` 在 Node 进程启动时加载）。
- `docker-compose.yml` 作为编排与配置注入层，通过 `${VAR:?message}` 语法强制必填项缺失即失败。
- NestJS 的 `@nestjs/config`（`ConfigModule` + `ConfigService`）作为 API 侧统一读取入口。
- Next.js 构建期常量 `NEXT_PUBLIC_*` 与 `API_INTERNAL_URL` 通过 `next.config.ts` 的 `process.env` 在 `next build` 时烘焙进产物。
- 脚本 `scripts/use-env.sh` 负责把 `.env.develop` / `.env.production` 安全地同步到仓库根 `.env`。

## 2. 关键文件

| 文件 | 作用 |
| --- | --- |
| `.env.example` | 全量配置模板，含所有变量说明、默认值与安全提示 |
| `.env.develop` | 开发环境固定凭据（可提交），仅中间件进容器，api/web 宿主机运行 |
| `docker-compose.yml` | 服务编排 + 环境变量注入 + 健康检查 + profile 分组 |
| `apps/api/src/app.module.ts` | 注册 `ConfigModule.forRoot()`，集中声明依赖 `ConfigService` 的服务 |
| `apps/api/src/main.ts` | bootstrap 阶段读取 `TRUST_PROXY`、`PORT`、`THROTTLE_GLOBAL_LIMIT`、`NODE_ENV` |
| `apps/api/prisma/schema.prisma` | Prisma datasource 不写 url，连接串由 `prisma.config.ts` / adapter 注入 |
| `apps/web/next.config.ts` | 构建期读取 `API_INTERNAL_URL` 生成 rewrites |
| `scripts/use-env.sh` | 切换宿主机 `.env`，带备份保护与 `chmod 600` |

## 3. 架构与约定

### 3.1 分层加载顺序

1. **compose 层**：`docker-compose.yml` 通过 `environment:` 块把 `.env` 中的变量注入各服务；使用 `${VAR:?错误信息}` 使缺失必填项直接让 compose 报错退出（见 `POSTGRES_USER`、`POSTGRES_PASSWORD`、`S3_ACCESS_KEY`、`SHARE_SECRET` 等）。同时用 `${VAR:-default}` 提供默认值（如 `COMPOSE_PROJECT_NAME=mosaic`、`DOCKER_PLATFORM=linux/arm64`）。
2. **Node 进程层**：NestJS 应用通过 `ConfigService.get('KEY')` 读取（`main.ts`、`app.module.ts`、`s3.service.ts`、`share.service.ts`、`prisma.service.ts`、`csrf.guard.ts` 等）。部分早期代码仍直接读 `process.env`（如 `seed.ts`、`auth.constants.ts`、`main.ts` 中 `API_PREFIX`）。
3. **Next 构建期**：`next.config.ts` 在 `next build` 时读取 `API_INTERNAL_URL`，写入 `rewrites.destination`；`APP_ARGS` 中的 `NEXT_PUBLIC_SITE_URL` 被 Next 编译为客户端常量。注释明确说明这些值“必须在构建期传入”，否则镜像内会回退到不可达地址。
4. **Prisma 层**：`schema.prisma` 的 `datasource db { provider = "postgresql" }` 不写 `url`，连接串由 `prisma.config.ts` 与 `@prisma/adapter-pg` 注入，避免硬编码。

### 3.2 环境分组策略

- `COMPOSE_PROJECT_NAME` 与 `IMAGE_NAMESPACE` 控制 compose 项目名与镜像命名空间（开发 `maple/*`，生产 `mosaic/*`）。
- `COMPOSE_PROFILES=app` 决定是否启用 api/web/admin/seed 四个 app profile；留空则只启动 postgres/db-init/rustfs 中间件。
- `.env.develop` 显式将 `COMPOSE_PROFILES=` 置空，实现“只起中间件”的开发模式。

### 3.3 数据目录隔离

`DATA_DIR` 默认 `~/mosaic/data`，postgres 与 rustfs 均 bind mount 到该目录；`.env.develop` 覆盖为 `~/mosaic/data-develop`，保证开发与生产数据完全隔离。首次启动前需执行 `pnpm data:init`（对应 `scripts/prepare-data-dir.sh`）。

### 3.4 安全相关约定

- `SHARE_SECRET` 长度不足 32 字符会在启动时校验并退出（`.env.example` 注释说明）。
- `COOKIE_SECURE` 留空跟随 `NODE_ENV`；走 http 域名时必须显式设为 `false`，否则浏览器丢弃 Secure Cookie。
- `TRUST_PROXY` 默认空（不信任任何代理头），仅在反向代理会覆盖 XFF 时才设为 `1`。
- `ADMIN_USERNAME` / `ADMIN_PASSWORD` 由 seed 写入，与站点用户完全隔离。

## 4. 约定与约束

- **必填项强制校验**：`docker-compose.yml` 中所有敏感/关键变量使用 `${VAR:?...}` 语法，缺失时 compose 直接报错拒绝启动（见 `POSTGRES_USER`、`POSTGRES_PASSWORD`、`POSTGRES_DB`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`、`S3_REGION`、`S3_BUCKET`、`ADMIN_USERNAME`、`ADMIN_PASSWORD`、`SHARE_SECRET`）。
- **`.env` 由脚本切换，禁止手动编辑**：`scripts/use-env.sh` 要求参数只能是 `develop` 或 `production`，若目标 `.env` 已存在且内容不同，先备份为 `.env.bak` 再覆盖，并对新 `.env` 执行 `chmod 600`。
- **NEXT_PUBLIC_* 必须构建期传入**：`docker-compose.yml` 中 web 服务的 `build.args` 与 `environment` 都传了 `NEXT_PUBLIC_SITE_URL`，注释说明“必须在构建期传入”。
- **API 全局前缀**：`main.ts` 中 `app.setGlobalPrefix(process.env.API_PREFIX ?? 'api')`，默认 `/api`，浏览器经 Next rewrites 同源转发。
- **数据库连接串分离**：`.env` 中的 `DATABASE_URL` 指向 `localhost:5432`，仅供宿主机 `pnpm dev` 与 prisma CLI 使用；容器内 api 服务由 compose 重新拼装为 `postgresql://user:pass@postgres:5432/db?schema=public`。
- **对象存储凭据复用**：RustFS 容器复用 `.env` 的 `S3_ACCESS_KEY` / `S3_SECRET_KEY`，compose 注释强调“缺失时 compose 会报错拒绝启动，绝不回退到 rustfsadmin 默认值”。
- **平台与镜像命名空间**：所有 service 的 `platform` 取 `DOCKER_PLATFORM`（默认 `linux/arm64`），镜像名取 `${IMAGE_NAMESPACE}/xxx`，便于开发/生产双份镜像共存。
- **Cookie 安全属性**：`COOKIE_SECURE` 留空跟随 `NODE_ENV`（生产加 Secure）；http 域名部署时必须显式设为 `false`，否则登录态无法建立。
- **限流默认值**：`THROTTLE_GLOBAL_LIMIT` 默认 `100`（次/分钟），图片读取与 `/health` 豁免。
- **端口约定**：API 默认 `3001`（`main.ts` 中 `config.get('PORT') ?? 3001`），Web 默认 `3000`，Admin 默认 `5173`（`ADMIN_DEV_PORT` / `ADMIN_BIND`）。