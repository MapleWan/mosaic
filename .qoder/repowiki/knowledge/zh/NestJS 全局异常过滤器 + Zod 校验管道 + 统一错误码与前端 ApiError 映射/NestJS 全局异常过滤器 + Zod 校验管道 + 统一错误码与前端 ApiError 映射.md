---
kind: error_handling
name: NestJS 全局异常过滤器 + Zod 校验管道 + 统一错误码与前端 ApiError 映射
category: error_handling
scope:
    - '**'
source_files:
    - packages/shared/src/common.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/app.module.ts
    - apps/api/src/common/pipes/zod-validation.pipe.ts
    - apps/api/src/common/auth/csrf.guard.ts
    - apps/api/src/common/auth/session.guard.ts
    - apps/api/src/common/admin-auth/admin-auth.guard.ts
    - apps/api/src/common/visibility/post-access.service.ts
    - apps/api/src/common/visibility/space-access.service.ts
    - apps/web/lib/api/server.ts
    - apps/web/components/layout/page-error.tsx
---

## 1. 整体方案

Maple 的 API 端基于 NestJS，采用「全局 ExceptionFilter + 业务 Guard/Pipe 抛标准 HttpException + 共享 ErrorCode 枚举」的统一错误处理体系；Web 端通过 `lib/api/server.ts` 把后端 `{ statusCode, code, message, details? }` 响应体解析为 `ApiError`，再由页面级 `PageError` 组件按 `code` 展示可读文案。

## 2. 关键文件与包

- 契约层：`packages/shared/src/common.ts` — 定义 `ErrorCodeSchema`（`VALIDATION_ERROR / UNAUTHORIZED / FORBIDDEN / NOT_FOUND / CONFLICT / RATE_LIMITED / SHARE_LOCKED / SHARE_EXPIRED / PAYLOAD_TOO_LARGE / INTERNAL_ERROR`）与 `ApiErrorSchema`（`statusCode | code | message | details?`），同时导出常量形式 `ErrorCode` 供服务端直接使用。
- 全局异常捕获：`apps/api/src/common/filters/all-exceptions.filter.ts` — `@Catch()` 实现 `ExceptionFilter`，注册于 `AppModule.providers` 的 `APP_FILTER`。
- 请求参数校验：`apps/api/src/common/pipes/zod-validation.pipe.ts` — 自定义 Pipe，失败时抛 `BadRequestException({ code: ErrorCode.VALIDATION_ERROR, details: z.flattenError(...) })`。
- 认证/鉴权守卫：`apps/api/src/common/auth/csrf.guard.ts`、`session.guard.ts`、`admin-auth.guard.ts` — 均抛 `ForbiddenException` / `UnauthorizedException` 并携带 `{ code, message }`。
- Web 客户端封装：`apps/web/lib/api/server.ts` — `ApiError extends Error`，含 `status / code / details / isNotFound`；`toApiError(response)` 解析后端 JSON 错误体，网络异常抛 `NETWORK_ERROR`。
- 前端错误展示：`apps/web/components/layout/page-error.tsx` — 按 `error.code` 查 `HINTS` 表输出提示，并附带 status/code 调试信息。

## 3. 架构与约定

### 3.1 服务端错误分类与传播

- **Http 语义错误**：业务代码抛出 `HttpException` 子类（`BadRequestException`、`UnauthorizedException`、`ForbiddenException`、`NotFoundException`），并在构造体中显式传入 `code`（来自 `ErrorCode` 常量）与 `message`。例如 `ZodValidationPipe` 抛 `VALIDATION_ERROR`，`CsrfGuard` 抛 `FORBIDDEN`，`SessionGuard` / `AdminAuthGuard` 抛 `UNAUTHORIZED`，`post-access.service` / `space-access.service` 抛 `NOT_FOUND`。
- **数据库约束错误**：`AllExceptionsFilter` 识别 Prisma 抛出的 `P2002`（唯一冲突）、`P2003`（外键限制）、`P2025`（找不到记录），分别映射为 `409 CONFLICT` 或 `404 NOT_FOUND`，并把 `meta` 放入 `details`。
- **未知异常兜底**：非 `HttpException` 且非已知 Prisma code 的异常会被 `logger.error` 记录堆栈，返回 `500 INTERNAL_ERROR`，**绝不把原始堆栈返回给客户端**（见 filter 注释“堆栈只写日志，绝不返回给客户端”）。
- **状态码 → 业务 code 映射**：`STATUS_TO_CODE` 表把 `400/401/403/404/409/413/429` 映射到对应 `ErrorCode`；当 `exception.getResponse()` 的 body 里显式带了 `code` 字段时再覆盖默认值，因此业务侧可以精确控制 code。
- **固定消息覆盖**：`429` 强制为“请求过于频繁，请稍后再试”，`413` 强制为“请求体超过上限，请分批提交”，`>=500` 强制为“服务器内部错误”。

