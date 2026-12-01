---
kind: logging_system
name: 基于 @nestjs/common.Logger 的轻量日志系统
category: logging_system
scope:
    - '**'
source_files:
    - apps/api/src/main.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/prisma/prisma.service.ts
    - apps/api/src/modules/images/s3.service.ts
    - apps/api/src/modules/search/search-index.service.ts
    - apps/api/src/modules/search/search.service.ts
    - apps/api/src/modules/import/import.service.ts
    - apps/api/src/modules/share/share.service.ts
    - apps/api/prisma/seed.ts
---

## 1. 使用的系统与框架

后端（apps/api，NestJS）使用 NestJS 内置的 `@nestjs/common` 提供的 `Logger` 类作为唯一日志输出机制；前端（Next.js）与共享包（packages/shared）未引入任何第三方日志库。仓库中未发现 pino、winston、log4js、bunyan、debug 等外部日志框架的使用。

## 2. 关键文件

- `apps/api/src/main.ts`：应用启动入口，创建全局 `Logger('Bootstrap')` 实例并输出服务监听地址、trust proxy 状态、全局限流策略。
- `apps/api/src/common/filters/all-exceptions.filter.ts`：全局异常过滤器，使用 `new Logger(AllExceptionsFilter.name)` 记录未处理异常的堆栈。
- `apps/api/src/common/prisma/prisma.service.ts`：Prisma 连接就绪时通过 `logger.log('Prisma 已连接 PostgreSQL')` 输出。
- `apps/api/src/modules/images/s3.service.ts`：对象存储初始化与错误输出。
- `apps/api/src/modules/search/search-index.service.ts`、`search.service.ts`：搜索索引构建与查询耗时告警。
- `apps/api/src/modules/import/import.service.ts`：导入失败警告。
- `apps/api/src/modules/share/share.service.ts`：分享 token 冲突重试告警。
- `apps/api/prisma/seed.ts`：仅使用原生 `console.log` / `console.error` 输出 seed 进度（脚本场景，非运行时日志）。

## 3. 架构与约定

### 3.1 Logger 实例化模式
每个需要日志的类以 `private readonly logger = new Logger(<ClassName>.name)` 形式声明，利用 TypeScript 类名作为 logger context（如 `ImagesService`、`S3Service`、`ImportService`、`SearchIndexService`、`SearchService`、`ShareService`、`PrismaService`、`AllExceptionsFilter`）。启动阶段在 bootstrap 函数内直接 `new Logger('Bootstrap')` 使用。

### 3.2 日志级别使用
代码中实际调用的方法仅有三种：
- `logger.log(...)`：用于启动信息、连接就绪、bucket 创建成功等正常流程提示。
- `logger.warn(...)`：用于可恢复的异常情况，如导入失败、搜索耗时超过 300ms、分享链接并发冲突重试、token 冲突重新生成。
- `logger.error(...)`：用于不可恢复的错误，如 S3 配置缺失、Prisma 搜索索引构建失败、图片上传失败、未处理异常。
未见 `logger.debug`、`logger.verbose`、`logger.fatal` 的使用。

### 3.3 结构化字段
日志输出为纯字符串模板，未使用结构化字段（无 JSON 序列化、无 traceId/requestId/correlationId 注入）。请求上下文（ViewerRequest）仅在异常过滤器中读取 `request.method`、`request.url` 拼接到错误消息中，不作为结构化字段输出。

### 3.4 异常与日志的关系
`AllExceptionsFilter` 将已知异常映射为统一的 `{ statusCode, code, message, details? }` 响应体，并将**未知异常**的堆栈通过 `this.logger.error(...)` 写入日志，同时注释明确“堆栈只写日志，绝不返回给客户端”。HTTP 状态码到业务 `ErrorCode` 的映射集中在 `STATUS_TO_CODE` 常量中。

### 3.5 前端与共享包
Next.js 前端（apps/web）与共享契约包（packages/shared）未包含任何日志相关代码。所有日志关注点集中在 NestJS API 层。

## 4. 约定与约束

- **约定**：需要日志的类统一通过 `private readonly logger = new Logger(<ClassName>.name)` 持有 Logger 实例，而非依赖注入或模块级单例。
- **约定**：日志内容使用中文自然语言描述，不输出原始敏感数据（例如 seed.ts 显式注释“密码仅以 argon2id 哈希入库，未打印”）。
- **约定**：warn 用于可恢复/性能告警，error 用于不可恢复错误，log 用于启动/就绪信息——该区分由调用方自行把握，未见 lint 规则强制。
- **约束**：`AllExceptionsFilter` 对 5xx 异常统一返回“服务器内部错误”，且仅将堆栈写入日志而不暴露给客户端，这是实现层面硬编码的行为。
- **约束**：当前未配置自定义 Transport 或 Log Level 过滤，日志输出完全依赖 NestJS Logger 默认行为（stdout），未见环境变量控制日志级别或格式的配置项。
- **约束**：prisma/seed.ts 使用原生 `console.log` / `console.error`，与运行时代码的 `Logger` 体系分离，因为它是一次性种子脚本而非 HTTP 请求路径。