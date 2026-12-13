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
    - apps/api/src/modules/agents/runtime/agent-runner.ts
    - apps/api/src/modules/agents/runtime/audit.service.ts
    - apps/api/src/modules/agents/runtime/checkpointer.ts
    - apps/api/src/modules/agents/runtime/proposal-executor.ts
    - apps/api/src/modules/agents/graph/nodes/propose.ts
    - apps/api/src/modules/agents/graph/nodes/supervisor.ts
    - apps/api/src/modules/agents/graph/nodes/worker.ts
    - apps/api/src/modules/agents/tools/define-agent-tool.ts
---

## 1. 使用的框架与工具

后端 API（`apps/api`）使用 **NestJS 内置的 `@nestjs/common` 提供的 `Logger`**，未引入第三方日志库（仓库中无 winston/pino/log4js/bunyan 等依赖）。前端（`apps/web`、`apps/admin`）未实现专用日志模块，仅通过浏览器控制台输出。

## 2. 关键文件

- `apps/api/src/main.ts`：应用引导入口，创建全局 `Logger('Bootstrap')`，在启动后打印监听端口、trust proxy 状态、全局限流策略。
- `apps/api/src/common/filters/all-exceptions.filter.ts`：全局异常过滤器，使用 `new Logger(AllExceptionsFilter.name)` 记录未处理异常（含堆栈），并统一错误响应体。
- `apps/api/src/common/prisma/prisma.service.ts`：Prisma 连接生命周期钩子中通过 `this.logger.log('Prisma 已连接 PostgreSQL')` 输出连接信息。
- `apps/api/src/modules/agents/runtime/*.ts`：agent runner / audit / checkpointer / proposal-executor 等大量服务类以 `private readonly logger = new Logger(ClassName.name)` 形式注入实例。
- `apps/api/src/modules/agents/graph/nodes/{propose,supervisor,worker}.ts`：agent graph 节点以模块级 `const logger = new Logger('AgentPropose' | 'AgentSupervisor' | 'AgentWorker')` 方式声明。
- `apps/api/src/modules/agents/tools/define-agent-tool.ts`：工具注册层以 `const logger = new Logger('AgentTools')` 集中记录工具上下文校验失败、提案登记失败等事件。

## 3. 架构与约定

- **每个类/模块持有独立 Logger 实例**：绝大多数 service 采用 `private readonly logger = new Logger(ClassName.name)`，graph nodes 与 tool 定义则用字符串标签（如 `'AgentPropose'`、`'AgentTools'`）。这使每条日志前缀可区分来源模块。
- **日志级别按语义选择**：
  - `logger.log(...)` 用于启动/就绪/连接成功等正常流程信息（main.ts、prisma.service.ts、checkpointer.ts）。
  - `logger.warn(...)` 用于可恢复的降级/告警场景（run 标记为运行中但进程未飞、路由判断失败降级 direct、会话活跃时间更新失败、步骤落库失败、提案执行失败、checkpoint 连接池关闭失败、未注册工具产生提案等）。
  - `logger.error(...)` 用于不可恢复或需要排查的错误（缺少提案通道丢弃候选、run 终态写入失败、工具上下文校验失败、未处理异常、seed 失败）。
  - `logger.debug(...)` 用于调试性输出（run 中途取消、提案摘要生成失败、自定义事件写入失败）。
- **结构化字段以模板字符串拼接**：日志消息普遍采用 `` `${key}=${value}` `` 的形式附加上下文（如 `run=${runId}`、`conversation=${id}`、`tool=${definition.key}`、`statusCode`、`message`），而非 JSON 对象。因此日志是**人类可读的文本行**，非结构化 JSON。
- **异常堆栈只写服务端日志**：`all-exceptions.filter.ts` 对未知异常调用 `this.logger.error(message, stack)`，同时明确注释“堆栈只写日志，绝不返回给客户端”，保证敏感信息不泄露到 HTTP 响应。
- **无全局配置中心**：没有统一的 logger 初始化文件或 Winston/Pino 配置；日志行为完全由 NestJS 默认实现决定（控制台输出 + 模块名前缀）。

## 4. 约定与约束

- **所有业务日志必须通过 `@nestjs/common` 的 `Logger`**：代码中未发现 `console.log` 用于运行时日志（仅在 `prisma/seed.ts` 中使用 `console.log` / `console.error` 作为 CLI seed 脚本输出，不属于运行时日志）。
- **日志消息需包含可检索的关键键值**：约定以 `` key=value `` 形式嵌入 runId、toolKey、conversationId、statusCode 等标识，便于 grep 定位问题。
- **5xx 异常堆栈不出网**：`all-exceptions.filter.ts` 强制将 `stack` 仅写入 `logger.error`，HTTP 响应只返回 `{ statusCode, code, message, details? }` 结构（见文件内注释“堆栈只写日志，绝不返回给客户端”）。
- **限流与负载上限的提示文案统一**：`429` 改写为“请求过于频繁，请稍后再试”，`413` 改写为“请求体超过上限，请分批提交”，避免把原始错误抛给客户端。
- **生产环境未启用额外 sink**：当前仓库未配置文件落盘、远程收集或结构化输出格式，日志仅输出到标准输出（容器环境下由编排层接管）。