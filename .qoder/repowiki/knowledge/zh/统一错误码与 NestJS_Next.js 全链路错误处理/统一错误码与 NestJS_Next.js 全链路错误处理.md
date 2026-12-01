---
kind: error_handling
name: 统一错误码与 NestJS/Next.js 全链路错误处理
category: error_handling
scope:
    - '**'
source_files:
    - packages/shared/src/common.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/pipes/zod-validation.pipe.ts
    - apps/api/src/common/auth/session.guard.ts
    - apps/api/src/common/auth/csrf.guard.ts
    - apps/api/src/common/visibility/post-access.service.ts
    - apps/api/src/common/visibility/space-access.service.ts
    - apps/web/lib/api/server.ts
    - apps/web/components/layout/page-error.tsx
    - apps/web/app/error.tsx
---

## 1. 整体方案

项目采用「共享契约 + 全局异常过滤器 + 前端统一封装」的分层错误处理体系：

- **后端（NestJS）**：业务代码抛出 `HttpException` 子类（`BadRequestException` / `UnauthorizedException` / `ForbiddenException` / `NotFoundException` / `ConflictException`），由全局 `AllExceptionsFilter` 统一捕获，映射为统一的 `{ statusCode, code, message, details? }` JSON 响应。
- **共享契约**：错误码枚举 `ErrorCode` 与响应体 schema `ApiErrorSchema` 定义在 `@maple/shared`，前后端共用同一份 zod schema 作为单一事实来源。
- **前端（Next.js）**：服务端通过 `lib/api/server.ts` 的 `request()` 把非 2xx 响应包装成自定义 `ApiError`；页面级使用 `PageError` 组件按 `code` 展示可读文案；全局 `app/error.tsx` 兜底渲染失败场景。

## 2. 关键文件

| 位置 | 作用 |
|---|---|
| `packages/shared/src/common.ts` | 定义 `ErrorCode` 枚举、`ApiErrorSchema` 与类型，是前后端共享的错误契约 |
| `apps/api/src/common/filters/all-exceptions.filter.ts` | NestJS 全局异常过滤器，所有异常的最终出口 |
| `apps/api/src/common/pipes/zod-validation.pipe.ts` | 参数校验失败时抛出 `BadRequestException` |
| `apps/api/src/common/auth/session.guard.ts` | 未登录时抛 `UnauthorizedException` |
| `apps/api/src/common/auth/csrf.guard.ts` | CSRF 校验失败抛 `ForbiddenException` |
| `apps/api/src/common/visibility/*.service.ts` | 可见性检查抛 `NotFoundException` |
| `apps/web/lib/api/server.ts` | 服务端 fetch 封装，构造 `ApiError`，404 转为 `null` 的 `apiGetOrNull` |
| `apps/web/components/layout/page-error.tsx` | 业务 API 错误的可读 UI 组件 |
| `apps/web/app/error.tsx` | Next.js App Router 全局错误页（页面渲染失败） |

## 3. 架构与约定

### 3.1 后端：HTTP 异常 → 统一错误体

`AllExceptionsFilter` 的处理顺序（见其注释与实现）：

1. 若异常是 `HttpException`：用状态码查 `STATUS_TO_CODE` 映射表得到默认 `code`，再读取异常 body 中的 `code` / `message` / `details` 覆盖。
2. 特殊状态码文案覆盖：`429` → `RATE_LIMITED` 且消息固定为「请求过于频繁，请稍后再试」；`413` → `PAYLOAD_TOO_LARGE` 且消息固定为「请求体超过上限，请分批提交」；`>=500` 一律显示「服务器内部错误」。
3. 若非 `HttpException`：识别 Prisma 错误码 `P2002`（唯一冲突→409）、`P2003`（外键限制→409）、`P2025`（找不到记录→404），其余未知异常仅写日志，不向客户端泄露堆栈。
4. 最终输出 `ApiError` 结构：`statusCode`、`code`、`message`、可选 `details`。

业务层只负责抛 `HttpException` 子类，不再关心 HTTP 细节。例如：

- `auth.service.ts`：认证失败抛 `UnauthorizedException({ code: ErrorCode.UNAUTHORIZED })`
- `posts.service.ts`：重复创建抛 `ConflictException({ code: ErrorCode.CONFLICT })`
- `images.controller.ts`：非法上传抛 `BadRequestException({ code: ErrorCode.VALIDATION_ERROR })`

### 3.2 共享错误码

`ErrorCode` 枚举值（来自 `packages/shared/src/common.ts`）：

`VALIDATION_ERROR` | `UNAUTHORIZED` | `FORBIDDEN` | `NOT_FOUND` | `CONFLICT` | `RATE_LIMITED` | `SHARE_LOCKED` | `SHARE_EXPIRED` | `PAYLOAD_TOO_LARGE` | `INTERNAL_ERROR`

其中 `INTERNAL_ERROR` 被注释为「未预期异常（500）；仅兜底用，业务错误必须给出更精确的 code」——这是文档化的约束。

### 3.3 前端：API 错误 → 用户可读 UI

`lib/api/server.ts` 的 `request()` 对网络异常直接抛 `ApiError(503, 'NETWORK_ERROR', ...)`；对非 2xx 响应调用 `toApiError()` 解析后端返回的 `{ code, message, details }`。`apiGetOrNull` 将 404 转换为 `null`，供页面自行决定 `notFound()`。

`PageError` 组件维护一个 `HINTS` 映射，把 `NETWORK_ERROR` / `UNKNOWN` / `INTERNAL_ERROR` / `UNAUTHORIZED` / `FORBIDDEN` / `RATE_LIMITED` 等 code 翻译成面向用户的中文提示，并附带 status 与 code 行。

`app/error.tsx` 是 Next.js 全局错误边界，用于页面渲染阶段抛出的异常（如 RSC 数据获取失败），提供「重试」和「返回首页」两个动作。

## 4. 观察到的约定与约束

- **业务代码不直接操作 HTTP 状态码**：所有业务分支通过 `throw new XxxException(...)` 表达语义，状态码由 `AllExceptionsFilter` 根据异常类型推断。
- **错误码集中管理**：新增错误语义应先在 `packages/shared/src/common.ts` 的 `ErrorCodeSchema` 中声明，再由后端过滤器与前端 `HINTS` 补充处理。
- **Prisma 错误被显式翻译**：`P2002`、`P2003`、`P2025` 分别映射为 `CONFLICT` / `CONFLICT` / `NOT_FOUND`，避免数据库错误码泄漏到客户端。
- **5xx 不暴露堆栈**：未知异常仅写入 `Logger.error`，对外统一返回 `INTERNAL_ERROR`。
- **404 的特殊处理**：服务端 `apiGetOrNull` 将 404 视为「没有」而非异常，允许页面调用 `notFound()` 走 Next.js 的 `not-found.tsx` 流程。
- **前端错误文案分层**：`PageError.HINTS` 提供业务级可读提示，`error.tsx` 提供运行时渲染失败的兜底界面，两者职责分离。
- **zod 校验错误统一化**：`zod-validation.pipe.ts` 将 zod 校验失败包装为 `BadRequestException`，使参数校验错误与其他 400 错误共享同一响应格式。