# Docker 容器化配置

<cite>
**本文引用的文件**   
- [docker-compose.yml](file://docker-compose.yml)
- [apps/api/Dockerfile](file://apps/api/Dockerfile)
- [apps/web/Dockerfile](file://apps/web/Dockerfile)
- [docker/postgres/Dockerfile](file://docker/postgres/Dockerfile)
- [docker/postgres/init/00-extensions.sql](file://docker/postgres/init/00-extensions.sql)
</cite>

## 更新摘要
**变更内容**   
- 新增动态平台检测机制，通过 DOCKER_PLATFORM 环境变量支持 Apple Silicon 与 x86_64 云服务器的跨平台构建
- PostgreSQL Dockerfile 增强 GITHUB_CODELOAD_BASE 和 DEBIAN_MIRROR 构建参数，优化中国云环境的下载速度
- API 和 Web Dockerfile 添加 NPM_REGISTRY 构建参数，支持可配置的 npm 镜像源
- 更新所有相关配置表格和说明以反映新的构建参数和环境变量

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

本项目采用多服务容器化部署，包含 PostgreSQL、对象存储、NestJS API 与 Next.js Web 应用。编排通过 `docker-compose.yml` 完成，API 与 Web 使用独立的多阶段 Dockerfile，PostgreSQL 使用自定义镜像安装 `pgvector` 与中文分词插件。文档重点说明服务定义、网络通信、数据卷挂载、环境变量注入、健康检查、端口映射、日志与资源限制等关键配置。

**更新** 新增动态平台检测和构建参数优化功能，支持跨平台部署和中国云环境加速。

## 项目结构

容器相关源码集中在以下位置：

- 编排入口：`docker-compose.yml`
- API 镜像：`apps/api/Dockerfile`
- Web 镜像：`apps/web/Dockerfile`
- PostgreSQL 镜像：`docker/postgres/Dockerfile`
- 数据库初始化脚本：`docker/postgres/init/00-extensions.sql`

```mermaid
graph TB
A["编排入口<br/>docker-compose.yml"] --> B["PostgreSQL 服务<br/>postgres"]
A --> C["数据库初始化服务<br/>db-init"]
A --> D["对象存储服务<br/>rustfs"]
A --> E["NestJS API 服务<br/>api"]
A --> F["Next.js Web 服务<br/>web"]
B --> G["数据卷<br/>pgdata"]
D --> H["数据卷<br/>rustfs-data"]
D --> I["日志卷<br/>rustfs-logs"]
E --> B
E --> D
F --> E
```

**图表来源**  
- [docker-compose.yml:18-224](file://docker-compose.yml#L18-L224)

**章节来源**  
- [docker-compose.yml:1-229](file://docker-compose.yml#L1-L229)

## 核心组件

### PostgreSQL 服务

PostgreSQL 使用自定义镜像，支持动态平台检测，默认 `linux/arm64`（Apple Silicon），可通过 `DOCKER_PLATFORM` 环境变量覆盖为 `linux/amd64`（x86_64 云服务器）。通过环境变量注入数据库用户、密码与库名。数据持久化到命名卷 `pgdata`，初始化脚本挂载到 `/docker-entrypoint-initdb.d`。健康检查使用 `pg_isready`，避免在数据库未就绪时启动其他服务。

| 配置项 | 值或行为 | 说明 |
|---|---|---|
| 镜像 | `maple/postgres:pg16-zhparser-pgvector` | 内置 pgvector 与 zhparser |
| 平台 | `${DOCKER_PLATFORM:-linux/arm64}` | 动态平台检测，默认 Apple Silicon |
| 构建参数 | `PGVECTOR_TAG`、`PG_MAJOR`、`GITHUB_CODELOAD_BASE`、`DEBIAN_MIRROR` | 构建期配置 |
| 环境变量 | `POSTGRES_USER`、`POSTGRES_PASSWORD`、`POSTGRES_DB` | 缺失时由 compose 报错 |
| 数据卷 | `pgdata:/var/lib/postgresql/data` | 持久化数据库文件 |
| 初始化脚本 | `./docker/postgres/init:/docker-entrypoint-initdb.d:ro` | 首次 initdb 执行 |
| 端口 | `127.0.0.1:5432:5432` | 仅回环暴露 |
| 健康检查 | `pg_isready` | 间隔 5 秒，重试 20 次 |
| 重启策略 | `unless-stopped` | 非手动停止自动重启 |

**更新** 新增动态平台检测和构建参数优化功能。

**章节来源**  
- [docker-compose.yml:22-51](file://docker-compose.yml#L22-L51)

### 数据库初始化服务

`db-init` 是一个一次性服务，用于保证已有数据卷也能安装扩展。它依赖 `postgres` 健康状态，复用同一 PostgreSQL 镜像，通过 `psql` 执行 `00-extensions.sql`。该脚本幂等，可重复执行而不影响业务表。

| 配置项 | 值或行为 | 说明 |
|---|---|---|
| 镜像 | `maple/postgres:pg16-zhparser-pgvector` | 与 postgres 一致 |
| 平台 | `${DOCKER_PLATFORM:-linux/arm64}` | 与 postgres 保持一致 |
| 依赖 | `postgres` 健康 | 确保数据库可用 |
| 环境变量 | `PGPASSWORD` | 免交互登录 |
| 命令 | `psql -f /init/00-extensions.sql` | 执行初始化脚本 |
| 重启策略 | `no` | 执行完成后退出 |

**更新** 新增平台一致性配置。

**章节来源**  
- [docker-compose.yml:56-78](file://docker-compose.yml#L56-L78)
- [docker/postgres/init/00-extensions.sql:1-83](file://docker/postgres/init/00-extensions.sql#L1-L83)

### RustFS 对象存储

RustFS 提供 S3 兼容接口，API 通过容器内服务名访问。控制台默认关闭，可通过环境变量开启。数据与日志分别持久化到 `rustfs-data` 与 `rustfs-logs`。健康检查调用本地 `/health` 端点。

| 配置项 | 值或行为 | 说明 |
|---|---|---|
| 镜像 | `rustfs/rustfs:1.0.7` | S3 兼容对象存储 |
| 平台 | `${DOCKER_PLATFORM:-linux/arm64}` | 动态平台检测 |
| 环境变量 | `RUSTFS_ACCESS_KEY`、`RUSTFS_SECRET_KEY`、`RUSTFS_ADDRESS`、`RUSTFS_CONSOLE_ADDRESS` | 凭据与监听地址 |
| 数据卷 | `rustfs-data:/data` | 对象数据 |
| 日志卷 | `rustfs-logs:/logs` | 运行日志 |
| 端口 | `127.0.0.1:9000:9000`、`127.0.0.1:9001:9001` | API 与控制台 |
| 健康检查 | `curl http://127.0.0.1:9000/health` | 间隔 10 秒 |
| 重启策略 | `unless-stopped` | 非手动停止自动重启 |

**更新** 新增动态平台检测支持。

**章节来源**  
- [docker-compose.yml:83-109](file://docker-compose.yml#L83-L109)

### NestJS API 服务

API 服务基于 `apps/api/Dockerfile` 构建，支持动态平台检测和 npm 镜像源配置。运行期通过环境变量连接 PostgreSQL 与 RustFS。健康检查只校验 API 自身状态，不将对象存储不可用视为失败，避免无限重启。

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

**更新** 新增 npm 镜像源配置和动态平台检测支持。

**章节来源**  
- [docker-compose.yml:114-166](file://docker-compose.yml#L114-L166)

### Next.js Web 服务

Web 服务基于 `apps/web/Dockerfile` 构建，使用 standalone 产物。构建期必须传入 `NEXT_PUBLIC_SITE_URL` 与 `API_INTERNAL_URL`，否则 rewrites 会退化为容器内不可达地址。运行期同名变量用于服务端直连 API。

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

**更新** 新增 npm 镜像源配置和动态平台检测支持。

**章节来源**  
- [docker-compose.yml:199-223](file://docker-compose.yml#L199-L223)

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
end
Browser --> Web
Web --> Api
Api --> Postgres
Api --> Rustfs
```

**图表来源**  
- [docker-compose.yml:114-223](file://docker-compose.yml#L114-L223)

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

## 依赖关系分析

```mermaid
graph LR
Web["web"] --> Api["api"]
Api --> Postgres["postgres"]
Api --> Rustfs["rustfs"]
DbInit["db-init"] --> Postgres
```

**图表来源**  
- [docker-compose.yml:56-223](file://docker-compose.yml#L56-L223)

**章节来源**  
- [docker-compose.yml:56-223](file://docker-compose.yml#L56-L223)

## 性能与构建优化

- **多阶段构建**：API 与 Web 均分离构建期与运行期依赖，最终镜像仅包含必要文件。
- **依赖层解耦**：manifests 阶段只复制清单文件，修改源码不会触发全量依赖重装。
- **缓存复用**：pnpm store 与 Next.js cache 通过 mount 缓存提升重复构建速度。
- **Prisma 迁移前置**：API 启动前执行 `prisma migrate deploy`，失败则容器退出，避免带病运行。
- **Standalone 产物**：Web 使用 Next.js standalone，减少运行时依赖体积。
- **非 root 用户**：API 与 Web 均以 uid 1001 运行，降低权限风险。
- **动态平台检测**：通过 DOCKER_PLATFORM 环境变量支持跨平台构建，默认 linux/arm64。
- **构建参数优化**：支持 NPM_REGISTRY、GITHUB_CODELOAD_BASE、DEBIAN_MIRROR 等构建参数优化下载速度。

**更新** 新增动态平台检测和构建参数优化功能。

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
- [docker-compose.yml:42-44](file://docker-compose.yml#L42-L44)
- [docker-compose.yml:99-102](file://docker-compose.yml#L99-L102)
- [docker-compose.yml:149-150](file://docker-compose.yml#L149-L150)
- [docker-compose.yml:218-219](file://docker-compose.yml#L218-L219)

### 健康检查

| 服务 | 检查方式 | 间隔 | 超时 | 重试 | 启动宽限期 |
|---|---|---|---|---|---|
| PostgreSQL | `pg_isready` | 5 秒 | 5 秒 | 20 | 30 秒 |
| RustFS | `curl /health` | 10 秒 | 5 秒 | 12 | 20 秒 |
| API | `/api/health` | 30 秒 | 5 秒 | 3 | 45 秒 |
| Web | 首页 200 | 30 秒 | 5 秒 | 3 | 20 秒 |

**章节来源**  
- [docker-compose.yml:45-50](file://docker-compose.yml#L45-L50)
- [docker-compose.yml:103-108](file://docker-compose.yml#L103-L108)
- [docker-compose.yml:153-158](file://docker-compose.yml#L153-L158)
- [apps/api/Dockerfile:161-162](file://apps/api/Dockerfile#L161-L162)
- [apps/web/Dockerfile:127-128](file://apps/web/Dockerfile#L127-L128)

### 数据卷挂载

| 卷名 | 挂载路径 | 用途 |
|---|---|---|
| `pgdata` | `/var/lib/postgresql/data` | PostgreSQL 数据持久化 |
| `rustfs-data` | `/data` | RustFS 对象数据 |
| `rustfs-logs` | `/logs` | RustFS 运行日志 |
| `./docker/postgres/init` | `/docker-entrypoint-initdb.d` | 首次 initdb 初始化脚本 |
| `./docker/postgres/init` | `/init` | db-init 服务执行脚本 |

**章节来源**  
- [docker-compose.yml:38-41](file://docker-compose.yml#L38-L41)
- [docker-compose.yml:96-98](file://docker-compose.yml#L96-L98)
- [docker-compose.yml:64-65](file://docker-compose.yml#L64-L65)

### 环境变量注入

| 服务 | 关键环境变量 | 作用 |
|---|---|---|
| PostgreSQL | `POSTGRES_USER`、`POSTGRES_PASSWORD`、`POSTGRES_DB` | 数据库账户与库名 |
| RustFS | `RUSTFS_ACCESS_KEY`、`RUSTFS_SECRET_KEY`、`RUSTFS_ADDRESS` | 凭据与监听地址 |
| API | `DATABASE_URL`、`S3_ENDPOINT`、`SITE_URL`、`ADMIN_USERNAME`、`ADMIN_PASSWORD` | 数据库、对象存储与站点配置 |
| Web | `NEXT_PUBLIC_SITE_URL`、`API_INTERNAL_URL` | 构建期站点地址与内部 API 地址 |
| 全局 | `DOCKER_PLATFORM` | 动态平台检测，默认 linux/arm64 |

**更新** 新增 DOCKER_PLATFORM 环境变量支持。

**章节来源**  
- [docker-compose.yml:34-37](file://docker-compose.yml#L34-L37)
- [docker-compose.yml:86-95](file://docker-compose.yml#L86-L95)
- [docker-compose.yml:121-148](file://docker-compose.yml#L121-L148)
- [docker-compose.yml:212-217](file://docker-compose.yml#L212-L217)

### 安全最佳实践

- 数据库与对象存储仅绑定回环地址，避免直接对外暴露。
- API 与 Web 使用非 root 用户运行。
- 构建期固定 Node、pnpm 与依赖版本，提升可复现性。
- 初始化脚本幂等，避免重复执行破坏数据。
- 健康检查不将外部存储不可用作为失败条件，防止无限重启。
- 支持动态平台检测，避免 QEMU 模拟的性能损耗。
- 构建参数可配置，支持不同环境的下载源优化。

**更新** 新增动态平台检测和构建参数优化的安全考虑。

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

**更新** 新增平台不匹配和构建速度相关的故障排查。

**章节来源**  
- [docker-compose.yml:34-37](file://docker-compose.yml#L34-L37)
- [docker-compose.yml:56-78](file://docker-compose.yml#L56-L78)
- [docker-compose.yml:121-148](file://docker-compose.yml#L121-L148)
- [docker-compose.yml:212-217](file://docker-compose.yml#L212-L217)
- [docker-compose.yml:103-108](file://docker-compose.yml#L103-L108)

## 结论

本项目通过 `docker-compose.yml` 统一管理 PostgreSQL、对象存储、API 与 Web 服务，结合多阶段 Dockerfile 实现构建优化与安全运行。PostgreSQL 自定义镜像安装 `pgvector` 与 zhparser，配合幂等初始化脚本保障扩展可用。健康检查、端口绑定、数据卷与环境变量共同构成稳定的容器编排基础。

**更新** 新增的动态平台检测机制支持 Apple Silicon 开发机和 x86_64 云服务器的跨平台部署，构建参数优化功能提升了中国云环境的下载速度和构建效率。运维时应关注环境变量完整性、健康检查状态、平台配置和日志输出，以便快速定位问题。

[本节为总结内容，不直接分析具体代码文件]