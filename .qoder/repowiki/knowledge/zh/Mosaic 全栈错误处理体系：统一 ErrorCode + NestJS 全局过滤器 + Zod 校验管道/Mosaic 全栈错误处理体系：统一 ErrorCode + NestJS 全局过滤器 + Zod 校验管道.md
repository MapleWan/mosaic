---
kind: error_handling
name: Mosaic 全栈错误处理体系：统一 ErrorCode + NestJS 全局过滤器 + Zod 校验管道
category: error_handling
scope:
    - '**'
source_files:
    - packages/shared/src/common.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/pipes/zod-validation.pipe.ts
    - apps/api/src/common/crypto/secret-box.ts
    - apps/api/src/main.ts
    - apps/web/app/error.tsx
    - apps/web/components/layout/page-error.tsx
---

## 1. 整体方案

Mosaic 采用「共享契约 + 全局异常过滤器 + 领域自定义 Error」三层结构，把后端 NestJS API、前端 Next.js 页面与 Vue 管理后台的错误表达统一到 `@maple/shared` 包中。

- **错误码契约**：`packages/shared/src/common.ts` 用 Zod enum 定义 `ErrorCodeSchema`（`VALIDATION_ERROR` / `UNAUTHORIZED` / `FORBIDDEN` / `NOT_FOUND` / `CONFLICT` / `RATE_LIMITED` / `SHARE_LOCKED` / `SHARE_EXPIRED` / `PAYLOAD_TOO_LARGE` / `LLM_SECRET_UNAVAILABLE` / `LLM_UPSTREAM_ERROR` / `INTERNAL_ERROR`），并导出常量对象 `ErrorCode` 与类型 `ErrorCode`，同时定义统一响应体 `ApiErrorSchema` → `{ statusCode, code, message, details? }`。
- **NestJS 全局异常捕获**：`apps/api/src/common/filters/all-exceptions.filter.ts` 的 `AllExceptionsFilter`（`@Catch()`）是唯一的兜底出口，把任意抛出的异常归一化为 `ApiError` JSON 响应。
- **Zod 参数校验**：`apps/api/src/common/pipes/zod-validation.pipe.ts` 的 `ZodValidationPipe` 在 Controller 层做入参校验，失败即抛 `BadRequestException` 并附带 `z.flattenError` 后的字段级 `details`。
- **领域自定义 Error**：`apps/api/src/common/crypto/secret-box.ts` 定义 `SecretBoxUnavailableError` / `SecretBoxCorruptedError` 两个 `extends Error` 类，用于加密能力缺失或密文被篡改的场景。
- **前端展示**：Next.js 提供 `app/error.tsx`（全局渲染期错误）与 `components/layout/page-error.tsx`（`PageError` 组件，按 `error.code` 映射中文提示）；Vue 管理后台通过 `src/api/client.ts` 调用 API 后自行处理 `ApiError`。

## 2. 关键文件

| 文件 | 作用 |
|---|---|
| `packages/shared/src/common.ts` | 唯一错误码枚举、`ApiError` schema 与类型 |
| `apps/api/src/common/filters/all-exceptions.filter.ts` | 全局异常过滤器，HTTP 状态 → 业务 code 映射、Prisma 错误归一化 |
| `apps/api/src/common/pipes/zod-validation.pipe.ts` | Zod 校验管道，400 + `VALIDATION_ERROR` + 字段详情 |
| `apps/api/src/common/crypto/secret-box.ts` | 对称加密专用 Error 类型（`SecretBoxUnavailableError` / `SecretBoxCorruptedError`） |
| `apps/api/src/main.ts` | 启动时注册 body parser 限制（12MB JSON / 1MB urlencoded），注释说明超限由过滤器映射为 413 |
| `apps/web/app/error.tsx` | Next.js 全局渲染期错误页，打印 `console.error` 并给出重试/回首页按钮 |
| `apps/web/components/layout/page-error.tsx` | `PageError` 组件，按 `HINTS` 表把 `code` 翻译为中文提示 |

## 3. 架构与约定

### 3.1 异常分类与映射规则

`AllExceptionsFilter.catch` 按以下优先级处理异常：

