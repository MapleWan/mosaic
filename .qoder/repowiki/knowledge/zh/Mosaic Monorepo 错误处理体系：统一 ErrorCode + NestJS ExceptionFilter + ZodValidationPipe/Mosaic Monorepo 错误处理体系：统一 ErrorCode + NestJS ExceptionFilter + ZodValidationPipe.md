---
kind: error_handling
name: Mosaic Monorepo 错误处理体系：统一 ErrorCode + NestJS ExceptionFilter + ZodValidationPipe
category: error_handling
scope:
    - '**'
source_files:
    - packages/shared/src/common.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/pipes/zod-validation.pipe.ts
    - apps/api/src/modules/auth/auth.service.ts
    - apps/web/app/error.tsx
    - apps/web/app/not-found.tsx
---

## 1. 总体方案

Mosaic 在 API 层采用 **NestJS 异常体系 + 全局 ExceptionFilter**，在前端 Next.js 使用 App Router 的 `error.tsx` / `not-found.tsx` 作为兜底。跨模块的错误契约（错误码、错误体结构）集中在 `packages/shared/src/common.ts`，通过 zod schema 暴露给前后端共享。

核心流程：
- 业务代码抛出 NestJS 内置异常（`BadRequestException` / `UnauthorizedException` / `ForbiddenException` / `NotFoundException` / `HttpException`），并附带 `{ statusCode, code, message, details? }` 对象。
- `AllExceptionsFilter` 捕获所有未处理异常，将 HTTP 状态码映射为统一的 `ErrorCode`，并将 Prisma 原生错误码（P2002/P2003/P2025）翻译为业务语义。
- 未知异常一律返回 500 `INTERNAL_ERROR`，堆栈仅写入服务端日志，绝不透传给客户端。
- 前端通过 `@maple/shared` 中的 `ApiErrorSchema` 对响应进行类型校验，并在渲染失败时展示 `error.tsx`。

## 2. 关键文件与包

| 文件 | 职责 |
|---|---|
| `packages/shared/src/common.ts` | 定义 `ErrorCodeSchema`（枚举）、`ApiErrorSchema`（统一错误体）、`Viewer`/`Visibility` 等跨端契约 |
| `apps/api/src/common/filters/all-exceptions.filter.ts` | 全局 `@Catch()` 过滤器，HTTP → ErrorCode 映射、Prisma 错误翻译、5xx 消息脱敏 |
| `apps/api/src/common/pipes/zod-validation.pipe.ts` | 基于 zod 的参数校验管道，失败抛 `BadRequestException`，`details` 为 `z.flattenError` 结果 |
| `apps/api/src/modules/auth/auth.service.ts` | 业务异常示例：登录失败统一 `UNAUTHORIZED`（防账号枚举）、改密失败用 `VALIDATION_ERROR` |
| `apps/web/app/error.tsx` | Next.js 全局渲染错误页，显示 `error.message` 与 `digest`，提供重试按钮 |
| `apps/web/app/not-found.tsx` | 404 页面，注释说明匿名访问私密资源也返回 404（不泄露存在性） |

## 3. 架构与约定

### 3.1 统一错误码（`ErrorCode`）

`packages/shared/src/common.ts` 用 zod enum 声明全部合法错误码：

```
VALIDATION_ERROR | UNAUTHORIZED | FORBIDDEN | NOT_FOUND | CONFLICT | RATE_LIMITED | SHARE_LOCKED | SHARE_EXPIRED | PAYLOAD_TOO_LARGE | INTERNAL_ERROR
```

注释明确约束：`INTERNAL_ERROR` 是“未预期异常（500）；仅兜底用，业务错误必须给出更精确的 code”。这意味着业务分支不能随意返回 500——应抛出对应语义的 NestJS 异常，让过滤器映射到更细粒度的 code。

### 3.2 统一错误体（`ApiError`）

```ts
export const ApiErrorSchema = z.object({
  statusCode: z.number().int(),
  code: ErrorCodeSchema,
  message: z.string(),
  details: z.unknown().optional(),
});
```

API 侧由 `AllExceptionsFilter` 构造该结构；前端可通过 zod 校验响应体，确保两端契约一致。

### 3.3 全局异常过滤策略

