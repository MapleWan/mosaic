---
kind: error_handling
name: Mosaic 全栈错误处理体系：NestJS 全局过滤器 + Zod 校验管道 + 统一 ErrorCode/ApiError
category: error_handling
scope:
    - '**'
source_files:
    - packages/shared/src/common.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/pipes/zod-validation.pipe.ts
    - apps/api/src/common/crypto/secret-box.ts
    - apps/web/lib/api/server.ts
    - apps/web/app/error.tsx
    - apps/web/app/not-found.tsx
---

## 1. 整体方案

Mosaic 在 API 层（NestJS）与前端（Next.js）之间采用「统一错误码 + 统一错误体」的约定，由 `@maple/shared` 包集中定义 schema，后端通过全局异常过滤器归一化输出，前端通过封装的 `ApiError` 类解析并消费。

- **API 层**：基于 NestJS 的 `HttpException` 子类（`BadRequestException`、`UnauthorizedException`、`ForbiddenException`、`NotFoundException`、`ConflictException` 等）抛出业务异常；所有未捕获异常由 `AllExceptionsFilter` 统一收敛。
- **共享层**：`packages/shared/src/common.ts` 用 Zod 枚举 `ErrorCodeSchema` 定义全部错误码，并用 `ApiErrorSchema` 定义统一的错误响应体结构。
- **前端层**：`apps/web/lib/api/server.ts` 中的 `ApiError` 类把 HTTP 响应反序列化为结构化错误，并提供 `isNotFound` 便捷属性；页面级 `error.tsx` / `not-found.tsx` 负责渲染。

## 2. 关键文件

| 文件 | 作用 |
| --- | --- |
| `packages/shared/src/common.ts` | 定义 `ErrorCodeSchema`（含 `VALIDATION_ERROR`、`UNAUTHORIZED`、`FORBIDDEN`、`NOT_FOUND`、`CONFLICT`、`RATE_LIMITED`、`SHARE_LOCKED`、`SHARE_EXPIRED`、`PAYLOAD_TOO_LARGE`、`LLM_SECRET_UNAVAILABLE`、`LLM_UPSTREAM_ERROR`、`AGENT_DISABLED`、`AGENT_BUDGET_EXCEEDED`、`AGENT_BUSY`、`AGENT_MODEL_UNAVAILABLE`、`INTERNAL_ERROR`）及 `ApiErrorSchema` |
| `apps/api/src/common/filters/all-exceptions.filter.ts` | 全局 `@Catch()` 过滤器，把异常映射为 `{ statusCode, code, message, details? }` |
| `apps/api/src/common/pipes/zod-validation.pipe.ts` | Zod 校验失败抛 `BadRequestException`，携带 `details: z.flattenError(...)` |
| `apps/api/src/common/crypto/secret-box.ts` | 领域错误类型 `SecretBoxUnavailableError` / `SecretBoxCorruptedError`（继承原生 `Error`） |
| `apps/web/lib/api/server.ts` | 前端 `ApiError` 类 + `apiGet`/`apiPost`/`apiPatch`/`apiPut`/`apiDelete` 封装，404 → `ApiError(code='NOT_FOUND')`，网络异常 → `NETWORK_ERROR` |
| `apps/web/app/error.tsx` | Next.js 全局错误页，打印原始错误到控制台并提供重试按钮 |
| `apps/web/app/not-found.tsx` | 404 页面，匿名访客不泄露资源存在性 |

## 3. 架构与约定

### 3.1 后端异常 → 统一错误体

`AllExceptionsFilter.catch` 的处理顺序（见源码注释与实现）：