1. **`HttpException` 分支**：取 `getStatus()` 作为 `statusCode`，先查 `STATUS_TO_CODE` 映射表（400→`VALIDATION_ERROR`、401→`UNAUTHORIZED`、403→`FORBIDDEN`、404→`NOT_FOUND`、409→`CONFLICT`、413→`PAYLOAD_TOO_LARGE`、429→`RATE_LIMITED`），再检查异常体是否显式携带 `code` 字段——若携带则覆盖默认 code。消息从 `body.message` / `body.error` 中取第一个非空字符串，`details` 透传 `body.details`。对 429 与 413 强制覆写为用户可读文案；对 `>=500` 且 code 仍为 `INTERNAL_ERROR` 的情况才覆写为「服务器内部错误」，保留带业务 code 的 5xx（如 `LLM_SECRET_UNAVAILABLE`）的可操作提示。
2. **非 `HttpException` 分支**：识别 Prisma 错误码——`P2002`（唯一冲突）→ 409 `CONFLICT` + `meta` 作为 `details`；`P2003`（外键约束）→ 409 `CONFLICT`；`P2025`（找不到记录）→ 404 `NOT_FOUND`。其余未知异常只写日志（`Logger.error` 含 method/url/stack），不向客户端泄露堆栈。
3. **最终输出**：始终返回 `{ statusCode, code, message, details? }` 形式的 `ApiError`。

### 3.2 校验失败路径

Controller 使用 `@Body(new ZodValidationPipe(LoginInputSchema))` 装饰参数。`ZodValidationPipe.transform` 调用 `schema.safeParse`，失败时抛出 `BadRequestException({ statusCode: 400, code: ErrorCode.VALIDATION_ERROR, message: '请求参数校验失败', details: z.flattenError(result.error) })`。成功时通过 `markProvidedFields` 标记请求体真实出现的键集，供服务层区分「未提供」与「显式清空」。

### 3.3 领域错误类型

`secret-box.ts` 中 `SecretBoxUnavailableError` 表示服务端未配置 `LLM_CONFIG_SECRET`（长度 < 32），`SecretBoxCorruptedError` 表示密文格式非法或 GCM tag 校验失败。两者均 `extends Error` 并设置 `name`，调用方据此向上抛出，由 `AllExceptionsFilter` 走未知异常分支（500 + INTERNAL_ERROR）。文档注释明确要求：「若 LLM_CONFIG_SECRET 未配置或过短，一律视为「未配置」并抛 SecretBoxUnavailableError，绝不静默明文落库」。

### 3.4 前端错误呈现

- `app/error.tsx`：Next.js 全局错误页，接收 `error` 与 `reset`，打印 `console.error("[maple] 页面渲染失败", error)`，显示 `error.message` 与可选 `digest`，并提供「重试」「返回首页」按钮。
- `PageError` 组件：维护 `HINTS` 映射表（`NETWORK_ERROR` / `UNKNOWN` / `INTERNAL_ERROR` / `UNAUTHORIZED` / `FORBIDDEN` / `RATE_LIMITED`），优先使用传入的 `description`，否则按 `error.code` 查表，最后回退到 `error.message`。组件以 `role="alert"` 渲染，附带 status 与 code 行，以及「返回首页」「搜索文章」和可选刷新提示。

## 4. 约定与约束

- **所有 API 错误必须携带 `code`**：`ErrorCodeSchema` 注释写明「未预期异常（500）；仅兜底用，业务错误必须给出更精确的 code」。`AllExceptionsFilter` 对 `>=500` 且 code 仍为 `INTERNAL_ERROR` 时才覆写文案，正是为了保留业务 code 的提示。
- **禁止向客户端泄露堆栈**：`AllExceptionsFilter` 对未知异常只 `logger.error` 写入 stack，不放入响应体。
- **Prisma 错误必须归一化**：`P2002` / `P2003` / `P2025` 三个常见码被显式映射为 409/409/404，避免 500 泄漏给前端。
- **校验失败必须走 `ZodValidationPipe`**：管道注释说明失败抛 400 `VALIDATION_ERROR`，`details` 为 flatten 后的字段错误，前端可直接定位字段。
- **加密能力缺失不得静默降级**：`secret-box.ts` 注释要求未配置密钥时抛 `SecretBoxUnavailableError`，禁止静默明文落库。
- **前端按 `code` 翻译文案**：`PageError` 的 `HINTS` 表是前端错误文案的唯一来源，新增错误码需同步补充映射。
- **body 大小限制**：`main.ts` 显式设置 JSON 12MB / urlencoded 1MB，超出上限由过滤器映射为 413 `PAYLOAD_TOO_LARGE`。
- **全局前缀**：API 默认 `/api` 前缀（`API_PREFIX` 可覆盖），浏览器侧经 Next rewrites 同源转发。