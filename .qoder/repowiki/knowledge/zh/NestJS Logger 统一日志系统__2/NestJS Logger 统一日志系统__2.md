---
kind: logging_system
name: NestJS Logger 统一日志系统
category: logging_system
scope:
    - '**'
source_files:
    - apps/api/src/main.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/prisma/prisma.service.ts
    - apps/api/src/modules/agents/runtime/agent-runner.ts
    - apps/api/src/modules/agents/runtime/audit.service.ts
    - apps/api/src/modules/agents/runtime/checkpointer.ts
    - apps/api/src/modules/agents/runtime/proposal-executor.ts
    - apps/api/src/modules/agents/graph/nodes/supervisor.ts
    - apps/api/src/modules/agents/graph/nodes/worker.ts
    - apps/api/src/modules/agents/graph/nodes/propose.ts
    - apps/api/src/modules/agents/tools/define-agent-tool.ts
    - apps/web/app/error.tsx
---

## 1. 使用的框架与工具

后端 API（`apps/api`）使用 **NestJS 内置的 `Logger`**（来自 `@nestjs/common`），未引入第三方日志库（`package.json` 中无 winston/pino/bunyan/log4js 等依赖）。前端（`apps/web`，Next.js）仅使用原生 `console.error`，未封装日志模块。

## 2. 关键文件

- `apps/api/src/main.ts`：应用启动入口，创建全局 `Logger('Bootstrap')`，输出服务监听端口、trust-proxy 状态、全局限流策略。
- `apps/api/src/common/filters/all-exceptions.filter.ts`：全局异常过滤器，对未处理异常调用 `this.logger.error(...)` 记录堆栈，同时把错误映射为统一的 `{ statusCode, code, message, details? }` 响应体。
- `apps/api/src/common/prisma/prisma.service.ts`：Prisma 连接就绪时通过 `logger.log('Prisma 已连接 PostgreSQL')` 输出。
- `apps/api/src/modules/agents/runtime/*.ts`（agent-runner / audit.service / checkpointer / proposal-executor）以及 `modules/agents/graph/nodes/*.ts`、`tools/define-agent-tool.ts`：大量使用 `new Logger(ClassName.name)` 或 `new Logger('AgentXxx')` 作为上下文标识。
- `apps/web/app/error.tsx`：唯一的前端日志点，`console.error("[maple] 页面渲染失败", error)`。

## 3. 架构与约定

### 3.1 实例化模式
每个需要日志的类/模块通过 `private readonly logger = new Logger(ClassName.name)` 或 `const logger = new Logger('AgentSupervisor')` 创建独立实例。NestJS 的 `Logger` 会自动在每行日志前附加 `[ClassName]` 前缀，便于按模块过滤。

### 3.2 日志级别的使用约定
代码中实际调用的方法包括：
- `.log()`：启动信息、连接就绪等常规信息（`main.ts`、`prisma.service.ts`、`checkpointer.ts`）。
- `.warn()`：可恢复的异常分支，如“标记为运行中但本进程没有在飞”“路由判断失败降级 direct”“会话活跃时间更新失败”“提案执行失败”“checkpoint 连接池关闭失败”。
- `.error()`：不可恢复的错误，如“缺少提案通道”“工具上下文校验失败”“run 终态写入失败”，并在 `all-exceptions.filter.ts` 中对未知异常记录完整 stack。
- `.debug()`：调试级输出，如“中途取消”“自定义事件写入失败”。

### 3.3 结构化字段约定
日志消息采用**模板字符串 + 关键键值内联**的方式，而非 JSON 对象参数。常见字段包括：
- `run=${runId}`、`conversation=${id}`、`tool=${toolKey}`、`user=${ctx.userId}`、`status=${input.status}`、`kind=${input.kind}`、`pending.length`、`poolMax`。
这些键值以 `key=value` 形式嵌入消息正文，便于 grep 检索。

### 3.4 错误输出到日志 vs 返回客户端
`AllExceptionsFilter` 明确区分两类输出：
- 已知业务异常 → 转换为标准 JSON 响应体返回给客户端，**不写日志**。
- 未知异常（非 `HttpException` 且非 Prisma P2002/P2003/P2025）→ 调用 `this.logger.error(...)` 记录 `method + url + stack`，**绝不把堆栈返回给客户端**（见注释“堆栈只写日志，绝不返回给客户端”）。

### 3.5 前端日志
前端未使用任何日志框架，仅在 `apps/web/app/error.tsx` 中用 `console.error("[maple] 页面渲染失败", error)` 输出一次，其余地方未见 `console.log/warn/info` 调用。

## 4. 约定与约束

- **后端统一使用 NestJS `Logger`**：所有服务端日志均通过 `@nestjs/common` 的 `Logger` 产生，未混用 `console.*`。
- **日志上下文必须显式声明**：每个日志点通过构造函数传入类名或字符串标识（如 `'Bootstrap'`、`'AgentSupervisor'`、`'AgentWorker'`、`'AgentTools'`），以便输出带 `[Class]` 前缀。
- **敏感信息不入日志**：日志消息中只包含 runId、toolKey、userId 等业务标识，不包含密码、token、secret 等敏感字段；敏感配置通过环境变量注入，不在日志中打印。
- **错误分级**：可恢复的中间状态用 `warn`，不可恢复的错误用 `error`，诊断性输出用 `debug`，常规信息用 `log`。
- **未捕获异常集中处理**：所有未处理的运行时异常最终由 `AllExceptionsFilter` 兜底，只有该路径才会写入日志并附带堆栈，避免分散的 try/catch 重复记录。
- **前端无结构化日志**：前端仅使用原生 `console.error`，没有统一的日志级别、格式化或远端上报机制。
- **无外部 sink**：当前实现将日志直接输出到 stdout/stderr（NestJS 默认行为），未配置文件落盘、远程收集或日志级别开关（无 `LOG_LEVEL` 等环境变量），生产环境需依赖容器/宿主 stdout 采集。

## 5. 依赖清单

`apps/api/package.json` 中仅依赖 `@nestjs/common` 提供 `Logger`，无额外日志库；`apps/web/package.json` 无日志相关依赖。