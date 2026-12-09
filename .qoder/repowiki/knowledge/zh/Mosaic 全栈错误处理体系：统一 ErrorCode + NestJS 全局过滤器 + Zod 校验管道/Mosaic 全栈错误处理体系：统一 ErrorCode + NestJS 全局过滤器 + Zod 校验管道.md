---
kind: error_handling
name: Mosaic 全栈错误处理体系：统一 ErrorCode + NestJS 全局过滤器 + Zod 校验管道
category: error_handling
scope:
    - '**'
source_files:
    - packages/shared/src/common.ts
    - packages/shared/src/index.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/pipes/zod-validation.pipe.ts
    - apps/api/src/common/auth/session.guard.ts
    - apps/api/src/common/admin-auth/admin-auth.guard.ts
    - apps/api/src/common/auth/csrf.guard.ts
    - apps/api/src/common/visibility/post-access.service.ts
    - apps/api/src/common/visibility/space-access.service.ts
    - apps/web/app/error.tsx
    - apps/web/app/not-found.tsx
---

## 1. 整体方案

Mosaic 的错误处理围绕「前后端共享的 `ErrorCode` 枚举」展开，后端使用 NestJS 的 `HttpException` 族 + 全局 `AllExceptionsFilter` 兜底，前端 Next.js 提供 `error.tsx` / `not-found.tsx` 两个全局错误页。所有业务错误码、错误响应体结构都定义在 `@maple/shared` 包中，由 API 与前端共同消费。

## 2. 核心文件与职责

- **契约层（`packages/shared/src/common.ts`）**
  - `ErrorCodeSchema`：用 zod enum 声明全部错误码（`VALIDATION_ERROR`、`UNAUTHORIZED`、`FORBIDDEN`、`NOT_FOUND`、`CONFLICT`、`RATE_LIMITED`、`SHARE_LOCKED`、`SHARE_EXPIRED`、`PAYLOAD_TOO_LARGE`、`INTERNAL_ERROR`），同时导出常量对象 `ErrorCode`，供代码以 `ErrorCode.NOT_FOUND` 形式使用。
  - `ApiErrorSchema`：定义统一错误响应体 `{ statusCode: number, code: ErrorCode, message: string, details?: unknown }`，类型 `ApiError` 被全局过滤器直接引用。
  - 该文件顶部注释明确说明：`@maple/shared` 是「前后端唯一的契约来源」，禁止两端各自假设字段。

- **全局异常捕获（`apps/api/src/common/filters/all-exceptions.filter.ts`）**
  - 使用 `@Catch()` 装饰器注册为全局 `ExceptionFilter`。
  - `STATUS_TO_CODE` 映射表把 HTTP 状态码映射到 `ErrorCode`（400→VALIDATION_ERROR、401→UNAUTHORIZED、403→FORBIDDEN、404→NOT_FOUND、409→CONFLICT、413→PAYLOAD_TOO_LARGE、429→RATE_LIMITED）。
  - 对 `HttpException`：优先取异常体中的 `code` 覆盖默认映射；`message` 从 `body.message` / `body.error` 归一化（字符串或字符串数组用 `；` 拼接）；`details` 透传。
  - 对 Prisma 原生异常：`P2002`（唯一约束冲突）→ 409 CONFLICT，`P2003`（外键限制）→ 409 CONFLICT，`P2025`（找不到记录）→ 404 NOT_FOUND；其余未知异常一律记日志并返回 500 INTERNAL_ERROR，**堆栈绝不返回给客户端**。
  - 对 429/413/≥500 的状态码强制覆写 `message` 为中文提示。

- **参数校验（`apps/api/src/common/pipes/zod-validation.pipe.ts`）**
  - 自定义 `PipeTransform`，失败时抛出 `BadRequestException`，携带 `code: ErrorCode.VALIDATION_ERROR` 与 `details: z.flattenError(result.error)`，使前端可直接定位字段级错误。
  - 解析结果通过 `markProvidedFields` 标记真实出现的字段，服务层据此区分「未提供」与「显式清空」。

- **认证守卫（`apps/api/src/common/auth/session.guard.ts`、`apps/api/src/common/admin-auth/admin-auth.guard.ts`、`apps/api/src/common/auth/csrf.guard.ts`）**
  - 登录态缺失 → `UnauthorizedException({ statusCode: 401, code: ErrorCode.UNAUTHORIZED, message })`。
  - CSRF 校验失败 → `ForbiddenException({ statusCode: 403, code: ErrorCode.FORBIDDEN, message })`。
  - 管理后台守卫额外注入 `req.admin` 上下文，并提供 `CurrentAdmin` 参数装饰器。

- **可见性判定（`apps/api/src/common/visibility/post-access.service.ts`、`space-access.service.ts`）**
  - 约定：**不可读一律抛 404，绝不 403**，避免向访客泄露资源存在性（见 `assertReadable` 注释）。
  - `assertReadable` / `assertWritable` 作为断言函数，传入 null/undefined 也返回 404，便于调用方统一处理。

- **前端错误页（`apps/web/app/error.tsx`、`apps/web/app/not-found.tsx`）**
  - `error.tsx`：Next.js 全局错误边界，打印原始错误到控制台（含 `digest`），展示重试按钮与返回首页链接。
  - `not-found.tsx`：统一 404 页面，注释说明匿名访问私密内容同样返回 404 是有意为之的安全设计。

## 3. 架构与约定

- **单一错误码源**：`ErrorCode` 只存在于 `@maple/shared`，API 侧通过 `import { ErrorCode } from '@maple/shared'` 使用，前端也可复用同一枚举做 UI 分支判断。
- **HTTP 状态码与业务 code 分离**：`statusCode` 表示网络语义，`code` 表示业务分类，两者由 `AllExceptionsFilter` 统一组装进 `ApiError`。
- **防御性兜底**：任何未被 `HttpException` 或已知 Prisma 错误处理的异常都会落到 `INTERNAL_ERROR`，且仅记录日志不暴露堆栈。
- **安全口径**：权限不足统一返回 404（而非 403），对外不泄露资源存在性；CSRF 失败才返回 403。
- **校验细节透传**：zod 校验失败通过 `details` 字段返回扁平化的字段错误，前端可据此高亮具体输入框。

## 4. 观察到的约束

- 所有业务错误必须给出精确的 `code`，`INTERNAL_ERROR` 仅用于兜底（见 `common.ts` 中 `INTERNAL_ERROR` 的注释说明）。
- 文章/空间的可见性判定必须经过 `PostAccessService` / `SpaceAccessService`，漏掉一处即可能暴露草稿或私密内容（见 `post-access.service.ts` 的警告注释）。
- 请求体校验统一走 `ZodValidationPipe`，禁止在控制器内手写 try/catch 抛错，以保证 `details` 格式一致。
- 前端不得自行构造错误响应结构，应消费 `@maple/shared` 导出的 `ApiError` 类型（见 `index.ts` 的契约注释）。