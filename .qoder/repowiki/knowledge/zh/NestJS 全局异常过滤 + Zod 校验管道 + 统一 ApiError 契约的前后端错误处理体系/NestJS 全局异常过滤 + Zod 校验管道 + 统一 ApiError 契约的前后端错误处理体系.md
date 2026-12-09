---
kind: error_handling
name: NestJS 全局异常过滤 + Zod 校验管道 + 统一 ApiError 契约的前后端错误处理体系
category: error_handling
scope:
    - '**'
source_files:
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - packages/shared/src/common.ts
    - apps/api/src/common/pipes/zod-validation.pipe.ts
    - apps/api/src/common/auth/csrf.guard.ts
    - apps/api/src/common/auth/session.guard.ts
    - apps/api/src/common/admin-auth/admin-auth.guard.ts
    - apps/web/app/error.tsx
    - apps/web/app/not-found.tsx
    - apps/web/components/layout/page-error.tsx
---

## 1. 整体方案

本项目采用「NestJS 全局异常过滤器 + 领域守卫/管道抛 HttpException + @maple/shared Zod 契约 + Next.js App Router 全局 error/not-found」的分层错误处理模型：

- **API 侧**：所有业务错误通过 NestJS 内置的 `HttpException` 子类（`UnauthorizedException`、`ForbiddenException`、`BadRequestException`、`NotFoundException`、`ConflictException`）抛出，由单一 `AllExceptionsFilter` 统一收敛为 `{ statusCode, code, message, details? }` 结构。
- **契约侧**：`@maple/shared/src/common.ts` 用 Zod 定义 `ErrorCodeSchema`（枚举 9 个码）与 `ApiErrorSchema`，前后端共享同一份类型，避免硬编码字符串。
- **前端侧**：Next.js 提供 `app/error.tsx`（渲染期崩溃）、`app/not-found.tsx`（路由未命中），页面级错误统一通过 `components/layout/page-error.tsx` 的 `PageError` 组件展示，按 `code` 映射中文提示。

## 2. 关键文件

- `apps/api/src/common/filters/all-exceptions.filter.ts` — 全局 `@Catch()` 过滤器，HTTP 状态 → 业务 code 映射、Prisma 错误码翻译、未知异常兜底。
- `packages/shared/src/common.ts` — `ErrorCodeSchema` / `ErrorCode` 常量 / `ApiErrorSchema` / `ApiError` 类型。
- `apps/api/src/common/pipes/zod-validation.pipe.ts` — `ZodValidationPipe`，校验失败抛 `BadRequestException`，`details` 为 `z.flattenError`。
- `apps/api/src/common/auth/csrf.guard.ts` — CSRF 双提交守卫，失败抛 `ForbiddenException`。
- `apps/api/src/common/auth/session.guard.ts` — 登录态守卫，匿名抛 `UnauthorizedException`。
- `apps/api/src/common/admin-auth/admin-auth.guard.ts` — 管理员守卫 + `CurrentAdmin` 装饰器，失败抛 `UnauthorizedException`。
- `apps/web/app/error.tsx` — Next.js 全局渲染错误页。
- `apps/web/app/not-found.tsx` — 404 页面（注释明确：对匿名访客不泄露存在性）。
- `apps/web/components/layout/page-error.tsx` — 页面级错误块，按 `error.code` 查 `HINTS` 文案。

## 3. 架构与约定

### 3.1 错误码与响应体契约
`ErrorCodeSchema` 是唯一的业务错误码来源，包含：`VALIDATION_ERROR`、`UNAUTHORIZED`、`FORBIDDEN`、`NOT_FOUND`、`CONFLICT`、`RATE_LIMITED`、`SHARE_LOCKED`、`SHARE_EXPIRED`、`PAYLOAD_TOO_LARGE`、`INTERNAL_ERROR`。其中 `INTERNAL_ERROR` 被注释标注为「未预期异常（500）；仅兜底用，业务错误必须给出更精确的 code」。`ApiErrorSchema` 要求 `statusCode: number.int()`、`code: ErrorCode`、`message: string`、`details?: unknown`。

