---
kind: logging_system
name: NestJS Logger 统一日志系统
category: logging_system
scope:
    - '**'
source_files:
    - apps/api/src/main.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/prisma/prisma.service.ts
    - apps/api/src/modules/images/s3.service.ts
    - apps/api/src/modules/images/images.service.ts
    - apps/api/src/modules/search/search-index.service.ts
    - apps/api/src/modules/search/search.service.ts
    - apps/api/src/modules/import/import.service.ts
    - apps/api/src/modules/invitations/invitations.service.ts
    - apps/api/src/modules/share/share.service.ts
---

## 1. 使用的框架与工具

后端 API（`apps/api`）使用 **NestJS 内置的 `@nestjs/common` 提供的 `Logger`**，未引入第三方日志库（如 winston、pino、bunyan、morgan）。前端（Next.js `apps/web`、Vue `apps/admin`）未发现服务端日志代码；前端错误通过 Next.js 的 `error.tsx` / `not-found.tsx` 页面处理，未接入独立日志 SDK。

## 2. 关键文件

- `apps/api/src/main.ts`：应用启动入口，创建全局 `Logger('Bootstrap')`，在 `bootstrap()` 末尾输出启动信息、trust proxy 状态、全局限流配置。
- `apps/api/src/common/filters/all-exceptions.filter.ts`：全局异常过滤器 `AllExceptionsFilter`，使用 `new Logger(AllExceptionsFilter.name)`，仅对未知异常调用 `logger.error(...)`，将堆栈写入日志但不返回给客户端。
- `apps/api/src/common/prisma/prisma.service.ts`：`PrismaService` 使用 `Logger` 输出连接成功日志。
- `apps/api/src/modules/images/s3.service.ts`：S3 初始化/就绪/错误日志。
- `apps/api/src/modules/search/search-index.service.ts`、`search.service.ts`：搜索索引构建与查询耗时告警日志。
- `apps/api/src/modules/import/import.service.ts`、`invitations/invitations.service.ts`、`share/share.service.ts`：业务操作日志。

## 3. 架构与约定

### 3.1 实例化方式
每个需要日志的类通过 `private readonly logger = new Logger(<ClassName>.name)` 创建实例，例如 `AllExceptionsFilter`、`PrismaService`、`ImagesService`、`S3Service`、`ImportService`、`InvitationsService`、`SearchIndexService`、`SearchService`、`ShareService`。`main.ts` 中则用字符串 `'Bootstrap'` 作为上下文名。

### 3.2 日志级别使用
- `logger.log(...)`：用于启动信息、连接成功、邀请注册成功、对象存储就绪、bucket 创建等正常流程记录。
- `logger.warn(...)`：用于可恢复或性能告警场景，如导入失败、分享链接并发冲突重试、分享 token 冲突重新生成、搜索耗时超过 300ms 目标、图片上传警告等。
- `logger.error(...)`：用于不可恢复的错误，如 S3 配置缺失、Prisma 连接失败、搜索索引构建失败、未处理异常（在 `AllExceptionsFilter` 中）。
- 未发现 `logger.debug(...)` 的使用。

### 3.3 结构化字段
日志以**拼接后的字符串消息**为主，未使用结构化 JSON 字段（如 `{ userId, requestId }`）。唯一接近结构化的做法是在 `AllExceptionsFilter` 中从 `request.method`、`request.url` 提取请求上下文拼入错误消息，并附带 `stack` 作为第二个参数传给 `logger.error(message, stack)`。

### 3.4 全局异常与日志隔离
`AllExceptionsFilter` 的职责是：**所有未捕获异常最终都会落到该过滤器**，其中已知异常（HttpException、Prisma P2002/P2003/P2025）只构造标准错误体返回，不写日志；只有“未知异常”才会调用 `this.logger.error(...)` 记录堆栈。注释明确说明“堆栈只写日志，绝不返回给客户端”。

### 3.5 无中间件/拦截器级日志
仓库中未发现基于 NestJS `Interceptor` 的请求/响应日志拦截器，也未引入 `morgan` 之类的 HTTP 访问日志中间件。因此没有统一的请求 URI、耗时、状态码访问日志。

## 4. 约定与约束

- **Logger 来源**：所有日志均通过 `import { Logger } from '@nestjs/common'` 获取，未自定义 Logger 适配器或覆盖默认实现。
- **上下文命名**：类内日志一律使用 `<ClassName>.name` 作为 Logger 上下文名，便于按模块区分日志来源。
- **错误不泄露堆栈**：`AllExceptionsFilter` 强制要求未知异常的堆栈仅写入日志，不序列化进 HTTP 响应体（响应体为 `{ statusCode, code, message, details? }`）。
- **日志级别语义**：`warn` 用于可恢复的业务异常与性能阈值告警；`error` 用于配置缺失、连接失败、索引构建失败等严重问题；`log` 用于启动/就绪/成功事件。
- **无结构化日志格式**：当前实现未定义统一的 JSON 日志格式或 trace/correlation ID 字段，日志内容以人类可读中文消息为主。
- **前端无服务端日志**：`apps/web` 与 `apps/admin` 未发现日志相关依赖或调用，前端错误由 Next.js/Vue 自身机制处理。
