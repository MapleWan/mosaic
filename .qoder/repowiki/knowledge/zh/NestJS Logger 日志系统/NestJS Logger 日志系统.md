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
    - apps/api/src/modules/agents/runtime/checkpointer.ts
    - apps/api/src/modules/agents/runtime/audit.service.ts
    - apps/api/src/modules/agents/runtime/proposal-executor.ts
    - apps/api/src/modules/agents/graph/nodes/supervisor.ts
    - apps/api/src/modules/agents/graph/nodes/propose.ts
    - apps/api/src/modules/agents/graph/nodes/worker.ts
    - apps/api/src/modules/agents/agents.service.ts
---

## 1. 使用的框架与工具

Mosaic 后端（`apps/api`）使用 **NestJS 内置的 `Logger`**（来自 `@nestjs/common`）作为唯一日志输出通道，未引入 Winston、Pino、Bunyan、log4js、Sentry、Datadog 等第三方日志库。前端（`apps/web`、`apps/admin`）未发现集中式日志代码。

## 2. 关键文件

- `apps/api/src/main.ts`：应用启动入口，通过 `new Logger('Bootstrap')` 输出启动信息（端口、trust proxy、限流配置）。
- `apps/api/src/common/filters/all-exceptions.filter.ts`：全局异常过滤器，内部持有 `private readonly logger = new Logger(AllExceptionsFilter.name)`，仅对未处理异常调用 `logger.error(...)`，并把堆栈写入日志而不返回给客户端。
- `apps/api/src/common/prisma/prisma.service.ts`：Prisma 连接生命周期日志，`onModuleInit` 中 `this.logger.log('Prisma 已连接 PostgreSQL')`。
- `apps/api/src/modules/agents/runtime/checkpointer.ts`：`AgentCheckpointerService` 使用 `Logger(AgentCheckpointerService.name)` 记录 checkpoint 池就绪/关闭失败。
- `apps/api/src/modules/agents/runtime/audit.service.ts`：`AuditService` 使用 `Logger(AuditService.name)` 记录步骤落库失败、run 终态写入失败。
- `apps/api/src/modules/agents/runtime/proposal-executor.ts`：`ProposalExecutor` 使用 `Logger(ProposalExecutor.name)` 记录未注册工具提案。
- `apps/api/src/modules/agents/graph/nodes/supervisor.ts`、`propose.ts`、`worker.ts`：分别以 `Logger('AgentSupervisor')`、`Logger('AgentPropose')`、`Logger('AgentWorker')` 记录路由降级、缺失提案通道、中途取消等事件。
- `apps/api/src/modules/agents/agents.service.ts`：`AgentsService` 使用 `Logger(AgentsService.name)` 记录 run 状态不一致告警。

## 3. 架构与约定

### 3.1 实例化方式
每个需要日志的类/模块在构造时或模块级创建 `Logger` 实例，并传入**类名或语义标识字符串**作为 context（如 `AllExceptionsFilter.name`、`PrismaService.name`、`'AgentSupervisor'`），使每条日志前缀可区分来源。

### 3.2 日志级别使用
- `logger.log(...)`：用于正常业务/启动信息（启动成功、Prisma 连接、checkpoint 池就绪）。
- `logger.warn(...)`：用于可恢复的异常分支（run 标记为运行中但本进程无对应任务、checkpoint 连接池关闭失败、未注册工具产生提案、智能体预算/限流相关提示）。
- `logger.error(...)`：用于不可恢复的错误（未处理异常、run 终态写入失败、缺少提案通道）。
- `logger.debug(...)`：仅在 `worker.ts` 中用于“中途取消”的可预期流程分支。

### 3.3 结构化字段约定
日志消息采用**模板字符串 + 键值片段**的方式附加上下文，例如：
- `run=${deps.ctx.runId} ...`
- `kind=${input.kind}`
- `status=${input.status}`
- `toolKey=${input.toolKey}`
- `message: ${describe(error)}`
这些字段被直接拼进字符串，而非 JSON 对象；因此当前日志是**人类可读文本**，不是结构化 JSON 日志。

### 3.4 错误日志与响应分离
`AllExceptionsFilter` 遵循一条明确规则：**未知异常的堆栈只写日志，绝不返回给客户端**。它把 HTTP 状态码映射到 `@maple/shared` 中的 `ErrorCode`，统一返回 `{ statusCode, code, message, details? }` 结构；只有兜底 5xx 且没有显式业务 code 时才覆写文案为「服务器内部错误」。

### 3.5 无全局日志配置
`main.ts` 中未调用 `app.useLogger()`、`app.setLogLevel()` 或任何 `ConfigService` 读取 `LOG_LEVEL` / `NODE_ENV` 来切换日志级别，因此 NestJS 默认行为生效（开发环境输出全部级别，生产环境默认 `error`/`warn`）。仓库中也没有 `LOG_LEVEL` 环境变量定义。

## 4. 观察到的约束

- **日志来源必须通过 `Logger(context)` 实例化**，禁止直接使用 `console.log` / `console.error` 输出业务日志（所有业务日志均走 `Logger`）。
- **context 必须为类名或语义字符串**，便于按来源过滤日志。
- **异常堆栈不得泄露给客户端**：`AllExceptionsFilter` 是唯一允许输出完整 stack 的位置，且仅针对未处理异常。
- **日志内容不输出敏感数据**：日志中出现的请求信息仅为 `method` 和 `url`，不包含 body、cookie、token 等。
- **日志级别选择遵循 log/warn/error 语义**：可预期分支用 warn，不可恢复错误用 error，正常流程用 log，调试信息用 debug。
- **无结构化序列化**：日志字段以字符串拼接形式出现，未使用 JSON 结构化输出，也未接入外部日志采集器。
- **前端未实现服务端日志收集**：`apps/web` 与 `apps/admin` 未发现日志 SDK 或上报逻辑。