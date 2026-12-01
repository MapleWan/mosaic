# CSRF保护

<cite>
**本文引用的文件**   
- [apps/api/src/common/auth/csrf.guard.ts](file://apps/api/src/common/auth/csrf.guard.ts)
- [apps/api/src/common/auth/session-token.ts](file://apps/api/src/common/auth/session-token.ts)
- [apps/api/src/common/auth/auth.constants.ts](file://apps/api/src/common/auth/auth.constants.ts)
- [apps/api/src/common/http/request-context.ts](file://apps/api/src/common/http/request-context.ts)
- [apps/api/src/common/auth/viewer.middleware.ts](file://apps/api/src/common/auth/viewer.middleware.ts)
- [apps/api/src/common/auth/viewer.ts](file://apps/api/src/common/auth/viewer.ts)
- [apps/api/src/common/auth/current-viewer.decorator.ts](file://apps/api/src/common/auth/current-viewer.decorator.ts)
- [apps/api/src/common/auth/session.service.ts](file://apps/api/src/common/auth/session.service.ts)
- [apps/api/src/modules/auth/auth.controller.ts](file://apps/api/src/modules/auth/auth.controller.ts)
- [apps/api/src/app.module.ts](file://apps/api/src/app.module.ts)
- [apps/web/lib/api/client.ts](file://apps/web/lib/api/client.ts)
</cite>

## 目录
1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能与安全性考量](#性能与安全性考量)
8. [故障排查指南](#故障排查指南)
9. [结论](#结论)

## 简介
本文件面向后端与前端开发者，系统性说明本项目中的跨站请求伪造防护方案。整体采用“双重提交 Cookie + Origin 校验”的 CSRF 守卫策略：对安全方法放行、对变更方法强制校验双端 Token；同时通过 Viewer 中间件在请求管道中注入用户上下文，配合白名单豁免路径、常量时间比较、会话滑动续期等机制，形成完整的安全闭环。文档还覆盖不同 HTTP 方法的差异化处理、Token 生成与验证规则、错误响应格式、以及与 CORS、SameSite Cookie 的协同建议。

## 项目结构
CSRF 相关能力集中在 API 应用的 common/auth 与 common/http 模块，并在应用启动时以全局守卫和中间件形式注册。前端通过统一的 API 客户端获取并携带 CSRF Token。

```mermaid
graph TB
subgraph "API 应用"
A["应用模块<br/>AppModule"]
B["CSRF 守卫<br/>CsrfGuard"]
C["Viewer 中间件<br/>ViewerMiddleware"]
D["会话服务<br/>SessionService"]
E["认证控制器<br/>AuthController"]
F["请求上下文工具<br/>request-context"]
G["Token 工具<br/>session-token"]
H["常量定义<br/>auth.constants"]
end
subgraph "Web 前端"
I["API 客户端<br/>client.ts"]
end
A --> B
A --> C
C --> D
E --> G
E --> H
B --> F
B --> G
B --> H
I --> E
```

**图表来源** 
- [apps/api/src/app.module.ts:26-67](file://apps/api/src/app.module.ts#L26-L67)
- [apps/api/src/common/auth/csrf.guard.ts:1-100](file://apps/api/src/common/auth/csrf.guard.ts#L1-L100)
- [apps/api/src/common/auth/viewer.middleware.ts:1-59](file://apps/api/src/common/auth/viewer.middleware.ts#L1-L59)
- [apps/api/src/common/auth/session.service.ts:1-117](file://apps/api/src/common/auth/session.service.ts#L1-L117)
- [apps/api/src/modules/auth/auth.controller.ts:1-140](file://apps/api/src/modules/auth/auth.controller.ts#L1-L140)
- [apps/api/src/common/http/request-context.ts:1-85](file://apps/api/src/common/http/request-context.ts#L1-L85)
- [apps/api/src/common/auth/session-token.ts:1-38](file://apps/api/src/common/auth/session-token.ts#L1-L38)
- [apps/api/src/common/auth/auth.constants.ts:1-43](file://apps/api/src/common/auth/auth.constants.ts#L1-L43)
- [apps/web/lib/api/client.ts:178-191](file://apps/web/lib/api/client.ts#L178-L191)

**章节来源**
- [apps/api/src/app.module.ts:26-67](file://apps/api/src/app.module.ts#L26-L67)

## 核心组件
- CSRF 守卫：实现全局 CSRF 校验、Origin 校验、安全方法放行与白名单豁免。
- Token 工具：生成随机 Token、哈希会话 Token、常量时间比较、双提交校验。
- 常量定义：Cookie 名称、Header 名称、有效期、豁免路径、生产环境判断。
- Viewer 中间件：解析会话 Cookie，注入当前访问者与会话信息到请求对象。
- 认证控制器：提供 /auth/csrf 下发/复用 Token，登录/登出流程中设置 Cookie。
- 请求上下文：统一读取 Cookie、Header、路径，避免直接依赖 Express 类型。
- 会话服务：创建、解析、续期、撤销会话，仅存储 Token 的 SHA-256。

**章节来源**
- [apps/api/src/common/auth/csrf.guard.ts:1-100](file://apps/api/src/common/auth/csrf.guard.ts#L1-L100)
- [apps/api/src/common/auth/session-token.ts:1-38](file://apps/api/src/common/auth/session-token.ts#L1-L38)
- [apps/api/src/common/auth/auth.constants.ts:1-43](file://apps/api/src/common/auth/auth.constants.ts#L1-L43)
- [apps/api/src/common/auth/viewer.middleware.ts:1-59](file://apps/api/src/common/auth/viewer.middleware.ts#L1-L59)
- [apps/api/src/modules/auth/auth.controller.ts:1-140](file://apps/api/src/modules/auth/auth.controller.ts#L1-L140)
- [apps/api/src/common/http/request-context.ts:1-85](file://apps/api/src/common/http/request-context.ts#L1-L85)
- [apps/api/src/common/auth/session.service.ts:1-117](file://apps/api/src/common/auth/session.service.ts#L1-L117)

## 架构总览
CSRF 防护在 NestJS 中以“全局守卫”的形式生效，位于限流之后、业务路由之前。请求进入后先经过限流，再进入 CSRF 守卫：安全方法与白名单路径直接放行；其余方法需满足“Cookie 与请求头中的 Token 一致”，并通过 Origin 校验。随后进入 Viewer 中间件，解析会话并注入用户上下文，供控制器与可见性服务使用。

```mermaid
sequenceDiagram
participant Client as "浏览器/客户端"
participant Guard as "CSRF 守卫"
participant Middleware as "Viewer 中间件"
participant Controller as "控制器"
participant Session as "会话服务"
Client->>Guard : "HTTP 请求含 Cookie/Header"
Guard->>Guard : "判断方法是否安全或路径是否豁免"
alt "需要校验"
Guard->>Guard : "读取 Cookie 与 X-CSRF-Token"
Guard->>Guard : "常量时间比较 Token 是否一致"
Guard->>Guard : "校验 Origin 是否允许"
alt "校验失败"
Guard-->>Client : "403 拒绝"
else "校验通过"
Guard->>Middleware : "继续管道"
Middleware->>Session : "解析会话 Cookie"
Session-->>Middleware : "返回会话或 null"
Middleware->>Middleware : "注入 viewer 与 authSession"
Middleware->>Controller : "调用控制器"
Controller-->>Client : "业务响应"
end
else "安全方法或豁免路径"
Guard->>Middleware : "直接放行"
Middleware->>Controller : "调用控制器"
Controller-->>Client : "业务响应"
end
```

**图表来源** 
- [apps/api/src/app.module.ts:61-67](file://apps/api/src/app.module.ts#L61-L67)
- [apps/api/src/common/auth/csrf.guard.ts:28-99](file://apps/api/src/common/auth/csrf.guard.ts#L28-L99)
- [apps/api/src/common/auth/viewer.middleware.ts:22-58](file://apps/api/src/common/auth/viewer.middleware.ts#L22-L58)
- [apps/api/src/common/auth/session.service.ts:58-98](file://apps/api/src/common/auth/session.service.ts#L58-L98)

## 详细组件分析

### CSRF 守卫工作流程
- 安全方法放行：GET、HEAD、OPTIONS 不触发 Token 校验。
- 白名单豁免：/auth/csrf 与 /health 不参与校验，且支持不带 /api 前缀的路径匹配。
- 双提交校验：必须同时存在 Cookie 中的 maple_csrf 与请求头 x-csrf-token，并使用常量时间比较确保相等。
- Origin 校验：若请求携带 Origin，则必须等于配置的 SITE_URL 或同源 Host；协议优先信任 express 的 req.protocol，避免被 X-Forwarded-Proto 欺骗。
- 错误响应：校验失败返回 403，包含错误码与友好提示。

```mermaid
flowchart TD
Start(["进入 CsrfGuard"]) --> MethodCheck["判断方法是否属于 GET/HEAD/OPTIONS"]
MethodCheck --> |是| Allow["放行"]
MethodCheck --> |否| ExemptCheck{"路径是否在豁免列表"}
ExemptCheck --> |是| Allow
ExemptCheck --> |否| ReadTokens["读取 Cookie 与 Header 中的 Token"]
ReadTokens --> PairValid{"双 Token 是否存在且一致"}
PairValid --> |否| Reject403["返回 403 并提示刷新页面"]
PairValid --> |是| OriginCheck["校验 Origin 是否允许"]
OriginCheck --> |否| RejectOrigin["返回 403 并提示来源不受信任"]
OriginCheck --> |是| Pass["放行至后续管道"]
```

**图表来源** 
- [apps/api/src/common/auth/csrf.guard.ts:18-99](file://apps/api/src/common/auth/csrf.guard.ts#L18-L99)
- [apps/api/src/common/auth/auth.constants.ts:21-37](file://apps/api/src/common/auth/auth.constants.ts#L21-L37)

**章节来源**
- [apps/api/src/common/auth/csrf.guard.ts:18-99](file://apps/api/src/common/auth/csrf.guard.ts#L18-L99)
- [apps/api/src/common/auth/auth.constants.ts:21-37](file://apps/api/src/common/auth/auth.constants.ts#L21-L37)

### Token 生成、存储与验证
- 生成算法：使用加密安全的随机字节生成 32 字节的 base64url Token，便于放入 Cookie 或 URL。
- 存储位置：
  - CSRF Token：存储在名为 maple_csrf 的 Cookie 中，非 HttpOnly，以便前端 JS 读取。
  - 会话 Token：存储在名为 maple_session 的 Cookie 中，HttpOnly；数据库仅保存其 SHA-256 哈希。
- 验证规则：
  - 双提交：Cookie 与请求头必须同时存在且完全一致。
  - 常量时间比较：防止时序侧信道攻击。
  - 会话续期：剩余有效期低于阈值时自动延长，减少写库频率。

```mermaid
classDiagram
class TokenUtils {
+generateSessionToken() string
+generateCsrfToken() string
+hashSessionToken(token) string
+constantTimeEqual(left, right) bool
+isValidCsrfPair(cookieToken, headerToken) bool
}
class Constants {
+SESSION_COOKIE : string
+CSRF_COOKIE : string
+CSRF_HEADER : string
+SESSION_TTL_MS : number
+SESSION_RENEW_THRESHOLD_MS : number
+CSRF_COOKIE_MAX_AGE_MS : number
+isCsrfExempt(pathname) bool
}
class SessionService {
+create(userId, meta) CreatedSession
+resolve(token) ResolvedSession|null
+revokeByToken(token) void
+revokeSession(sessionId) void
+revokeOtherSessions(userId, keepSessionId) void
}
TokenUtils --> Constants : "使用 Cookie 名与有效期"
SessionService --> TokenUtils : "生成与哈希 Token"
```

**图表来源** 
- [apps/api/src/common/auth/session-token.ts:1-38](file://apps/api/src/common/auth/session-token.ts#L1-L38)
- [apps/api/src/common/auth/auth.constants.ts:1-43](file://apps/api/src/common/auth/auth.constants.ts#L1-L43)
- [apps/api/src/common/auth/session.service.ts:1-117](file://apps/api/src/common/auth/session.service.ts#L1-L117)

**章节来源**
- [apps/api/src/common/auth/session-token.ts:1-38](file://apps/api/src/common/auth/session-token.ts#L1-L38)
- [apps/api/src/common/auth/auth.constants.ts:1-43](file://apps/api/src/common/auth/auth.constants.ts#L1-L43)
- [apps/api/src/common/auth/session.service.ts:1-117](file://apps/api/src/common/auth/session.service.ts#L1-L117)

### Viewer 中间件与用户上下文注入
- 作用：解析 maple_session Cookie，查询会话表，校验有效期，必要时滑动续期；将当前访问者与会话信息挂载到请求对象，供控制器与可见性服务复用。
- 匿名默认值：未登录时注入匿名用户对象，保证下游逻辑无需额外判空。
- 无效 Cookie 清理：当 Cookie 无效或过期时立即清除，避免浏览器长期携带死令牌。
- 同步重发 Cookie：会话续期后，需重新下发 Cookie，否则浏览器仍按旧期限过期。

```mermaid
sequenceDiagram
participant MW as "Viewer 中间件"
participant DB as "会话服务"
participant RES as "响应对象"
MW->>MW : "初始化 viewer 为匿名用户"
MW->>MW : "解析 Cookie 中的会话令牌"
alt "无令牌"
MW-->>MW : "直接放行"
else "有令牌"
MW->>DB : "解析会话"
DB-->>MW : "返回会话或 null"
alt "会话无效或过期"
MW->>RES : "清除会话 Cookie"
MW-->>MW : "放行"
else "会话有效"
alt "触发了续期"
MW->>RES : "重发会话 Cookie"
end
MW->>MW : "注入 authenticated viewer 与 authSession"
MW-->>MW : "放行"
end
end
```

**图表来源** 
- [apps/api/src/common/auth/viewer.middleware.ts:15-58](file://apps/api/src/common/auth/viewer.middleware.ts#L15-L58)
- [apps/api/src/common/auth/session.service.ts:58-98](file://apps/api/src/common/auth/session.service.ts#L58-L98)

**章节来源**
- [apps/api/src/common/auth/viewer.middleware.ts:15-58](file://apps/api/src/common/auth/viewer.middleware.ts#L15-L58)
- [apps/api/src/common/auth/viewer.ts:1-14](file://apps/api/src/common/auth/viewer.ts#L1-L14)
- [apps/api/src/common/auth/current-viewer.decorator.ts:1-21](file://apps/api/src/common/auth/current-viewer.decorator.ts#L1-L21)

### 认证控制器与 CSRF Token 下发
- /auth/csrf：用于下发或复用 CSRF Token；若已有 Cookie 则复用，否则生成并设置 Cookie。
- /auth/me：返回当前访问者；同样确保 CSRF Cookie 存在。
- /auth/login：登录成功后设置会话 Cookie，并确保 CSRF Cookie 存在。
- /auth/logout：注销时撤销会话并清除会话 Cookie。

```mermaid
sequenceDiagram
participant FE as "前端"
participant AC as "认证控制器"
participant CTX as "请求上下文"
participant COOK as "Cookie 工具"
FE->>AC : "GET /auth/csrf"
AC->>CTX : "读取 Cookie 中的 maple_csrf"
alt "已有 Cookie"
AC-->>FE : "返回现有 token"
else "无 Cookie"
AC->>COOK : "生成新 token 并设置 Cookie"
AC-->>FE : "返回新 token"
end
FE->>AC : "POST /auth/login"
AC->>COOK : "设置会话 Cookie"
AC->>COOK : "确保 CSRF Cookie 存在"
AC-->>FE : "返回当前访问者"
```

**图表来源** 
- [apps/api/src/modules/auth/auth.controller.ts:48-139](file://apps/api/src/modules/auth/auth.controller.ts#L48-L139)
- [apps/api/src/common/http/request-context.ts:43-85](file://apps/api/src/common/http/request-context.ts#L43-L85)

**章节来源**
- [apps/api/src/modules/auth/auth.controller.ts:48-139](file://apps/api/src/modules/auth/auth.controller.ts#L48-L139)

### 前端集成与请求携带
- 获取 Token：首次请求 /auth/csrf 获取或复用 Token。
- 同步携带：在非异步场景下从 Cookie 读取 Token 并拼入请求头，避免静默丢稿。
- 统一封装：所有站内 API 请求均通过统一客户端发起，确保一致性。

**章节来源**
- [apps/web/lib/api/client.ts:178-191](file://apps/web/lib/api/client.ts#L178-L191)

### 不同 HTTP 方法的差异化处理
- 安全方法：GET、HEAD、OPTIONS 不要求 CSRF Token，适合只读与预检请求。
- 变更方法：POST、PUT、PATCH、DELETE 等均受 CSRF 守卫保护，必须携带一致的 Cookie 与 Header Token。
- 白名单豁免：/auth/csrf 与 /health 不参与校验，前者用于下发 Token，后者用于健康检查。

**章节来源**
- [apps/api/src/common/auth/csrf.guard.ts:18-37](file://apps/api/src/common/auth/csrf.guard.ts#L18-L37)
- [apps/api/src/common/auth/auth.constants.ts:21-37](file://apps/api/src/common/auth/auth.constants.ts#L21-L37)

### 与其他安全机制的协同
- CORS：建议在后端配置允许的 Origin 列表，并与 CSRF 的 Origin 校验互补；注意不要放宽到任意域。
- SameSite Cookie：
  - 若站点跨域嵌入 iframe 或第三方页面，可将 CSRF Cookie 设置为 sameSite=none 并启用 secure；但需确保全站 HTTPS。
  - 同站场景建议使用 strict 或 lax，降低跨站风险。
- 会话安全：会话 Cookie 使用 HttpOnly，数据库仅存 SHA-256，结合滑动续期减少写库开销。

[本节为通用安全建议，不直接分析具体文件]

## 依赖关系分析
- 应用模块注册顺序：限流守卫 → CSRF 守卫 → 异常过滤器。
- CSRF 守卫依赖：
  - 常量定义：Cookie 名、Header 名、豁免路径、生产环境判断。
  - 请求上下文：解析 Cookie、读取 Header、提取路径。
  - Token 工具：双提交校验与常量时间比较。
- Viewer 中间件依赖：
  - 会话服务：解析会话、滑动续期。
  - 请求上下文：解析 Cookie、写入响应 Cookie。

```mermaid
graph LR
AM["AppModule"] --> TG["ThrottlerGuard"]
AM --> CG["CsrfGuard"]
AM --> AF["AllExceptionsFilter"]
CG --> AC["auth.constants"]
CG --> RC["request-context"]
CG --> ST["session-token"]
VM["ViewerMiddleware"] --> SS["SessionService"]
VM --> RC
AC --> ST
```

**图表来源** 
- [apps/api/src/app.module.ts:61-67](file://apps/api/src/app.module.ts#L61-L67)
- [apps/api/src/common/auth/csrf.guard.ts:1-100](file://apps/api/src/common/auth/csrf.guard.ts#L1-L100)
- [apps/api/src/common/auth/viewer.middleware.ts:1-59](file://apps/api/src/common/auth/viewer.middleware.ts#L1-L59)
- [apps/api/src/common/auth/auth.constants.ts:1-43](file://apps/api/src/common/auth/auth.constants.ts#L1-L43)
- [apps/api/src/common/http/request-context.ts:1-85](file://apps/api/src/common/http/request-context.ts#L1-L85)
- [apps/api/src/common/auth/session-token.ts:1-38](file://apps/api/src/common/auth/session-token.ts#L1-L38)
- [apps/api/src/common/auth/session.service.ts:1-117](file://apps/api/src/common/auth/session.service.ts#L1-L117)

**章节来源**
- [apps/api/src/app.module.ts:61-67](file://apps/api/src/app.module.ts#L61-L67)

## 性能与安全性考量
- 性能优化：
  - 限流优先于 CSRF 校验，避免被刷时做无谓的 Token 比较。
  - 会话滑动续期仅在接近过期时更新数据库，减少写库频率。
  - 常量时间比较避免时序侧信道泄露。
- 安全性强化：
  - CSRF Cookie 非 HttpOnly 以便前端读取，但应配合 Secure 与 SameSite 策略。
  - Origin 校验优先信任 express 的 protocol，避免被 X-Forwarded-Proto 欺骗。
  - 会话 Token 仅以 SHA-256 入库，即使数据库泄露也无法直接复用。

[本节为通用指导，不直接分析具体文件]

## 故障排查指南
- 403 请求来源不受信任：
  - 检查请求是否携带 Origin，以及 Origin 是否与 SITE_URL 或 Host 一致。
  - 确认代理是否正确设置 trust proxy，使 req.protocol 可信。
- 403 CSRF 校验失败：
  - 确认前端已调用 /auth/csrf 并携带 x-csrf-token 头。
  - 检查浏览器是否清除了 Cookie，导致双端不一致。
  - 确认路径不在豁免列表中，且未被误配全局前缀。
- 会话失效或频繁登出：
  - 检查会话 Cookie 是否被清除或过期。
  - 查看会话服务是否因过期而删除记录，或续期阈值是否合理。

**章节来源**
- [apps/api/src/common/auth/csrf.guard.ts:43-98](file://apps/api/src/common/auth/csrf.guard.ts#L43-L98)
- [apps/api/src/common/auth/viewer.middleware.ts:25-58](file://apps/api/src/common/auth/viewer.middleware.ts#L25-L58)
- [apps/api/src/common/auth/session.service.ts:58-98](file://apps/api/src/common/auth/session.service.ts#L58-L98)

## 结论
本项目通过“双重提交 Cookie + Origin 校验”的 CSRF 守卫，结合 Viewer 中间件的用户上下文注入、会话滑动续期与常量时间比较，构建了稳健的 CSRF 防护体系。安全方法放行与白名单豁免兼顾了可用性与安全性；前后端协作通过统一的 Token 下发与携带机制，确保变更请求的安全性。建议在生产环境中配合 CORS 与 SameSite Cookie 策略，进一步降低跨站风险。