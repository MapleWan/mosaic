---
kind: error_handling
name: NestJS 统一异常过滤器 + Zod 共享错误码体系
category: error_handling
scope:
    - '**'
source_files:
    - packages/shared/src/common.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/main.ts
    - apps/api/src/common/pipes/zod-validation.pipe.ts
    - apps/api/src/common/auth/csrf.guard.ts
    - apps/api/src/common/auth/session.guard.ts
    - apps/api/src/common/admin-auth/admin-auth.guard.ts
    - apps/api/src/common/visibility/post-access.service.ts
    - apps/api/src/common/visibility/space-access.service.ts
    - apps/api/src/modules/admin/admin-auth.service.ts
    - apps/api/src/modules/auth/auth.service.ts
---

## 1. 采用的系统/方案

后端基于 NestJS，采用「全局 ExceptionFilter + HttpException 子类 + 共享 ErrorCode 枚举」的三层结构：
- 业务层抛出 `@nestjs/common` 内置的 `HttpException` 子类（`BadRequestException`、`UnauthorizedException`、`ForbiddenException`、`NotFoundException`、`ConflictException` 等），并附带 `{ code, message, details }` 体。
- 全局异常处理器 `AllExceptionsFilter`（`apps/api/src/common/filters/all-exceptions.filter.ts`）捕获所有未处理异常，统一映射为 `{ statusCode, code, message, details? }` 响应体。
- 错误码定义集中在 `packages/shared/src/common.ts` 的 `ErrorCodeSchema` / `ErrorCode` / `ApiErrorSchema` / `ApiError`，由 API 与前端共享。

## 2. 关键文件

- `packages/shared/src/common.ts` — 定义 `ErrorCodeSchema`（`VALIDATION_ERROR`、`UNAUTHORIZED`、`FORBIDDEN`、`NOT_FOUND`、`CONFLICT`、`RATE_LIMITED`、`SHARE_LOCKED`、`SHARE_EXPIRED`、`PAYLOAD_TOO_LARGE`、`INTERNAL_ERROR`）及 `ApiErrorSchema`。
- `apps/api/src/common/filters/all-exceptions.filter.ts` — 全局 `@Catch()` 过滤器，实现 HTTP 状态 → 业务 code 的映射表 `STATUS_TO_CODE`，以及 Prisma 错误码到 HTTP 状态的转换。
- `apps/api/src/main.ts` — 应用入口，注册全局 body parser、global prefix、Viewer 中间件；注释说明超过上限的请求会经异常过滤器映射为 413。
- `apps/api/src/common/pipes/zod-validation.pipe.ts` — 使用 `BadRequestException({ code: ErrorCode.VALIDATION_ERROR })` 输出校验失败。
- `apps/api/src/common/auth/*.guard.ts`、`apps/api/src/common/auth/session.guard.ts`、`apps/api/src/modules/admin/admin-auth.service.ts`、`apps/api/src/modules/auth/auth.service.ts` — 抛出 `UnauthorizedException` / `ForbiddenException`。
- `apps/api/src/common/visibility/post-access.service.ts`、`space-access.service.ts` — 抛出 `NotFoundException`。
- `apps/api/src/common/prisma/prisma.service.ts` — 启动期抛 `Error`（非 HTTP 异常，走兜底 500 分支）。

## 3. 架构与约定

### 3.1 错误响应体
统一为 `ApiError`：`{ statusCode: number, code: ErrorCode, message: string, details?: unknown }`。`details` 仅在存在时序列化进响应（见过滤器第 127 行 `...(details === undefined ? {} : { details })`）。

### 3.2 状态码 → 业务 code 映射
`STATUS_TO_CODE` 将以下 HTTP 状态映射为对应 `ErrorCode`：
- 400 → `VALIDATION_ERROR`
- 401 → `UNAUTHORIZED`
- 403 → `FORBIDDEN`
- 404 → `NOT_FOUND`
- 409 → `CONFLICT`
- 413 → `PAYLOAD_TOO_LARGE`
- 429 → `RATE_LIMITED`

当 `HttpException` 的响应体中显式携带 `code` 字段时，该值覆盖默认映射（第 79–81 行）。

### 3.3 Prisma 错误码特殊处理
过滤器识别形如 `Pxxxx` 的 `exception.code`（`prismaErrorCode`）：
- `P2002` → 409 `CONFLICT`，message = `资源已存在，请检查唯一字段`，`details` 取 `exception.meta`。
- `P2003` → 409 `CONFLICT`，message = `存在关联数据，无法完成操作`。
- `P2025` → 404 `NOT_FOUND`，message = `资源不存在`。

### 3.4 未知异常兜底
对既不是 `HttpException` 也不是已知 Prisma 错误的异常：记录 `logger.error(...)`（含请求 method/url 与堆栈），不向客户端返回堆栈，最终返回 500 + `INTERNAL_ERROR` + `服务器内部错误`。

### 3.5 消息规范化
`normalizeMessage` 优先取 `body.message`，回退到 `body.error`，再回退到 `statusCode >= 500 ? '服务器内部错误' : message`；若 `message` 是字符串数组则用 `；` 拼接。429 与 413 有固定中文提示覆盖。

### 3.6 校验管道
`zod-validation.pipe.ts` 在 zod 校验失败时抛出 `BadRequestException({ code: ErrorCode.VALIDATION_ERROR })`，由过滤器统一转为 400 + `VALIDATION_ERROR`。

### 3.7 前端侧
Next.js 的 `apps/web/app/error.tsx` 与 `not-found.tsx` 提供页面级错误边界；`components/layout/page-error.tsx` 用于组件级展示。API 调用方需根据 `code` 分支处理（例如 `SHARE_LOCKED`、`SHARE_EXPIRED` 用于分享解锁流程）。

## 4. 约定与约束

- **约定**：业务代码应通过 `throw new XxxException({ code: ErrorCode.XXX, message, details })` 表达错误，而不是直接 `throw new Error(...)`。`INTERNAL_ERROR` 仅作为兜底，业务错误必须给出更精确的 code（见 `common.ts` 注释）。
- **约定**：HTTP 状态码与 `code` 应保持语义一致，新增错误码需在 `ErrorCodeSchema` 中声明，并在 `STATUS_TO_CODE` 中补充映射。
- **约束**：`AllExceptionsFilter` 是唯一对外暴露错误细节的出口；任何未捕获异常都会以 500 + `INTERNAL_ERROR` 返回，且堆栈只写日志不回传客户端（过滤器第 115–120 行）。
- **约束**：Prisma 的 `P2002` / `P2003` / `P2025` 会被强制转换为 409 / 409 / 404，避免原始数据库错误泄露给客户端。
- **约束**：`message` 字段始终为字符串；`details` 可选且仅在非 `undefined` 时序列化。
- **约束**：429 与 413 的消息被硬编码覆盖为中文提示，不受上层传入 `message` 影响。
- **约束**：`main.ts` 中 body parser 的 `limit` 配置（json 12mb / urlencoded 1mb）与 413 映射配合，超出限制即走 413 路径。

## 5. 适用性

本仓库是一个 Node.js 全栈项目，后端使用 NestJS 并提供统一的异常处理机制，因此该类别完全适用（`applicable: true`）。