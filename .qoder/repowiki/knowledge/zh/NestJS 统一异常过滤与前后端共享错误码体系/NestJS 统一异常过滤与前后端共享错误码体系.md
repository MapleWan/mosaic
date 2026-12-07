---
kind: error_handling
name: NestJS 统一异常过滤与前后端共享错误码体系
category: error_handling
scope:
    - '**'
source_files:
    - packages/shared/src/common.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/http/request-context.ts
    - apps/web/app/error.tsx
    - apps/web/components/layout/page-error.tsx
    - apps/api/src/common/pipes/zod-validation.pipe.ts
    - apps/api/src/common/auth/csrf.guard.ts
    - apps/api/src/common/admin-auth/admin-auth.guard.ts
    - apps/api/src/modules/admin/admin.service.ts
---

## 1. 使用的框架与工具

- **后端（apps/api）**：基于 NestJS，使用其内置的 `HttpException` 子类（`BadRequestException`、`UnauthorizedException`、`ForbiddenException`、`NotFoundException`、`ConflictException`）抛出业务异常；通过全局 `@Catch()` 过滤器 `AllExceptionsFilter` 统一收敛。
- **前端（apps/web）**：Next.js App Router 的 `app/error.tsx` 作为全局错误边界，配合组件级 `PageError` 展示 API 返回的错误。
- **类型/契约（packages/shared）**：用 Zod 定义 `ErrorCodeSchema` 与 `ApiErrorSchema`，同时导出常量枚举 `ErrorCode` 供后端直接使用，保证前后端错误码一致。

## 2. 关键文件

- `packages/shared/src/common.ts` — 定义 `ErrorCodeSchema`（`VALIDATION_ERROR` / `UNAUTHORIZED` / `FORBIDDEN` / `NOT_FOUND` / `CONFLICT` / `RATE_LIMITED` / `SHARE_LOCKED` / `SHARE_EXPIRED` / `PAYLOAD_TOO_LARGE` / `INTERNAL_ERROR`）和 `ApiErrorSchema`（`statusCode` + `code` + `message` + `details?`）。
- `apps/api/src/common/filters/all-exceptions.filter.ts` — 全局异常过滤器，把异常归一化为 `{ statusCode, code, message, details? }` 响应体。
- `apps/api/src/common/http/request-context.ts` — 定义 `ViewerRequest`，在过滤器中用于读取请求方法/URL 以便日志记录。
- `apps/web/app/error.tsx` — Next.js 全局错误页，打印 `error.message` 与 `error.digest`，提供重试与返回首页按钮。
- `apps/web/components/layout/page-error.tsx` — 按 `ApiError.code` 映射中文提示（`NETWORK_ERROR` / `UNKNOWN` / `INTERNAL_ERROR` / `UNAUTHORIZED` / `FORBIDDEN` / `RATE_LIMITED`），并显示 `status` 与 `code`。

## 3. 架构与约定

### 3.1 后端异常分类与传播

- **HTTP 语义异常**：Controller / Guard / Pipe / Service 中直接 `throw new XxxException({ code, message, details })`。例如 `admin-auth.guard.ts` 抛 `UnauthorizedException`、`csrf.guard.ts` 抛 `ForbiddenException`、`zod-validation.pipe.ts` 抛 `BadRequestException`、`post-access.service.ts` 抛 `NotFoundException`、`admin.service.ts` 抛 `ConflictException`。
- **Prisma 底层异常**：`AllExceptionsFilter` 识别 `exception.code` 以 `P` 开头的 Prisma 错误码，做如下映射：
  - `P2002` → 409 `CONFLICT`（唯一约束冲突），`details` 取 `exception.meta`；
  - `P2003` → 409 `CONFLICT`（外键限制，如删除仍有文章的空间）；
  - `P2025` → 404 `NOT_FOUND`。
- **未知异常兜底**：非 `HttpException` 且非上述 Prisma 码时，仅写 `Logger.error`（含 request method/url 与堆栈），不向客户端暴露堆栈，最终返回 500 + `INTERNAL_ERROR`。
- **状态码到业务 code 的映射表**：`STATUS_TO_CODE` 将 400/401/403/404/409/413/429 分别映射为 `VALIDATION_ERROR` / `UNAUTHORIZED` / `FORBIDDEN` / `NOT_FOUND` / `CONFLICT` / `PAYLOAD_TOO_LARGE` / `RATE_LIMITED`；若异常体显式携带 `code` 则覆盖默认值。
- **消息规范化**：`normalizeMessage` 优先取 `body.message`，回退到 `body.error`，再回退到 HTTP 语义文案（429 固定为“请求过于频繁，请稍后再试”，413 固定为“请求体超过上限，请分批提交”）；`message` 支持字符串或字符串数组（数组用 `；` 拼接）。

### 3.2 前端错误呈现

- `app/error.tsx` 是 Next.js 全局错误边界，捕获渲染期异常，打印原始错误到控制台（注释说明生产可替换为上报），展示 `error.message` 与可选 `error.digest`，并提供“重试”和“返回首页”。
- `PageError` 组件接收 `ApiError`，按 `code` 查 `HINTS` 表给出可读提示，并显示 `status {error.status}` 与 `code`；对 `NETWORK_ERROR` 提示本地开发需启动 API。

### 3.3 共享契约

- `ErrorCode` 既是 Zod enum 又是 JS 对象常量（`ErrorCode.NOT_FOUND` 等），被过滤器与业务代码共同引用，避免硬编码字符串。
- `ApiError` 由 Zod schema 校验，确保响应体结构稳定。

## 4. 观察到的约定与约束

- **业务错误必须带精确 `code`**：`ErrorCodeSchema` 注释明确 `INTERNAL_ERROR` “仅兜底用，业务错误必须给出更精确的 code”。
- **所有异常最终经 `AllExceptionsFilter` 输出统一 JSON**：响应体形如 `{ statusCode, code, message, details? }`，见过滤器顶部注释。
- **Prisma 错误码 P2002/P2003/P2025 被显式处理**，其他 Prisma 错误走通用 500 分支。
- **5xx 消息一律对外隐藏细节**：过滤器中 `statusCode >= 500 ? '服务器内部错误' : message`，堆栈只入日志。
- **前端按 `code` 分场景提示**：`page-error.tsx` 的 `HINTS` 区分网络不可达、未知错误、服务端错误、未登录、无权限、限流等场景。
- **Guard / Pipe / Service 层统一使用 NestJS 内置异常类**，而非自定义 Error 子类；未见 `class XxxError extends Error` 模式。
- **未使用 `try/catch` 包裹业务调用**：从 grep 结果看，Service 层直接 `throw NotFoundException` 等，由过滤器统一兜底，未在各处重复 catch。
- **未使用 `panic/recover` 或 Node 的 `process.on('uncaughtException')`**：未发现相关 handler，依赖 NestJS 的异常管道。

## 5. 适用性

该仓库在后端有完整的统一异常过滤与错误码体系，在前端有对应的错误边界与展示组件，并通过共享包维持契约一致性，属于中等偏强的 error_handling 实现。