### 3.2 全局异常过滤器 `AllExceptionsFilter`
- 使用 `@Catch()` 捕获所有异常。
- 对 `HttpException`：先按 `HttpStatus` 查 `STATUS_TO_CODE` 表（400→VALIDATION_ERROR、401→UNAUTHORIZED、403→FORBIDDEN、404→NOT_FOUND、409→CONFLICT、413→PAYLOAD_TOO_LARGE、429→RATE_LIMITED），再读取异常 body 中的显式 `code` 覆盖；`message` 从 `body.message` / `body.error` 归一化，`details` 透传；429 与 413 强制改写为用户可读消息；≥500 一律显示「服务器内部错误」。
- 对非 `HttpException`：识别 Prisma 错误码 `P2002`（唯一冲突→409 CONFLICT）、`P2003`（外键限制→409 CONFLICT）、`P2025`（找不到→404 NOT_FOUND），其余走 `logger.error` 记录堆栈后以 500 INTERNAL_ERROR 返回。**堆栈绝不返回给客户端**。

### 3.3 校验与守卫的错误语义
- `ZodValidationPipe`：校验失败抛 `BadRequestException({ statusCode: 400, code: VALIDATION_ERROR, message: '请求参数校验失败', details: z.flattenError(...) })`。
- `CsrfGuard`：CSRF 配对失败或 Origin 不受信任抛 `ForbiddenException({ statusCode: 403, code: FORBIDDEN, ... })`。
- `SessionGuard`：未认证抛 `UnauthorizedException({ statusCode: 401, code: UNAUTHORIZED, message: '请先登录' })`。
- `AdminAuthGuard` / `CurrentAdmin`：无 admin session 抛 `UnauthorizedException({ statusCode: 401, code: UNAUTHORIZED, message: '请先登录管理后台' })`。
- 可见性访问服务（`post-access.service.ts`、`space-access.service.ts`）抛 `NotFoundException`，注释说明「可见性判定仍走 404，两者语义不同」。

### 3.4 前端错误呈现
- `app/error.tsx`：打印 `console.error("[maple] 页面渲染失败", error)`，展示 `error.message` 与 `error.digest`，提供「重试」和「返回首页」按钮。
- `app/not-found.tsx`：文案明确「对匿名访客，两者给的答复都是 404，不透露存在性，这是有意的」。
- `PageError` 组件维护 `HINTS` 映射：`NETWORK_ERROR`、`UNKNOWN`、`INTERNAL_ERROR`、`UNAUTHORIZED`、`FORBIDDEN`、`RATE_LIMITED`，回退到 `error.message`；同时显示 `status` 与 `code` 供排查。

## 4. 约定与约束

- **业务错误必须抛 `HttpException` 子类并携带 `code`**：`AllExceptionsFilter` 的注释明确要求「业务错误必须给出更精确的 code」，`INTERNAL_ERROR` 仅用于兜底。
- **HTTP 状态码与业务 code 一一对应**：`STATUS_TO_CODE` 表是映射权威来源，新增状态码需在此同步。
- **Prisma 错误码必须被翻译**：`P2002`、`P2003`、`P2025` 在过滤器中被显式处理，其他 Prisma 错误会落入 500 兜底。
- **禁止向客户端泄露堆栈**：过滤器对未知异常只写日志，不返回原始对象。
- **前端按 `code` 而非 `message` 分支**：`PageError.HINTS` 与表单组件（如 `login-form.tsx`、`accept-invite-form.tsx`）均以 `error.code === "NETWORK_ERROR"` 等判断，保证多语言/文案变更不影响逻辑。
- **404 与 401 语义分离**：`SessionGuard` 注释强调「匿名一律 401（可见性判定仍走 404，两者语义不同）」，`not-found.tsx` 注释强调匿名下不泄露存在性。
- **CSRF 豁免路径集中管理**：`isCsrfExempt` 配合 `SAFE_METHODS`（GET/HEAD/OPTIONS）决定放行，仅 `/auth/csrf` 与 `/health` 豁免，登录/登出/分享解锁同样受保护。