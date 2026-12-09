---
kind: error_handling
name: Mosaic 全栈错误处理体系：统一错误码、全局异常过滤器与前后端一致的 ApiError
category: error_handling
scope:
    - '**'
source_files:
    - packages/shared/src/common.ts
    - apps/api/src/common/filters/all-exceptions.filter.ts
    - apps/api/src/common/pipes/zod-validation.pipe.ts
    - apps/api/src/common/auth/session.guard.ts
    - apps/api/src/common/admin-auth/admin-auth.guard.ts
    - apps/web/lib/api/server.ts
    - apps/web/lib/api/admin.ts
    - apps/web/app/error.tsx
    - apps/web/app/not-found.tsx
---

## 1. 整体方案

Mosaic 采用「后端统一异常 → 标准化 JSON 错误体 → 前端 `ApiError`」的端到端错误处理链路，核心依赖 NestJS 的 `ExceptionFilter` + `@Catch()`、Zod 校验管道，以及共享包 `@maple/shared` 中定义的 `ErrorCode` 枚举。

## 2. 关键文件与职责

- **后端统一错误码定义**：`packages/shared/src/common.ts`
  - `ErrorCodeSchema`（z.enum）集中声明全部业务错误码：`VALIDATION_ERROR`、`UNAUTHORIZED`、`FORBIDDEN`、`NOT_FOUND`、`CONFLICT`、`RATE_LIMITED`、`SHARE_LOCKED`、`SHARE_EXPIRED`、`PAYLOAD_TOO_LARGE`、`INTERNAL_ERROR`。
  - `ApiErrorSchema` 定义响应体结构 `{ statusCode: number, code: ErrorCode, message: string, details?: unknown }`，并导出类型 `ApiError`。
  - 通过 `ErrorCodeSchema.enum` 同时暴露常量形式（如 `ErrorCode.NOT_FOUND`）供代码使用。

- **后端全局异常过滤器**：`apps/api/src/common/filters/all-exceptions.filter.ts`
  - `@Catch()` 捕获所有未处理异常，实现 `ExceptionFilter`。
  - `STATUS_TO_CODE` 将 `HttpException.getStatus()` 映射到业务 code（400→VALIDATION_ERROR、401→UNAUTHORIZED、403→FORBIDDEN、404→NOT_FOUND、409→CONFLICT、413→PAYLOAD_TOO_LARGE、429→RATE_LIMITED）；若 `HttpException.getResponse()` 显式携带 `code` 字段则覆盖默认值。
  - 对 Prisma 原生错误做特殊处理：`P2002`（唯一约束冲突）→ 409 CONFLICT，`P2003`（外键限制）→ 409 CONFLICT，`P2025`（记录不存在）→ 404 NOT_FOUND；其他未知异常仅写日志（`Logger.error`），绝不把堆栈返回给客户端，统一降级为 500 INTERNAL_ERROR。
  - 对 429/413/≥500 状态码强制覆写用户可见 message（如「请求过于频繁，请稍后再试」「请求体超过上限，请分批提交」「服务器内部错误」）。
  - 最终输出统一 payload：`{ statusCode, code, message, details? }`。

- **Zod 校验管道**：`apps/api/src/common/pipes/zod-validation.pipe.ts`
  - `@Injectable()` 装饰的 `ZodValidationPipe<T>` 在 transform 阶段调用 `schema.safeParse`，失败时抛出 `BadRequestException({ statusCode: 400, code: ErrorCode.VALIDATION_ERROR, message: '请求参数校验失败', details: z.flattenError(result.error) })`。
  - 成功时通过 `markProvidedFields` 标记请求体真实出现的键集，使服务层区分「未提供」与「显式清空」。

- **守卫中的业务异常**：`apps/api/src/common/auth/session.guard.ts`、`apps/api/src/common/admin-auth/admin-auth.guard.ts`
  - 认证失败直接 `throw new UnauthorizedException({...})`，由全局过滤器统一收敛。

- **前端 API 封装**：`apps/web/lib/api/server.ts`
  - `ApiError extends Error`，属性 `status`、`code: ApiErrorCode`、`details?`，并提供 `isNotFound` getter（`status === 404`）。
  - `request()` 统一发起 fetch：网络异常抛 `ApiError(503, 'NETWORK_ERROR', ...)`；非 `response.ok` 走 `toApiError(response)` 解析后端 `{ code, message, details }`；204 或空 body 返回 `undefined`。
  - 提供 `apiGetOrNull`：把 404 转换为 `null`，其余错误原样抛出，便于页面自行决定 `notFound()`。

- **前端访问判定模式**：`apps/web/lib/api/admin.ts`
  - 函数返回判别联合 `AdminAccess = { ok: true; viewer } | { ok: false; error: ApiError }`，调用方用 `if (result instanceof ApiError)` / `result.ok` 分支处理，避免 try/catch 吞掉错误。

- **Next.js 全局错误页**：
  - `apps/web/app/error.tsx`：渲染 `error.message` 与可选 `digest`，提供「重试」和「返回首页」按钮，并在控制台打印原始错误。
  - `apps/web/app/not-found.tsx`：对外匿名访客一律返回 404，不泄露资源存在性（注释明确说明这是有意为之的安全设计）。

## 3. 架构与约定

- **单一出口原则**：所有 HTTP 错误必须经过 `AllExceptionsFilter`，业务层只抛 `HttpException` 子类（如 `UnauthorizedException`、`NotFoundException`、`BadRequestException`），不要手动构造 JSON 响应。
- **错误码集中管理**：`ErrorCode` 只在 `@maple/shared` 中声明一次，前后端共享同一份枚举，禁止各自硬编码字符串。
- **Prisma 错误上抛策略**：服务层不 catch Prisma 异常，交由全局过滤器按 `P2002/P2003/P2025` 转为语义化 4xx，其余一律 500 并记录堆栈。
- **前端 404 语义**：服务端 `fetch` 包装器把 404 包装成 `ApiError(status=404)`，页面通过 `apiGetOrNull` 或判断 `error.isNotFound` 决定是否调用 `notFound()`。
- **网络不可达兜底**：API 不可达时前端固定返回 `503 NETWORK_ERROR`，让 UI 展示统一的「无法连接 API」提示而非裸异常。

## 4. 观察到的约定与约束

- 后端 `HttpException` 的 `getResponse()` 若为对象且含 `code` 字段，会覆盖基于状态码推导的业务 code（见 `all-exceptions.filter.ts` 第 78–81 行）。
- 429、413、≥500 状态的 message 会被过滤器强制覆写为用户可读文案，屏蔽底层细节（见 `all-exceptions.filter.ts` 第 89–97 行）。
- Zod 校验失败时 `details` 使用 `z.flattenError` 扁平化字段错误，前端可直接定位字段（见 `zod-validation.pipe.ts` 第 25 行）。
- 前端 `ApiError` 的 `code` 类型为 `ErrorCode | "UNKNOWN" | "NETWORK_ERROR"`，其中 `UNKNOWN` 与 `NETWORK_ERROR` 是前端本地扩展（见 `server.ts` 第 16 行）。
- 前端 `admin.ts` 中 `toApiError` 会把非 `ApiError` 的异常归一化为 `new ApiError(500, "UNKNOWN", ...)`，保证调用侧始终拿到一致结构（见 `admin.ts` 第 29–31 行）。
- `not-found.tsx` 的注释明确表达安全约束：匿名访客对私密内容一律返回 404，不透露存在性。
