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
    - apps/web/app/error.tsx
---

## 1. 使用的框架与工具

后端（`apps/api`）使用 NestJS 内置的 `@nestjs/common` 提供的 `Logger` 类作为统一日志输出；前端（`apps/web`）仅使用浏览器原生 `console.error`，未引入任何第三方日志库。没有发现 Winston、Pino、Bunyan、Morgan 等外部日志框架的使用。

## 2. 关键文件

- `apps/api/src/main.ts`：应用启动入口，通过 `new Logger('Bootstrap')` 输出启动信息（端口、trust proxy、限流策略）。
- `apps/api/src/common/filters/all-exceptions.filter.ts`：全局异常过滤器，内部持有 `private readonly logger = new Logger(AllExceptionsFilter.name)`，在未知异常分支调用 `this.logger.error(...)` 记录堆栈。
- `apps/api/src/common/prisma/prisma.service.ts`：Prisma 连接就绪后 `logger.log('Prisma 已连接 PostgreSQL')`。
- `apps/api/src/modules/images/s3.service.ts`：S3 配置校验失败时 `logger.error(...)`，bucket 就绪/创建时 `logger.log(...)`。
- `apps/api/src/modules/images/images.service.ts`：图片处理警告/错误 `logger.warn` / `logger.error`。
- `apps/api/src/modules/import/import.service.ts`：导入失败 `logger.warn(...)`。
- `apps/api/src/modules/invitations/invitations.service.ts`：邀请注册成功 `logger.log(...)`。
- `apps/api/prisma/seed.ts`：脚本阶段使用 `console.log` / `console.error`。
- `apps/web/app/error.tsx`：页面渲染失败 `console.error("[maple] 页面渲染失败", error)`。

## 3. 架构与约定

### 3.1 Logger 实例化模式
每个需要日志的 Service / Filter / Controller 都通过 `private readonly logger = new Logger(<ClassName>.name)` 的方式声明一个带上下文名称的 Logger 实例，而非注入共享单例或全局对象。`main.ts` 中则用字符串 `'Bootstrap'` 作为上下文名。

### 3.2 日志级别
代码中实际使用了三个级别：
- `logger.log(...)`：常规运行期信息（服务启动、数据库/对象存储就绪、业务成功事件）。
- `logger.warn(...)`：可恢复的异常情况（导入项失败、S3 bucket 不存在等）。
- `logger.error(...)`：不可恢复的错误（S3 配置缺失、Prisma 连接失败、未处理异常）。
未发现 `debug` 级别的用法。

### 3.3 结构化字段
日志输出为**纯文本拼接字符串**，未使用结构化 JSON 字段。关键字段以 `key=value` 形式内嵌在消息中，例如：
- `对象存储就绪：bucket=${this.bucket}`
- `已创建私有 bucket：${this.bucket}`
- `邀请注册成功：${user.username}`
- `导入失败：${item.fileName}：${reason}`
- `未处理异常 ${request?.method ?? '?'} ${request?.url ?? '?'}`

### 3.4 日志路由与输出目标
未对 `Logger` 进行自定义传输器（transport）或格式化器配置，因此默认输出到标准输出（stdout），由运行环境（Docker / PM2 / systemd 等）负责落盘。`apps/api/src/main.ts` 中 `NestFactory.create<NestExpressApplication>(AppModule)` 未传入 `logger: false`，即启用 NestJS 默认的 HTTP 请求日志；测试用例 `throttle-guard.integration.spec.ts` 显式传入 `{ logger: false }` 关闭该行为。

### 3.5 前后端差异
- 后端：全部走 `@nestjs/common` 的 `Logger`。
- 前端：仅 `apps/web/app/error.tsx` 使用 `console.error`，其余组件无日志输出。

## 4. 观察到的约定与约束

- **约定**：日志上下文名一律使用 `<ClassName>.name`（如 `AllExceptionsFilter.name`、`ImagesService.name`、`S3Service.name`、`ImportService.name`、`InvitationsService.name`、`PrismaService.name`），便于按模块过滤。
- **约定**：业务成功/状态变更使用 `logger.log`，可恢复异常使用 `logger.warn`，不可恢复异常使用 `logger.error`。
- **约束**：`all-exceptions.filter.ts` 的注释明确“堆栈只写日志，绝不返回给客户端”，即 5xx 异常的 stack trace 仅写入服务端日志，不随响应体返回。
- **约束**：`main.ts` 中通过 `app.listen(port)` 之后才输出启动日志，保证日志顺序反映真实启动时序。
- **约束**：`throttle-guard.integration.spec.ts` 中通过 `createNestApplication({ logger: false })` 关闭默认 logger，说明测试场景下可显式禁用 NestJS 内置日志。
- **约束**：`prisma/seed.ts` 中的 `console.log` 包含注释“密码仅以 argon2id 哈希入库，未打印”，表明 seed 脚本刻意避免输出敏感数据。

## 5. 总结

该项目采用 NestJS 内置 `Logger` 作为唯一后端日志机制，遵循“每类一个带上下文名的 Logger 实例 + log/warn/error 三级”的轻量约定，日志内容为纯文本拼接，无结构化字段、无自定义 sink，输出依赖运行环境接管。前端未集成日志系统，仅在页面级错误处使用 `console.error`。