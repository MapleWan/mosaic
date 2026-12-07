---
kind: logging_system
name: NestJS 内置 Logger 与 console 输出（无结构化日志框架）
category: logging_system
scope:
    - '**'
source_files:
    - apps/api/src/main.ts
    - apps/api/src/common/prisma/prisma.service.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/modules/images/s3.service.ts
    - apps/api/src/modules/import/import.service.ts
    - apps/api/src/modules/search/search-index.service.ts
    - apps/api/src/modules/search/search.service.ts
    - deploy/nginx/admin.mwan.com.cn.conf
---

## 1. 使用的系统/方案

本项目在 NestJS API 层使用 **NestJS 内置的 `@nestjs/common` 的 `Logger`**，未引入 Winston、Pino、Bunyan 等第三方日志框架。所有日志通过 `new Logger(context)` 构造后调用 `.log()` / `.warn()` / `.error()` 输出到标准输出（stdout），由运行环境（Docker / PM2 / systemd）负责落盘。

前端（Next.js `apps/web`、Vue3 `apps/admin`）未使用任何服务端日志库；浏览器侧仅通过 `console.*` 调试，仓库中未发现统一的客户端日志封装。

## 2. 关键文件

- `apps/api/src/main.ts`：应用启动入口，创建根 `Logger('Bootstrap')`，打印服务监听端口、trust-proxy 状态、全局限流策略。
- `apps/api/src/common/prisma/prisma.service.ts`：Prisma 连接生命周期钩子中记录连接成功/断开。
- `apps/api/src/modules/images/s3.service.ts`：S3 配置校验与 bucket 初始化时记录 warn/error/log。
- `apps/api/src/modules/import/import.service.ts`：导入失败逐条 warn。
- `apps/api/src/modules/search/search-index.service.ts`：搜索索引构建过程中的 error/warn 记录。
- `apps/api/src/modules/search/search.service.ts`：慢查询告警（超过 300ms 目标）。
- `apps/api/src/common/filters/all-exceptions.filter.ts`：全局异常过滤器中使用 `this.logger.error(...)` 记录异常上下文。
- `deploy/nginx/admin.mwan.com.cn.conf`：Nginx 反向代理层的 access_log / error_log 路径。

## 3. 架构与约定

- **按模块注入 Logger**：每个 Service / Controller 通过构造函数或类字段 `private readonly logger = new Logger(ClassName.name)` 获取带上下文的 Logger，便于从日志前缀区分来源（如 `Bootstrap`、`PrismaService`、`S3Service` 等）。
- **日志级别用法**：
  - `.log()`：启动信息、连接就绪、正常业务流程提示（如 `Prisma 已连接 PostgreSQL`、`对象存储就绪：bucket=...`、`邀请注册成功：${user.username}`）。
  - `.warn()`：可恢复的异常或性能告警（如 S3 配置不完整、导入失败、搜索耗时超 300ms）。
  - `.error()`：不可恢复的错误（如 S3 上传失败、搜索索引写入失败）。
- **无结构化字段**：日志消息为拼接字符串，未使用 JSON 结构化格式，也没有统一的 traceId / requestId 字段贯穿请求链路。
- **无自定义 Log Level 管理**：未对 `NODE_ENV` 做 level 过滤，也未配置 `setLogLevel`，全部依赖 NestJS 默认行为输出到 stdout。
- **异常统一出口**：`common/filters/all-exceptions.filter.ts` 作为全局异常过滤器，集中记录错误上下文，是后端错误的唯一日志入口点。
- **外部日志源**：Nginx 在 `deploy/nginx/admin.mwan.com.cn.conf` 中单独配置了 `access_log` 与 `error_log` 文件路径，属于反向代理层日志，与应用进程日志分离。

## 4. 观察到的约定与约束

- **约定**：日志上下文使用类名（`Logger(ClassName.name)`）或固定字符串（`Logger('Bootstrap')`），用于在 stdout 中区分来源模块。
- **约定**：业务成功/健康状态用 `.log()`，性能退化用 `.warn()`，故障用 `.error()`，未见 `.debug()` 的使用。
- **约束**：未引入任何第三方日志库，因此不存在跨进程的日志聚合、采样、分级开关或结构化序列化能力；日志内容完全依赖运行时的 stdout 收集。
- **约束**：没有 traceId/requestId 注入，无法将同一请求的多条日志关联起来。
- **约束**：日志输出位置不由代码控制，而是由宿主环境（容器 stdout、Nginx 文件）决定。