`all-exceptions.filter.ts` 中维护 `STATUS_TO_CODE` 映射表，把常见 HTTP 状态码归一化：

| HTTP 状态 | 业务 code |
|---|---|
| 400 | `VALIDATION_ERROR` |
| 401 | `UNAUTHORIZED` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` |
| 409 | `CONFLICT` |
| 413 | `PAYLOAD_TOO_LARGE` |
| 429 | `RATE_LIMITED` |
| 5xx | `INTERNAL_ERROR` |

对非 `HttpException` 的原始异常，过滤器识别 Prisma 错误码：
- `P2002`（唯一约束冲突）→ 409 `CONFLICT`，message 提示“资源已存在”
- `P2003`（外键约束）→ 409 `CONFLICT`，message 提示“存在关联数据，无法完成操作”
- `P2025`（记录不存在）→ 404 `NOT_FOUND`
- 其他未知异常 → 500 `INTERNAL_ERROR`，仅写日志，不返回堆栈

同时，429 和 413 的消息被硬编码覆盖为中文友好文案（“请求过于频繁，请稍后再试”、“请求体超过上限，请分批提交”），5xx 一律覆写为“服务器内部错误”，实现错误信息脱敏。

### 3.4 参数校验管道

`ZodValidationPipe` 包装任意 zod schema，在校验失败时抛出带结构化 `details` 的 `BadRequestException`：

```ts
throw new BadRequestException({
  statusCode: 400,
  code: ErrorCode.VALIDATION_ERROR,
  message: '请求参数校验失败',
  details: z.flattenError(result.error),
});
```

此外，它还会调用 `markProvidedFields` 标记请求体中真实出现的字段，使服务层能区分“未提供”和“显式清空”，避免 zod 默认值污染数据库写入。

### 3.5 业务异常模式

业务代码遵循“抛异常而非返回错误对象”的模式。例如 `auth.service.ts`：
- 登录失败统一返回 `UNAUTHORIZED`，且用户名不存在与密码错误走同一分支（含 dummy hash 防御时序侧信道），避免账号枚举。
- 改密时旧密码不正确返回 `VALIDATION_ERROR`，`details` 包含 `fieldErrors.currentPassword`，前端可直接定位字段。

可见性检查（`post-access.service.ts`、`space-access.service.ts`）则抛出 `NotFoundException`，由过滤器映射为 404 `NOT_FOUND`。

### 3.6 前端错误处理

Next.js App Router 的 `error.tsx` 捕获运行时渲染错误，打印 `console.error("[maple] 页面渲染失败", error)`，并展示 `error.message` 与 `error.digest`，提供“重试”和“返回首页”两个动作。

`not-found.tsx` 的注释明确表达安全设计：匿名访问私密资源也返回 404，“不透露存在性，这是有意的”。这与后端统一 404 的策略保持一致。

## 4. 约定与约束

- **错误码来源单一**：所有 `code` 值必须来自 `@maple/shared` 的 `ErrorCode` 枚举，禁止手写字符串字面量。
- **业务错误不得返回 500**：`ErrorCode.INTERNAL_ERROR` 的注释明确要求“仅兜底用，业务错误必须给出更精确的 code”，由 `AllExceptionsFilter` 强制保证——只有未被识别的原始异常才会落到 500。
- **敏感信息不出 API**：5xx 响应的 `message` 被过滤器覆写为“服务器内部错误”，原始堆栈只写入服务端 Logger，不进入 JSON 响应。
- **Prisma 错误必须翻译**：P2002/P2003/P2025 在过滤器中被显式翻译为业务语义，业务层不应直接暴露 Prisma 错误码。
- **参数校验走管道**：Controller 入参统一经 `ZodValidationPipe`，校验失败自动产出 `VALIDATION_ERROR` + 扁平化字段错误，避免各 Controller 重复拼装错误体。
- **前端契约同步**：`ApiErrorSchema` 与 `ErrorCodeSchema` 位于共享包，前后端共用 zod 类型，任何新增错误码需同时更新 schema 与过滤器映射表。
- **404 不泄露存在性**：匿名访问私密资源与真正 404 返回相同响应，这是 `not-found.tsx` 注释中明确的设计意图。