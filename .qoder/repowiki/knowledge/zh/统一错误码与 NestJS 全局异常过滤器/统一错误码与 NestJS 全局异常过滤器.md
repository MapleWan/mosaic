---
kind: error_handling
name: 统一错误码与 NestJS 全局异常过滤器
category: error_handling
scope:
    - '**'
source_files:
    - packages/shared/src/common.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/pipes/zod-validation.pipe.ts
    - apps/api/src/main.ts
    - apps/web/components/layout/page-error.tsx
    - apps/api/src/common/auth/session.guard.ts
    - apps/api/src/common/admin-auth/admin-auth.guard.ts
    - apps/api/src/common/visibility/post-access.service.ts
    - apps/api/src/common/visibility/space-access.service.ts
---

## 1. 整体方案

后端基于 NestJS，前端为 Next.js + Vue Admin。错误处理围绕三个层次组织：

- **共享层** `packages/shared/src/common.ts` 用 Zod 定义统一的错误码枚举 `ErrorCodeSchema`（`VALIDATION_ERROR` / `UNAUTHORIZED` / `FORBIDDEN` / `NOT_FOUND` / `CONFLICT` / `RATE_LIMITED` / `SHARE_LOCKED` / `SHARE_EXPIRED` / `PAYLOAD_TOO_LARGE` / `INTERNAL_ERROR`）和响应体 schema `ApiErrorSchema`（`statusCode`、`code`、`message`、可选 `details`），并通过 `ErrorCode = ErrorCodeSchema.enum` 同时暴露类型与常量对象。
- **API 层** `apps/api/src/common/filters/all-exceptions.filter.ts` 通过 `@Catch()` 全局拦截所有未处理异常，把 NestJS 内置异常、Prisma 错误、未知异常统一归一化为 `{ statusCode, code, message, details? }` JSON 响应。
- **Web 层** `apps/web/components/layout/page-error.tsx` 提供 `PageError` 组件，按 `error.code` 映射用户可读文案（`NETWORK_ERROR` / `UNKNOWN` / `INTERNAL_ERROR` / `UNAUTHORIZED` / `FORBIDDEN` / `RATE_LIMITED`），并展示 status 与 code 供排查。

## 2. 关键文件

- `packages/shared/src/common.ts` — `ErrorCodeSchema`、`ErrorCode`、`ApiErrorSchema`、`ApiError` 类型。
- `apps/api/src/common/filters/all-exceptions.filter.ts` — 全局异常过滤器 `AllExceptionsFilter`。
- `apps/api/src/common/pipes/zod-validation.pipe.ts` — `ZodValidationPipe`，校验失败抛 `BadRequestException` 并附带 `z.flattenError` 的字段级详情。
- `apps/api/src/main.ts` — 应用启动入口，注册 body parser、全局前缀、Viewer 中间件；注释说明超过上限的请求由过滤器映射为 413 `PAYLOAD_TOO_LARGE`。
- `apps/web/components/layout/page-error.tsx` — 前端统一错误展示组件，按 `code` 查 `HINTS` 文案。
- `apps/api/src/common/auth/session.guard.ts`、`apps/api/src/common/admin-auth/admin-auth.guard.ts` — 守卫中抛出 `UnauthorizedException({ statusCode, code })` 形式。
- `apps/api/src/common/visibility/post-access.service.ts`、`space-access.service.ts` — 权限检查抛 `NotFoundException({ statusCode, code })`。
- `apps/api/src/modules/admin/admin.service.ts`、`auth.service.ts` — 业务层抛 `ConflictException` / `UnauthorizedException` / `BadRequestException`。

## 3. 架构与约定

### 3.1 异常 → HTTP 状态码 → 业务 code 的映射

`AllExceptionsFilter` 内部维护 `STATUS_TO_CODE` 映射表：

| HTTP 状态 | 业务 code |
|---|---|
| 400 BAD_REQUEST | `VALIDATION_ERROR` |
| 401 UNAUTHORIZED | `UNAUTHORIZED` |
| 403 FORBIDDEN | `FORBIDDEN` |
| 404 NOT_FOUND | `NOT_FOUND` |
| 409 CONFLICT | `CONFLICT` |
| 413 PAYLOAD_TOO_LARGE | `PAYLOAD_TOO_LARGE` |
| 429 TOO_MANY_REQUESTS | `RATE_LIMITED` |
| 5xx | `INTERNAL_ERROR` |

对 `HttpException`：先按 `getStatus()` 取默认 code，再读取 `exception.getResponse()` 中的 `body.code` 覆盖；`message` 优先取 `body.message`，回退到 `body.error`，5xx 一律显示「服务器内部错误」；`details` 透传 `body.details`。对 `TooManyRequests` 与 `PayloadTooLarge` 有固定中文提示覆盖。

对非 `HttpException`：识别 Prisma 错误（`exception.code` 以 `P` 开头）—— `P2002` 唯一约束冲突 → 409 `CONFLICT`，`P2003` 外键限制 → 409 `CONFLICT`，`P2025` 记录不存在 → 404 `NOT_FOUND`；其余未知异常只写日志（`Logger.error` 含请求 method/url 与堆栈），不向客户端泄露堆栈。

### 3.2 校验错误

`ZodValidationPipe` 在 `transform` 中调用 `schema.safeParse`，失败时抛 `BadRequestException`，携带 `code: ErrorCode.VALIDATION_ERROR` 与 `details: z.flattenError(result.error)`，使前端能直接定位字段。

### 3.3 业务层抛错方式

各模块服务/守卫/中间件统一使用 NestJS 内置异常类，并以对象字面量显式传入 `{ statusCode, code }`，例如 `throw new UnauthorizedException({ statusCode: 401, code: ErrorCode.UNAUTHORIZED })`。这样即使 NestJS 默认行为变化，返回给客户端的 code 也保持稳定。

### 3.4 前端错误呈现

`PageError` 组件接收 `ApiError`，从 `HINTS` 按 `error.code` 取中文提示，否则回退到 `error.message`；渲染 status 与 code 用于调试，并提供「返回首页」「搜索文章」以及可选的刷新重试链接。该组件被 `apps/web/app` 下几乎所有页面导入，作为 API 不可达或非 404 错误的兜底 UI。

## 4. 观察到的约定与约束

- 所有 API 错误响应遵循 `{ statusCode, code, message, details? }` 结构，由 `ApiErrorSchema` 在共享包中声明，前后端共用同一类型。
- 业务错误必须给出精确的 `code`，`INTERNAL_ERROR` 仅作为兜底（`common.ts` 注释明确说明「未预期异常（500）；仅兜底用，业务错误必须给出更精确的 code」）。
- 未知异常不会把堆栈返回给客户端，仅记录到服务端日志（见 `all-exceptions.filter.ts` 中对非 `HttpException` 分支的处理）。
- Prisma 特定错误码 `P2002` / `P2003` / `P2025` 被显式映射为语义化 HTTP 状态与业务 code，避免 500 泄漏数据库细节。
- 请求体大小超限由 body parser 配置（`main.ts` 中 `useBodyParser('json', { limit: '12mb' })`）配合过滤器映射为 413 `PAYLOAD_TOO_LARGE`。
- 前端 `PageError` 组件按 `code` 分派用户可见文案，`NETWORK_ERROR` 等仅在客户端侧出现，不在后端 `ErrorCode` 枚举中。
- 未观察到 `panic/recover` 用法（Node.js 环境），也未发现自定义 `Error` 子类或 `try/catch` 包裹业务逻辑后向上抛出自定义 error 对象的模式；错误主要通过 NestJS 异常类和全局过滤器集中处理。