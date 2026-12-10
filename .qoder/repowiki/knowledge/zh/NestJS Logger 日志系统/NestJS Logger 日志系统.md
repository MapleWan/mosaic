---
kind: logging_system
name: NestJS Logger 日志系统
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
    - apps/api/prisma/seed.ts
---

## 1. 使用的框架与工具

后端 API（`apps/api`，NestJS）使用 NestJS 内置的 `Logger`（来自 `@nestjs/common`），未引入第三方日志库（winston、pino、log4js、bunyan、morgan 等均未出现在依赖中）。前端 Next.js（`apps/web`）与管理后台 Vue（`apps/admin`）未实现服务端日志输出。

## 2. 核心文件

- `apps/api/src/main.ts`：应用引导入口，创建全局 `Logger('Bootstrap')` 实例，在启动成功后打印监听端口、`trust proxy` 状态、全局限流策略。
- `apps/api/src/common/filters/all-exceptions.filter.ts`：全局异常过滤器 `AllExceptionsFilter`，内部持有 `private readonly logger = new Logger(AllExceptionsFilter.name)`，仅对未处理异常调用 `logger.error(...)` 并附带堆栈。
- `apps/api/src/common/prisma/prisma.service.ts`：`PrismaService` 持有 `new Logger(PrismaService.name)`，在 `onModuleInit` 连接成功后 `logger.log('Prisma 已连接 PostgreSQL')`。
- `apps/api/src/modules/images/s3.service.ts`：`S3Service` 持有 `new Logger(S3Service.name)`，记录配置缺失、对象存储就绪/初始化失败、bucket 创建成功等信息。
- `apps/api/src/modules/images/images.service.ts`、`apps/api/src/modules/import/import.service.ts`、`apps/api/src/modules/invitations/invitations.service.ts` 等模块服务同样以 `new Logger(XxxService.name)` 形式注入 logger。
- `apps/api/prisma/seed.ts`：数据填充脚本使用原生 `console.log` / `console.error`（非结构化日志）。

## 3. 架构与约定

**每个类一个 Logger 实例**：所有业务类通过 `private readonly logger = new Logger(<ClassName>.name)` 声明实例，而非共享单例。NestJS 的 `Logger` 构造函数第一个参数作为 `context` 字段写入每条日志，因此日志上下文天然为类名（如 `Bootstrap`、`AllExceptionsFilter`、`PrismaService`、`S3Service`、`ImagesService`、`ImportService` 等）。

**日志级别使用模式**：
- `logger.log(...)`：用于启动/就绪信息（API 启动、Prisma 连接、S3 bucket 就绪/创建）。
- `logger.warn(...)`：用于可恢复的警告（如导入失败、图片上传降级）。
- `logger.error(...)`：用于不可恢复的错误（未处理异常、S3 配置缺失、对象存储初始化失败），且错误消息后追加 `error.stack` 或 `String(error)` 作为第二参数。

**无自定义 Logger 配置**：代码中未发现 `setLogger`、`useLogger`、`NestFactory.create({ logger: ... })` 等覆盖默认 logger 的调用，也未定义 `LOG_LEVEL` / `logLevel` 环境变量。日志输出由 NestJS 默认控制台实现负责，未接入文件 sink、远程收集或结构化 JSON 序列化。

**统一错误体与日志分离**：`all-exceptions.filter.ts` 将 HTTP 状态码映射到业务 `ErrorCode`，返回给客户端的是 `{ statusCode, code, message, details? }`；而异常堆栈只写入日志，注释明确“堆栈只写日志，绝不返回给客户端”。这是日志与响应体的职责边界约定。

**进程内 console 仅用于 seed**：`prisma/seed.ts` 使用 `console.log` / `console.error` 输出人类可读的填充结果，属于一次性脚本，不属于运行时日志通道。

## 4. 约定与约束

- **约定**：新增服务类时，通过 `import { Logger } from '@nestjs/common'` 并以 `private readonly logger = new Logger(YourService.name)` 方式声明 logger 实例，日志 context 自动继承类名。
- **约定**：启动/就绪信息用 `logger.log`，可恢复问题用 `logger.warn`，不可恢复错误用 `logger.error` 并附加堆栈字符串。
- **约束**：异常堆栈不得随 HTTP 响应返回客户端，只能写入日志（由 `AllExceptionsFilter` 强制实现）。
- **约束**：未启用任何自定义 logger 配置，日志格式与输出目标完全依赖 NestJS 默认控制台实现，无法按 level 过滤或路由到文件/远端。
- **约束**：日志内容以中文为主（如 `Mosaic API 已启动`、`Prisma 已连接 PostgreSQL`、`对象存储就绪`），未采用结构化 JSON 字段（除 context 外无额外结构化字段）。

## 5. 适用范围

该日志系统仅存在于 `apps/api`（NestJS 后端）；`apps/web`（Next.js）与 `apps/admin`（Vue）未实现服务端日志输出。