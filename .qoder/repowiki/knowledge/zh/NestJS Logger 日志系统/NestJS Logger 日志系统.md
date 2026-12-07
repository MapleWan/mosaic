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
    - apps/api/package.json
---

## 1. 使用的框架与工具

后端 API（`apps/api`）使用 **NestJS 内置的 `@nestjs/common` 提供的 `Logger`** 作为唯一日志输出手段，未引入 Winston、Pino、Bunyan、log4js、Morgan 等第三方日志库。`package.json` 的 dependencies 中仅包含 `@nestjs/common`、`@nestjs/core`、`@nestjs/config`、`@nestjs/platform-express`、`@nestjs/throttler`，无日志相关依赖。

前端（`apps/web` Next.js、`apps/admin` Vue3）未发现任何日志代码；grep 搜索 `console.log/error/warn/info/debug` 在 `apps/api/src/**/*.ts` 和 `apps/admin/src/**/*.ts` 均返回 0 匹配，说明业务层不直接调用 `console.*`。

## 2. 关键文件

- `apps/api/src/main.ts`：应用启动入口，通过 `new Logger('Bootstrap')` 输出启动信息（端口、trust proxy、限流策略）。
- `apps/api/src/common/filters/all-exceptions.filter.ts`：全局异常过滤器，使用 `new Logger(AllExceptionsFilter.name)` 记录未处理异常及其堆栈。
- `apps/api/src/common/prisma/prisma.service.ts`：Prisma 连接服务，使用 `new Logger(PrismaService.name)` 打印连接成功日志。
- `apps/api/src/modules/images/s3.service.ts`：对象存储初始化，使用 `new Logger(S3Service.name)` 记录 S3 配置缺失、bucket 创建等事件。
- `apps/api/src/modules/images/images.service.ts`：图片上传/删除流程，使用 `new Logger(ImagesService.name)` 记录 warn/error。
- `apps/api/src/modules/import/import.service.ts`：导入流程，使用 `new Logger(ImportService.name)` 记录失败项。

## 3. 架构与约定

### 3.1 实例化方式
每个需要日志的类通过 `private readonly logger = new Logger(<ClassName>.name)` 创建独立实例，class name 作为 context 前缀（如 `Bootstrap`、`AllExceptionsFilter`、`PrismaService`、`S3Service`、`ImagesService`、`ImportService`），便于区分来源。

### 3.2 日志级别
仅使用 NestJS Logger 的 `log()` / `warn()` / `error()` 三个方法：
- `log()`：启动信息、连接就绪、bucket 创建等常规事件。
- `warn()`：可恢复的警告（如导入失败项、S3 配置不完整但降级运行）。
- `error()`：不可恢复的错误（未处理异常、S3 初始化失败）。
未见 `debug()` 或自定义 level 的使用。

### 3.3 结构化字段
日志消息以**人类可读字符串**为主，未使用结构化 JSON 字段。部分日志内嵌键值对形式的文本片段（如 `bucket=${this.bucket}`、`请求体超过上限`），但并非结构化数据格式。

### 3.4 错误日志与响应分离
`all-exceptions.filter.ts` 将异常堆栈写入日志（`this.logger.error(..., stack)`），而 HTTP 响应只返回脱敏后的 `{ statusCode, code, message, details? }` 结构，注释明确“堆栈只写日志，绝不返回给客户端”。这是日志与响应输出的关键边界。

### 3.5 无全局配置
`main.ts` 中未调用 `Logger.setGlobalInstance()` 或 `setGlobalLogLevels()`，也未配置自定义 transport、格式化器或输出目标。因此所有日志默认输出到标准 stderr/stdout，由容器运行时（Docker）收集。

## 4. 约定与约束

- **不使用 `console.*`**：业务代码统一通过 `Logger` 实例输出，grep 结果确认 `apps/api/src` 下无 `console.log/error/warn/info/debug` 调用。
- **context 使用 class name**：所有 `new Logger(...)` 传入 `XxxService.name` / `XxxController.name` / `'Bootstrap'`，形成稳定的上下文标识。
- **异常堆栈不落响应**：`all-exceptions.filter.ts` 第 115-119 行将 `exception.stack` 传给 `logger.error`，响应体仅含 `statusCode/code/message/details`。
- **无 log level 开关**：未启用 `NODE_ENV` 或环境变量控制日志级别，生产与开发行为一致。
- **无外部 sink**：未集成文件、ELK、Sentry、CloudWatch 等 sink，日志仅输出到进程 stdout/stderr。
- **前端无服务端日志**：`apps/web` 与 `apps/admin` 未发现日志代码，日志关注点集中在 NestJS API 侧。

综上，该仓库的日志系统是 NestJS 内置 `Logger` 的轻量用法：按类实例化、用 class name 做 context、仅 log/warn/error 三级、纯文本消息、无结构化字段、无全局配置、无外部 sink，异常堆栈与 HTTP 响应严格分离。