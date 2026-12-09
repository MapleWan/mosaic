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
    - apps/api/src/modules/share/share.service.ts
    - apps/api/src/modules/import/import.service.ts
    - apps/api/src/modules/invitations/invitations.service.ts
    - apps/api/src/modules/images/images.service.ts
    - deploy/nginx/admin.mwan.com.cn.conf
---

## 1. 使用的框架与工具

后端 API（`apps/api`）使用 NestJS 内置的 `@nestjs/common` 提供的 `Logger` 类进行日志输出，未引入第三方日志库（如 winston、pino、bunyan）。前端（`apps/web`、`apps/admin`）未使用专用日志框架，仅在 `prisma/seed.ts` 中使用了裸 `console.log` / `console.error`。

## 2. 关键文件

- `apps/api/src/main.ts`：应用启动入口，通过 `new Logger('Bootstrap')` 输出启动信息（端口、trust proxy、限流策略）。
- `apps/api/src/common/filters/all-exceptions.filter.ts`：全局异常过滤器，使用 `new Logger(AllExceptionsFilter.name)` 记录未处理异常（含堆栈），并将错误映射为统一 `{ statusCode, code, message, details? }` 响应体。
- `apps/api/src/common/prisma/prisma.service.ts`：Prisma 连接服务，`onModuleInit` 时 `logger.log('Prisma 已连接 PostgreSQL')`。
- `apps/api/src/modules/images/s3.service.ts`：对象存储初始化日志（bucket 就绪、配置缺失）。
- `apps/api/src/modules/search/search-index.service.ts`：搜索索引构建过程中的 warn/error 日志。
- `apps/api/src/modules/share/share.service.ts`：分享 token 冲突重试的 warn 日志。
- `deploy/nginx/admin.mwan.com.cn.conf`：Nginx 层 access_log / error_log 路径配置。

## 3. 架构与约定

- **每个 Service/Filter 持有独立 logger 实例**：普遍采用 `private readonly logger = new Logger(SomeClass.name)` 形式，以类名作为 context，便于在输出中区分来源模块。
- **日志级别使用**：
  - `logger.log`：启动阶段、数据库/对象存储就绪、邀请注册成功等“正常流程”信息。
  - `logger.warn`：导入失败、搜索耗时超过 300ms 目标、分享链接并发冲突重试、分享 token 冲突重新生成等可恢复或性能告警场景。
  - `logger.error`：S3 配置不完整、Prisma 查询异常、未处理异常等错误场景。
- **结构化字段**：日志内容以模板字符串拼接业务上下文（如 `q=${q.slice(0, 50)}`、`bucket=${this.bucket}`、`attempt=${attempt}`），但并非 JSON 结构化日志；没有统一的 traceId/correlationId 注入。
- **异常只写日志不泄露**：`all-exceptions.filter.ts` 对未知异常调用 `this.logger.error(..., stack)`，同时注释明确“堆栈只写日志，绝不返回给客户端”，对外仅返回标准化 `ApiError`。
- **无全局日志配置**：未在 `main.ts` 中调用 `app.useLogger()` 或自定义 `ConsoleLogger`，因此所有日志走 NestJS 默认的 ConsoleLogger（输出到 stderr/stdout），未做分级过滤或格式化。
- **环境变量**：仓库根 `.env.develop` / `.env.example` 中未发现 LOG_LEVEL 等日志相关变量，日志行为由运行时默认决定。

## 4. 约定与约束

- **约定**：新增 Service 如需日志，应遵循 `private readonly logger = new Logger(ClassName.name)` + `logger.log/warn/error` 的模式，并在消息中附带关键业务上下文字段（如用户名、bucket、耗时、请求参数片段）。
- **约束**：`all-exceptions.filter.ts` 强制要求所有未捕获异常必须经过该过滤器，且堆栈信息不得序列化进 HTTP 响应体（见第 54 行注释“堆栈只写日志，绝不返回给客户端”）。
- **约束**：NestJS 的 `Logger` 未启用自定义 logger，因此无法按级别过滤输出；生产环境需依赖容器 stdout/stderr 收集而非应用内配置。
- **约束**：Nginx 层的 access/error log 路径在 `deploy/nginx/admin.mwan.com.cn.conf` 中固定为 `/var/log/nginx/admin.mwan.com.cn.access.log` 与 `.error.log`，部署时需保证目录存在。