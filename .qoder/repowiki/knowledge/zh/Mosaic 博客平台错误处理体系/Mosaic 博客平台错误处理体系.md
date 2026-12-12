---
kind: error_handling
name: Mosaic 博客平台错误处理体系
category: error_handling
scope:
    - '**'
source_files:
    - packages/shared/src/common.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/pipes/zod-validation.pipe.ts
    - apps/api/src/common/crypto/secret-box.ts
    - apps/web/app/error.tsx
    - apps/web/app/not-found.tsx
---

## 1. 整体方案

后端基于 NestJS，前端为 Next.js（app router）+ Vue admin。错误处理采用「统一错误码 + 全局异常过滤器 + Zod schema 校验」三层结构：业务层抛出带 `code` 的 `HttpException`，由全局 `AllExceptionsFilter` 统一映射为 `{ statusCode, code, message, details? }` 响应体；请求参数通过自定义 `ZodValidationPipe` 在管道阶段拦截并返回 `VALIDATION_ERROR`。

## 2. 关键文件与包

- `packages/shared/src/common.ts`：集中定义 `ErrorCodeSchema` / `ErrorCode` 枚举（`VALIDATION_ERROR`、`UNAUTHORIZED`、`FORBIDDEN`、`NOT_FOUND`、`CONFLICT`、`RATE_LIMITED`、`SHARE_LOCKED`、`SHARE_EXPIRED`、`PAYLOAD_TOO_LARGE`、`LLM_SECRET_UNAVAILABLE`、`LLM_UPSTREAM_ERROR`、`INTERNAL_ERROR`）以及 `ApiErrorSchema` / `ApiError` 类型，是前后端共享的错误契约。
- `apps/api/src/common/filters/all-exceptions.filter.ts`：全局 `@Catch()` 过滤器，负责把 `HttpException`、Prisma 错误、未知异常统一转换为 `ApiError`。
- `apps/api/src/common/pipes/zod-validation.pipe.ts`：`PipeTransform` 实现，校验失败抛 `BadRequestException` 并附带 `z.flattenError(result.error)` 作为 `details`。
- `apps/api/src/common/crypto/secret-box.ts`：定义领域级错误类 `SecretBoxUnavailableError`、`SecretBoxCorruptedError`，用于加密密钥缺失或密文损坏场景。
- `apps/web/app/error.tsx`：Next.js 全局错误页，捕获渲染期异常，打印到控制台并提供重试按钮。
- `apps/web/app/not-found.tsx`：404 页面，对匿名访客不泄露资源存在性。

## 3. 架构与约定

### 3.1 统一错误响应体
所有 API 错误响应遵循 `ApiErrorSchema`：
```ts
{
  statusCode: number,
  code: ErrorCode,
  message: string,
  details?: unknown
}
```
`message` 面向用户，`details` 携带字段级错误（如 Zod flatten 结果），供前端定位输入框。

### 3.2 全局异常过滤策略（`AllExceptionsFilter`）
- **`HttpException`**：按 `getStatus()` 查 `STATUS_TO_CODE` 表映射 `code`（400→`VALIDATION_ERROR`、401→`UNAUTHORIZED`、403→`FORBIDDEN`、404→`NOT_FOUND`、409→`CONFLICT`、413→`PAYLOAD_TOO_LARGE`、429→`RATE_LIMITED`）。若异常 body 显式提供了 `code`，则覆盖默认映射。`429` 固定文案为「请求过于频繁，请稍后再试」，`413` 固定为「请求体超过上限，请分批提交」。5xx 且未显式指定 `code` 时，`message` 被覆写为「服务器内部错误」。
- **Prisma 错误**：识别 `exception.code` 以 `P` 开头的前缀：`P2002` → 409 `CONFLICT`（唯一约束冲突，`meta` 放入 `details`）；`P2003` → 409 `CONFLICT`（外键限制）；`P2025` → 404 `NOT_FOUND`。
- **未知异常**：记录 `logger.error`（含 method/url 与堆栈），返回 500 `INTERNAL_ERROR`，**绝不把堆栈返回给客户端**。

### 3.3 校验管道
`ZodValidationPipe` 在 Controller 参数解析阶段执行，失败即抛 `BadRequestException({ statusCode: 400, code: VALIDATION_ERROR, message: '请求参数校验失败', details: z.flattenError(...) })`，由全局过滤器统一输出。同时通过 `markProvidedFields` 标记真实出现的字段，避免 schema 默认值误写数据库。

### 3.4 领域错误类
`SecretBoxUnavailableError`（主密钥未配置）、`SecretBoxCorruptedError`（密文格式非法/篡改/版本不匹配）继承 `Error` 并设置 `name`，由调用方决定如何向上抛出（最终仍经全局过滤器兜底为 `INTERNAL_ERROR`，除非业务层将其包装为带 `code` 的 `HttpException`）。

### 3.5 前端错误呈现
- `apps/web/app/error.tsx`：Next.js 全局错误边界，`console.error` 输出原始错误（生产可替换为上报），展示 `error.message` 与 `digest`，提供「重试」和「返回首页」。
- `apps/web/app/not-found.tsx`：对匿名访客统一返回 404，注释明确说明这是有意为之的安全设计（不泄露私密内容存在性）。

## 4. 观察到的约定与约束

- **业务错误必须给出精确 `code`**：`ErrorCode` 中 `INTERNAL_ERROR` 的注释写明「未预期异常（500）；仅兜底用，业务错误必须给出更精确的 code」。
- **HTTP 状态码与业务码一一对应**：`STATUS_TO_CODE` 表是唯一的映射来源，新增状态码需在此补充。
- **Prisma 错误码硬编码映射**：`P2002`、`P2003`、`P2025` 在过滤器内直接判断，新增 Prisma 错误码需同步修改此处。
- **敏感信息不上送**：未知异常的堆栈只写入服务端日志，不进入响应体。
- **前端 404 不泄露存在性**：`not-found.tsx` 注释明确声明匿名访问私密资源也返回 404。
- **加密相关错误使用专用 Error 类**：`secret-box.ts` 中 `SecretBoxUnavailableError` / `SecretBoxCorruptedError` 用于区分配置缺失与数据损坏两类语义。

## 5. 已知缺口

- 未发现统一的 `try/catch` 包裹规范，各 service 中 `throw new NotFoundException` / `UnauthorizedException` 等散落在各处，依赖全局过滤器兜底。
- 未发现 `panic/recover` 机制（Node.js 无此概念），也未见 `process.on('uncaughtException')` 处理器，未处理异常完全依赖 NestJS 运行时。
- 前端 `error.tsx` 仅 `console.error`，尚未接入错误上报服务。
