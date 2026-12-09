# Vue3管理后台

<cite>
**本文引用的文件**   
- [apps/admin/src/main.ts](file://apps/admin/src/main.ts)
- [apps/admin/package.json](file://apps/admin/package.json)
- [apps/admin/vite.config.ts](file://apps/admin/vite.config.ts)
- [apps/admin/Dockerfile](file://apps/admin/Dockerfile)
- [apps/admin/nginx.conf](file://apps/admin/nginx.conf)
- [apps/admin/src/router/index.ts](file://apps/admin/src/router/index.ts)
- [apps/admin/src/api/client.ts](file://apps/admin/src/api/client.ts)
- [apps/admin/src/state/auth.ts](file://apps/admin/src/state/auth.ts)
- [apps/admin/src/components/PasswordInput.vue](file://apps/admin/src/components/PasswordInput.vue)
- [apps/admin/src/views/LoginView.vue](file://apps/admin/src/views/LoginView.vue)
- [apps/admin/src/views/AccountView.vue](file://apps/admin/src/views/AccountView.vue)
- [apps/admin/src/views/UsersView.vue](file://apps/admin/src/views/UsersView.vue)
- [apps/admin/src/views/DashboardView.vue](file://apps/admin/src/views/DashboardView.vue)
- [apps/api/prisma/schema.prisma](file://apps/api/prisma/schema.prisma)
- [apps/api/src/modules/admin/admin.module.ts](file://apps/api/src/modules/admin/admin.module.ts)
- [apps/api/src/modules/admin/admin-auth.controller.ts](file://apps/api/src/modules/admin/admin-auth.controller.ts)
- [apps/api/src/modules/admin/admin-users.controller.ts](file://apps/api/src/modules/admin/admin-users.controller.ts)
- [apps/api/src/modules/admin/admin.service.ts](file://apps/api/src/modules/admin/admin.service.ts)
- [packages/shared/src/index.ts](file://packages/shared/src/index.ts)
- [packages/shared/src/admin.ts](file://packages/shared/src/admin.ts)
- [packages/shared/src/common.ts](file://packages/shared/src/common.ts)
</cite>

## 更新摘要
**变更内容**   
- 登录页与管理员账号页已改用统一的 `PasswordInput` 组件，提供密码明文切换与无障碍标签。
- 用户管理重置密码流程新增临时密码机制说明：重置后所有设备会话失效，用户下次登录必须设置新密码才能继续使用。
- 成功提示明确解释强制改密弹窗的交互语义，避免管理员误以为普通密码修改。

## 目录
1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [构建与部署](#构建与部署)
8. [性能考虑](#性能考虑)
9. [故障排查指南](#故障排查指南)
10. [结论](#结论)

## 简介
本项目将 Mosaic 改造为平台型多用户博客，并新增独立的管理后台（Vue3 + Vite），用于管理员对站点用户、邀请链接、站点设置与全量内容进行集中管理。管理后台与主站会话完全隔离：管理员使用独立的账号表与会话 Cookie，通过同源 `/api` 前缀访问 NestJS 后端提供的 `/admin/*` 接口。

## 项目结构
管理后台位于 `apps/admin`，采用 Vue3 + Vue Router + Vite；后端管理模块位于 `apps/api` 的 `modules/admin`；前后端契约集中在 `packages/shared`。

```mermaid
graph TB
subgraph "前端Vue3"
A["main.ts<br/>应用入口"]
B["router/index.ts<br/>路由与守卫"]
C["state/auth.ts<br/>管理员会话状态"]
D["api/client.ts<br/>统一请求封装"]
E["views/*.vue<br/>页面视图"]
F["components/PasswordInput.vue<br/>密码输入组件"]
G["vite.config.ts<br/>构建配置"]
end
subgraph "后端NestJS"
H["admin.module.ts<br/>管理模块装配"]
I["admin-auth.controller.ts<br/>认证/CSRF/登录"]
J["admin-users.controller.ts<br/>用户管理"]
K["admin.service.ts<br/>用户/邀请/统计服务"]
end
subgraph "数据层"
L["schema.prisma<br/>数据模型"]
end
subgraph "部署配置"
M["Dockerfile<br/>容器化构建"]
N["nginx.conf<br/>反向代理"]
end
A --> B
B --> C
B --> E
C --> D
E --> D
E --> F
D --> I
D --> J
I --> K
J --> K
K --> L
G --> M
M --> N
```

**图表来源** 
- [apps/admin/src/main.ts:1-7](file://apps/admin/src/main.ts#L1-L7)
- [apps/admin/src/router/index.ts:1-45](file://apps/admin/src/router/index.ts#L1-L45)
- [apps/admin/src/state/auth.ts:1-44](file://apps/admin/src/state/auth.ts#L1-L44)
- [apps/admin/src/api/client.ts:1-197](file://apps/admin/src/api/client.ts#L1-L197)
- [apps/admin/src/components/PasswordInput.vue:1-116](file://apps/admin/src/components/PasswordInput.vue#L1-L116)
- [apps/admin/vite.config.ts:1-38](file://apps/admin/vite.config.ts#L1-L38)
- [apps/admin/Dockerfile:1-86](file://apps/admin/Dockerfile#L1-L86)
- [apps/admin/nginx.conf:1-38](file://apps/admin/nginx.conf#L1-L38)
- [apps/api/src/modules/admin/admin.module.ts:1-38](file://apps/api/src/modules/admin/admin.module.ts#L1-L38)
- [apps/api/src/modules/admin/admin-auth.controller.ts:1-130](file://apps/api/src/modules/admin/admin-auth.controller.ts#L1-L130)
- [apps/api/src/modules/admin/admin-users.controller.ts:1-54](file://apps/api/src/modules/admin/admin-users.controller.ts#L1-L54)
- [apps/api/src/modules/admin/admin.service.ts:1-300](file://apps/api/src/modules/admin/admin.service.ts#L1-L300)
- [apps/api/prisma/schema.prisma:1-271](file://apps/api/prisma/schema.prisma#L1-L271)

**章节来源**
- [apps/admin/src/main.ts:1-7](file://apps/admin/src/main.ts#L1-L7)
- [apps/admin/package.json:1-25](file://apps/admin/package.json#L1-L25)
- [apps/admin/vite.config.ts:1-38](file://apps/admin/vite.config.ts#L1-L38)
- [apps/admin/src/router/index.ts:1-45](file://apps/admin/src/router/index.ts#L1-L45)

## 核心组件
- 应用入口与构建配置：Vite 启动、挂载根组件、引入基础样式，生产构建时禁用 sourcemap 以优化产物大小。
- 路由与全局守卫：首次导航加载管理员身份，未登录跳转登录页，已登录且访问公开路由时重定向到仪表盘。
- 会话状态：模块级响应式单例，提供当前管理员信息、加载状态与错误提示。
- API 客户端：统一封装 fetch、CSRF 双提交、错误解包、分页查询参数序列化，以及按功能分组的 API 方法。
- 密码输入组件：复用 `PasswordInput`，内部维护可见性状态，对外暴露 `v-model`、`id`、`autocomplete`、`maxlength`、`required` 与 `disabled` 属性，并提供显示/隐藏密码按钮与无障碍标签。
- 视图组件：登录页、管理员账号页、用户管理页等，调用 API 并渲染结果。

**章节来源**
- [apps/admin/src/main.ts:1-7](file://apps/admin/src/main.ts#L1-L7)
- [apps/admin/src/router/index.ts:1-45](file://apps/admin/src/router/index.ts#L1-L45)
- [apps/admin/src/state/auth.ts:1-44](file://apps/admin/src/state/auth.ts#L1-L44)
- [apps/admin/src/api/client.ts:1-197](file://apps/admin/src/api/client.ts#L1-L197)
- [apps/admin/src/components/PasswordInput.vue:1-116](file://apps/admin/src/components/PasswordInput.vue#L1-L116)
- [apps/admin/src/views/LoginView.vue:1-113](file://apps/admin/src/views/LoginView.vue#L1-L113)
- [apps/admin/src/views/AccountView.vue:1-103](file://apps/admin/src/views/AccountView.vue#L1-L103)
- [apps/admin/src/views/UsersView.vue:1-298](file://apps/admin/src/views/UsersView.vue#L1-L298)
- [apps/admin/src/views/DashboardView.vue:1-104](file://apps/admin/src/views/DashboardView.vue#L1-L104)

## 架构总览
管理后台采用"前端 SPA + 同源 API"的架构。前端通过 `/api` 前缀访问后端，开发环境由 Vite 代理转发，生产环境由部署层反代。认证采用独立 Cookie（`maple_admin_session`），CSRF 采用双提交机制（`maple_csrf`）。

```mermaid
sequenceDiagram
participant U as "浏览器"
participant FE as "Vue3 前端"
participant BE as "NestJS 后端"
participant DB as "PostgreSQL"
U->>FE : 打开 /login
FE->>BE : GET /api/admin/auth/csrf
BE-->>FE : Set-Cookie maple_csrf
FE->>BE : POST /api/admin/auth/login (CSRF Token)
BE->>DB : 校验管理员账号
DB-->>BE : 返回管理员信息
BE-->>FE : Set-Cookie maple_admin_session, {authenticated : true}
FE->>BE : GET /api/admin/auth/me
BE-->>FE : {authenticated : true, admin : {...}}
FE->>BE : GET /api/admin/stats
BE->>DB : 聚合统计
DB-->>BE : 统计数据
BE-->>FE : AdminStatsDto
```

**图表来源** 
- [apps/admin/src/api/client.ts:73-109](file://apps/admin/src/api/client.ts#L73-L109)
- [apps/api/src/modules/admin/admin-auth.controller.ts:51-93](file://apps/api/src/modules/admin/admin-auth.controller.ts#L51-L93)
- [apps/api/src/modules/admin/admin.service.ts:173-186](file://apps/api/src/modules/admin/admin.service.ts#L173-L186)

## 详细组件分析

### 前端：应用入口与路由守卫
- 应用入口创建 Vue 实例并挂载路由。
- 路由定义包含登录页与受保护的管理页面，使用懒加载优化首屏。
- 全局守卫在首次导航时加载管理员身份，根据登录状态决定放行或跳转。

```mermaid
flowchart TD
Start(["进入路由"]) --> CheckLoaded{"是否已加载 viewer?"}
CheckLoaded --> |否| LoadViewer["调用 /admin/auth/me"]
LoadViewer --> Loaded{"loaded=true"}
CheckLoaded --> |是| PublicRoute{"目标路由标记 public?"}
PublicRoute --> |是| AllowPublic{"已登录且目标为 login?"}
AllowPublic --> |是| Redirect["重定向到 dashboard"]
AllowPublic --> |否| Pass["放行"]
PublicRoute --> |否| AuthCheck{"已登录?"}
AuthCheck --> |否| ToLogin["跳转到 /login?next=..."]
AuthCheck --> |是| Pass
```

**图表来源** 
- [apps/admin/src/router/index.ts:34-44](file://apps/admin/src/router/index.ts#L34-L44)
- [apps/admin/src/state/auth.ts:25-35](file://apps/admin/src/state/auth.ts#L25-L35)

**章节来源**
- [apps/admin/src/main.ts:1-7](file://apps/admin/src/main.ts#L1-L7)
- [apps/admin/src/router/index.ts:1-45](file://apps/admin/src/router/index.ts#L1-L45)
- [apps/admin/src/state/auth.ts:1-44](file://apps/admin/src/state/auth.ts#L1-L44)

### 前端：API 客户端与 CSRF 防护
- 统一封装 fetch，非 GET/HEAD 请求自动确保 CSRF Cookie 存在并携带 `X-CSRF-Token`。
- 非 2xx 响应统一抛出结构化错误，便于前端捕获与展示。
- 提供认证、用户、邀请、站点设置、内容管理等分组 API。

```mermaid
flowchart TD
Req(["发起变更请求"]) --> EnsureCsrf{"是否存在 maple_csrf Cookie?"}
EnsureCsrf --> |否| FetchCsrf["GET /api/admin/auth/csrf"]
FetchCsrf --> ReadToken["读取 Cookie 中的 token"]
EnsureCsrf --> |是| ReadToken
ReadToken --> AddHeader["添加 X-CSRF-Token"]
AddHeader --> Send["发送请求same-origin"]
Send --> Unwrap{"响应 ok?"}
Unwrap --> |否| ThrowError["抛出 ApiError"]
Unwrap --> |是| ReturnData["返回数据"]
```

**图表来源** 
- [apps/admin/src/api/client.ts:73-109](file://apps/admin/src/api/client.ts#L73-L109)
- [apps/admin/src/api/client.ts:124-197](file://apps/admin/src/api/client.ts#L124-L197)

**章节来源**
- [apps/admin/src/api/client.ts:1-197](file://apps/admin/src/api/client.ts#L1-L197)

### 前端：密码输入组件
`PasswordInput` 是管理后台统一的密码输入控件，负责把明文/密文切换逻辑收敛到单一组件中，避免各页面重复实现眼睛图标、`type` 切换与无障碍标签。

- 通过 `defineModel<string>` 实现 `v-model` 双向绑定，调用方只需传入 `id`、`autocomplete`、`maxlength`、`required` 与 `disabled`。
- 内部 `visible` 控制 `<input>` 的 `type`，点击右侧按钮切换 `text` 与 `password`。
- 按钮使用 `type="button"`，放在表单内不会误触提交。
- 提供 `aria-label` 与 `aria-pressed`，使屏幕阅读器能正确描述当前可见性状态。
- 样式使用 CSS 变量 `--text-muted`、`--text`、`--primary`，保持与全局主题一致。

```mermaid
flowchart TD
Render["渲染 PasswordInput"] --> Bind["绑定 v-model 与 props"]
Bind --> InputType{"visible ? text : password"}
InputType --> ShowField["显示输入框"]
ShowField --> ToggleBtn["显示眼睛按钮"]
ToggleBtn --> Click{"点击切换"}
Click --> ToggleVisible["切换 visible"]
ToggleVisible --> UpdateType["更新 input type"]
UpdateType --> SyncValue["同步 v-model"]
```

**图表来源** 
- [apps/admin/src/components/PasswordInput.vue:11-20](file://apps/admin/src/components/PasswordInput.vue#L11-L20)
- [apps/admin/src/components/PasswordInput.vue:23-76](file://apps/admin/src/components/PasswordInput.vue#L23-L76)

**章节来源**
- [apps/admin/src/components/PasswordInput.vue:1-116](file://apps/admin/src/components/PasswordInput.vue#L1-L116)

### 前端：登录与管理员账号视图
登录页与管理员账号页均已改用 `PasswordInput`，不再直接渲染原生密码输入框。

- 登录页使用 `PasswordInput` 接收 `current-password` 自动完成值，并在登录成功后根据 `?next` 回跳原页面。
- 管理员账号页同时渲染当前密码、新密码与确认密码三个 `PasswordInput`，提交前校验两次新密码一致，并通过共享 schema 校验输入后再调用 `authApi.changePassword`。
- 修改成功后清空表单字段，并提示其它设备的登录态已全部失效。

```mermaid
flowchart TD
LoginForm["登录表单"] --> Validate["AdminLoginInputSchema 校验"]
Validate --> Login["调用 authApi.login"]
Login --> SetViewer["写入 authState.viewer"]
SetViewer --> Navigate["router.replace(next)"]
AccountForm["管理员账号表单"] --> Compare["比较新密码与确认密码"]
Compare --> SchemaParse["AdminChangePasswordInputSchema.safeParse"]
SchemaParse --> ChangePw["调用 authApi.changePassword"]
ChangePw --> ClearForm["清空 current/new/confirm"]
ClearPw --> DoneAlert["显示修改成功提示"]
```

**图表来源** 
- [apps/admin/src/views/LoginView.vue:21-41](file://apps/admin/src/views/LoginView.vue#L21-L41)
- [apps/admin/src/views/LoginView.vue:63-72](file://apps/admin/src/views/LoginView.vue#L63-L72)
- [apps/admin/src/views/AccountView.vue:19-46](file://apps/admin/src/views/AccountView.vue#L19-L46)
- [apps/admin/src/views/AccountView.vue:59-88](file://apps/admin/src/views/AccountView.vue#L59-L88)

**章节来源**
- [apps/admin/src/views/LoginView.vue:1-113](file://apps/admin/src/views/LoginView.vue#L1-L113)
- [apps/admin/src/views/AccountView.vue:1-103](file://apps/admin/src/views/AccountView.vue#L1-L103)

### 前端：用户管理与重置密码流程
用户管理页支持分页列表、模糊搜索、禁用/启用、删除与重置密码。重置密码弹窗现在明确说明临时密码机制与强制改密交互。

- 打开弹窗时清空目标用户、新密码、错误与成功提示，并重置复制状态。
- 随机生成密码失败时提示手动输入，不阻断后续操作。
- 提交前使用 `AdminResetUserPasswordInputSchema` 校验新密码长度与格式。
- 成功后显示提示：该用户所有设备的登录状态已全部失效，需使用新密码重新登录；管理员应把该密码当作临时密码告知用户，用户登录后会弹出无法关闭的窗口，必须自行设置新密码才能继续使用。
- 成功状态下禁用输入框与确认按钮，防止重复提交。

```mermaid
flowchart TD
Open["打开重置密码弹窗"] --> Clear["清空状态"]
Clear --> Fill["填写或随机生成新密码"]
Fill --> Copy["可选复制到剪贴板"]
Copy --> Submit["调用 usersApi.resetPassword"]
Submit --> Success["显示临时密码机制说明"]
Success --> Disable["禁用输入与提交按钮"]
Disable --> Close["关闭弹窗"]
```

**图表来源** 
- [apps/admin/src/views/UsersView.vue:97-146](file://apps/admin/src/views/UsersView.vue#L97-L146)
- [apps/admin/src/views/UsersView.vue:231-281](file://apps/admin/src/views/UsersView.vue#L231-L281)

**章节来源**
- [apps/admin/src/views/UsersView.vue:1-298](file://apps/admin/src/views/UsersView.vue#L1-L298)

### 后端：管理模块装配
- 管理模块导入图片与站点设置模块，注册控制器与服务，提供独立认证守卫与会话服务。
- 所有 `/admin/*` 接口均在此模块内暴露。

**章节来源**
- [apps/api/src/modules/admin/admin.module.ts:1-38](file://apps/api/src/modules/admin/admin.module.ts#L1-L38)

### 后端：认证控制器（登录/登出/改密/CSRF）
- 提供 CSRF 下发接口、管理员身份查询、登录、登出与改密接口。
- 登录成功设置独立会话 Cookie，并复用/下发 CSRF Cookie。
- 登录接口启用限流策略，防止暴力破解。

```mermaid
sequenceDiagram
participant FE as "前端"
participant AC as "AdminAuthController"
participant AS as "AdminAuthService"
participant SS as "AdminSessionService"
participant DB as "数据库"
FE->>AC : GET /admin/auth/csrf
AC-->>FE : Set-Cookie maple_csrf
FE->>AC : POST /admin/auth/login (CSRF)
AC->>AS : login(input)
AS->>DB : 校验管理员账号
DB-->>AS : 管理员信息
AS-->>AC : {token, admin}
AC->>SS : 记录会话tokenHash, expiresAt, ip, ua
AC-->>FE : Set-Cookie maple_admin_session
FE->>AC : GET /admin/auth/me
AC->>SS : resolve(token)
SS-->>AC : session.admin
AC-->>FE : {authenticated : true, admin}
```

**图表来源** 
- [apps/api/src/modules/admin/admin-auth.controller.ts:51-129](file://apps/api/src/modules/admin/admin-auth.controller.ts#L51-L129)

**章节来源**
- [apps/api/src/modules/admin/admin-auth.controller.ts:1-130](file://apps/api/src/modules/admin/admin-auth.controller.ts#L1-L130)

### 后端：用户管理控制器与服务
- 用户列表支持分页与模糊搜索，返回空间数与文章数。
- 禁用/启用用户：禁用同时清空该用户全部会话，立即失效。
- 删除用户：若名下仍有空间或图片则拒绝删除，避免误删不可逆数据。

```mermaid
flowchart TD
List(["用户列表请求"]) --> Query["分页 + 模糊搜索"]
Query --> CountPosts["批量计算文章数避免 N+1"]
CountPosts --> ReturnList["返回分页结果"]
Disable(["禁用用户"]) --> UpdateDisabled["设置 disabledAt"]
UpdateDisabled --> ClearSessions["删除该用户全部会话"]
ClearSessions --> ReturnItem["返回用户项"]
Delete(["删除用户"]) --> CheckContent["检查空间/图片数量"]
CheckContent --> |有内容| Conflict["返回 409 冲突"]
CheckContent --> |无内容| RemoveUser["删除用户会话级联"]
```

**图表来源** 
- [apps/api/src/modules/admin/admin-users.controller.ts:27-52](file://apps/api/src/modules/admin/admin-users.controller.ts#L27-L52)
- [apps/api/src/modules/admin/admin.service.ts:34-115](file://apps/api/src/modules/admin/admin.service.ts#L34-L115)

**章节来源**
- [apps/api/src/modules/admin/admin-users.controller.ts:1-54](file://apps/api/src/modules/admin/admin-users.controller.ts#L1-L54)
- [apps/api/src/modules/admin/admin.service.ts:1-300](file://apps/api/src/modules/admin/admin.service.ts#L1-L300)

### 数据模型与迁移要点
- 普通用户表新增展示名、简介、About Markdown、头像、社交链接与禁用时间字段。
- 空间与图片增加归属字段（ownerId），建立索引与外键约束。
- 新增管理员账号表与管理员会话表，会话以 tokenHash 唯一存储。
- 新增邀请表，仅存 token 哈希，明文仅在创建响应返回一次。

```mermaid
erDiagram
USER {
string id PK
string username UK
string password_hash
string display_name
string bio
string about_md
json social_links
datetime disabled_at
datetime created_at
}
SPACE {
string id PK
string slug UK
string name
string description
enum visibility
int sort_order
string owner_id FK
datetime created_at
}
IMAGE {
string id PK
string owner_id FK
string space_id FK
string object_key
string thumb_key
string mime
int width
int height
int size_bytes
string original_name
enum visibility
datetime created_at
}
ADMIN_USER {
string id PK
string username UK
string password_hash
datetime created_at
}
ADMIN_SESSION {
string id PK
string admin_id FK
string token_hash UK
datetime expires_at
datetime created_at
datetime last_seen_at
string user_agent
string ip
}
INVITATION {
string id PK
string token_hash UK
string created_by_id FK
datetime expires_at
datetime used_at
string used_by_id UK
datetime revoked_at
datetime created_at
}
USER ||--o{ SPACE : owns
USER ||--o{ IMAGE : uploads
ADMIN_USER ||--o{ ADMIN_SESSION : has
ADMIN_USER ||--o{ INVITATION : creates
USER ||--o{ INVITATION : uses
```

**图表来源** 
- [apps/api/prisma/schema.prisma:31-115](file://apps/api/prisma/schema.prisma#L31-L115)
- [apps/api/prisma/schema.prisma:117-240](file://apps/api/prisma/schema.prisma#L117-L240)

**章节来源**
- [apps/api/prisma/schema.prisma:1-271](file://apps/api/prisma/schema.prisma#L1-L271)

### 共享契约（packages/shared）
- 统一管理前后端类型与 Zod Schema，禁止两端各自假设字段。
- 管理后台相关契约包括登录输入、管理员查看器、改密输入、用户列表查询与项、内容列表查询与项、空间项、About 更新输入与概览统计。

**章节来源**
- [packages/shared/src/index.ts:1-19](file://packages/shared/src/index.ts#L1-L19)
- [packages/shared/src/admin.ts:1-113](file://packages/shared/src/admin.ts#L1-L113)
- [packages/shared/src/common.ts:1-98](file://packages/shared/src/common.ts#L1-L98)

## 依赖关系分析
- 前端依赖 Vue3、Vue Router 与共享契约包；后端管理模块依赖 Prisma、认证中间件与图片/站点设置模块。
- 前后端通过 `/api` 前缀通信，CSRF 与会话 Cookie 相互独立。

```mermaid
graph LR
FE["apps/admin"] --> SHARED["packages/shared"]
FE --> API["apps/api"]
API --> PRISMA["Prisma Client"]
API --> COMMON["common/*"]
API --> MODULES["modules/*"]
```

**图表来源** 
- [apps/admin/package.json:1-25](file://apps/admin/package.json#L1-L25)
- [apps/api/src/modules/admin/admin.module.ts:1-38](file://apps/api/src/modules/admin/admin.module.ts#L1-L38)

**章节来源**
- [apps/admin/package.json:1-25](file://apps/admin/package.json#L1-L25)
- [apps/api/src/modules/admin/admin.module.ts:1-38](file://apps/api/src/modules/admin/admin.module.ts#L1-L38)

## 构建与部署

### Vite 构建配置优化
生产构建已禁用 sourcemap 生成以优化构建性能和产物大小。

Vite 构建配置针对生产环境进行了优化：
- **sourcemap: false** - 禁用源代码映射文件生成，显著减少构建产物体积
- **outDir: dist** - 输出目录设置为 dist
- **开发服务器代理** - 开发环境下代理 `/api` 请求到后端服务
- **环境变量支持** - 支持从 `.env` 文件读取配置

```mermaid
flowchart TD
Dev["开发模式"] --> DevProxy["Vite 开发服务器<br/>端口: 5173<br/>代理 /api → 后端"]
Build["生产构建"] --> BuildOpt["Vite 构建优化<br/>sourcemap: false<br/>压缩代码<br/>资源哈希"]
BuildOpt --> Dist["dist 目录<br/>静态资源"]
Dist --> Docker["Docker 镜像构建"]
Docker --> Nginx["Nginx 容器<br/>静态托管 + /api 反代"]
```

**图表来源** 
- [apps/admin/vite.config.ts:14-37](file://apps/admin/vite.config.ts#L14-L37)
- [apps/admin/Dockerfile:66-85](file://apps/admin/Dockerfile#L66-L85)
- [apps/admin/nginx.conf:1-38](file://apps/admin/nginx.conf#L1-L38)

### 容器化部署流程
Docker 构建过程分为多个阶段：
1. **基础镜像** - Node.js 22 + pnpm 12.10.1
2. **清单阶段** - 复制 package.json 和锁文件
3. **依赖安装** - 安装项目依赖
4. **构建阶段** - 编译 shared 包并执行 vite build
5. **运行时** - nginx 静态托管 + API 反向代理

**章节来源**
- [apps/admin/vite.config.ts:1-38](file://apps/admin/vite.config.ts#L1-L38)
- [apps/admin/Dockerfile:1-86](file://apps/admin/Dockerfile#L1-L86)
- [apps/admin/nginx.conf:1-38](file://apps/admin/nginx.conf#L1-L38)

## 性能考虑
- 用户列表分页查询限制 pageSize 上限，避免深 OFFSET 拖垮数据库。
- 文章数统计采用批量聚合，避免 N+1 查询。
- 邀请列表限制返回条数，减少不必要的数据传输。
- 前端路由懒加载，按需加载页面组件，缩短首屏时间。
- 生产构建禁用 sourcemap，减少产物体积约 30-50%，提升部署速度和网络传输效率。
- nginx 配置静态资源长缓存（30天），利用 Vite 生成的 content hash 实现增量更新。
- 密码输入组件收敛了重复 DOM 与事件处理，减少各页面样式与脚本冗余。

**章节来源**
- [apps/admin/vite.config.ts:32-35](file://apps/admin/vite.config.ts#L32-L35)
- [apps/admin/nginx.conf:32-36](file://apps/admin/nginx.conf#L32-L36)
- [apps/admin/src/components/PasswordInput.vue:1-116](file://apps/admin/src/components/PasswordInput.vue#L1-L116)

## 故障排查指南
- 登录失败：检查用户名密码是否正确、是否触发登录限流、CSRF Cookie 是否下发成功。
- 权限问题：确认管理员会话 Cookie 是否有效，路由守卫是否正确拦截未登录访问。
- 删除用户冲突：若用户仍有空间或图片，删除会返回 409，需先在后台清理内容。
- 网络错误：统一错误包装会抛出结构化错误，前端可捕获并展示消息。
- 生产构建不生成 sourcemap，如需调试生产环境问题，可在本地临时启用 sourcemap 进行诊断。
- 检查 nginx 配置中 `/api` 反向代理是否正确指向 api:3001 服务。
- 重置密码后用户仍无法登录：这是预期行为，用户需要重新登录并使用临时密码进入强制改密弹窗，设置新密码后才能继续使用。
- 密码输入框无法显示或切换异常：检查 `PasswordInput` 的 `id` 是否唯一，`v-model` 是否绑定到响应式变量，以及父组件是否传入了 `disabled`。

**章节来源**
- [apps/admin/src/api/client.ts:46-64](file://apps/admin/src/api/client.ts#L46-L64)
- [apps/api/src/modules/admin/admin.service.ts:96-115](file://apps/api/src/modules/admin/admin.service.ts#L96-L115)
- [apps/api/src/modules/admin/admin-auth.controller.ts:77-93](file://apps/api/src/modules/admin/admin-auth.controller.ts#L77-L93)
- [apps/admin/vite.config.ts:32-35](file://apps/admin/vite.config.ts#L32-L35)
- [apps/admin/src/views/UsersView.vue:126-146](file://apps/admin/src/views/UsersView.vue#L126-L146)
- [apps/admin/src/components/PasswordInput.vue:11-20](file://apps/admin/src/components/PasswordInput.vue#L11-L20)

## 结论
独立 Vue3 管理后台为平台提供了完整的管理能力：管理员可集中管理用户、邀请、站点设置与全量内容，并与主站用户体系完全隔离。通过统一的共享契约、严格的 CSRF 防护与完善的错误处理，系统在安全性与可维护性上达到良好平衡。生产构建的性能优化进一步提升了部署效率和运行性能。

本次更新把登录页与管理员账号页统一到 `PasswordInput` 组件，使密码输入体验、无障碍标签与主题变量保持一致；同时完善用户管理重置密码的成功提示，明确临时密码机制与强制改密弹窗语义，帮助管理员准确向用户传达“先登录再设置新密码”的操作流程。后续可在统计维度、内容检索与批量操作方面继续优化。