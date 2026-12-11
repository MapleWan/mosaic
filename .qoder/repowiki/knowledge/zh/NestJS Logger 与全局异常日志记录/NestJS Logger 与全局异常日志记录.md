---
kind: logging_system
name: NestJS Logger 与全局异常日志记录
category: logging_system
scope:
    - '**'
source_files:
    - apps/api/src/main.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/prisma/prisma.service.ts
    - apps/api/src/modules/images/s3.service.ts
    - apps/api/src/modules/invitations/invitations.service.ts
    - apps/api/prisma/seed.ts
---

## 1. 使用的框架

后端（`apps/api`，NestJS）使用 NestJS 内置的 `@nestjs/common` 提供的 `Logger` 类进行结构化日志输出；未引入第三方日志库（如 winston、pino、log4js、bunyan）。前端（`apps/web` Next.js）与管理后台（`apps/admin` Vue）未发现任何日志调用。

## 2. 关键文件

- `apps/api/src/main.ts`：应用入口，创建根 `Logger('Bootstrap')`，在启动后打印端口、trust proxy 状态、全局限流策略。
- `apps/api/src/common/filters/all-exceptions.filter.ts`：全局异常过滤器 `AllExceptionsFilter`，持有 `private readonly logger = new Logger(AllExceptionsFilter.name)`，仅对未处理异常调用 `logger.error(...)`，并附带堆栈。
- `apps/api/src/common/prisma/prisma.service.ts`：`PrismaService` 持有 `new Logger(PrismaService.name)`，在 `onModuleInit` 中连接数据库后 `logger.log('Prisma 已连接 PostgreSQL')`。
- `apps/api/src/modules/images/s3.service.ts`：`S3Service` 持有 `new Logger(S3Service.name)`，用于 S3 配置校验与 bucket 初始化日志。
- `apps/api/src/modules/invitations/invitations.service.ts`：`InvitationsService` 持有 `new Logger(InvitationsService.name)`，邀请注册成功时 `logger.log(...)`。
- `apps/api/prisma/seed.ts`：数据填充脚本，直接使用 `console.log` / `console.error` 输出 seed 结果。

## 3. 架构与约定

- **每个服务/模块通过 `new Logger(ClassName.name)` 实例化自己的 logger**，使每条日志自动带上 class name 前缀（如 `Bootstrap`、`AllExceptionsFilter`、`PrismaService`、`S3Service`、`InvitationsService`），便于按来源区分。
- **日志级别使用方式**：
  - `logger.log(...)`：业务信息性消息（启动完成、Prisma 连接、S3 bucket 就绪、邀请注册成功等）。
  - `logger.error(message, stack?)`：仅在 `AllExceptionsFilter` 中对未处理异常调用，传入 `stack` 作为第二个参数以输出堆栈。
- **错误不暴露给客户端**：`AllExceptionsFilter` 注释明确说明“未知异常 → 500 INTERNAL_ERROR，堆栈只写日志，绝不返回给客户端”；所有 HTTP 异常被统一映射为 `{ statusCode, code, message, details? }` 结构体（见 `ErrorCode` 与 `ApiError` 类型）。
- **生产环境 CORS 关闭**：`main.ts` 中仅在 `NODE_ENV !== 'production'` 时启用 CORS，避免开发调试日志泄露到生产。
- **测试禁用默认 logger**：`throttle-guard.integration.spec.ts` 中通过 `createNestApplication({ logger: false })` 关闭 Nest 默认 logger，避免测试输出污染。

## 4. 约定与约束

- **无集中式日志配置**：仓库中没有 `winston.config.ts`、`pino` 配置或自定义 `LoggerService`；日志输出由 NestJS 默认实现决定，未覆盖 `setLogger` 或自定义 transport。
- **无结构化字段**：当前所有 `logger.log` / `logger.error` 调用均为纯字符串模板，没有 JSON 结构化字段（如 `reqId`、`userId`、`spaceId`）。
- **无日志级别开关**：没有基于环境变量（如 `LOG_LEVEL`）控制日志粒度的代码；`main.ts` 中也没有 `app.setGlobalPrefix` 之外的日志级别设置。
- **前端无服务端日志**：`apps/web` 与 `apps/admin` 源码中未发现 `console.log` / `console.error` / `logger` 调用，前端错误仅通过 UI 组件（如 `components/ui/alert-dialog.tsx`、`page-error.tsx`）展示。
- **Seed 脚本例外**：`prisma/seed.ts` 使用裸 `console.log` / `console.error`，不属于运行时 API 日志体系。
- **安全约束**：`AllExceptionsFilter` 强制将未处理异常的堆栈仅写入日志，禁止回传给客户端；`seed.ts` 注释明确“密码仅以 argon2id 哈希入库，未打印”。