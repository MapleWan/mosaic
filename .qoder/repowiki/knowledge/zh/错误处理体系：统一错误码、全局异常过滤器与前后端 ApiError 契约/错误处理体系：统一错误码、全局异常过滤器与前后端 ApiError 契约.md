---
kind: error_handling
name: 错误处理体系：统一错误码、全局异常过滤器与前后端 ApiError 契约
category: error_handling
scope:
    - '**'
source_files:
    - packages/shared/src/common.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/pipes/zod-validation.pipe.ts
    - apps/web/lib/api/server.ts
    - apps/api/src/modules/auth/auth.service.ts
---

## 1. 整体方案

本项目采用「NestJS 全局异常过滤器 + Zod 校验管道 + 共享错误码枚举」的三层结构，配合 Next.js 服务端 `ApiError` 类完成跨进程的错误传播。

- 后端（`apps/api`）：所有未捕获异常由 `AllExceptionsFilter` 统一收敛；业务层通过抛出 NestJS 内置 `HttpException` 子类（`UnauthorizedException` / `ForbiddenException` / `BadRequestException` / `NotFoundException`）表达语义化错误。
- 契约层（`packages/shared`）：`ErrorCodeSchema` 是唯一错误码来源，`ApiErrorSchema` 定义统一响应体 `{ statusCode, code, message, details? }`。
- 前端（`apps/web`）：`lib/api/server.ts` 中的 `ApiError` 类解析后端 JSON，把非 2xx 响应转换为结构化错误对象，并提供 `apiGetOrNull` 等辅助函数把 404 转为 `null`。

## 2. 关键文件

- `packages/shared/src/common.ts` — 定义 `ErrorCodeSchema`（`VALIDATION_ERROR` / `UNAUTHORIZED` / `FORBIDDEN` / `NOT_FOUND` / `CONFLICT` / `RATE_LIMITED` / `SHARE_LOCKED` / `SHARE_EXPIRED` / `PAYLOAD_TOO_LARGE` / `INTERNAL_ERROR`）与 `ApiErrorSchema`。
- `apps/api/src/common/filters/all-exceptions.filter.ts` — `@Catch()` 全局过滤器，负责 HTTP 状态码 → 业务 code 映射、Prisma 错误码翻译、未知异常日志记录。
- `apps/api/src/common/pipes/zod-validation.pipe.ts` — 参数校验失败抛 `BadRequestException`，`details` 为 `z.flattenError` 结果。
- `apps/web/lib/api/server.ts` — 客户端 `ApiError` 类与 `toApiError(response)` 解析器。

## 3. 架构与约定

### 3.1 后端错误分类与映射

`STATUS_TO_CODE` 表在 `all-exceptions.filter.ts` 中维护 HTTP 状态码到 `ErrorCode` 的映射：

| HTTP 状态 | 业务 code |
|---|---|
| 400 BAD_REQUEST | VALIDATION_ERROR |
| 401 UNAUTHORIZED | UNAUTHORIZED |
| 403 FORBIDDEN | FORBIDDEN |
| 404 NOT_FOUND | NOT_FOUND |
| 409 CONFLICT | CONFLICT |
| 413 PAYLOAD_TOO_LARGE | PAYLOAD_TOO_LARGE |
| 429 TOO_MANY_REQUESTS | RATE_LIMITED |

对 `HttpException`，过滤器优先使用异常体中显式传入的 `code` 覆盖默认映射；`message` 从 `body.message` / `body.error` 归一化，5xx 一律改写为 `'服务器内部错误'`，`TOO_MANY_REQUESTS` 和 `PAYLOAD_TOO_LARGE` 有固定中文文案。

对 Prisma 异常，按 `exception.code` 前缀 `P` 识别：
- `P2002` → 409 `CONFLICT`（唯一约束冲突），`details` 携带 `exception.meta`。
- `P2003` → 409 `CONFLICT`（外键约束），提示 `存在关联数据，无法完成操作`。
- `P2025` → 404 `NOT_FOUND`。
- 其他 Prisma 错误走 else 分支，仅记录日志，不返回堆栈给客户端。

### 3.2 业务层抛错约定

服务层与守卫统一抛出带字面量对象的 NestJS 异常，例如：

```ts
throw new UnauthorizedException({
  statusCode: 401,
  code: ErrorCode.UNAUTHORIZED,
  message: '用户名或密码错误',
});
```

`ZodValidationPipe` 在校验失败时抛出 `BadRequestException`，并把 `z.flattenError(result.error)` 放入 `details`，使前端可直接定位字段。

### 3.3 前端错误处理

`apps/web/lib/api/server.ts` 中：
- `ApiError extends Error`，属性 `status` / `code` / `details`，并暴露 `isNotFound` getter（`status === 404`）。
- `toApiError(response)` 尝试解析 JSON 错误体，若 `data.code` 是字符串则覆盖默认 `UNKNOWN`。
- 网络异常（fetch 抛错）→ `ApiError(503, 'NETWORK_ERROR', ...)`。
- `apiGetOrNull` 把 404 静默转为 `null`，其余错误继续上抛。

页面级错误由 Next.js App Router 的 `app/error.tsx` 与 `app/not-found.tsx` 兜底，`loading.tsx` 提供骨架屏。管理后台（Vue SPA）通过 `apps/admin/src/api/client.ts` 以类似方式消费 `/api` 同源接口。

## 4. 观察到的约定与约束

- **错误码唯一来源**：`packages/shared/src/common.ts` 中的 `ErrorCodeSchema` 是前后端共享的唯一错误码枚举，禁止两端各自假设字段（见该文件顶部注释）。
- **统一响应体**：所有 API 错误响应必须遵循 `ApiErrorSchema` 的 `{ statusCode, code, message, details? }` 形状，由 `AllExceptionsFilter` 强制输出。
- **5xx 不泄露细节**：`all-exceptions.filter.ts` 中 `statusCode >= 500` 时 `message` 被改写为 `'服务器内部错误'`，且未知异常的 `stack` 只写入 `Logger`，绝不返回给客户端。
- **Prisma 错误必须翻译**：`P2002` / `P2003` / `P2025` 被显式映射为 409/409/404，避免把数据库实现细节暴露给调用方。
- **登录失败不区分原因**：`auth.service.ts` 中用户不存在与密码错误统一返回同一句 `'用户名或密码错误'`，并使用 dummy argon2 hash 保证响应时间一致，防止账号枚举侧信道。
- **校验失败带字段详情**：`ZodValidationPipe` 始终把 `z.flattenError` 结果放入 `details`，便于前端渲染字段级错误。
- **404 特殊处理**：前端 `apiGetOrNull` 把 404 视为“没有”而非异常，由页面决定 `notFound()` 行为。
- **限流与超大请求体**：`TOO_MANY_REQUESTS` 与 `PAYLOAD_TOO_LARGE` 有固定的中文提示文案，分别对应 `RATE_LIMITED` 与 `PAYLOAD_TOO_LARGE` 错误码。

## 5. 适用性说明

该仓库是一个全栈项目（NestJS + Next.js + Vue SPA），错误处理贯穿后端过滤器、中间件/守卫、校验管道以及前后端 SDK，属于高信号、已落地的系统性设计，因此本类别适用且置信度为 high。
