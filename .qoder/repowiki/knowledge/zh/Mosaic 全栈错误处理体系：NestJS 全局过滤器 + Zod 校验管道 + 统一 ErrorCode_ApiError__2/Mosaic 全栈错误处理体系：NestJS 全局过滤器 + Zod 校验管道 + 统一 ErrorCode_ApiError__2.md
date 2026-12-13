---
kind: error_handling
name: Mosaic 全栈错误处理体系：NestJS 全局过滤器 + Zod 校验管道 + 统一 ErrorCode/ApiError
category: error_handling
scope:
    - '**'
source_files:
    - packages/shared/src/common.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/pipes/zod-validation.pipe.ts
    - apps/api/src/app.module.ts
    - apps/web/lib/api/server.ts
    - apps/web/components/layout/page-error.tsx
    - apps/web/app/error.tsx
    - apps/api/src/common/crypto/secret-box.ts
---

## 1. 整体方案

Mosaic 在 NestJS API、Next.js Web 端与共享 schema 包之间，采用「业务错误码枚举 + 统一响应体 + 全局异常过滤器」的三层结构。

- **后端**：基于 `@nestjs/common` 的 `HttpException` 子类（`BadRequestException`、`UnauthorizedException`、`ForbiddenException`、`NotFoundException`、`ConflictException`）抛出结构化错误；由全局 `AllExceptionsFilter` 统一收敛为 `{ statusCode, code, message, details? }` 响应。
- **共享层**：`packages/shared/src/common.ts` 用 Zod 定义 `ErrorCodeSchema`（枚举）和 `ApiErrorSchema`（响应体），同时导出常量形式 `ErrorCode.NOT_FOUND` 供前后端共用。
- **前端**：`apps/web/lib/api/server.ts` 中的 `ApiError` 类把 HTTP 响应反序列化为带 `code` 的对象；`PageError` 组件按 `code` 映射中文提示。

## 2. 关键文件

| 文件 | 职责 |
| --- | --- |
| `packages/shared/src/common.ts` | `ErrorCodeSchema` / `ErrorCode` / `ApiErrorSchema` / `ApiError` 类型定义 |
| `apps/api/src/common/filters/all-exceptions.filter.ts` | 全局 `@Catch()` 过滤器，HTTP → 业务 code 映射、Prisma 错误转译、5xx 兜底 |
| `apps/api/src/common/pipes/zod-validation.pipe.ts` | 请求体验证失败抛 `BadRequestException`，`details` 为 `z.flattenError` |
| `apps/api/src/app.module.ts` | 通过 `APP_FILTER` 注册 `AllExceptionsFilter` |
| `apps/web/lib/api/server.ts` | 客户端 `ApiError` 类、`toApiError` 解析、网络异常标记 `NETWORK_ERROR` |
| `apps/web/components/layout/page-error.tsx` | 按 `error.code` 渲染可读错误块（含 `HINTS` 映射表） |
| `apps/web/app/error.tsx` | Next.js 全局渲染错误页，打印 `console.error` 并展示 `digest` |
| `apps/api/src/common/crypto/secret-box.ts` | 自定义 `SecretBoxUnavailableError` / `SecretBoxCorruptedError`（`extends Error`） |
| `apps/api/src/common/prisma/prisma.service.ts` | Prisma 连接失败时 `throw new Error(...)` |

## 3. 架构与约定

### 3.1 错误码枚举（`ErrorCode`）
`ErrorCodeSchema` 是 Zod enum，包含：`VALIDATION_ERROR`、`UNAUTHORIZED`、`FORBIDDEN`、`NOT_FOUND`、`CONFLICT`、`RATE_LIMITED`、`SHARE_LOCKED`、`SHARE_EXPIRED`、`PAYLOAD_TOO_LARGE`、`LLM_SECRET_UNAVAILABLE`、`LLM_UPSTREAM_ERROR`、`AGENT_DISABLED`、`AGENT_BUDGET_EXCEEDED`、`AGENT_BUSY`、`AGENT_MODEL_UNAVAILABLE`、`INTERNAL_ERROR`。同时以 `ErrorCode = ErrorCodeSchema.enum` 暴露常量对象，如 `ErrorCode.NOT_FOUND`。

### 3.2 统一响应体（`ApiError`）
`ApiErrorSchema` 规定字段：`statusCode: number`、`code: ErrorCode`、`message: string`、`details?: unknown`。这是 API 对外唯一错误格式。

