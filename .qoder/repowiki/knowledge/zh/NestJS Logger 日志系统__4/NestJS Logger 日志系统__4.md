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
    - apps/api/src/modules/search/search-index.service.ts
    - apps/api/src/modules/search/search.service.ts
    - apps/api/src/modules/import/import.service.ts
    - apps/api/src/modules/share/share.service.ts
    - apps/api/package.json
---

## 1. 使用的框架与工具

后端 API（`apps/api`）基于 NestJS，日志完全依赖 `@nestjs/common` 内置的 `Logger` 类，未引入任何第三方日志库（`package.json` 中无 `winston`、`pino`、`morgan`、`log4js` 等依赖）。前端（`apps/web`、`apps/admin`）未使用专用日志框架，仅通过浏览器控制台输出。

## 2. 关键文件

- `apps/api/src/main.ts`：应用入口，创建全局 `Logger('Bootstrap')` 实例，在启动后打印端口、trust proxy 配置、限流策略等信息。
- `apps/api/src/common/filters/all-exceptions.filter.ts`：全局异常过滤器，内部以 `new Logger(AllExceptionsFilter.name)` 记录未处理异常的堆栈；同时把 Prisma 错误码映射为业务 code 并统一返回给客户端。
- `apps/api/src/common/prisma/prisma.service.ts`：Prisma 模块初始化时通过 `this.logger.log('Prisma 已连接 PostgreSQL')` 输出连接状态。
- `apps/api/src/modules/images/s3.service.ts`：对象存储初始化/桶创建时通过 `logger.log` / `logger.error` 输出 bucket 名称、S3 配置缺失等。
- `apps/api/src/modules/search/search-index.service.ts`、`search.service.ts`：索引构建失败、搜索耗时超阈值（>300ms）时分别用 `logger.error` / `logger.warn` 记录。
- `apps/api/src/modules/import/import.service.ts`、`share/share.service.ts`：导入失败、分享链接并发冲突重试时用 `logger.warn`。
- `apps/api/prisma/seed.ts`、`tmp-create-demo.ts`：种子脚本使用原生 `console.log` / `console.error`。

## 3. 架构与约定

- **Logger 实例化方式**：每个需要日志的类通过构造函数注入或类内 `private readonly logger = new Logger(ClassName.name)` 的方式获取一个带 class name 前缀的 Logger 实例。`main.ts` 中则直接 `new Logger('Bootstrap')` 作为引导阶段日志源。
- **日志级别**：代码中实际使用了三个级别——
  - `logger.log(...)`：常规运行信息（服务启动、Prisma 连接、bucket 就绪、邀请注册成功等）。
  - `logger.warn(...)`：可恢复的异常情况（导入失败、搜索超时、分享链接 P2002 冲突重试）。
  - `logger.error(...)`：不可恢复的错误（S3 配置缺失、索引构建失败、未知异常堆栈）。
- **结构化字段**：日志消息采用「中文描述 + 关键变量拼接」的字符串形式，例如 `bucket=${this.bucket}`、`q=${q.slice(0, 50)}`、`第 ${attempt} 次重试`，没有统一的 JSON 结构化日志格式。
- **异常日志与响应分离**：`AllExceptionsFilter` 对 `statusCode >= 500` 的异常只将堆栈写入 `logger.error`，而对外返回的 HTTP 响应体被清理为 `{ statusCode, code, message, details? }`，确保堆栈不泄露给客户端（见注释“堆栈只写日志，绝不返回给客户端”）。
- **无全局日志配置**：`main.ts` 中未调用 `app.useLogger()` 或 `setGlobalInterceptors` 之类的日志拦截器，也未设置日志级别过滤；因此所有 `logger.*` 调用默认输出到标准输出（stdout），由运行环境（Docker / 进程管理器）负责收集。
- **前端日志**：Next.js 主站与管理后台未接入服务端日志采集，仅在开发调试时使用控制台输出。

## 4. 约定与约束

- 后端日志统一通过 `@nestjs/common` 的 `Logger` 输出，不使用 `console` 系列（除 `prisma/seed.ts` 等一次性脚本外）。
- 日志消息以人类可读的中文为主，关键上下文以 `${...}` 插值拼接到消息末尾。
- 异常路径必须经过 `AllExceptionsFilter`，其 `catch` 方法中对非 `HttpException` 的分支统一调用 `this.logger.error(message, stack)`，保证堆栈只落盘不出网。
- 未启用请求级访问日志（如 morgan/pino-http），HTTP 请求详情不会自动记录，需业务代码自行 `logger.log` 补充。
- 日志级别选择遵循语义约定：`log` 用于正常流程节点，`warn` 用于可恢复异常，`error` 用于不可恢复错误或堆栈输出。