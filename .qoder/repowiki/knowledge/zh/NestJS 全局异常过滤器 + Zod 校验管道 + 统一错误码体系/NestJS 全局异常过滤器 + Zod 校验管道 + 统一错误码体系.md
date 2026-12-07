---
kind: error_handling
name: NestJS 全局异常过滤器 + Zod 校验管道 + 统一错误码体系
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
    - apps/api/src/modules/auth/auth.controller.ts
    - apps/api/src/modules/images/images.service.ts
    - apps/web/app/error.tsx
    - apps/web/app/not-found.tsx
---

## 1. 整体方案

后端基于 NestJS，采用「业务层抛标准 HttpException → 全局 `AllExceptionsFilter` 统一收敛 → 返回 `{ statusCode, code, message, details? }`」的三层结构。错误码与响应体 schema 定义在共享包 `packages/shared/src/common.ts`，由前后端共同消费。

前端 Next.js 使用 App Router 的 `app/error.tsx`（全局渲染错误）和 `app/not-found.tsx`（404 页面）作为客户端侧兜底。

## 2. 关键文件

- `apps/api/src/common/filters/all-exceptions.filter.ts` — 全局异常捕获器，唯一对外暴露错误体的地方
- `packages/shared/src/common.ts` — `ErrorCodeSchema`、`ApiErrorSchema`、`ErrorCode` 常量枚举
- `apps/api/src/common/pipes/zod-validation.pipe.ts` — Zod 校验失败时抛 `BadRequestException`
- `apps/api/src/common/auth/csrf.guard.ts`、`session.guard.ts`、`admin-auth.guard.ts` — 鉴权守卫抛 `ForbiddenException` / `UnauthorizedException`
- `apps/api/src/modules/*/` 下的 service/controller — 业务层抛出 `NotFoundException` / `UnauthorizedException` / `BadRequestException` 等
- `apps/web/app/error.tsx`、`apps/web/app/not-found.tsx` — 前端全局错误页

## 3. 架构与约定

### 3.1 统一错误响应体
`ApiErrorSchema` 定义字段：`statusCode: number`、`code: ErrorCode`、`message: string`、`details?: unknown`。所有 HTTP 错误最终都通过 `response.status(statusCode).json(payload)` 输出该结构。

### 3.2 错误码枚举
`ErrorCodeSchema` 是 zod enum，取值包括：`VALIDATION_ERROR`、`UNAUTHORIZED`、`FORBIDDEN`、`NOT_FOUND`、`CONFLICT`、`RATE_LIMITED`、`SHARE_LOCKED`、`SHARE_EXPIRED`、`PAYLOAD_TOO_LARGE`、`INTERNAL_ERROR`。同时导出 `ErrorCode` 常量对象（如 `ErrorCode.NOT_FOUND`），便于直接引用。

### 3.3 状态码到业务 code 的映射
`STATUS_TO_CODE` 把 HTTP 状态码映射为业务 code：
- 400 → `VALIDATION_ERROR`
- 401 → `UNAUTHORIZED`
- 403 → `FORBIDDEN`
- 404 → `NOT_FOUND`
- 409 → `CONFLICT`
- 413 → `PAYLOAD_TOO_LARGE`
- 429 → `RATE_LIMITED`

若异常 body 中显式提供了 `code`，则覆盖默认映射；否则回退到上述表。

### 3.4 Prisma 错误特殊处理
`prismaErrorCode()` 识别以 `P` 开头的 `exception.code`，并做语义化转换：
- `P2002`（唯一约束冲突）→ 409 `CONFLICT`，message = "资源已存在，请检查唯一字段"
- `P2003`（外键约束）→ 409 `CONFLICT`，message = "存在关联数据，无法完成操作"
- `P2025`（记录不存在）→ 404 `NOT_FOUND`，message = "资源不存在"

### 3.5 未知异常兜底
对既非 `HttpException` 也非已知 Prisma 错误的异常，仅通过 `Logger.error` 写入堆栈日志，**绝不把堆栈或原始异常内容返回给客户端**，统一返回 500 `INTERNAL_ERROR`。

### 3.6 消息规范化
`normalizeMessage()` 从异常 body 中提取 `message` 或 `error` 字符串；若为数组则过滤出字符串并用中文分号 `；` 拼接。对于 429/413/≥500 的状态码，强制覆盖为固定中文提示（"请求过于频繁，请稍后再试" / "请求体超过上限，请分批提交" / "服务器内部错误"）。

### 3.7 校验管道
`ZodValidationPipe` 在 `safeParse` 失败时抛 `BadRequestException`，携带 `code: ErrorCode.VALIDATION_ERROR` 与 `details: z.flattenError(result.error)`，使前端可直接定位字段级错误。

### 3.8 业务层抛错方式
各模块通过 `throw new UnauthorizedException({ statusCode, code, message })`、`throw new NotFoundException({ ... })`、`throw new BadRequestException({ ... })` 等方式抛错，均遵循同一 payload 形状，由全局 filter 统一收敛。例如 `auth.controller.ts` 中未登录时抛 `UnauthorizedException`，`images.service.ts` 中参数非法时抛 `BadRequestException`。

### 3.9 前端错误处理
- `app/error.tsx`：捕获运行时渲染错误，打印到控制台，展示 `error.message` 与可选 `digest`，提供重试按钮与返回首页链接。
- `app/not-found.tsx`：硬编码 404 文案，注释说明匿名访问私密资源也返回 404 是有意为之（不泄露存在性）。

## 4. 观察到的约定与约束

- **约定**：所有 HTTP 错误必须经过 `AllExceptionsFilter`，业务层只负责抛带 `code` 的 `HttpException` 子类，不得自行构造 JSON 响应。
- **约定**：错误码必须来自 `ErrorCodeSchema` 枚举，新增错误需先在 `common.ts` 注册，否则类型检查会报错。
- **约定**：`INTERNAL_ERROR` 仅用于未预期异常兜底，业务错误应给出更精确的 code（见 `common.ts` 注释）。
- **约束**：Prisma 错误 `P2002/P2003/P2025` 被强制转换为 409/409/404，避免向客户端暴露数据库细节。
- **约束**：未知异常的堆栈信息只写日志，不返回给客户端（filter 第 115–120 行）。
- **约束**：429/413/≥500 的状态码对应的 message 会被强制覆盖为固定中文文案，防止上游传入敏感或英文提示。
- **约束**：`ZodValidationPipe` 会把 `z.flattenError` 结果放入 `details`，前端据此做字段级高亮。
- **约束**：前端 404 对匿名访客与私密资源一视同仁，不泄露资源是否存在（见 `not-found.tsx` 注释）。