1. 若异常是 `HttpException`：取 `getStatus()` 作为 `statusCode`，按 `STATUS_TO_CODE` 表把状态码映射为 `code`（如 400→`VALIDATION_ERROR`、401→`UNAUTHORIZED`、403→`FORBIDDEN`、404→`NOT_FOUND`、409→`CONFLICT`、413→`PAYLOAD_TOO_LARGE`、429→`RATE_LIMITED`）。若异常 body 中显式提供了 `code`，则覆盖默认值。对 `message` 做 `normalizeMessage` 处理（字符串直接取，数组过滤出字符串后以 `；` 拼接），`details` 透传。
2. 特殊改写：429 且 code 为 `RATE_LIMITED` 时覆写为「请求过于频繁，请稍后再试」（保留智能体自带 429 的 `AGENT_BUSY` / `AGENT_BUDGET_EXCEEDED` 提示）；413 覆写为「请求体超过上限，请分批提交」；5xx 且 code 仍为 `INTERNAL_ERROR` 时覆写为「服务器内部错误」。
3. 若非 `HttpException`：尝试识别 Prisma 错误码（`exception.code` 以 `P` 开头），`P2002` → 409 CONFLICT（唯一冲突）、`P2003` → 409 CONFLICT（外键限制）、`P2025` → 404 NOT_FOUND；其余未知异常记录日志（含堆栈）但不返回给客户端，最终一律回退为 500 INTERNAL_ERROR。

### 3.2 校验错误

`ZodValidationPipe` 使用 `schema.safeParse`，失败时抛 `BadRequestException`，body 中携带 `code: ErrorCode.VALIDATION_ERROR` 与 `details: z.flattenError(result.error)`，前端可直接定位字段。

### 3.3 领域错误类型

`secret-box.ts` 定义两个自定义 `Error` 子类：`SecretBoxUnavailableError`（主密钥未配置或过短）和 `SecretBoxCorruptedError`（密文格式非法 / tag 校验失败）。调用方据此给出可操作提示，避免静默明文落库。

### 3.4 前端错误模型

`server.ts` 中 `ApiError extends Error`，属性 `status`、`code`（`ErrorCode | 'UNKNOWN' | 'NETWORK_ERROR'`）、`details`，并提供 `isNotFound` getter。`request` 函数在 fetch 失败时抛 `ApiError(503, 'NETWORK_ERROR', ...)`；非 `response.ok` 时调用 `toApiError(response)` 解析 JSON 错误体，缺失 JSON 时保持默认文案。`apiGetOrNull` 把 404 转换为 `null`，供页面决定 `notFound()`。

### 3.5 页面级错误

- `app/error.tsx`：打印 `error.message` 与 `error.digest` 到控制台，提供「重试」与「返回首页」按钮。
- `app/not-found.tsx`：显示 404 页面，注释说明匿名访客对私密内容也返回 404，不泄露存在性。

## 4. 约定与约束

- **错误码集中管理**：所有业务错误码必须来自 `@maple/shared` 的 `ErrorCodeSchema` 枚举，新增错误码需在此处声明，前后端类型同步生成。
- **统一错误体结构**：API 响应错误体固定为 `{ statusCode, code, message, details? }`，由 `ApiErrorSchema` 约束，前端 `toApiError` 依赖该结构解析。
- **HTTP 状态码与业务 code 分离**：`STATUS_TO_CODE` 表是状态码到业务 code 的兜底映射；控制器/服务层可通过 `HttpException` body 中的 `code` 覆盖默认映射。
- **Prisma 错误码映射**：`P2002`、`P2003`、`P2025` 被显式映射为 409/409/404，其他 Prisma 错误走通用 500 路径。
- **5xx 不泄露堆栈**：`AllExceptionsFilter` 对未知异常只写日志（`this.logger.error`），绝不把堆栈返回给客户端。
- **限流提示保护**：429 且 code 为 `RATE_LIMITED` 时才覆写消息，智能体的 `AGENT_BUSY` / `AGENT_BUDGET_EXCEEDED` 自带行动提示，不被吞掉。
- **前端 404 语义**：`ApiError.isNotFound` 用于判断 404，`apiGetOrNull` 把 404 转为 `null`，页面据此调用 `notFound()`。
- **网络异常编码**：前端 fetch 失败统一编码为 `NETWORK_ERROR`（status 503），与后端业务错误区分。
- **领域错误类型命名**：自定义错误类继承原生 `Error` 并设置 `name`，如 `SecretBoxUnavailableError`、`SecretBoxCorruptedError`，便于 `instanceof` 判断。