### 3.3 全局异常过滤器 `AllExceptionsFilter`
- 通过 `APP_FILTER` 在 `AppModule` 中注册，拦截所有未处理异常。
- `STATUS_TO_CODE` 映射表把 HTTP 状态码转为业务 code：400→`VALIDATION_ERROR`、401→`UNAUTHORIZED`、403→`FORBIDDEN`、404→`NOT_FOUND`、409→`CONFLICT`、413→`PAYLOAD_TOO_LARGE`、429→`RATE_LIMITED`。
- 若 `HttpException` 的 body 显式携带 `code` 字段则覆盖默认映射。
- Prisma 错误特殊处理：`P2002`→409 CONFLICT（唯一约束）、`P2003`→409 CONFLICT（外键约束）、`P2025`→404 NOT_FOUND；其他 Prisma 错误走通用日志记录。
- 非 `HttpException` 的未知异常：堆栈只写 `Logger.error`，绝不返回给客户端，统一返回 500 `INTERNAL_ERROR`。
- 对 429 做文案特判：仅改写没有业务 code 的通用限流，智能体的 `AGENT_BUSY` / `AGENT_BUDGET_EXCEEDED` 自带可操作提示，不被吞掉。
- 对 413 固定文案为「请求体超过上限，请分批提交」。

### 3.4 校验管道 `ZodValidationPipe`
- 使用 `schema.safeParse`，失败抛 `BadRequestException({ statusCode: 400, code: ErrorCode.VALIDATION_ERROR, message: '请求参数校验失败', details: z.flattenError(result.error) })`。
- 成功时通过 `markProvidedFields` 保留请求体真实出现的键集，服务层据此区分「未提供」与「显式清空」。

### 3.5 业务层抛错约定
各 service/guard 直接 throw NestJS 内置异常并附带 `{ code, message, details }` 体，例如：
- `admin-auth.guard.ts`、`session.guard.ts` → `UnauthorizedException({ ... })`
- `csrf.guard.ts` → `ForbiddenException({ ... })`
- `post-access.service.ts`、`space-access.service.ts` → `NotFoundException({ ... })`
- `admin.service.ts` → `ConflictException({ ... })`
- `agents-enabled.guard.ts` → `NotFoundException({ ... })`

### 3.6 自定义领域错误
`common/crypto/secret-box.ts` 定义 `SecretBoxUnavailableError extends Error` 与 `SecretBoxCorruptedError extends Error`，用于加密密钥不可用或密文被篡改的场景。

### 3.7 前端错误处理
- `apps/web/lib/api/server.ts`：`ApiError extends Error`，`code` 类型为 `ErrorCode | "UNKNOWN" | "NETWORK_ERROR"`；网络异常抛 `ApiError(0, "NETWORK_ERROR", ...)`；`toApiError` 从 Response 解析出 `ApiError`。
- `apps/web/components/layout/page-error.tsx`：`HINTS` 映射表把 `NETWORK_ERROR`、`UNKNOWN`、`INTERNAL_ERROR`、`UNAUTHORIZED`、`FORBIDDEN`、`RATE_LIMITED` 转为中文提示，并显示 `status` 与 `code`。
- `apps/web/app/error.tsx`：Next.js 全局错误页，`console.error` 输出原始错误与 `digest`，提供「重试」和「返回首页」按钮。

## 4. 约定与约束

- **API 响应必须遵循 `{ statusCode, code, message, details? }` 结构**，由 `ApiErrorSchema` 在共享包中声明，并由 `AllExceptionsFilter` 强制产出。
- **业务错误必须给出精确的 `code`**，`INTERNAL_ERROR` 仅作为兜底（见 `all-exceptions.filter.ts` 注释：「未预期异常（500）；仅兜底用，业务错误必须给出更精确的 code」）。
- **Prisma 错误必须在过滤器中转译为 HTTP 语义**：`P2002`/`P2003`→409，`P2025`→404，避免 500 泄漏到客户端。
- **5xx 异常不向客户端泄露堆栈**：未知异常只记录 `Logger.error`，返回 500 `INTERNAL_ERROR`。
- **429 限流文案仅在无业务 code 时覆写**，保留智能体预算/并发场景的可操作提示。
- **请求体验证统一走 `ZodValidationPipe`**，失败返回 `VALIDATION_ERROR` + `details`（`z.flattenError`），前端可直接定位字段。
- **前端网络异常标记为 `NETWORK_ERROR`**，由 `PageError` 组件单独分支处理，不依赖后端 code。
- **自定义领域错误继承 `Error`**（如 `SecretBoxUnavailableError`），而非 NestJS 异常，用于跨模块传播底层故障。
