---
kind: logging_system
name: NestJS Logger 日志系统（@nestjs/common Logger + 全局异常过滤器）
category: logging_system
scope:
    - '**'
source_files:
    - apps/api/src/main.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/prisma/prisma.service.ts
    - apps/api/src/modules/images/s3.service.ts
    - apps/api/src/modules/images/images.service.ts
    - apps/api/src/modules/import/import.service.ts
    - apps/api/src/modules/invitations/invitations.service.ts
    - apps/api/src/modules/search/search-index.service.ts
    - apps/api/src/modules/search/search.service.ts
    - apps/api/src/modules/share/share.service.ts
    - apps/web/app/error.tsx
---

## 1. 使用的框架与工具

后端 API（`apps/api`，NestJS）使用 `@nestjs/common` 内置的 `Logger` 类作为唯一日志输出通道；前端（`apps/web`，Next.js）仅有一处 `console.error` 调用。仓库未引入 Winston、Pino、Bunyan、Morgan 等第三方日志库，也没有自定义 logger 模块或日志中间件。

## 2. 关键文件

- `apps/api/src/main.ts`：应用启动入口，创建 `new Logger('Bootstrap')`，在 `app.listen()` 后打印启动地址、`trust proxy` 状态、全局限流策略。
- `apps/api/src/common/filters/all-exceptions.filter.ts`：全局异常过滤器 `AllExceptionsFilter`，内部持有 `private readonly logger = new Logger(AllExceptionsFilter.name)`，仅在捕获到未知异常时通过 `logger.error(...)` 输出堆栈。
- `apps/api/src/common/prisma/prisma.service.ts`：Prisma 连接服务，`new Logger(PrismaService.name)`，在 `onModuleInit` 中 `this.logger.log('Prisma 已连接 PostgreSQL')`。
- `apps/api/src/modules/images/s3.service.ts`：对象存储初始化，`new Logger(S3Service.name)`，记录 bucket 就绪/创建失败及配置缺失错误。
- `apps/api/src/modules/images/images.service.ts`：图片处理，`new Logger(ImagesService.name)`，记录上传警告与 S3 错误。
- `apps/api/src/modules/import/import.service.ts`：导入服务，`new Logger(ImportService.name)`，记录单条导入失败。
- `apps/api/src/modules/invitations/invitations.service.ts`：邀请注册成功日志。
- `apps/api/src/modules/search/search-index.service.ts` / `search.service.ts`：搜索索引构建与查询耗时告警（`warn`）。
- `apps/api/src/modules/share/share.service.ts`：分享 token 冲突重试告警。
- `apps/web/app/error.tsx`：页面渲染失败时 `console.error("[maple] 页面渲染失败", error)`。

## 3. 架构与约定

- **每个类实例化一个 Logger**：所有 service/controller/filter 都遵循 `private readonly logger = new Logger(SomeClass.name)` 模式，使每条日志前缀为类名（如 `AllExceptionsFilter`、`PrismaService`、`S3Service`、`ImagesService`、`ImportService`、`InvitationsService`、`SearchIndexService`、`SearchService`、`ShareService`），便于按来源过滤。
- **统一使用 `Logger` 的四个级别**：`log`（常规信息，如启动、连接成功、注册成功）、`warn`（可恢复的异常情况，如导入失败、搜索超时、并发冲突重试）、`error`（不可恢复的错误，如 Prisma 未知异常、S3 配置缺失、对象存储创建失败）。未发现 `debug` 的使用。
- **无结构化字段**：日志全部是拼接后的字符串（如 `` `对象存储就绪：bucket=${this.bucket}` ``、`` `搜索耗时 ${tookMs}ms 超过 300ms 目标：q=${q.slice(0, 50)}` ``），没有统一的 JSON 结构或上下文字段注入。
- **请求级上下文不写入日志**：虽然存在 `ViewerRequest` / `request-context.ts`，但只有 `AllExceptionsFilter` 在 `catch` 中读取 `request?.method` 和 `request?.url` 拼入错误消息；其他位置未把请求 ID、用户 ID、trace id 等附加到日志上。
- **异常只写日志，不泄露堆栈给客户端**：`AllExceptionsFilter` 对未知异常调用 `this.logger.error(...)` 输出堆栈，同时对外返回 `{ statusCode, code, message }` 标准化错误体，确保堆栈不出 HTTP 响应。
- **前端日志极简**：`apps/web` 中仅 `error.tsx` 一处 `console.error`，其余业务代码未使用 console 输出。

## 4. 约定与约束

- **约定**：新增 Service/Controller 如需日志，应通过 `import { Logger } from '@nestjs/common'` 并声明 `private readonly logger = new Logger(YourClass.name)`，再按语义选择 `log` / `warn` / `error`。
- **约束**：`AllExceptionsFilter` 强制要求所有异常最终映射为 `{ statusCode, code, message, details? }` 结构（见其 JSDoc 注释），且 5xx 错误一律将 message 归一化为 `'服务器内部错误'`，堆栈仅落盘日志——这是由该过滤器代码本身保证的行为。
- **约束**：`main.ts` 中 `logger.log` 仅在 `app.listen()` 之后调用，因此启动信息不会早于端口监听输出。
- **约束**：`prisma.service.ts` 中 `logger.log('Prisma 已连接 PostgreSQL')` 位于 `onModuleInit`，保证连接建立后再输出。
- **约束**：`s3.service.ts` 在构造阶段即校验 `S3_ENDPOINT / S3_ACCESS_KEY / S3_SECRET_KEY`，缺失时直接 `logger.error` 并阻止后续使用。
- **约束**：`search.service.ts` 对查询耗时超过 300ms 的请求统一走 `logger.warn`，形成可观测的慢查询告警点。
- **约束**：前端 `error.tsx` 固定以 `[maple]` 前缀输出 `console.error`，便于在浏览器控制台快速筛选。

总结：本项目采用 NestJS 内置 `Logger` 作为单一日志源，按类划分 logger 实例、按 `log/warn/error` 三级输出，无结构化字段、无外部 sink 配置；异常路径由全局过滤器收敛，确保堆栈不落响应。