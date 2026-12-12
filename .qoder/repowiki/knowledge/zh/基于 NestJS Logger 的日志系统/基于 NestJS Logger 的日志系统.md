---
kind: logging_system
name: 基于 NestJS Logger 的日志系统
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
    - apps/api/src/modules/invitations/invitations.service.ts
    - apps/api/src/modules/search/search-index.service.ts
---

## 1. 使用的框架与工具

后端 API（`apps/api`）使用 **NestJS 内置 `Logger`**（来自 `@nestjs/common`），未引入第三方日志库（如 winston、pino、bunyan、log4js）。前端应用（`apps/web`、`apps/admin`）未发现集中式日志代码，仅依赖浏览器控制台。

## 2. 关键文件

- `apps/api/src/main.ts`：引导阶段创建 `new Logger('Bootstrap')`，输出启动端口、trust-proxy 状态、全局限流策略等。是全局唯一在 bootstrap 流程中直接实例化 logger 的位置。
- `apps/api/src/common/filters/all-exceptions.filter.ts`：全局异常过滤器，`private readonly logger = new Logger(AllExceptionsFilter.name)`，仅在捕获到未知异常时调用 `this.logger.error(...)`，把堆栈写入日志但不返回给客户端。
- `apps/api/src/common/prisma/prisma.service.ts`：`new Logger(PrismaService.name)`，在 `onModuleInit` 连接成功后记录 `'Prisma 已连接 PostgreSQL'`。
- 各 Service/Controller 中按类名实例化 logger，例如 `images.service.ts`、`s3.service.ts`、`import.service.ts`、`invitations.service.ts`、`search-index.service.ts` 等，统一使用 `new Logger(<ClassName>.name)`。

## 3. 架构与约定

- **每个类持有独立 logger 实例**：通过 `private readonly logger = new Logger(SomeClass.name)` 声明，NestJS 会将类名作为 logger 的 context 前缀，便于区分来源。
- **日志级别使用**：
  - `logger.log(...)`：用于正常业务流程信息（启动提示、数据库连接成功、bucket 就绪、邀请注册成功等）。
  - `logger.warn(...)`：用于可恢复或降级场景（导入失败、搜索索引重建警告）。
  - `logger.error(...)`：用于不可恢复错误（S3 配置缺失、对象存储初始化失败、搜索索引构建失败、未处理异常）。
- **结构化字段**：当前实现以**拼接字符串**为主（如 `` `对象存储就绪：bucket=${this.bucket}` ``、`` `导入失败：${item.fileName}：${reason}` ``），没有统一的 JSON 结构化日志格式；`error()` 的第二参数传入 `stack` 字符串，由 NestJS Logger 作为附加信息输出。
- **异常与日志分离**：`AllExceptionsFilter` 明确注释“堆栈只写日志，绝不返回给客户端”，业务错误通过 `ApiError` 响应体（`statusCode` / `code` / `message` / `details?`）返回，不依赖日志暴露敏感信息。
- **无全局 log level 配置**：未在 `main.ts` 中调用 `Logger.setGlobalPrefix`、`Logger.setLogLevel` 等设置，因此使用 NestJS 默认行为（所有级别均输出到 stdout）。
- **无外部 sink**：日志直接输出到进程标准输出，由运行环境（Docker / PM2 / systemd）负责收集，应用层不做文件/远程投递。

## 4. 约定与约束

- **约定**：新增服务/模块应通过 `new Logger(ClassName.name)` 获取 logger，并按 `log` / `warn` / `error` 语义选择级别，避免直接使用 `console.*`（grep 结果未发现 `console.log/error` 在 `apps/api/src` 中的使用）。
- **约束**：`AllExceptionsFilter` 强制要求——任何未处理的异常必须被该过滤器拦截，其堆栈仅写入日志，不得泄露给 HTTP 客户端（见文件内注释说明）。
- **约束**：业务错误码通过 `ErrorCode` 枚举映射到 HTTP 状态码（`STATUS_TO_CODE`），5xx 且未显式指定 code 时才覆写为 `INTERNAL_ERROR`，保留服务端给出的可操作提示（见 `all-exceptions.filter.ts` 第 95–99 行逻辑）。
- **约束**：Prisma 连接串缺失时在构造函数抛出错误，使启动即失败而非延迟到首个请求报错（`prisma.service.ts` 第 16–20 行）。
- **约束**：日志不包含用户凭据或敏感数据（S3 配置缺失仅打印固定文案，不输出 key/secret 值）。