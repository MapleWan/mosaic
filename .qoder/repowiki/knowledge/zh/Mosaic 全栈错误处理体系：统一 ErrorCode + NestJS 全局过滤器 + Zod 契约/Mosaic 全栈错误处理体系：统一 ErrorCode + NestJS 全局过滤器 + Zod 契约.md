---
kind: error_handling
name: Mosaic 全栈错误处理体系：统一 ErrorCode + NestJS 全局过滤器 + Zod 契约
category: error_handling
scope:
    - '**'
source_files:
    - packages/shared/src/common.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/pipes/zod-validation.pipe.ts
    - apps/api/src/common/auth/csrf.guard.ts
    - apps/api/src/common/auth/session.guard.ts
    - apps/api/src/common/admin-auth/admin-auth.guard.ts
    - apps/api/src/common/visibility/post-access.service.ts
    - apps/api/src/common/visibility/space-access.service.ts
    - apps/web/components/layout/page-error.tsx
    - apps/web/app/error.tsx
---

## 1. 整体方案

本项目采用「后端集中定义错误码 → 全局 ExceptionFilter 归一化 → 前端按 code 展示」的三层结构，错误信息不直接透传给客户端，所有业务异常最终都收敛为统一的 `ApiError` JSON。

- **后端**：NestJS 应用，使用内置 `HttpException` 子类（`UnauthorizedException`、`ForbiddenException`、`BadRequestException`、`NotFoundException`）抛出业务错误；Prisma 原生错误通过 `P2002/P2003/P2025` 代码识别并映射为 HTTP 409/404。
- **契约层**：`packages/shared/src/common.ts` 用 Zod 枚举 `ErrorCodeSchema` 定义全部错误码，同时导出常量对象 `ErrorCode`（如 `ErrorCode.NOT_FOUND`），供前后端共享。
- **前端**：Next.js 主站与 Vue 管理后台均消费 `@maple/shared` 中的类型，按 `error.code` 选择用户可见文案。

## 2. 关键文件

| 文件 | 作用 |
| --- | --- |
| `packages/shared/src/common.ts` | 定义 `ErrorCodeSchema` / `ErrorCode` / `ApiErrorSchema` / `ApiError`，是错误契约的唯一来源 |
| `apps/api/src/common/filters/all-exceptions.filter.ts` | 全局 `@Catch()` 过滤器，统一输出 `{ statusCode, code, message, details? }` |
| `apps/api/src/common/pipes/zod-validation.pipe.ts` | 校验失败时抛 `BadRequestException` 并携带 `message` / `details` |
| `apps/api/src/common/auth/csrf.guard.ts` | CSRF 校验失败抛 `ForbiddenException` |
| `apps/api/src/common/auth/session.guard.ts` | 会话失效抛 `UnauthorizedException` |
| `apps/api/src/common/admin-auth/admin-auth.guard.ts` | 管理员鉴权失败抛 `UnauthorizedException` |
| `apps/api/src/common/visibility/*.service.ts` | 资源不存在抛 `NotFoundException` |
| `apps/web/components/layout/page-error.tsx` | 前端按 `error.code` 渲染可读提示（含 `NETWORK_ERROR` / `UNKNOWN` / `INTERNAL_ERROR` / `UNAUTHORIZED` / `FORBIDDEN` / `RATE_LIMITED`） |
| `apps/web/app/error.tsx` | Next.js 全局页面级错误兜底，打印到控制台并提供重试按钮 |

## 3. 架构与约定

### 3.1 错误码清单（`ErrorCodeSchema`）

```text
VALIDATION_ERROR, UNAUTHORIZED, FORBIDDEN, NOT_FOUND,
CONFLICT, RATE_LIMITED, SHARE_LOCKED, SHARE_EXPIRED,
PAYLOAD_TOO_LARGE, INTERNAL_ERROR
```

注释明确说明：`INTERNAL_ERROR` 仅用于兜底，业务错误必须给出更精确的 code。

### 3.2 响应体形状

`ApiErrorSchema` 规定字段：`statusCode: number`、`code: ErrorCode`、`message: string`、`details?: unknown`。`AllExceptionsFilter` 严格按此形状构造 payload。