### 3.2 全局注册顺序

`AppModule` 的 `providers` 中按顺序注册：
1. `ThrottlerGuard`（限流，避免被刷时先做 token 比较）
2. `CsrfGuard`
3. `AllExceptionsFilter`（`APP_FILTER`）

这意味着所有未捕获异常最终都会经过 `AllExceptionsFilter` 归一化输出。

### 3.3 前端错误模型

- `ApiError` 继承 `Error`，`name = 'ApiError'`，属性 `status / code / details`，并提供 `isNotFound` 快捷判断。
- `request()` 在 fetch 失败时抛 `ApiError(503, 'NETWORK_ERROR', ...)`；对 `response.ok === false` 调用 `toApiError(response)`，从 JSON 体取 `code/message/details`，无法解析 JSON 时保持默认文案。
- `apiGetOrNull` 是特例：把 `404` 转换为 `null` 而非抛错，供“可选资源”场景使用。
- 各模块（如 `admin.ts`、`images.ts`、`import.ts`）把底层错误包装成 `{ ok: true; viewer } | { ok: false; error: ApiError }` 联合类型，上层以 `if (result instanceof ApiError)` 分支处理。

### 3.4 前端展示层

`PageError` 组件维护 `HINTS` 映射表，对 `NETWORK_ERROR / UNKNOWN / INTERNAL_ERROR / UNAUTHORIZED / FORBIDDEN / RATE_LIMITED` 给出中文提示；若没有匹配则回退到 `error.message`。组件渲染 `status {error.status}` 与 `error.code` 作为调试信息，并提供返回首页、搜索、重试等动作。

## 4. 观察到的约定与约束

- **约定：所有业务错误必须通过 `HttpException` 子类抛出，并携带 `code` 字段**。`all-exceptions.filter.ts` 的注释明确要求“业务错误必须给出更精确的 code”，`INTERNAL_ERROR` 仅用于兜底。
- **约定：错误响应体统一为 `{ statusCode, code, message, details? }`**，由 `@maple/shared` 的 `ApiErrorSchema` 描述，服务端 filter 与前端 `toApiError` 都依赖该结构。
- **约定：Prisma 约束错误不向上冒泡，由 filter 统一转为 HTTP 语义错误**（`P2002/P2003 → 409`，`P2025 → 404`），服务层无需 try/catch Prisma 异常。
- **约束：5xx 异常的消息被强制改写为“服务器内部错误”**，原始堆栈只写入 `Logger`，不会泄露给客户端。
- **约束：`429` 与 `413` 的消息被强制覆盖**，无论业务层传入什么 message 都会被替换为固定文案。
- **约定：前端网络异常使用 `NETWORK_ERROR`，未知错误使用 `UNKNOWN`**，二者不在 `ErrorCode` 枚举内，而是扩展的本地 code（见 `server.ts` 的 `ApiErrorCode = ErrorCode | "UNKNOWN" | "NETWORK_ERROR"`）。
- **约定：404 在前端有两条路径**——`apiGet` 直接抛 `ApiError(status=404)`，而 `apiGetOrNull` 吞掉 404 返回 `null`，调用方需自行选择。
- **约定：zod 校验失败通过 `ZodValidationPipe` 抛 `VALIDATION_ERROR`，`details` 为 `z.flattenError(...)`**，便于前端直接定位字段。
- **约定：Guard 中的鉴权失败统一抛 `UnauthorizedException` / `ForbiddenException` 并带 `{ code }`**，由 filter 映射为 `UNAUTHORIZED` / `FORBIDDEN`。

## 5. 适用范围说明

本仓库的错误处理集中在 `apps/api`（NestJS 后端）与 `apps/web`（Next.js 前端）两个应用；`apps/admin`（Vue 管理后台）通过 `packages/shared` 复用同一套 `ErrorCode` 契约，但当前 grep 未发现其内部自定义错误类型，主要依赖共享枚举与通用 UI 组件。