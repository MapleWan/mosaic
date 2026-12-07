---
kind: error_handling
name: NestJS 统一异常过滤与 Zod 校验错误码体系
category: error_handling
scope:
    - '**'
source_files:
    - packages/shared/src/common.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/pipes/zod-validation.pipe.ts
    - apps/api/src/app.module.ts
    - apps/api/src/common/auth/csrf.guard.ts
    - apps/api/src/common/admin-auth/admin-auth.guard.ts
    - apps/api/src/common/visibility/post-access.service.ts
    - apps/api/src/common/visibility/space-access.service.ts
    - apps/api/src/modules/images/images.service.ts
    - apps/api/src/modules/images/s3.service.ts
---

## 1. 整体方案

Mosaic 的 API（`apps/api`）基于 NestJS，采用「**全局 ExceptionFilter + 业务 HttpException + 共享 ErrorCode 枚举**」三层结构处理错误：

- **统一响应体**：所有错误以 `{ statusCode, code, message, details? }` 返回，类型由 `packages/shared/src/common.ts` 中的 `ApiErrorSchema` 定义。
- **统一错误码**：`ErrorCode` 是 `z.enum([...])` 生成的字面量联合类型，取值包括 `VALIDATION_ERROR`、`UNAUTHORIZED`、`FORBIDDEN`、`NOT_FOUND`、`CONFLICT`、`RATE_LIMITED`、`SHARE_LOCKED`、`SHARE_EXPIRED`、`PAYLOAD_TOO_LARGE`、`INTERNAL_ERROR`。常量形式 `ErrorCode.NOT_FOUND` 可直接使用。
- **全局兜底**：`AllExceptionsFilter` 通过 `APP_FILTER` 注册为全局过滤器，捕获所有未处理异常并归一化为上述响应体。

## 2. 关键文件

| 文件 | 职责 |
|---|---|
| `packages/shared/src/common.ts` | 定义 `ErrorCodeSchema` / `ErrorCode` / `ApiErrorSchema` / `ApiError` |
| `apps/api/src/common/filters/all-exceptions.filter.ts` | 全局 `@Catch()` 过滤器，HTTP 状态 → 业务 code 映射、Prisma 错误码识别、5xx 消息脱敏 |
| `apps/api/src/common/pipes/zod-validation.pipe.ts` | Zod 校验管道，失败抛 `BadRequestException` 并附带 `details: z.flattenError(...)` |
| `apps/api/src/app.module.ts` | 通过 `APP_FILTER` 注入 `AllExceptionsFilter` |
| `apps/api/src/common/auth/csrf.guard.ts` | CSRF 守卫抛 `ForbiddenException({ code: ErrorCode.FORBIDDEN })` |
| `apps/api/src/common/admin-auth/admin-auth.guard.ts` | 管理后台鉴权守卫抛 `UnauthorizedException({ code: ErrorCode.UNAUTHORIZED })` |
| `apps/api/src/common/visibility/*.service.ts` | 可见性检查抛 `NotFoundException({ code: ... })` |
| `apps/api/src/modules/**/*.service.ts` | 业务层抛出 `UnauthorizedException` / `NotFoundException` / `ConflictException` / `BadRequestException` |

## 3. 架构与约定

### 3.1 全局异常过滤器 `AllExceptionsFilter`

- 对 `HttpException` 子类：按 `getStatus()` 查 `STATUS_TO_CODE` 表（400→`VALIDATION_ERROR`、401→`UNAUTHORIZED`、403→`FORBIDDEN`、404→`NOT_FOUND`、409→`CONFLICT`、413→`PAYLOAD_TOO_LARGE`、429→`RATE_LIMITED`），若异常 body 显式携带 `code` 则覆盖；`message` 优先取 body.message/body.error，5xx 一律改写为 `'服务器内部错误'`；`details` 透传 body.details。
- 对非 `HttpException`：检测 Prisma 错误码——`P2002`（唯一冲突）→ 409 `CONFLICT`，`P2003`（外键约束）→ 409 `CONFLICT`，`P2025`（找不到记录）→ 404 `NOT_FOUND`；其余未知异常仅写日志（`Logger.error`，含 method/url/stack），不向客户端暴露堆栈。
- 最终统一构造 `ApiError` 并通过 `response.status(statusCode).json(payload)` 返回。

### 3.2 校验管道 `ZodValidationPipe`

- 在 Controller 参数上以 `@Body(new ZodValidationPipe(LoginInputSchema))` 使用。
- 校验失败抛 `BadRequestException`，body 中 `code` 固定为 `ErrorCode.VALIDATION_ERROR`，`details` 为 `z.flattenError(result.error)`（字段级扁平错误），便于前端直接定位字段。
- 成功时调用 `markProvidedFields` 标记请求体真实出现的键集，供服务层区分「未提供」与「显式清空」。

### 3.3 业务层抛错约定

- 鉴权失败：`UnauthorizedException({ code: ErrorCode.UNAUTHORIZED, message: '...' })`。
- 权限不足：`ForbiddenException({ code: ErrorCode.FORBIDDEN, message: '...' })`。
- 资源不存在：`NotFoundException({ code: ErrorCode.NOT_FOUND, message: '...' })`。
- 冲突：`ConflictException({ code: ErrorCode.CONFLICT, message: '...' })`。
- 参数非法：`BadRequestException({ code: ErrorCode.VALIDATION_ERROR, message: '...', details: ... })`。
- 限流：由 `ThrottlerGuard` 触发 429，经过滤器映射为 `RATE_LIMITED`。

### 3.4 外部 I/O 的错误处理

- S3 / 图片上传等外部调用使用 `try/catch` 包裹，捕获后转换为业务语义的 `HttpException`（如 `images.service.ts`、`s3.service.ts`），避免原始网络异常泄漏。
- 搜索索引、导入等异步任务也各自 try/catch，保证单条失败不影响整体流程。

## 4. 约定与约束

- **错误码必须来自 `@maple/shared` 的 `ErrorCode`**：所有 `HttpException` 的 body.code 都引用该枚举，确保前后端一致。
- **5xx 消息脱敏**：`AllExceptionsFilter` 对 `statusCode >= 500` 强制将 message 设为 `'服务器内部错误'`，原始堆栈只写入日志，绝不返回给客户端。
- **Prisma 错误码到 HTTP 语义的映射**：`P2002`/`P2003` → 409 CONFLICT，`P2025` → 404 NOT_FOUND，使数据库约束错误以可读的业务错误呈现。
- **校验错误必须带 `details`**：`ZodValidationPipe` 始终输出 `z.flattenError(...)`，前端可据此渲染字段级提示。
- **全局过滤器注册位置**：`app.module.ts` 中通过 `APP_FILTER` 注入 `AllExceptionsFilter`，无需在每个模块重复配置。
- **未预期异常不得向上冒泡**：过滤器 catch 分支中对未知异常只做日志记录，保证接口始终返回结构化 `ApiError`。

## 5. 前端侧

- Next.js 应用（`apps/web`）提供 `error.tsx`、`not-found.tsx`、`loading.tsx` 作为路由级错误边界；布局组件 `components/layout/page-error.tsx` 用于页面内错误展示。
- 管理后台（`apps/admin`）通过 `src/api/client.ts` 调用 API，错误由后端统一 `ApiError` 结构处理。

## 6. 未观察到的模式

- 未发现自定义 `Error` 子类或 `panic/recover` 风格的全局恢复逻辑（Node.js 无 panic）。
- 未发现独立的 `errors/` 目录或集中式 error-code 常量文件（错误码集中在 `packages/shared/src/common.ts`）。