### 3.3 状态码 → 错误码映射表

`STATUS_TO_CODE` 在过滤器内维护：

| HTTP 状态 | 业务 code |
| --- | --- |
| 400 BAD_REQUEST | VALIDATION_ERROR |
| 401 UNAUTHORIZED | UNAUTHORIZED |
| 403 FORBIDDEN | FORBIDDEN |
| 404 NOT_FOUND | NOT_FOUND |
| 409 CONFLICT | CONFLICT |
| 413 PAYLOAD_TOO_LARGE | PAYLOAD_TOO_LARGE |
| 429 TOO_MANY_REQUESTS | RATE_LIMITED |

### 3.4 Prisma 错误特殊处理

过滤器对非 `HttpException` 的异常做 `prismaErrorCode()` 判断：
- `P2002` → 409 CONFLICT，消息「资源已存在，请检查唯一字段」，`details` 取 `exception.meta`。
- `P2003` → 409 CONFLICT，消息「存在关联数据，无法完成操作」。
- `P2025` → 404 NOT_FOUND，消息「资源不存在」。
- 其他未知异常 → 500 INTERNAL_ERROR，仅写日志，**绝不返回给客户端**。

### 3.5 消息规范化

`normalizeMessage()` 接受字符串或字符串数组：字符串原样使用；数组过滤出字符串后以中文分号 `；` 拼接。若 body 中同时有 `code` / `message` / `error` 三个字段，优先取 `body.code` 覆盖默认 code，再依次尝试 `body.message` → `body.error` 作为 message。

### 3.6 固定文案覆盖

当 `statusCode === 429` 时强制 message = `请求过于频繁，请稍后再试`；当 `statusCode === 413` 时强制 message = `请求体超过上限，请分批提交`；当 `statusCode >= 500` 时强制 message = `服务器内部错误`。

### 3.7 前端侧呈现

- `PageError` 组件维护 `HINTS` 映射表，按 `error.code` 显示友好文案，并在底部展示 `status {error.status}` 与 `error.code` 等调试信息。
- `apps/web/app/error.tsx` 是 Next.js 全局错误页，捕获渲染期异常，打印到控制台（注释注明生产可替换为上报），提供「重试」和「返回首页」两个动作。

## 4. 约定与约束

- **错误码只有一处定义**：`packages/shared/src/common.ts` 中的 `ErrorCodeSchema` 是前后端唯一的契约来源（该文件顶部注释即声明「每个模块同时导出 zod schema 与 z.infer 推导类型，禁止两端各自假设字段」）。
- **HTTP 状态码与业务 code 分离**：控制器只负责设置 `@HttpCode(...)` 或抛 `HttpException`，具体 code 由 `STATUS_TO_CODE` 映射决定；若异常体显式带 `code` 则覆盖默认值。
- **5xx 不泄露堆栈**：过滤器对未知异常只调用 `this.logger.error(...)` 写入服务端日志，客户端拿到的永远是 `INTERNAL_ERROR` + 固定文案。
- **Prisma 错误必须被识别**：`P2002/P2003/P2025` 三种数据库约束错误被显式映射为语义化的 409/404，避免把底层 SQL 错误暴露给前端。
- **校验错误走管道而非 try/catch**：参数校验集中在 `zod-validation.pipe.ts`，失败时抛 `BadRequestException` 并附带 `message` / `details`，由全局过滤器统一收口。
- **前端按 code 分支，不解析 message**：`PageError` 的 `HINTS` 字典以 `error.code` 为键，`message` 仅作为 fallback，保证 UI 行为稳定。

## 5. 观察到的不足

- 错误码与 HTTP 状态码的映射关系硬编码在过滤器内，新增错误码时需同步更新两处（`ErrorCodeSchema` 与 `STATUS_TO_CODE`），没有自动校验机制。
- `ApiErrorSchema` 中 `details` 类型为 `unknown`，前端未做类型收窄，只能按需自行断言。
- 前端 `HINTS` 与后端 `ErrorCode` 之间没有编译期校验，新增错误码时容易遗漏对应文案。