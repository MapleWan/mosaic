# Docker 容器化配置

<cite>
**本文引用的文件**   
- [docker-compose.yml](file://docker-compose.yml)
- [apps/api/Dockerfile](file://apps/api/Dockerfile)
- [apps/web/Dockerfile](file://apps/web/Dockerfile)
- [docker/postgres/Dockerfile](file://docker/postgres/Dockerfile)
- [docker/postgres/init/00-extensions.sql](file://docker/postgres/init/00-extensions.sql)
- [scripts/prepare-data-dir.sh](file://scripts/prepare-data-dir.sh)
- [scripts/use-env.sh](file://scripts/use-env.sh)
- [package.json](file://package.json)
</cite>

## 更新摘要
**变更内容**   
- 新增开发/生产环境分离机制，使用不同命名空间（maple vs mosaic）和数据目录隔离
- 数据持久化策略从 Docker named volumes 改为 bind mounts 使用 $DATA_DIR，防止 docker compose down 时误删数据
- 新增环境变量管理和配置文件切换脚本，支持 .env.develop 和 .env.production
- 新增数据目录准备脚本，自动创建和配置宿主机数据目录权限
- 更新所有相关配置表格和说明以反映新的环境分离和数据持久化策略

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

本项目采用多服务容器化部署，包含 PostgreSQL、对象存储、NestJS API 与 Next.js Web 应用。编排通过 `docker-compose.yml` 完成，支持开发/生产环境分离，API 与 Web 使用独立的多阶段 Dockerfile，PostgreSQL 使用自定义镜像安装 `pgvector` 与中文分词插件。文档重点说明服务定义、网络通信、数据卷挂载、环境变量注入、健康检查、端口映射、日志与资源限制等关键配置。

**更新** 新增开发/生产环境分离机制，使用不同命名空间和数据目录隔离，数据持久化策略从 Docker named volumes 改为 bind mounts，提供完整的环境变量管理和数据目录准备工具。

## 项目结构

容器相关源码集中在以下位置：

- 编排入口：`docker-compose.yml`
- API 镜像：`apps/api/Dockerfile`
- Web 镜像：`apps/web/Dockerfile`
- PostgreSQL 镜像：`docker/postgres/Dockerfile`
- 数据库初始化脚本：`docker/postgres/init/00-extensions.sql`
- 数据目录准备脚本：`scripts/prepare-data-dir.sh`
- 环境变量管理脚本：`scripts/use-env.sh`

```mermaid
graph TB
A["编排入口<br/>docker-compose.yml"] --> B["PostgreSQL 服务<br/>postgres"]
A --> C["数据库初始化服务<br/>db-init"]
A --> D["对象存储服务<br/>rustfs"]
A --> E["NestJS API 服务<br/>api"]
A --> F["Next.js Web 服务<br/>web"]
A --> G["种子数据服务<br/>seed"]
B --> H["数据目录<br/>$DATA_DIR/postgres"]
D --> I["数据目录<br/>$DATA_DIR/rustfs/data"]
D --> J["日志目录<br/>$DATA_DIR/rustfs/logs"]
E --> B
E --> D
F --> E
G --> E
```

**图表来源**  
- [docker-compose.yml:31-252](file://docker-compose.yml#L31-L252)

**章节来源**  
- [docker-compose.yml:1-252](file://docker-compose.yml#L1-L252)

## 核心组件

### PostgreSQL 服务

PostgreSQL 使用自定义镜像，支持动态平台检测，默认 `linux/arm64`（Apple Silicon），可通过 `DOCKER_PLATFORM` 环境变量覆盖为 `linux/amd64`（x86_64 云服务器）。通过环境变量注入数据库用户、密码与库名。数据持久化到宿主机目录 `$DATA_DIR/postgres`，使用 bind mount 而非 Docker named volumes，确保数据在 `docker compose down` 时不会被删除。初始化脚本挂载到 `/docker-entrypoint-initdb.d`。健康检查使用 `pg_isready`，避免在数据库未就绪时启动其他服务。

| 配置项 | 值或行为 | 说明 |
|---|---|---|
| 镜像 | `${IMAGE_NAMESPACE:-mosaic}/postgres:pg16-zhparser-pgvector` | 内置 pgvector 与 zhparser，命名空间可配置 |
| 平台 | `${DOCKER_PLATFORM:-linux/arm64}` | 动态平台检测，默认 Apple Silicon |
| 构建参数 | `PGVECTOR_TAG`、`PG_MAJOR`、`GITHUB_CODELOAD_BASE`、`DEBIAN_MIRROR` | 构建期配置 |
| 环境变量 | `POSTGRES_USER`、`POSTGRES_PASSWORD`、`POSTGRES_DB` | 缺失时由 compose 报错 |
| 数据卷 | `${DATA_DIR:-${HOME}/mosaic/data}/postgres:/var/lib/postgresql/data` | bind mount 到宿主机目录 |
| 初始化脚本 | `./docker/postgres/init:/docker-entrypoint-initdb.d:ro` | 首次 initdb 执行 |
| 端口 | `127.0.0.1:5432:5432` | 仅回环暴露 |
| 健康检查 | `pg_isready` | 间隔 5 秒，重试 20 次 |
| 重启策略 | `unless-stopped` | 非手动停止自动重启 |

**更新** 新增 bind mount 数据持久化策略，支持开发/生产环境数据隔离。

**章节来源**  
- [docker-compose.yml:37-67](file://docker-compose.yml#L37-L67)

### 数据库初始化服务

`db-init` 是一个一次性服务，用于保证已有数据卷也能安装扩展。它依赖 `postgres` 健康状态，复用同一 PostgreSQL 镜像，通过 `psql` 执行 `00-extensions.sql`。该脚本幂等，可重复执行而不影响业务表。

| 配置项 | 值或行为 | 说明 |
|---|---|---|
| 镜像 | `${IMAGE_NAMESPACE:-mosaic}/postgres:pg16-zhparser-pgvector` | 与 postgres 一致 |
| 平台 | `${DOCKER_PLATFORM:-linux/arm64}` | 与 postgres 保持一致 |
| 依赖 | `postgres` 健康 | 确保数据库可用 |
| 环境变量 | `PGPASSWORD` | 免交互登录 |
| 命令 | `psql -f /init/00-extensions.sql` | 执行初始化脚本 |
| 重启策略 | `no` | 执行完成后退出 |

**更新** 新增命名空间支持，与 postgres 服务保持一致。

**章节来源**  
- [docker-compose.yml:72-94](file://docker-compose.yml#L72-L94)
- [docker/postgres/init/00-extensions.sql:1-83](file://docker/postgres/init/00-extensions.sql#L1-L83)

### RustFS 对象存储

RustFS 提供 S3 兼容接口，API 通过容器内服务名访问。控制台默认关闭，可通过环境变量开启。数据与日志分别持久化到 `$DATA_DIR/rustfs/data` 与 `$DATA_DIR/rustfs/logs`，使用 bind mount 确保数据安全。健康检查调用本地 `/health` 端点。

| 配置项 | 值或行为 | 说明 |
|---|---|---|
| 镜像 | `rustfs/rustfs:1.0.7` | S3 兼容对象存储 |
| 平台 | `${DOCKER_PLATFORM:-linux/arm64}` | 动态平台检测 |
| 环境变量 | `RUSTFS_ACCESS_KEY`、`RUSTFS_SECRET_KEY`、`RUSTFS_ADDRESS`、`RUSTFS_CONSOLE_ADDRESS` | 凭据与监听地址 |
| 数据卷 | `${DATA_DIR:-${HOME}/mosaic/data}/rustfs/data:/data` | bind mount 到宿主机目录 |
| 日志卷 | `${DATA_DIR:-${HOME}/mosaic/data}/rustfs/logs:/logs` | bind mount 到宿主机目录 |
| 端口 | `127.0.0.1:9000:9000`、`127.0.0.1:9001:9001` | API 与控制台 |
| 健康检查 | `curl http://127.0.0.1:9000/health` | 间隔 10 秒 |
| 重启策略 | `unless-stopped` | 非手动停止自动重启 |

**更新** 新增 bind mount 数据持久化策略，支持开发/生产环境数据隔离。

**章节来源**  
- [docker-compose.yml:99-125](file://docker-compose.yml#L99-L125)

### NestJS API 服务

API 服务基于 `apps/api/Dockerfile` 构建，支持动态平台检测和 npm 镜像源配置。运行期通过环境变量连接 PostgreSQL 与 RustFS。健康检查只校验 API 自身状态，不将对象存储不可用视为失败，避免无限重启。使用 `profiles: ["app"]` 控制是否在生产环境中启用。

| 配置项 | 值或行为 | 说明 |
|---|---|---|
| 构建上下文 | 仓库根目录 | `context: .` |
| Dockerfile | `apps/api/Dockerfile` | 多阶段构建 |
| 构建参数 | `NPM_REGISTRY` | npm 镜像源配置 |
| 平台 | `${DOCKER_PLATFORM:-linux/arm64}` | 动态平台检测 |
| 环境变量 | `NODE_ENV`、`PORT`、`DATABASE_URL`、`S3_ENDPOINT`、`SITE_URL` | 运行时配置 |
| 端口 | `127.0.0.1:3001:3001` | 仅回环暴露 |
| 健康检查 | 调用 `/api/health` | 间隔 30 秒 |
| 依赖 | `postgres`、`db-init`、`rustfs` | 按健康或完成状态等待 |
| 重启策略 | `unless-stopped` | 非手动停止自动重启 |
| Profile | `app` | 仅在 app profile 中启用 |

**更新** 新增 profile 控制和命名空间支持。

**章节来源**  
- [docker-compose.yml:130-185](file://docker-compose.yml#L130-L185)

### 种子数据服务

`seed` 服务用于写入站长账号与初始站点设置，复用 api Dockerfile 的 build 阶段。它依赖 api 服务的健康状态，确保迁移已完成后再执行种子数据写入。该服务也是幂等的，可重复执行。

| 配置项 | 值或行为 | 说明 |
|---|---|---|
| 镜像 | `${IMAGE_NAMESPACE:-mosaic}/api-seed` | 复用 api 构建阶段 |
| 平台 | `${DOCKER_PLATFORM:-linux/arm64}` | 动态平台检测 |
| 环境变量 | `NODE_ENV`、`DATABASE_URL`、`ADMIN_USERNAME`、`ADMIN_PASSWORD`、`SHARE_SECRET` | 种子数据配置 |
| 命令 | `pnpm --filter @maple/api exec prisma db seed` | 执行种子数据 |
| 依赖 | `postgres`、`api` | 确保数据库和 API 可用 |
| 重启策略 | `no` | 执行完成后退出 |
| Profile | `app` | 仅在 app profile 中启用 |

**更新** 新增种子数据服务，支持开发/生产环境分离。

**章节来源**  
- [docker-compose.yml:195-220](file://docker-compose.yml#L195-L220)

### Next.js Web 服务

Web 服务基于 `apps/web/Dockerfile` 构建，使用 standalone 产物。构建期必须传入 `NEXT_PUBLIC_SITE_URL` 与 `API_INTERNAL_URL`，否则 rewrites 会退化为容器内不可达地址。运行期同名变量用于服务端直连 API。使用 `profiles: ["app"]` 控制是否在生产环境中启用。

| 配置项 | 值或行为 | 说明 |
|---|---|---|
| 构建上下文 | 仓库根目录 | `context: .` |
| Dockerfile | `apps/web/Dockerfile` | 多阶段构建 |
| 构建参数 | `NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL`、`NPM_REGISTRY` | 构建期烘焙 |
| 平台 | `${DOCKER_PLATFORM:-linux/arm64}` | 动态平台检测 |
| 环境变量 | `NODE_ENV`、`PORT`、`API_INTERNAL_URL`、`NEXT_PUBLIC_SITE_URL` | 运行期配置 |
| 端口 | `3000:3000` | 对外暴露 |
| 健康检查 | 请求首页返回 200 | 间隔 30 秒 |
| 依赖 | `api` 健康 | 确保后端可用 |
| 重启策略 | `unless-stopped` | 非手动停止自动重启 |
| Profile | `app` | 仅在 app profile 中启用 |

**更新** 新增 profile 控制和命名空间支持。

**章节来源**  
- [docker-compose.yml:225-251](file://docker-compose.yml#L225-L251)

## 架构总览

```mermaid
graph TB
subgraph "浏览器"
Browser["浏览器"]
end
subgraph "Docker Compose 网络"
Web["web:3000"]
Api["api:3001"]
Postgres["postgres:5432"]
Rustfs["rustfs:9000"]
Seed["seed"]
end
subgraph "宿主机文件系统"
DataDir["$DATA_DIR"]
PgData["postgres/"]
RustfsData["rustfs/data/"]
RustfsLogs["rustfs/logs/"]
end
Browser --> Web
Web --> Api
Api --> Postgres
Api --> Rustfs
Seed --> Api
Postgres --> DataDir
Rustfs --> DataDir
DataDir --> PgData
DataDir --> RustfsData
DataDir --> RustfsLogs
```

**图表来源**  
- [docker-compose.yml:130-251](file://docker-compose.yml#L130-L251)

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

### 数据目录准备脚本

`scripts/prepare-data-dir.sh` 脚本负责创建和管理数据目录，确保容器内的非 root 进程能够正确写入数据。脚本会自动创建三个目录：`$DATA_DIR/postgres`、`$DATA_DIR/rustfs/data`、`$DATA_DIR/rustfs/logs`，并设置正确的属主和权限。

| 功能 | 描述 |
|---|---|
| 目录创建 | 自动创建 postgres、rustfs/data、rustfs/logs 目录 |
| 权限设置 | postgres 目录属主设为 uid 999，权限 0700；RustFS 目录权限 0777 |
| 环境支持 | 支持 --env-file 参数读取不同环境的 DATA_DIR 配置 |
| SELinux 兼容 | 检测并提示 SELinux 相关配置 |
| 提权处理 | 自动尝试 sudo 提权，无提权能力时降级处理 |

**章节来源**  
- [scripts/prepare-data-dir.sh:1-195](file://scripts/prepare-data-dir.sh#L1-L195)

### 环境变量管理脚本

`scripts/use-env.sh` 脚本用于切换宿主机侧的环境配置，支持 develop 和 production 两种模式。脚本会将对应环境的配置文件复制到 `.env`，并在覆盖前自动备份原文件。

| 功能 | 描述 |
|---|---|
| 环境切换 | 支持 develop 和 production 两种环境配置 |
| 安全备份 | 覆盖前自动备份原 `.env` 为 `.env.bak` |
| 权限设置 | 设置 `.env` 文件权限为 600 |
| 错误处理 | 找不到配置文件时给出明确错误提示 |

**章节来源**  
- [scripts/use-env.sh:1-52](file://scripts/use-env.sh#L1-L52)

## 依赖关系分析

```mermaid
graph LR
Web["web"] --> Api["api"]
Api --> Postgres["postgres"]
Api --> Rustfs["rustfs"]
DbInit["db-init"] --> Postgres
Seed["seed"] --> Api
Seed --> Postgres
```

**图表来源**  
- [docker-compose.yml:72-251](file://docker-compose.yml#L72-L251)

**章节来源**  
- [docker-compose.yml:72-251](file://docker-compose.yml#L72-L251)

## 性能与构建优化

- **多阶段构建**：API 与 Web 均分离构建期与运行期依赖，最终镜像仅包含必要文件。
- **依赖层解耦**：manifests 阶段只复制清单文件，修改源码不会触发全量依赖重装。
- **缓存复用**：pnpm store 与 Next.js cache 通过 mount 缓存提升重复构建速度。
- **Prisma 迁移前置**：API 启动前执行 `prisma migrate deploy`，失败则容器退出，避免带病运行。
- **Standalone 产物**：Web 使用 Next.js standalone，减少运行时依赖体积。
- **非 root 用户**：API 与 Web 均以 uid 1001 运行，降低权限风险。
- **动态平台检测**：通过 DOCKER_PLATFORM 环境变量支持跨平台构建，默认 linux/arm64。
- **构建参数优化**：支持 NPM_REGISTRY、GITHUB_CODELOAD_BASE、DEBIAN_MIRROR 等构建参数优化下载速度。
- **Profile 控制**：通过 profiles 控制 api、web、seed 服务的启用，支持开发/生产环境分离。
- **数据目录优化**：bind mount 方式避免 Docker named volumes 的数据丢失风险。

**更新** 新增 Profile 控制和数据目录优化功能。

## 运维与安全配置

### 端口映射

| 服务 | 宿主机端口 | 容器端口 | 绑定地址 |
|---|---|---|---|
| PostgreSQL | `5432` | `5432` | `127.0.0.1` |
| RustFS API | `9000` | `9000` | `127.0.0.1` |
| RustFS Console | `9001` | `9001` | `127.0.0.1` |
| API | `3001` | `3001` | `127.0.0.1` |
| Web | `3000` | `3000` | `0.0.0.0` |

**章节来源**  
- [docker-compose.yml:58-60](file://docker-compose.yml#L58-L60)
- [docker-compose.yml:115-118](file://docker-compose.yml#L115-L118)
- [docker-compose.yml:168-169](file://docker-compose.yml#L168-L169)
- [docker-compose.yml:246-247](file://docker-compose.yml#L246-L247)

### 健康检查

| 服务 | 检查方式 | 间隔 | 超时 | 重试 | 启动宽限期 |
|---|---|---|---|---|---|
| PostgreSQL | `pg_isready` | 5 秒 | 5 秒 | 20 | 30 秒 |
| RustFS | `curl /health` | 10 秒 | 5 秒 | 12 | 20 秒 |
| API | `/api/health` | 30 秒 | 5 秒 | 3 | 45 秒 |
| Web | 首页 200 | 30 秒 | 5 秒 | 3 | 20 秒 |

**章节来源**  
- [docker-compose.yml:61-66](file://docker-compose.yml#L61-L66)
- [docker-compose.yml:119-124](file://docker-compose.yml#L119-L124)
- [docker-compose.yml:172-177](file://docker-compose.yml#L172-L177)
- [apps/api/Dockerfile:161-162](file://apps/api/Dockerfile#L161-L162)
- [apps/web/Dockerfile:127-128](file://apps/web/Dockerfile#L127-L128)

### 数据卷挂载

| 卷名 | 挂载路径 | 用途 |
|---|---|---|
| `${DATA_DIR:-${HOME}/mosaic/data}/postgres` | `/var/lib/postgresql/data` | PostgreSQL 数据持久化（bind mount） |
| `${DATA_DIR:-${HOME}/mosaic/data}/rustfs/data` | `/data` | RustFS 对象数据（bind mount） |
| `${DATA_DIR:-${HOME}/mosaic/data}/rustfs/logs` | `/logs` | RustFS 运行日志（bind mount） |
| `./docker/postgres/init` | `/docker-entrypoint-initdb.d` | 首次 initdb 初始化脚本 |
| `./docker/postgres/init` | `/init` | db-init 服务执行脚本 |

**更新** 数据卷从 Docker named volumes 改为 bind mounts，使用 $DATA_DIR 环境变量。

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
| 全局 | `DOCKER_PLATFORM`、`COMPOSE_PROJECT_NAME`、`IMAGE_NAMESPACE`、`DATA_DIR` | 平台检测、项目命名、镜像命名空间、数据目录 |

**更新** 新增 COMPOSE_PROJECT_NAME、IMAGE_NAMESPACE、DATA_DIR 等环境变量支持。

**章节来源**  
- [docker-compose.yml:49-52](file://docker-compose.yml#L49-L52)
- [docker-compose.yml:102-111](file://docker-compose.yml#L102-L111)
- [docker-compose.yml:140-167](file://docker-compose.yml#L140-L167)
- [docker-compose.yml:240-245](file://docker-compose.yml#L240-L245)

### 安全最佳实践

- 数据库与对象存储仅绑定回环地址，避免直接对外暴露。
- API 与 Web 使用非 root 用户运行。
- 构建期固定 Node、pnpm 与依赖版本，提升可复现性。
- 初始化脚本幂等，避免重复执行破坏数据。
- 健康检查不将外部存储不可用作为失败条件，防止无限重启。
- 支持动态平台检测，避免 QEMU 模拟的性能损耗。
- 构建参数可配置，支持不同环境的下载源优化。
- 使用 bind mount 替代 Docker named volumes，防止数据意外删除。
- 数据目录权限严格控制，postgres 目录权限 0700，RustFS 目录权限 0777。
- Profile 控制服务启用，支持开发/生产环境分离。

**更新** 新增 bind mount 数据安全和 Profile 控制的安全考虑。

## 故障排查指南

### 常见问题

| 现象 | 可能原因 | 排查方向 |
|---|---|---|
| PostgreSQL 启动失败 | 环境变量缺失 | 检查 `.env` 中 `POSTGRES_USER`、`POSTGRES_PASSWORD`、`POSTGRES_DB` |
| 扩展安装失败 | 数据卷已存在且未执行初始化 | 确认 `db-init` 服务是否成功完成 |
| API 无法连接数据库 | `DATABASE_URL` 指向错误 | 检查容器内主机名 `postgres` 与端口 |
| Web 无法访问 API | 构建期未传入 `API_INTERNAL_URL` | 检查 `docker-compose.yml` 的构建参数 |
| RustFS 健康检查失败 | 控制台或 API 未就绪 | 检查端口绑定与健康检查 URL |
| 平台不匹配 | 未在 .env 设置 DOCKER_PLATFORM | 云服务器设置 `DOCKER_PLATFORM=linux/amd64` |
| 构建速度慢 | 下载源问题 | 设置 `NPM_REGISTRY`、`GITHUB_CODELOAD_BASE`、`DEBIAN_MIRROR` |
| 数据目录权限错误 | 未运行 prepare-data-dir.sh | 执行 `bash scripts/prepare-data-dir.sh` |
| 环境配置冲突 | 使用了错误的 .env 文件 | 使用 `bash scripts/use-env.sh develop|production` 切换 |
| 服务未启动 | 未启用 app profile | 使用 `COMPOSE_PROFILES=app` 或指定服务名 |

**更新** 新增数据目录权限、环境配置和服务启用的故障排查。

**章节来源**  
- [docker-compose.yml:49-52](file://docker-compose.yml#L49-L52)
- [docker-compose.yml:72-94](file://docker-compose.yml#L72-L94)
- [docker-compose.yml:140-167](file://docker-compose.yml#L140-L167)
- [docker-compose.yml:240-245](file://docker-compose.yml#L240-L245)
- [docker-compose.yml:119-124](file://docker-compose.yml#L119-L124)
- [scripts/prepare-data-dir.sh:1-195](file://scripts/prepare-data-dir.sh#L1-L195)
- [scripts/use-env.sh:1-52](file://scripts/use-env.sh#L1-L52)

## 结论

本项目通过 `docker-compose.yml` 统一管理 PostgreSQL、对象存储、API 与 Web 服务，结合多阶段 Dockerfile 实现构建优化与安全运行。PostgreSQL 自定义镜像安装 `pgvector` 与 zhparser，配合幂等初始化脚本保障扩展可用。健康检查、端口绑定、数据卷与环境变量共同构成稳定的容器编排基础。

**更新** 新增的开发/生产环境分离机制通过不同命名空间（maple vs mosaic）和数据目录隔离实现，bind mount 数据持久化策略确保数据安全性，环境变量管理和数据目录准备脚本提供了完整的运维工具链。开发时使用 `maple/*` 镜像组和 `~/mosaic/data-develop` 数据目录，生产时使用 `mosaic/*` 镜像组和 `~/mosaic/data` 数据目录，两套环境完全隔离，互不影响。运维时应关注环境变量完整性、健康检查状态、平台配置、数据目录权限和日志输出，以便快速定位问题。

[本节为总结内容，不直接分析具体代码文件]