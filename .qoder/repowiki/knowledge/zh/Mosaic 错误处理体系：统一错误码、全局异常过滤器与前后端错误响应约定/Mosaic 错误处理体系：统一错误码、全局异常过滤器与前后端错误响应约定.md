---
kind: error_handling
name: Mosaic 错误处理体系：统一错误码、全局异常过滤器与前后端错误响应约定
category: error_handling
scope:
    - '**'
source_files:
    - packages/shared/src/common.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/pipes/zod-validation.pipe.ts
    - apps/api/src/main.ts
    - apps/api/src/common/crypto/secret-box.ts
    - apps/web/app/error.tsx
    - apps/web/app/not-found.tsx
    - apps/web/components/layout/page-error.tsx
---

## 1. 整体方案

Mosaic 在 NestJS API 层使用 `@nestjs/common` 的 `HttpException` 体系 + 全局 `ExceptionFilter`，配合共享包 `@maple/shared` 中定义的 Zod 枚举 `ErrorCode`，形成「HTTP 状态码 + 业务 code + message + details」四字段统一错误体；Next.js 前端通过 `error.tsx` / `not-found.tsx` / `PageError` 组件消费该结构。

## 2. 关键文件与位置

- 错误码定义：`packages/shared/src/common.ts`（`ErrorCodeSchema` / `ErrorCode` / `ApiErrorSchema`）
- 全局异常捕获：`apps/api/src/common/filters/all-exceptions.filter.ts`（`AllExceptionsFilter`）
- 参数校验管道：`apps/api/src/common/pipes/zod-validation.pipe.ts`（`ZodValidationPipe`）
- 应用入口：`apps/api/src/main.ts`（挂载全局中间件、body parser 限制）
- 前端全局错误页：`apps/web/app/error.tsx`、`apps/web/app/not-found.tsx`
- 前端可读错误块：`apps/web/components/layout/page-error.tsx`（`PageError`）
- 领域级自定义 Error 类：`apps/api/src/common/crypto/secret-box.ts`（`SecretBoxUnavailableError` / `SecretBoxCorruptedError`）

## 3. 架构与约定

### 3.1 统一错误体 `ApiError`

`packages/shared/src/common.ts` 用 Zod 定义了 `ApiErrorSchema`：

```ts
statusCode: number
code: ErrorCode   // z.enum([...])
message: string
details?: unknown
```

`ErrorCode` 是白名单枚举，包含 `VALIDATION_ERROR`、`UNAUTHORIZED`、`FORBIDDEN`、`NOT_FOUND`、`CONFLICT`、`RATE_LIMITED`、`SHARE_LOCKED`、`SHARE_EXPIRED`、`PAYLOAD_TOO_LARGE`、`LLM_SECRET_UNAVAILABLE`、`LLM_UPSTREAM_ERROR`、`AGENT_DISABLED`、`AGENT_BUDGET_EXCEEDED`、`AGENT_BUSY`、`AGENT_MODEL_UNAVAILABLE`、`INTERNAL_ERROR`。新增错误码必须在此注册，否则类型检查失败。

### 3.2 全局异常过滤器 `AllExceptionsFilter`

位于 `apps/api/src/common/filters/all-exceptions.filter.ts`，使用 `@Catch()` 装饰器注册为全局 filter，是所有未捕获异常的兜底。

核心映射逻辑（见源码注释与实现）：

- **`HttpException` 分支**：按 `getStatus()` 查 `STATUS_TO_CODE` 表（400→VALIDATION_ERROR、401→UNAUTHORIZED、403→FORBIDDEN、404→NOT_FOUND、409→CONFLICT、413→PAYLOAD_TOO_LARGE、429→RATE_LIMITED），若异常 body 显式携带 `code` 则覆盖默认值；`details` 透传 `body.details`。
- **限流文案特判**：429 且 code 为 `RATE_LIMITED` 时覆写为「请求过于频繁，请稍后再试」，但智能体自带 `AGENT_BUSY` / `AGENT_BUDGET_EXCEEDED` 的业务 code 会保留原始提示。
- **413 文案特判**：覆写为「请求体超过上限，请分批提交」。
- **5xx 兜底**：仅当 code 仍为 `INTERNAL_ERROR` 时才覆写为「服务器内部错误」；带显式业务 code 的 5xx（如 `LLM_SECRET_UNAVAILABLE`）保留服务端提示。
- **Prisma 异常分支**：`P2002` → 409 CONFLICT（唯一约束冲突，details 取 `exception.meta`）；`P2003` → 409 CONFLICT（外键约束，message 为「存在关联数据，无法完成操作」）；`P2025` → 404 NOT_FOUND（资源不存在）。其余 Prisma 错误走未知异常分支。
- **未知异常**：记录 `logger.error`（含 method/url 与堆栈），返回 500 INTERNAL_ERROR，**绝不把堆栈或原始异常对象返回给客户端**。

