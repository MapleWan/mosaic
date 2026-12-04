# Docker 容器化配置

<cite>
**本文引用的文件**   
- [docker-compose.yml](file://docker-compose.yml)
- [apps/api/Dockerfile](file://apps/api/Dockerfile)
- [apps/web/Dockerfile](file://apps/web/Dockerfile)
- [apps/admin/Dockerfile](file://apps/admin/Dockerfile)
- [apps/admin/nginx.conf](file://apps/admin/nginx.conf)
- [docker/postgres/Dockerfile](file://docker/postgres/Dockerfile)
- [docker/postgres/init/00-extensions.sql](file://docker/postgres/init/00-extensions.sql)
- [scripts/deploy.sh](file://scripts/deploy.sh)
- [scripts/prepare-data-dir.sh](file://scripts/prepare-data-dir.sh)
- [scripts/verify-api.sh](file://scripts/verify-api.sh)
- [deploy/nginx/admin.mwan.com.cn.conf](file://deploy/nginx/admin.mwan.com.cn.conf)
</cite>

## 更新摘要
**变更内容**   
- 新增 admin 管理后台服务容器，基于 Vue3 + Vite + nginx 静态托管
- 完善健康检查机制，所有服务都包含健康检查确保启动顺序正确
- 增强网络配置，admin 服务通过 nginx 反代到 api:3001
- 优化构建参数配置，支持 NPM_REGISTRY、GITHUB_CODELOAD_BASE、DEBIAN_MIRROR 等构建优化参数
- 改进部署脚本，支持新的 admin 服务和完整的服务依赖管理

## 目录

1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能与构建优化](#性能与构建优化)
8. [运维与安全配置](#运维与安全配置)
9. [故障排查指南](#故障排查指南)
10. [结论](#结论)

## 简介

本项目采用多服务容器化部署，包含 PostgreSQL、对象存储、NestJS API、Next.js Web 应用和 Vue3 管理后台。编排通过 `docker-compose.yml` 完成，API、Web 和 Admin 使用独立的多阶段 Dockerfile，PostgreSQL 使用自定义镜像安装 `pgvector` 与中文分词插件。文档重点说明服务定义、网络通信、数据卷挂载、环境变量注入、健康检查、端口映射、日志与资源限制等关键配置。

**更新** 新增 admin 管理后台服务容器，完善健康检查机制，增强网络配置和部署脚本支持。

## 项目结构

容器相关源码集中在以下位置：

- 编排入口：`docker-compose.yml`
- API 镜像：`apps/api/Dockerfile`
- Web 镜像：`apps/web/Dockerfile`
- Admin 镜像：`apps/admin/Dockerfile`
- PostgreSQL 镜像：`docker/postgres/Dockerfile`
- 数据库初始化脚本：`docker/postgres/init/00-extensions.sql`
- 部署脚本：`scripts/deploy.sh`、`scripts/prepare-data-dir.sh`、`scripts/verify-api.sh`

```mermaid
graph TB
A["编排入口<br/>docker-compose.yml"] --> B["PostgreSQL 服务<br/>postgres"]
A --> C["数据库初始化服务<br/>db-init"]
A --> D["对象存储服务<br/>rustfs"]
A --> E["NestJS API 服务<br/>api"]
A --> F["Next.js Web 服务<br/>web"]
A --> G["Vue3 Admin 服务<br/>admin"]
B --> H["数据卷<br/>pgdata"]
D --> I["数据卷<br/>rustfs-data"]
D --> J["日志卷<br/>rustfs-logs"]
E --> B
E --> D
F --> E
G --> E
```

**图表来源**  
- [docker-compose.yml:33-277](file://docker-compose.yml#L33-L277)

**章节来源**  
- [docker-compose.yml:1-277](file://docker-compose.yml#L1-L277)

## 核心组件

### 项目配置与环境隔离

项目通过三个关键环境变量实现灵活的环境管理：

| 环境变量 | 默认值 | 作用 | 示例用法 |
|---|---|---|---|
| `COMPOSE_PROJECT_NAME` | `mosaic` | 容器和网络名前缀，实现环境隔离 | `export COMPOSE_PROJECT_NAME=dev-mosaic` |
| `IMAGE_NAMESPACE` | `mosaic` | 自定义镜像命名空间 | `export IMAGE_NAMESPACE=mycompany` |
| `DOCKER_PLATFORM` | `linux/arm64` | 动态平台检测，支持跨平台构建 | `export DOCKER_PLATFORM=linux/amd64` |

**更新** 新增环境变量支持，提供更灵活的环境管理能力。

**章节来源**  
- [docker-compose.yml:12-31](file://docker-compose.yml#L12-L31)

### PostgreSQL 服务

PostgreSQL 使用自定义镜像，支持动态平台检测，默认 `linux/arm64`（Apple Silicon），可通过 `DOCKER_PLATFORM` 环境变量覆盖为 `linux/amd64`（x86_64 云服务器）。通过环境变量注入数据库用户、密码与库名。数据持久化到宿主机目录，初始化脚本挂载到 `/docker-entrypoint-initdb.d`。健康检查使用 `pg_isready`，避免在数据库未就绪时启动其他服务。

| 配置项 | 值或行为 | 说明 |
|---|---|---|
| 镜像 | `${IMAGE_NAMESPACE:-mosaic}/postgres:pg16-zhparser-pgvector` | 支持自定义命名空间 |
| 平台 | `${DOCKER_PLATFORM:-linux/arm64}` | 动态平台检测，默认 Apple Silicon |
| 构建参数 | `PGVECTOR_TAG`、`PG_MAJOR`、`GITHUB_CODELOAD_BASE`、`DEBIAN_MIRROR` | 构建期配置 |
| 环境变量 | `POSTGRES_USER`、`POSTGRES_PASSWORD`、`POSTGRES_DB` | 缺失时由 compose 报错 |
| 数据卷 | `${DATA_DIR:-${HOME}/mosaic/data}/postgres:/var/lib/postgresql/data` | 宿主机目录持久化 |
| 初始化脚本 | `./docker/postgres/init:/docker-entrypoint-initdb.d:ro` | 首次 initdb 执行 |
| 端口 | `127.0.0.1:5432:5432` | 仅回环暴露 |
| 健康检查 | `pg_isready` | 间隔 5 秒，重试 20 次 |
| 重启策略 | `unless-stopped` | 非手动停止自动重启 |

**更新** 新增 IMAGE_NAMESPACE 支持和增强的健康检查配置。

**章节来源**  
- [docker-compose.yml:37-67](file://docker-compose.yml#L37-L67)

### 数据库初始化服务

`db-init` 是一个一次性服务，用于保证已有数据卷也能安装扩展。它依赖 `postgres` 健康状态，复用同一 PostgreSQL 镜像，通过 `psql` 执行 `00-extensions.sql`。该脚本幂等，可重复执行而不影响业务表。

| 配置项 | 值或行为 | 说明 |
|---|---|---|
| 镜像 | `${IMAGE_NAMESPACE:-mosaic}/postgres:pg16-zhparser-pgvector` | 与 postgres 一致，支持自定义命名空间 |
| 平台 | `${DOCKER_PLATFORM:-linux/arm64}` | 与 postgres 保持一致 |
| 依赖 | `postgres` 健康 | 确保数据库可用 |
| 环境变量 | `PGPASSWORD` | 免交互登录 |
| 命令 | `psql -f /init/00-extensions.sql` | 执行初始化脚本 |
| 重启策略 | `no` | 执行完成后退出 |

**更新** 新增 IMAGE_NAMESPACE 支持和完善的服务依赖配置。

**章节来源**  
- [docker-compose.yml:72-94](file://docker-compose.yml#L72-L94)
- [docker/postgres/init/00-extensions.sql:1-83](file://docker/postgres/init/00-extensions.sql#L1-L83)

### RustFS 对象存储

RustFS 提供 S3 兼容接口，API 通过容器内服务名访问。控制台默认关闭，可通过环境变量开启。数据与日志分别持久化到宿主机目录。健康检查调用本地 `/health` 端点。

| 配置项 | 值或行为 | 说明 |
|---|---|---|
| 镜像 | `rustfs/rustfs:1.0.7` | S3 兼容对象存储 |
| 平台 | `${DOCKER_PLATFORM:-linux/arm64}` | 动态平台检测 |
| 环境变量 | `RUSTFS_ACCESS_KEY`、`RUSTFS_SECRET_KEY`、`RUSTFS_ADDRESS`、`RUSTFS_CONSOLE_ADDRESS` | 凭据与监听地址 |
| 数据卷 | `${DATA_DIR:-${HOME}/mosaic/data}/rustfs/data:/data` | 对象数据 |
| 日志卷 | `${DATA_DIR:-${HOME}/mosaic/data}/rustfs/logs:/logs` | 运行日志 |
| 端口 | `127.0.0.1:9000:9000`、`127.0.0.1:9001:9001` | API 与控制台 |
| 健康检查 | `curl http://127.0.0.1:9000/health` | 间隔 10 秒 |
| 重启策略 | `unless-stopped` | 非手动停止自动重启 |

**更新** 新增动态平台检测支持和数据卷路径优化。

**章节来源**  
- [docker-compose.yml:99-125](file://docker-compose.yml#L99-L125)

### NestJS API 服务

API 服务基于 `apps/api/Dockerfile` 构建，支持动态平台检测和 npm 镜像源配置。运行期通过环境变量连接 PostgreSQL 与 RustFS。健康检查只校验 API 自身状态，不将对象存储不可用视为失败，避免无限重启。

| 配置项 | 值或行为 | 说明 |
|---|---|---|
| 镜像 | `${IMAGE_NAMESPACE:-mosaic}/api` | 支持自定义命名空间 |
| 构建上下文 | 仓库根目录 | `context: .` |
| Dockerfile | `apps/api/Dockerfile` | 多阶段构建 |
| 构建参数 | `NPM_REGISTRY` | npm 镜像源配置 |
| 平台 | `${DOCKER_PLATFORM:-linux/arm64}` | 动态平台检测 |
| 环境变量 | `NODE_ENV`、`PORT`、`DATABASE_URL`、`S3_ENDPOINT`、`SITE_URL` | 运行时配置 |
| 端口 | `127.0.0.1:3001:3001` | 仅回环暴露 |
| 健康检查 | 调用 `/api/health` | 间隔 30 秒 |
| 依赖 | `postgres`、`db-init`、`rustfs` | 按健康或完成状态等待 |
| 重启策略 | `unless-stopped` | 非手动停止自动重启 |

**更新** 新增 IMAGE_NAMESPACE 支持、npm 镜像源配置和增强的服务依赖健康检查。

**章节来源**  
- [docker-compose.yml:130-185](file://docker-compose.yml#L130-L185)

### Seed 初始化服务

Seed 服务负责写入站长账号与初始站点设置，是幂等操作，可重复执行。它复用 api Dockerfile 的 build 阶段，与 api 的 runtime 镜像分开命名，避免互相覆盖。

| 配置项 | 值或行为 | 说明 |
|---|---|---|
| 镜像 | `${IMAGE_NAMESPACE:-mosaic}/api-seed` | 复用 api 构建阶段 |
| 构建目标 | `build` | 使用 api 的 build 阶段 |
| 依赖 | `postgres` 健康、`api` 健康 | 确保数据库和迁移就绪 |
| 命令 | `pnpm --filter @maple/api exec prisma db seed` | 执行种子数据 |
| 重启策略 | `no` | 执行完成后退出 |

**更新** 新增 IMAGE_NAMESPACE 支持和完善的服务依赖配置。

**章节来源**  
- [docker-compose.yml:195-220](file://docker-compose.yml#L195-L220)

### Next.js Web 服务

Web 服务基于 `apps/web/Dockerfile` 构建，使用 standalone 产物。构建期必须传入 `NEXT_PUBLIC_SITE_URL` 与 `API_INTERNAL_URL`，否则 rewrites 会退化为容器内不可达地址。运行期同名变量用于服务端直连 API。

| 配置项 | 值或行为 | 说明 |
|---|---|---|
| 镜像 | `${IMAGE_NAMESPACE:-mosaic}/web` | 支持自定义命名空间 |
| 构建上下文 | 仓库根目录 | `context: .` |
| Dockerfile | `apps/web/Dockerfile` | 多阶段构建 |
| 构建参数 | `NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL`、`NPM_REGISTRY` | 构建期烘焙 |
| 平台 | `${DOCKER_PLATFORM:-linux/arm64}` | 动态平台检测 |
| 环境变量 | `NODE_ENV`、`PORT`、`API_INTERNAL_URL`、`NEXT_PUBLIC_SITE_URL` | 运行期配置 |
| 端口 | `3000:3000` | 对外暴露 |
| 健康检查 | 请求首页返回 200 | 间隔 30 秒 |
| 依赖 | `api` 健康 | 确保后端可用 |
| 重启策略 | `unless-stopped` | 非手动停止自动重启 |

**更新** 新增 IMAGE_NAMESPACE 支持、npm 镜像源配置和增强的服务依赖健康检查。

**章节来源**  
- [docker-compose.yml:225-251](file://docker-compose.yml#L225-L251)

### Vue3 Admin 管理后台服务

Admin 服务是基于 Vue3 + Vite 的管理后台，使用 nginx 静态托管并通过 `/api` 反代到 api:3001。管理员账号与站点用户完全独立（maple_admin_session 会话）。默认只绑回环：后台不应直接暴露公网，由宿主反代（Caddy/Nginx）按需转发。

| 配置项 | 值或行为 | 说明 |
|---|---|---|
| 镜像 | `${IMAGE_NAMESPACE:-mosaic}/admin` | 支持自定义命名空间 |
| 构建上下文 | 仓库根目录 | `context: .` |
| Dockerfile | `apps/admin/Dockerfile` | 多阶段构建 |
| 构建参数 | `VITE_SITE_URL`、`NPM_REGISTRY` | 构建期配置 |
| 平台 | `${DOCKER_PLATFORM:-linux/arm64}` | 动态平台检测 |
| 端口 | `${ADMIN_BIND:-127.0.0.1:5173}:80` | 默认回环绑定 |
| 依赖 | `api` 健康 | 确保后端可用 |
| 重启策略 | `unless-stopped` | 非手动停止自动重启 |

**更新** 新增 admin 服务容器，支持 Vue3 管理后台和 nginx 反向代理。

**章节来源**  
- [docker-compose.yml:258-277](file://docker-compose.yml#L258-L277)
- [apps/admin/Dockerfile:1-86](file://apps/admin/Dockerfile#L1-L86)
- [apps/admin/nginx.conf:1-38](file://apps/admin/nginx.conf#L1-L38)

## 架构总览

```mermaid
graph TB
subgraph "浏览器"
Browser["浏览器"]
end
subgraph "Docker Compose 网络"
Web["web:3000"]
Api["api:3001"]
Admin["admin:80"]
Postgres["postgres:5432"]
Rustfs["rustfs:9000"]
end
Browser --> Web
Browser --> Admin
Web --> Api
Admin --> Api
Api --> Postgres
Api --> Rustfs
```

**图表来源**  
- [docker-compose.yml:130-277](file://docker-compose.yml#L130-L277)

## 详细组件分析

### API 多阶段构建流程

API 镜像分为 base、manifests、deps、build、prod-deps、runtime 六个阶段。构建顺序严格遵循 workspace 依赖：先生成 Prisma 客户端，再编译 shared，最后编译 api。运行阶段仅拷贝生产依赖、dist 与 prisma 目录，并以非 root 用户启动。

```mermaid
flowchart TD
Start(["开始构建"]) --> Base["base：Node 22 + pnpm"]
Base --> Manifests["manifests：复制清单文件"]
Manifests --> Deps["deps：安装构建期依赖"]
Deps --> Build["build：生成 Prisma、编译 shared 与 api"]
Build --> ProdDeps["prod-deps：仅生产依赖"]
ProdDeps --> Runtime["runtime：最小运行面"]
Runtime --> Healthcheck["HEALTHCHECK：/api/health"]
Healthcheck --> Entry(["CMD：prisma migrate deploy 后启动 node"])
```

**更新** 新增 NPM_REGISTRY 构建参数支持，影响 corepack 下载 pnpm 和依赖包的安装。

**图表来源**  
- [apps/api/Dockerfile:1-167](file://apps/api/Dockerfile#L1-L167)

**章节来源**  
- [apps/api/Dockerfile:1-167](file://apps/api/Dockerfile#L1-L167)

### Web 多阶段构建流程

Web 镜像同样采用多阶段构建，但产物为 Next.js standalone。构建期必须传入站点地址与内部 API 地址，二者会被烘焙进客户端与服务端路由。运行阶段只拷贝 standalone 产物、静态资源与 public 目录。

```mermaid
flowchart TD
Start(["开始构建"]) --> Base["base：Node 22 + pnpm"]
Base --> Manifests["manifests：复制清单文件"]
Manifests --> Deps["deps：安装构建期依赖"]
Deps --> Build["build：编译 shared 并 next build"]
Build --> Runtime["runtime：拷贝 standalone 与静态资源"]
Runtime --> Healthcheck["HEALTHCHECK：首页 200"]
Healthcheck --> Entry(["CMD：node server.js"])
```

**更新** 新增 NPM_REGISTRY 构建参数支持，影响 corepack 下载 pnpm 和 sharp 预编译二进制。

**图表来源**  
- [apps/web/Dockerfile:1-132](file://apps/web/Dockerfile#L1-L132)

**章节来源**  
- [apps/web/Dockerfile:1-132](file://apps/web/Dockerfile#L1-L132)

### Admin 多阶段构建流程

Admin 镜像采用 Vue3 + Vite 构建，nginx 静态托管并反代 `/api` 到 api:3001。构建阶段编译 shared 和 admin 应用，运行阶段使用 nginx 提供静态资源和反向代理功能。

```mermaid
flowchart TD
Start(["开始构建"]) --> Base["base：Node 22 + pnpm"]
Base --> Manifests["manifests：复制清单文件"]
Manifests --> Deps["deps：安装构建期依赖"]
Deps --> Build["build：编译 shared 并 vite build"]
Build --> Runtime["runtime：nginx 静态托管 + /api 反代"]
Runtime --> Healthcheck["HEALTHCHECK：wget 检查首页"]
Healthcheck --> Entry(["CMD：nginx -g daemon off;"])
```

**更新** 新增 admin 服务的多阶段构建流程，支持 Vue3 管理后台。

**图表来源**  
- [apps/admin/Dockerfile:1-86](file://apps/admin/Dockerfile#L1-L86)

**章节来源**  
- [apps/admin/Dockerfile:1-86](file://apps/admin/Dockerfile#L1-L86)
- [apps/admin/nginx.conf:1-38](file://apps/admin/nginx.conf#L1-L38)

### PostgreSQL 自定义镜像扩展

PostgreSQL 镜像以 `pgvector/pgvector:pg16` 为基底，构建阶段编译 SCWS 与 zhparser，运行阶段只拷贝必要动态库与扩展文件。初始化脚本创建 vector、zhparser、pg_trgm 扩展，并建立中文文本检索配置。

```mermaid
flowchart TD
Start(["构建 PostgreSQL 镜像"]) --> Builder["builder：安装编译工具链"]
Builder --> SCWS["下载并编译 SCWS"]
SCWS --> Zhparser["下载并编译 zhparser"]
Zhparser --> Assert["断言扩展产物齐全"]
Assert --> Runtime["runtime：拷贝 libscws、zhparser 与词典"]
Runtime --> Ldconfig["重建 soname 链接并刷新 ldconfig"]
Ldconfig --> Ready(["镜像就绪"])
```

**更新** 新增 GITHUB_CODELOAD_BASE 和 DEBIAN_MIRROR 构建参数，支持中国云环境加速下载。

**图表来源**  
- [docker/postgres/Dockerfile:1-171](file://docker/postgres/Dockerfile#L1-L171)

**章节来源**  
- [docker/postgres/Dockerfile:1-171](file://docker/postgres/Dockerfile#L1-L171)

### 数据库初始化脚本

初始化脚本负责安装扩展、创建中文文本检索配置与 token 映射。所有语句均幂等，既可在首次 initdb 时执行，也可由 `db-init` 服务重复执行。

| 步骤 | 内容 | 幂等性 |
|---|---|---|
| 扩展安装 | vector、zhparser、pg_trgm | 使用 `IF NOT EXISTS` |
| 配置创建 | `public.chinese` | 判空后创建 |
| Token 映射 | 名词、动词、形容词等类型 | 判空后添加 |
| 验证查询 | 注释保留，不执行 | 无副作用 |

**章节来源**  
- [docker/postgres/init/00-extensions.sql:1-83](file://docker/postgres/init/00-extensions.sql#L1-L83)

## 依赖关系分析

```mermaid
graph LR
Web["web"] --> Api["api"]
Admin["admin"] --> Api
Api --> Postgres["postgres"]
Api --> Rustfs["rustfs"]
DbInit["db-init"] --> Postgres
Seed["seed"] --> Api
Seed --> Postgres
```

**图表来源**  
- [docker-compose.yml:75-277](file://docker-compose.yml#L75-L277)

**章节来源**  
- [docker-compose.yml:75-277](file://docker-compose.yml#L75-L277)

## 性能与构建优化

- **多阶段构建**：API、Web 和 Admin 均分离构建期与运行期依赖，最终镜像仅包含必要文件。
- **依赖层解耦**：manifests 阶段只复制清单文件，修改源码不会触发全量依赖重装。
- **缓存复用**：pnpm store 与 Next.js cache 通过 mount 缓存提升重复构建速度。
- **Prisma 迁移前置**：API 启动前执行 `prisma migrate deploy`，失败则容器退出，避免带病运行。
- **Standalone 产物**：Web 使用 Next.js standalone，减少运行时依赖体积。
- **非 root 用户**：API 与 Web 均以 uid 1001 运行，降低权限风险。
- **动态平台检测**：通过 DOCKER_PLATFORM 环境变量支持跨平台构建，默认 linux/arm64。
- **构建参数优化**：支持 NPM_REGISTRY、GITHUB_CODELOAD_BASE、DEBIAN_MIRROR 等构建参数优化下载速度。
- **镜像命名空间**：通过 IMAGE_NAMESPACE 支持自定义镜像命名空间，便于企业环境管理。
- **项目隔离**：通过 COMPOSE_PROJECT_NAME 实现不同环境的容器和网络隔离。

**更新** 新增镜像命名空间和项目隔离功能，进一步提升构建效率和环境管理能力。

## 运维与安全配置

### 端口映射

| 服务 | 宿主机端口 | 容器端口 | 绑定地址 |
|---|---|---|---|
| PostgreSQL | `5432` | `5432` | `127.0.0.1` |
| RustFS API | `9000` | `9000` | `127.0.0.1` |
| RustFS Console | `9001` | `9001` | `127.0.0.1` |
| API | `3001` | `3001` | `127.0.0.1` |
| Web | `3000` | `3000` | `0.0.0.0` |
| Admin | `5173` | `80` | `127.0.0.1` |

**章节来源**  
- [docker-compose.yml:58-60](file://docker-compose.yml#L58-L60)
- [docker-compose.yml:115-118](file://docker-compose.yml#L115-L118)
- [docker-compose.yml:168-169](file://docker-compose.yml#L168-L169)
- [docker-compose.yml:246-247](file://docker-compose.yml#L246-L247)
- [docker-compose.yml:269-272](file://docker-compose.yml#L269-L272)

### 健康检查

| 服务 | 检查方式 | 间隔 | 超时 | 重试 | 启动宽限期 |
|---|---|---|---|---|---|
| PostgreSQL | `pg_isready` | 5 秒 | 5 秒 | 20 | 30 秒 |
| RustFS | `curl /health` | 10 秒 | 5 秒 | 12 | 20 秒 |
| API | `/api/health` | 30 秒 | 5 秒 | 3 | 45 秒 |
| Web | 首页 200 | 30 秒 | 5 秒 | 3 | 20 秒 |
| Admin | wget 检查首页 | 30 秒 | 5 秒 | 3 | 10 秒 |

**章节来源**  
- [docker-compose.yml:61-66](file://docker-compose.yml#L61-L66)
- [docker-compose.yml:119-124](file://docker-compose.yml#L119-L124)
- [docker-compose.yml:172-177](file://docker-compose.yml#L172-L177)
- [apps/api/Dockerfile:161-162](file://apps/api/Dockerfile#L161-L162)
- [apps/web/Dockerfile:127-128](file://apps/web/Dockerfile#L127-L128)
- [apps/admin/Dockerfile:83-84](file://apps/admin/Dockerfile#L83-L84)

### 数据卷挂载

| 卷名 | 挂载路径 | 用途 |
|---|---|---|
| `${DATA_DIR:-${HOME}/mosaic/data}/postgres` | `/var/lib/postgresql/data` | PostgreSQL 数据持久化 |
| `${DATA_DIR:-${HOME}/mosaic/data}/rustfs/data` | `/data` | RustFS 对象数据 |
| `${DATA_DIR:-${HOME}/mosaic/data}/rustfs/logs` | `/logs` | RustFS 运行日志 |
| `./docker/postgres/init` | `/docker-entrypoint-initdb.d` | 首次 initdb 初始化脚本 |
| `./docker/postgres/init` | `/init` | db-init 服务执行脚本 |

**章节来源**  
- [docker-compose.yml:53-57](file://docker-compose.yml#L53-L57)
- [docker-compose.yml:112-114](file://docker-compose.yml#L112-L114)
- [docker-compose.yml:80-81](file://docker-compose.yml#L80-L81)

### 环境变量注入

| 服务 | 关键环境变量 | 作用 |
|---|---|---|
| PostgreSQL | `POSTGRES_USER`、`POSTGRES_PASSWORD`、`POSTGRES_DB` | 数据库账户与库名 |
| RustFS | `RUSTFS_ACCESS_KEY`、`RUSTFS_SECRET_KEY`、`RUSTFS_ADDRESS` | 凭据与监听地址 |
| API | `DATABASE_URL`、`S3_ENDPOINT`、`SITE_URL`、`ADMIN_USERNAME`、`ADMIN_PASSWORD` | 数据库、对象存储与站点配置 |
| Web | `NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL` | 构建期站点地址与内部 API 地址 |
| Admin | `VITE_SITE_URL` | 主站地址，用于预览和邀请链接 |
| 全局 | `DOCKER_PLATFORM`、`IMAGE_NAMESPACE`、`COMPOSE_PROJECT_NAME` | 平台检测、镜像命名空间、项目隔离 |

**更新** 新增 IMAGE_NAMESPACE 和 COMPOSE_PROJECT_NAME 环境变量支持，以及 Admin 服务的 VITE_SITE_URL 配置。

**章节来源**  
- [docker-compose.yml:49-52](file://docker-compose.yml#L49-L52)
- [docker-compose.yml:102-111](file://docker-compose.yml#L102-L111)
- [docker-compose.yml:140-167](file://docker-compose.yml#L140-L167)
- [docker-compose.yml:240-245](file://docker-compose.yml#L240-L245)
- [docker-compose.yml:264-267](file://docker-compose.yml#L264-L267)
- [docker-compose.yml:12-31](file://docker-compose.yml#L12-L31)

### 安全最佳实践

- 数据库与对象存储仅绑定回环地址，避免直接对外暴露。
- API 与 Web 使用非 root 用户运行。
- 构建期固定 Node、pnpm 与依赖版本，提升可复现性。
- 初始化脚本幂等，避免重复执行破坏数据。
- 健康检查不将外部存储不可用作为失败条件，防止无限重启。
- 支持动态平台检测，避免 QEMU 模拟的性能损耗。
- 构建参数可配置，支持不同环境的下载源优化。
- 镜像命名空间支持，便于企业环境下的镜像管理。
- 项目隔离机制，避免不同环境间的容器冲突。
- Admin 后台默认只绑定回环地址，需通过宿主反代对外提供服务。

**更新** 新增镜像命名空间和项目隔离的安全考虑，以及 Admin 服务的安全配置。

## 故障排查指南

### 常见问题

| 现象 | 可能原因 | 排查方向 |
|---|---|---|
| PostgreSQL 启动失败 | 环境变量缺失 | 检查 `.env` 中 `POSTGRES_USER`、`POSTGRES_PASSWORD`、`POSTGRES_DB` |
| 扩展安装失败 | 数据卷已存在且未执行初始化 | 确认 `db-init` 服务是否成功完成 |
| API 无法连接数据库 | `DATABASE_URL` 指向错误 | 检查容器内主机名 `postgres` 与端口 |
| Web 无法访问 API | 构建期未传入 `API_INTERNAL_URL` | 检查 `docker-compose.yml` 的构建参数 |
| Admin 无法访问 API | nginx 反代配置问题 | 检查 `apps/admin/nginx.conf` 中的 `/api` 反代规则 |
| RustFS 健康检查失败 | 控制台或 API 未就绪 | 检查端口绑定与健康检查 URL |
| 平台不匹配 | 未在 .env 设置 DOCKER_PLATFORM | 云服务器设置 `DOCKER_PLATFORM=linux/amd64` |
| 构建速度慢 | 下载源问题 | 设置 `NPM_REGISTRY`、`GITHUB_CODELOAD_BASE`、`DEBIAN_MIRROR` |
| 镜像命名冲突 | 未设置 IMAGE_NAMESPACE | 设置 `IMAGE_NAMESPACE=mycompany` 避免冲突 |
| 容器网络冲突 | 未设置 COMPOSE_PROJECT_NAME | 设置 `COMPOSE_PROJECT_NAME=dev-mosaic` 实现环境隔离 |
| Admin 页面无法加载 | VITE_SITE_URL 配置错误 | 检查构建参数中的 `VITE_SITE_URL` |

**更新** 新增镜像命名空间和项目隔离相关的故障排查，以及 Admin 服务的配置问题。

**章节来源**  
- [docker-compose.yml:49-52](file://docker-compose.yml#L49-L52)
- [docker-compose.yml:75-94](file://docker-compose.yml#L75-L94)
- [docker-compose.yml:140-167](file://docker-compose.yml#L140-L167)
- [docker-compose.yml:240-245](file://docker-compose.yml#L240-L245)
- [docker-compose.yml:119-124](file://docker-compose.yml#L119-L124)
- [docker-compose.yml:12-31](file://docker-compose.yml#L12-L31)
- [apps/admin/nginx.conf:1-38](file://apps/admin/nginx.conf#L1-L38)

## 结论

本项目通过 `docker-compose.yml` 统一管理 PostgreSQL、对象存储、API、Web 和 Admin 服务，结合多阶段 Dockerfile 实现构建优化与安全运行。PostgreSQL 自定义镜像安装 `pgvector` 与 zhparser，配合幂等初始化脚本保障扩展可用。健康检查、端口绑定、数据卷与环境变量共同构成稳定的容器编排基础。

**更新** 新增的 admin 管理后台服务容器提供了完整的 Vue3 管理界面，通过 nginx 静态托管和反向代理实现对 API 的访问。完善的健康检查机制确保所有服务的启动顺序正确，增强的网络配置支持多服务间的通信。这些改进提升了项目的可维护性、安全性和部署灵活性。运维时应关注环境变量完整性、健康检查状态、平台配置、镜像命名空间和项目隔离配置，以便快速定位和解决问题。

[本节为总结内容，不直接分析具体代码文件]