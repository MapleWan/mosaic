---
kind: logging_system
name: 基于 @nestjs/common.Logger 的 NestJS API 日志系统
category: logging_system
scope:
    - '**'
source_files:
    - apps/api/src/main.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/prisma/prisma.service.ts
    - apps/api/src/modules/images/s3.service.ts
    - apps/api/src/modules/import/import.service.ts
    - apps/api/src/modules/search/search-index.service.ts
    - apps/api/src/modules/invitations/invitations.service.ts
    - apps/api/src/modules/images/images.service.ts
    - apps/api/prisma/seed.ts
---

## 1. 使用的框架与工具

- **后端（NestJS）**：使用 `@nestjs/common` 内置的 `Logger` 类，未引入第三方日志库（如 winston、pino、bunyan、log4js）。所有日志通过 `new Logger(context)` 实例化后调用 `logger.log()` / `logger.warn()` / `logger.error()`。
- **前端（Next.js / Vue3 admin）**：未发现专用日志模块，仅 `apps/api/prisma/seed.ts` 中使用裸 `console.log` / `console.error` 输出 seed 结果。
- **无结构化日志字段**：日志消息以拼接字符串为主（如 `` `对象存储就绪：bucket=${this.bucket}` ``），没有统一的 JSON 结构化字段或 traceId/correlationId 机制。
- **无自定义 logger 封装**：未见 `lib/logger.ts` 之类的统一入口，各 Service 直接 `import { Logger } from '@nestjs/common'`。

## 2. 关键文件

| 文件 | 作用 |
| --- | --- |
| `apps/api/src/main.ts` | Bootstrap 阶段创建根 `Logger('Bootstrap')`，打印启动信息、trust-proxy 状态、全局限流策略 |
| `apps/api/src/common/filters/all-exceptions.filter.ts` | 全局异常过滤器，`new Logger(AllExceptionsFilter.name)`，对未处理异常调用 `logger.error(message, stack)` |
| `apps/api/src/common/prisma/prisma.service.ts` | PrismaService 中 `new Logger(PrismaService.name)`，连接成功时 `logger.log('Prisma 已连接 PostgreSQL')` |
| `apps/api/src/modules/images/s3.service.ts` | S3Service 中 `new Logger(S3Service.name)`，记录 bucket 就绪、配置缺失等 |
| `apps/api/src/modules/import/import.service.ts` | ImportService 中 `new Logger(ImportService.name)`，记录导入失败 |
| `apps/api/src/modules/search/search-index.service.ts` | SearchIndexService 中 `new Logger(SearchIndexService.name)`，记录索引构建错误/警告 |
| `apps/api/src/modules/invitations/invitations.service.ts` | InvitationsService 中 `new Logger(InvitationsService.name)`，记录邀请注册成功 |
| `apps/api/src/modules/images/images.service.ts` | ImagesService 中 `new Logger(ImagesService.name)`，记录 warn/error |
| `apps/api/prisma/seed.ts` | 仅用 `console.log` / `console.error` 输出 seed 结果 |

## 3. 架构与约定

### 3.1 Logger 实例化约定
每个需要打日志的类在属性上声明 `private readonly logger = new Logger(<ClassName>.name)`，例如 `new Logger(AllExceptionsFilter.name)`、`new Logger(PrismaService.name)`。这使 NestJS 默认输出形如 `[ClassName]` 的前缀，便于区分来源。

### 3.2 日志级别使用约定
- `logger.log(...)`：用于启动/就绪/成功类信息（如 `Prisma 已连接 PostgreSQL`、`对象存储就绪：bucket=...`、`邀请注册成功：${user.username}`）。
- `logger.warn(...)`：用于可恢复的非致命问题（如 `导入失败：${item.fileName}：${reason}`、搜索索引构建时的降级提示）。
- `logger.error(...)`：用于不可恢复的错误（如 `S3 配置不完整`、`未处理异常 ${method} ${url}` + stack）。

### 3.3 全局异常过滤器的日志行为
`AllExceptionsFilter` 是唯一的集中式错误落点：
- 对 `HttpException`：按状态码映射业务 `code`，不写日志，只构造 `{ statusCode, code, message, details? }` 返回客户端。
- 对非 `HttpException`（含 Prisma P2002/P2003/P2025）：映射为 409/404 等业务响应；其他未知异常才调用 `this.logger.error(...)` 并附带堆栈。
- **规则**：堆栈信息只写入服务端日志，绝不返回给客户端（见注释“堆栈只写日志，绝不返回给客户端”）。

### 3.4 日志输出目标
未配置自定义 `LoggerService` 或 `LoggerOptions`，因此使用 NestJS 默认实现——输出到标准输出（stdout），由运行环境（Docker / PM2 / systemd 等）决定最终落盘位置。`main.ts` 中 `NestFactory.create<NestExpressApplication>(AppModule)` 未传入 `logger: false`，仅在测试中显式关闭（见 `throttle-guard.integration.spec.ts` 中的 `createNestApplication({ logger: false })`）。

### 3.5 前端与种子脚本
- Next.js 管理后台与站点前端未发现任何日志代码。
- `prisma/seed.ts` 使用 `console.log` / `console.error` 直接输出，属于一次性脚本，不走应用日志管线。

## 4. 观察到的约束与约定

1. **统一使用 `@nestjs/common` 的 `Logger`**：所有服务类通过 `new Logger(ClassName.name)` 获取实例，未引入第三方日志库。
2. **上下文前缀**：通过 `Logger(ClassName.name)` 让 NestJS 自动添加 `[ClassName]` 前缀，作为日志来源标识。
3. **错误堆栈不出网**：`AllExceptionsFilter` 将未知异常的 `stack` 仅写入 `logger.error`，不放入 HTTP 响应体。
4. **无结构化字段**：日志消息为模板字符串拼接，没有统一的 JSON 结构、traceId、请求 ID 等字段。
5. **无全局日志级别开关**：未在 `main.ts` 中配置 `logger` 选项（如 `level`、`transports`），日志级别由 NestJS 默认控制。
6. **测试中可禁用日志**：集成测试通过 `createNestApplication({ logger: false })` 关闭默认 logger，避免干扰断言。
7. **Seed 脚本不使用 Logger**：`prisma/seed.ts` 直接使用 `console.log` / `console.error`，与应用日志管线隔离。