最终统一输出 `{ statusCode, code, message, ...(details ? { details } : {}) }`。

### 3.3 参数校验管道 `ZodValidationPipe`

`apps/api/src/common/pipes/zod-validation.pipe.ts` 提供 `@Body(new ZodValidationPipe(LoginInputSchema))` 用法：校验失败抛 `BadRequestException({ statusCode: 400, code: ErrorCode.VALIDATION_ERROR, message: '请求参数校验失败', details: z.flattenError(result.error) })`，`details` 为 flatten 后的字段错误，前端可直接定位字段。

同时通过 `markProvidedFields` 在解析结果上标记请求体真实出现的键集，使服务层区分「未提供」与「显式清空」，避免 schema 默认值回写进库。

### 3.4 领域级自定义 Error 类

`apps/api/src/common/crypto/secret-box.ts` 定义两个领域错误类：

- `SecretBoxUnavailableError extends Error`：加密密钥不可用时抛出
- `SecretBoxCorruptedError extends Error`：密文格式不正确或校验失败时抛出

这些非 HTTP 异常由 `AllExceptionsFilter` 的未知异常分支统一处理（记日志 + 500），上层无需 try/catch。

### 3.5 前端错误呈现

- `apps/web/app/error.tsx`：Next.js 全局错误页，打印 `console.error("[maple] 页面渲染失败", error)`（生产可替换为上报），展示 `error.message` 与 `error.digest`，提供「重试」和「返回首页」按钮。
- `apps/web/app/not-found.tsx`：404 页面，文案明确说明匿名访客对私密内容也返回 404，不泄露存在性。
- `apps/web/components/layout/page-error.tsx`：`PageError` 组件，按 `error.code` 查 `HINTS` 表（`NETWORK_ERROR`、`UNKNOWN`、`INTERNAL_ERROR`、`UNAUTHORIZED`、`FORBIDDEN`、`RATE_LIMITED`）给出可读提示，并显示 status 与 code 供调试。

### 3.6 启动期配置与错误边界

`apps/api/src/main.ts` 设置 JSON body 大小上限为 12MB（注释说明超过上限由异常过滤器映射为 413 PAYLOAD_TOO_LARGE），并启用 `enableShutdownHooks()`。

## 4. 观察到的约定与约束

- **所有业务错误必须使用 `HttpException` 子类并携带 `code`**：`AllExceptionsFilter` 的注释明确要求「未预期异常（500）仅兜底用，业务错误必须给出更精确的 code」。
- **错误码集中管理**：`ErrorCode` 是 Zod 枚举，新增错误码需同步更新 `STATUS_TO_CODE` 映射（若对应 HTTP 状态码）以及前端 `HINTS` 表（若需要可读提示）。
- **禁止向客户端暴露堆栈**：`AllExceptionsFilter` 对未知异常只记录日志，返回固定 500 错误体。
- **Prisma 错误码被规范化**：`P2002` / `P2003` / `P2025` 被转换为语义化的 409 / 404，避免上游数据库错误码泄漏到客户端。
- **限流与载荷超限有专属文案**：429 与 413 在过滤器中被覆写为用户可操作的中文提示。
- **前端按 `code` 分派提示**：`PageError` 的 `HINTS` 字典以 `code` 为 key，新增 code 需补充提示文案。
- **安全设计**：`not-found.tsx` 的注释说明匿名访问私密内容统一返回 404，不泄露存在性；`main.ts` 默认关闭 trust proxy，防止伪造 XFF 绕过限流。
