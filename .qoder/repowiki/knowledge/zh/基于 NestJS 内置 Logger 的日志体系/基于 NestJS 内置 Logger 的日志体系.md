---
kind: logging_system
name: 基于 NestJS 内置 Logger 的日志体系
category: logging_system
scope:
    - '**'
source_files:
    - apps/api/src/main.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/prisma/prisma.service.ts
    - apps/api/src/modules/images/images.service.ts
    - apps/api/src/modules/images/s3.service.ts
    - apps/api/src/modules/import/import.service.ts
    - apps/api/src/modules/search/search-index.service.ts
    - apps/api/src/modules/search/search.service.ts
    - apps/api/src/modules/share/share.service.ts
---

## 1. 使用的系统/方案

Mosaic API（NestJS）使用 **@nestjs/common 提供的 `Logger`** 作为唯一日志输出手段，未引入任何第三方日志框架（如 winston、pino、bunyan、log4js）。前端 Next.js 应用与共享包中未发现任何日志调用，仅通过 `console.log` 等浏览器控制台输出。

NestJS 默认将 `Logger` 输出到 stderr，格式为带时间戳和上下文标签的纯文本行；仓库中没有对全局 Logger 进行覆盖或自定义 formatter/sink 的配置。

## 2. 关键文件

- `apps/api/src/main.ts` — 应用启动入口，创建根 `Logger('Bootstrap')`，打印服务监听地址、trust proxy 状态、全局限流策略。
- `apps/api/src/common/filters/all-exceptions.filter.ts` — 全局异常过滤器，捕获所有未处理异常，用 `this.logger.error(..., stack)` 写入堆栈，同时把错误体标准化为 `{ statusCode, code, message, details? }` 返回客户端。
- `apps/api/src/common/prisma/prisma.service.ts` — Prisma 连接生命周期日志：`onModuleInit` 中记录 `Prisma 已连接 PostgreSQL`。
- `apps/api/src/modules/images/images.service.ts` / `s3.service.ts` — 图片模块：S3 配置缺失时 `logger.error`，bucket 就绪后 `logger.log`。
- `apps/api/src/modules/import/import.service.ts` — 导入失败时 `logger.warn`。
- `apps/api/src/modules/search/search-index.service.ts` / `search.service.ts` — 搜索索引构建失败 `logger.error`，慢查询 `logger.warn`（超过 300ms 目标）。
- `apps/api/src/modules/share/share.service.ts` — 分享链接并发冲突重试时 `logger.warn`。

## 3. 架构与约定

- **每个需要日志的类实例化自己的 `new Logger(ClassName.name)`**：例如 `AllExceptionsFilter`、`PrismaService`、`ImagesService`、`S3Service`、`ImportService`、`SearchIndexService`、`SearchService`、`ShareService`。这使每条日志的上下文标签自动对应类名，便于在 stderr 中定位来源。
- **日志级别按语义使用**：
  - `logger.log`：正常运行信息（服务启动、数据库连接、bucket 就绪、对象创建成功）。
  - `logger.warn`：可恢复的异常情况（导入失败、慢查询、并发冲突重试）。
  - `logger.error`：严重错误（S3 配置缺失、索引构建失败、未处理异常堆栈）。
- **结构化字段由业务层自行拼接字符串**：没有统一的 JSON 结构化日志 schema，也没有请求 ID、trace ID、用户标识等跨请求关联字段。示例：`logger.log(`对象存储就绪：bucket=${this.bucket}`)`、`logger.warn(`搜索耗时 ${tookMs}ms 超过 300ms 目标：q=${q.slice(0, 50)}`)`。
- **异常过滤器的安全约定**：`all-exceptions.filter.ts` 注释明确“堆栈只写日志，绝不返回给客户端”；未知异常统一映射为 500 INTERNAL_ERROR，并仅将堆栈写入服务端日志。
- **无集中式日志配置**：仓库中没有 `Logger.setLogLevels`、`Logger.overrideLogger` 等自定义 sink 的代码，也未定义环境变量控制日志级别或输出目标。

## 4. 约定与约束

- **API 端统一使用 NestJS `Logger`**：所有日志点均通过 `import { Logger } from '@nestjs/common'` 引入，未见直接 `console.log` 用于生产日志。
- **日志上下文采用类名**：每个 service/filter 通过 `new Logger(ClassName.name)` 注入自身类名作为上下文标签。
- **异常必须经全局过滤器**：`AllExceptionsFilter` 是唯一的异常出口，业务代码不应直接向客户端暴露堆栈或内部错误细节。
- **错误响应遵循 `ApiError` 契约**：由 `@maple/shared` 定义的 `ErrorCode` 枚举 + `statusCode/code/message/details` 结构，HTTP 状态码与业务 code 之间通过 `STATUS_TO_CODE` 映射表转换。
- **前端与共享包不产生服务端日志**：`apps/web` 与 `packages/shared` 中未发现日志相关代码，日志职责完全集中在 API 进程。
- **无结构化日志 schema、无 trace/correlation ID、无外部 sink**：当前实现以人类可读的 stderr 文本为主，未集成 ELK、Cloud Logging 或其他日志聚合后端。