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
    - apps/api/src/modules/search/search-index.service.ts
    - apps/api/src/modules/share/share.service.ts
    - apps/api/src/common/throttle/throttle-guard.integration.spec.ts
---

## 1. 使用的框架与工具

- 后端（`apps/api`）使用 **NestJS 内置的 `@nestjs/common` 提供的 `Logger`**，未引入第三方日志库（如 winston、pino、log4js、bunyan）。在 `package.json` 的依赖中不存在任何日志相关包。
- 前端（`apps/web` Next.js、`apps/admin` Vue3）未发现专门的日志模块；代码中未见集中式 logger 初始化或结构化日志输出。

## 2. 关键文件

- `apps/api/src/main.ts`：应用启动入口，通过 `new Logger('Bootstrap')` 输出启动信息（端口、trust proxy 状态、全局限流配置）。
- `apps/api/src/common/filters/all-exceptions.filter.ts`：全局异常过滤器，内部持有 `private readonly logger = new Logger(AllExceptionsFilter.name)`，用于记录未处理异常的堆栈。
- `apps/api/src/common/prisma/prisma.service.ts`：Prisma 连接后通过 `this.logger.log('Prisma 已连接 PostgreSQL')` 输出连接就绪信息。
- `apps/api/src/modules/images/s3.service.ts`：对象存储初始化/创建 bucket 时输出 `logger.log` / `logger.error`。
- `apps/api/src/modules/import/import.service.ts`、`modules/invitations/invitations.service.ts`、`modules/search/search-index.service.ts`、`modules/share/share.service.ts`、`modules/images/images.service.ts`：各业务 service 内均按类名实例化 `Logger` 并调用 `log/warn/error`。

## 3. 架构与约定

### 3.1 每个类持有一个 Logger 实例

所有日志点都遵循同一模式：在类的私有字段上声明

```ts
private readonly logger = new Logger(SomeClass.name);
```

然后在该类的方法中调用 `this.logger.log(...)` / `this.logger.warn(...)` / `this.logger.error(...)`。这样每条日志的 context 前缀自动带上类名（如 `ImagesService`、`S3Service`、`AllExceptionsFilter`），便于按来源过滤。

### 3.2 日志级别的使用约定

| 级别 | 用途 | 示例位置 |
| --- | --- | --- |
| `logger.log` | 正常业务流程事件：服务启动、数据库/对象存储就绪、邀请注册成功、bucket 创建完成等 | `main.ts`、`prisma.service.ts`、`s3.service.ts`、`invitations.service.ts` |
| `logger.warn` | 可恢复/降级场景：导入失败、搜索耗时超阈值、分享 token 冲突重试、并发冲突重试 | `import.service.ts`、`search.service.ts`、`share.service.ts` |
| `logger.error` | 不可恢复错误：S3 配置缺失、未处理异常（含 stack）、索引构建失败 | `s3.service.ts`、`all-exceptions.filter.ts`、`search-index.service.ts` |

### 3.3 日志内容结构

日志为**纯字符串模板**，无 JSON 结构化字段。消息体通常以中文描述 + 关键变量拼接，例如：

- `Mosaic API 已启动：http://localhost:${port}/api`
- `对象存储就绪：bucket=${this.bucket}`
- `未处理异常 ${request?.method ?? '?'} ${request?.url ?? '?'}`
- `搜索耗时 ${tookMs}ms 超过 300ms 目标：q=${q.slice(0, 50)}`

`error` 调用有时把 `stack` 作为第二个参数传入（`this.logger.error(msg, stack)`），由 NestJS Logger 渲染为堆栈输出。

### 3.4 测试中对 Logger 的抑制

集成测试通过 `createNestApplication({ logger: false })` 关闭默认 logger，避免测试输出污染断言（见 `throttle-guard.integration.spec.ts` 第 83 行）。

### 3.5 前端侧

`apps/web` 与 `apps/admin` 未发现统一的 logger 封装；前端 UI 层未体现结构化日志输出逻辑。

## 4. 约定与约束

- **仅使用 NestJS 内置 `Logger`**：仓库未引入任何第三方日志库，所有日志输出均来自 `@nestjs/common` 的 `Logger`。
- **每个类一个 Logger 实例**：日志上下文通过类名注入，而非全局单例或函数参数传递。
- **日志内容为人类可读字符串**：未使用结构化 JSON 字段（如 timestamp、level、traceId 等），也未实现自定义 formatter 或 sink。
- **错误堆栈只写日志不返回客户端**：`all-exceptions.filter.ts` 注释明确说明“未知异常 → 500 INTERNAL_ERROR，堆栈只写日志，绝不返回给客户端”，`catch` 分支中通过 `this.logger.error(...)` 记录堆栈。
- **生产环境不信任代理**：`main.ts` 中 `TRUST_PROXY` 为空即 `false`，日志会打印出该安全决策（`trust proxy 未启用：忽略 X-Forwarded-For…`）。
- **测试中显式关闭 logger**：`createNestApplication({ logger: false })` 是测试中的固定写法，避免默认 logger 干扰测试结果。

综上，本仓库的日志系统是**轻量级、基于 NestJS 内置 Logger 的类级日志**，没有跨进程/跨服务的链路追踪、没有结构化字段、也没有外部 sink 路由。