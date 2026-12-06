---
kind: logging_system
name: Mosaic 后端日志体系：NestJS Logger + 全局异常过滤器
category: logging_system
scope:
    - '**'
source_files:
    - apps/api/src/main.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/prisma/seed.ts
---

## 1. 使用的框架与工具

- NestJS 内置 `@nestjs/common` 的 `Logger` 类，是本项目唯一的结构化日志入口。
- 未引入第三方日志库（winston / pino / log4js / bunyan / morgan 均未使用）。
- 仅 `apps/api/prisma/seed.ts` 在数据初始化脚本中使用裸 `console.log` / `console.error`，属于一次性脚本，不纳入运行时日志体系。

## 2. 关键文件

| 文件 | 作用 |
| --- | --- |
| `apps/api/src/main.ts` | 应用启动入口，创建 `new Logger('Bootstrap')`，输出启动信息、trust-proxy 状态、全局限流配置 |
| `apps/api/src/common/filters/all-exceptions.filter.ts` | 全局异常过滤器，内部持有 `private readonly logger = new Logger(AllExceptionsFilter.name)`，记录未处理异常的堆栈 |
| `apps/api/prisma/seed.ts` | 种子脚本，使用 `console.log` / `console.error` 打印初始化结果与失败原因 |

## 3. 架构与约定

### 3.1 Logger 实例化方式
- 每个需要日志的类通过 `new Logger(ClassName)` 或 `new Logger('Bootstrap')` 创建实例，由 NestJS 自动注入上下文标签（context），便于区分来源。
- `main.ts` 中 `const logger = new Logger('Bootstrap')` 用于应用级引导日志；`all-exceptions.filter.ts` 中 `private readonly logger = new Logger(AllExceptionsFilter.name)` 用于异常分类。

### 3.2 日志级别策略
- 当前代码仅使用 `logger.log(...)` 和 `logger.error(message, stack)` 两个级别。
- 无 `warn` / `debug` 等其它级别的显式调用，也未对 `NODE_ENV` 做级别过滤（如生产关闭 debug）。因此所有 `log` 与 `error` 均会输出到标准输出。

### 3.3 结构化字段
- 未定义统一的 JSON 结构化日志格式（无 timestamp、level、service、traceId 等字段封装）。
- 错误日志采用 `logger.error(message, stack)` 形式，将 `Error.stack` 作为第二个参数传入，NestJS 默认会将堆栈作为元数据附加输出。
- 业务错误码通过 `@maple/shared` 的 `ErrorCode` 枚举映射到 HTTP 状态码，但错误码本身只出现在返回给客户端的 `ApiError` 响应体中，**不会**写入日志消息。

### 3.4 统一错误输出
- `AllExceptionsFilter` 是唯一集中记录服务端错误的地方：对未知异常（非 `HttpException` 且非已知 Prisma 错误码）调用 `this.logger.error(...)`，并附带 `request.method` 与 `request.url` 作为上下文。
- 该过滤器同时保证：**5xx 错误不会把堆栈返回给客户端**，堆栈仅写日志（见注释“堆栈只写日志，绝不返回给客户端”）。

### 3.5 前端与 admin 端
- `apps/web`（Next.js）与 `apps/admin`（Vue3）未发现任何日志框架或自定义 logger 模块，前端日志依赖浏览器控制台，不属于本仓库的日志系统范畴。

## 4. 观察到的约定与约束

- **约定**：后端日志统一通过 `@nestjs/common` 的 `Logger` 输出，避免直接 `console.log`（除 `prisma/seed.ts` 这类一次性脚本外）。
- **约定**：日志上下文通过构造函数字符串（类名或 `'Bootstrap'`）标识，便于按来源筛选。
- **约定**：异常堆栈仅写入服务器日志，不随 HTTP 响应返回客户端——由 `AllExceptionsFilter` 强制实现。
- **约束**：当前没有全局日志级别开关、没有结构化 JSON 序列化、没有 trace/correlation id 贯穿请求链路，也没有外部 sink（文件、远端收集器）配置。日志输出目标完全依赖容器/进程的标准输出（stdout/stderr）。
- **约束**：`NODE_ENV` 与 `TRUST_PROXY` 等环境变量影响行为，但未用于控制日志级别或输出目的地。

## 5. 总结

本项目采用最轻量的 NestJS 内置 `Logger` 方案：启动阶段用 `Bootstrap` 上下文输出运行信息，异常路径用 `AllExceptionsFilter` 统一捕获并记录堆栈，其余业务代码暂未接入日志。日志为纯文本 stdout 输出，无结构化字段、无级别过滤、无外部 sink，属于最小可用实现。