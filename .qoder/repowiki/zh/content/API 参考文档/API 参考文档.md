# API 参考文档

<cite>
**本文引用的文件**   
- [README.md](file://README.md)
- [main.ts](file://apps/api/src/main.ts)
- [app.module.ts](file://apps/api/src/app.module.ts)
- [auth.controller.ts](file://apps/api/src/modules/auth/auth.controller.ts)
- [spaces.controller.ts](file://apps/api/src/modules/spaces/spaces.controller.ts)
- [posts.controller.ts](file://apps/api/src/modules/posts/posts.controller.ts)
- [tags.controller.ts](file://apps/api/src/modules/tags/tags.controller.ts)
- [series.controller.ts](file://apps/api/src/modules/series/series.controller.ts)
- [images.controller.ts](file://apps/api/src/modules/images/images.controller.ts)
- [search.controller.ts](file://apps/api/src/modules/search/search.controller.ts)
- [site.controller.ts](file://apps/api/src/modules/settings/site.controller.ts)
- [import.controller.ts](file://apps/api/src/modules/import/import.controller.ts)
- [share.controller.ts](file://apps/api/src/modules/share/share.controller.ts)
- [admin-auth.controller.ts](file://apps/api/src/modules/admin/admin-auth.controller.ts)
- [admin-settings.controller.ts](file://apps/api/src/modules/admin/admin-settings.controller.ts)
- [admin-users.controller.ts](file://apps/api/src/modules/admin/admin-users.controller.ts)
- [admin.service.ts](file://apps/api/src/modules/admin/admin.service.ts)
- [admin-session.service.ts](file://apps/api/src/common/admin-auth/admin-session.service.ts)
- [admin-cookies.ts](file://apps/api/src/common/admin-auth/admin-cookies.ts)
- [admin.ts](file://packages/shared/src/admin.ts)
- [site.ts](file://packages/shared/src/site.ts)
</cite>

## 更新摘要
**变更内容**   
- 新增管理员用户密码重置接口说明，记录 `PATCH /admin/users/:id/password` 的权限、请求体与响应语义。
- 补充 `AdminResetUserPasswordInputSchema` 中 `newPassword` 的长度约束：最少 8 位、最多 200 位。
- 说明该接口的安全语义：不校验旧密码，重置后目标用户全部会话立即失效。
- 在管理员用户管理章节中补充该端点与其他用户管理端点的统一描述。

## 目录
1. [简介](#简介)
2. [项目结构与入口](#项目结构与入口)
3. [通用约定](#通用约定)
4. [认证接口](#认证接口)
5. [管理员认证接口](#管理员认证接口)
6. [空间管理接口](#空间管理接口)
7. [内容管理接口](#内容管理接口)
8. [标签与系列接口](#标签与系列接口)
9. [图片管理接口](#图片管理接口)
10. [搜索接口](#搜索接口)
11. [站点设置接口](#站点设置接口)
12. [管理员站点设置接口](#管理员站点设置接口)
13. [管理员用户管理接口](#管理员用户管理接口)
14. [导入接口](#导入接口)
15. [分享接口](#分享接口)
16. [限流与安全策略](#限流与安全策略)
17. [错误码与异常处理](#错误码与异常处理)
18. [幂等性与事务说明](#幂等性与事务说明)
19. [版本兼容性与部署要点](#版本兼容性与部署要点)
20. [故障排查指南](#故障排查指南)
21. [结论](#结论)

## 简介
本 API 参考文档面向调用方，完整记录 Mosaic 写作与发布系统的 RESTful 接口。系统同时承载公开博客与私人写作空间：匿名访客只能访问公开空间中的公开文章；站长登录后解锁私密内容、草稿与编辑能力；私密文章可生成带密码与有效期的独立分享链接。

后端基于 NestJS，统一以 `/api` 为全局前缀；所有请求与响应类型由共享包定义，前后端共用同一契约。

**章节来源**
- [README.md:1-29](file://README.md#L1-L29)

## 项目结构与入口
API 服务启动时完成以下关键配置：
- 全局路径前缀：默认 `/api`，可通过环境变量覆盖。
- 请求体大小：JSON 最大 12MB，表单编码最大 1MB；超出后返回 413。
- 代理信任：默认不信任 `X-Forwarded-For`，防止伪造 IP 绕过限流。
- 跨域：仅非生产环境允许本地开发前端跨域。
- 中间件：每个请求注入 `viewer`，用于身份与可见性判断。
- 限流：全局限流默认 100 次 / 分钟，登录与分享解锁使用更严格的专用额度。

```mermaid
graph TB
Client["客户端"] --> NextRewrite["Next 同源重写<br/>/api/*"]
NextRewrite --> ApiMain["API 主程序<br/>全局前缀 /api"]
ApiMain --> Guards["应用级守卫<br/>限流 + CSRF"]
ApiMain --> Middleware["Viewer 中间件<br/>解析会话与访问者"]
ApiMain --> Modules["业务模块控制器"]
Modules --> Services["业务服务层"]
Services --> Database["PostgreSQL"]
Services --> Storage["RustFS S3 存储"]
```

**图表来源**
- [main.ts:12-59](file://apps/api/src/main.ts#L12-L59)
- [app.module.ts:26-67](file://apps/api/src/app.module.ts#L26-L67)

**章节来源**
- [main.ts:12-59](file://apps/api/src/main.ts#L12-L59)
- [app.module.ts:26-67](file://apps/api/src/app.module.ts#L26-L67)

## 通用约定
- 基础地址：`http://host:port/api`。
- 认证方式：Cookie 会话 + CSRF。
- 请求格式：
  - JSON：`Content-Type: application/json`。
  - 文件上传：`multipart/form-data`，字段名按接口说明。
- 响应格式：
  - 成功：HTTP 状态码 + JSON 主体（部分删除接口无主体）。
  - 失败：包含 `statusCode`、`code`、`message` 的 JSON。
- 分页：列表接口通常返回分页对象，包含数据数组与分页元信息。
- 可见性：匿名访问受空间可见性与文章可见性限制；私有空间或私密文章对匿名返回 404。
- 权限：
  - 公开接口：无需登录。
  - 管理接口：需要站长会话。
  - 分享公开通道：通过 token 与可选密码 Cookie 控制。

**章节来源**
- [main.ts:28-44](file://apps/api/src/main.ts#L28-L44)
- [README.md:118-134](file://README.md#L118-L134)

## 认证接口
认证相关接口位于 `/api/auth`，负责 CSRF、会话与会话安全。

| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/auth/csrf` | 无需登录 | 获取或复用 CSRF Token。 |
| GET | `/api/auth/me` | 无需登录 | 返回当前访问者；匿名返回未认证信息。 |
| POST | `/api/auth/login` | 无需登录 | 用户名密码登录，成功后下发会话 Cookie。 |
| POST | `/api/auth/logout` | 无需登录 | 登出并清除会话 Cookie。 |
| PATCH | `/api/auth/password` | 需要会话 | 修改当前用户密码。 |

### GET `/api/auth/csrf`
- 作用：获取 CSRF Token；若已有 Cookie 则复用。
- 请求参数：无。
- 响应主体：包含 `token`。
- 示例请求：
  ```
  GET /api/auth/csrf
  Cookie: maple_csrf=...
  ```
- 示例响应：
  ```json
  { "token": "csrf-token-value" }
  ```

### GET `/api/auth/me`
- 作用：查询当前访问者身份。
- 请求参数：无。
- 响应主体：访问者对象，包含是否已认证等信息。
- 示例响应：
  ```json
  { "authenticated": false }
  ```

### POST `/api/auth/login`
- 作用：用户名密码登录。
- 请求头：
  - `Content-Type: application/json`
  - `X-CSRF-Token`：来自 `/api/auth/csrf` 或已有 Cookie。
- 请求体：包含用户名与密码。
- 响应主体：访问者对象。
- 限流：按用户名计数，每分钟最多 5 次。
- 示例请求：
  ```
  POST /api/auth/login
  Content-Type: application/json
  X-CSRF-Token: csrf-token-value
  Cookie: maple_csrf=csrf-token-value
  Body: { "username": "admin", "password": "secret" }
  ```
- 示例响应：
  ```json
  { "id": "...", "username": "admin", "authenticated": true }
  ```

### POST `/api/auth/logout`
- 作用：登出并清理会话。
- 请求头：携带会话 Cookie。
- 响应主体：`{ ok: true }`。
- 示例响应：
  ```json
  { "ok": true }
  ```

### PATCH `/api/auth/password`
- 作用：修改密码。
- 权限：需要会话。
- 请求体：包含旧密码与新密码。
- 响应主体：`{ ok: true }`。

**章节来源**
- [auth.controller.ts:48-139](file://apps/api/src/modules/auth/auth.controller.ts#L48-L139)

## 管理员认证接口
后台管理采用独立会话机制，与站点用户会话互不干扰。管理员登录使用独立的 Cookie `maple_admin_session`，CSRF 仍复用全局 `maple_csrf`。

| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/admin/auth/csrf` | 无需登录 | 获取或复用后台 CSRF Token。 |
| GET | `/api/admin/auth/me` | 无需登录 | 返回当前管理员；未登录返回 `{ authenticated: false }`。 |
| POST | `/api/admin/auth/login` | 无需登录 | 管理员登录，成功后下发 `maple_admin_session` Cookie。 |
| POST | `/api/admin/auth/logout` | 无需登录 | 登出并清除管理员会话 Cookie。 |
| PATCH | `/api/admin/auth/password` | 需要管理员会话 | 修改管理员密码。 |

### GET `/api/admin/auth/csrf`
- 作用：获取后台 CSRF Token；若已有 `maple_csrf` Cookie 则复用。
- 请求参数：无。
- 响应主体：包含 `token`。
- 示例请求：
  ```
  GET /api/admin/auth/csrf
  Cookie: maple_csrf=...
  ```
- 示例响应：
  ```json
  { "token": "csrf-token-value" }
  ```

### GET `/api/admin/auth/me`
- 作用：查询当前管理员身份。
- 请求参数：无。
- 响应主体：
  - 已登录：`{ authenticated: true, admin: { id, username } }`。
  - 未登录：`{ authenticated: false }`。
- 示例响应：
  ```json
  { "authenticated": true, "admin": { "id": "...", "username": "admin" } }
  ```

### POST `/api/admin/auth/login`
- 作用：管理员用户名密码登录。
- 请求头：
  - `Content-Type: application/json`
  - `X-CSRF-Token`：来自 `/api/admin/auth/csrf` 或已有 Cookie。
- 请求体：包含用户名与密码。
- 响应主体：`{ authenticated: true, admin: { id, username } }`。
- 限流：与站点登录共用 `LOGIN_THROTTLE`，按用户名计数，每分钟最多 5 次。
- 示例请求：
  ```
  POST /api/admin/auth/login
  Content-Type: application/json
  X-CSRF-Token: csrf-token-value
  Cookie: maple_csrf=csrf-token-value
  Body: { "username": "admin", "password": "secret" }
  ```
- 示例响应：
  ```json
  { "authenticated": true, "admin": { "id": "...", "username": "admin" } }
  ```

### POST `/api/admin/auth/logout`
- 作用：登出并清理管理员会话。
- 请求头：携带 `maple_admin_session` Cookie。
- 响应主体：`{ ok: true }`。
- 示例响应：
  ```json
  { "ok": true }
  ```

### PATCH `/api/admin/auth/password`
- 作用：修改管理员密码。
- 权限：需要管理员会话。
- 请求体：包含当前密码与新密码。
- 响应主体：`{ ok: true }`。

**章节来源**
- [admin-auth.controller.ts:40-130](file://apps/api/src/modules/admin/admin-auth.controller.ts#L40-L130)
- [admin-session.service.ts:23-105](file://apps/api/src/common/admin-auth/admin-session.service.ts#L23-L105)
- [admin-cookies.ts:9-33](file://apps/api/src/common/admin-auth/admin-cookies.ts#L9-L33)
- [admin.ts:4-28](file://packages/shared/src/admin.ts#L4-L28)

## 空间管理接口
空间是内容组织的基本单元，支持公开与私有两种可见性。

| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/spaces` | 无需登录 | 列出空间；匿名只返回公开空间。 |
| GET | `/api/spaces/:slug` | 无需登录 | 获取空间详情；私有空间对匿名返回 404。 |
| POST | `/api/spaces` | 需要会话 | 创建空间。 |
| PUT | `/api/spaces/order` | 需要会话 | 批量调整空间排序。 |
| PATCH | `/api/spaces/:id` | 需要会话 | 更新空间。 |
| DELETE | `/api/spaces/:id` | 需要会话 | 删除空间；仍有文章时返回 409。 |

### GET `/api/spaces`
- 响应：空间数组。
- 示例响应：
  ```json
  [
    { "id": "...", "slug": "public", "name": "公开空间", "private": false },
    { "id": "...", "slug": "private", "name": "私密空间", "private": true }
  ]
  ```

### GET `/api/spaces/:slug`
- 响应：单个空间对象，附带文章、标签、系列计数。
- 注意：私有空间对匿名访问返回 404。

### POST `/api/spaces`
- 请求体：包含空间名称、slug、可见性等。
- 响应：创建后的空间对象。

### PUT `/api/spaces/order`
- 请求体：包含排序后的空间 ID 数组。
- 响应：`{ ok: true }`。

### PATCH `/api/spaces/:id`
- 请求体：包含可更新的空间字段。
- 响应：更新后的空间对象。

### DELETE `/api/spaces/:id`
- 响应：204 无内容。
- 错误：空间内仍有文章时返回 409。

**章节来源**
- [spaces.controller.ts:28-81](file://apps/api/src/modules/spaces/spaces.controller.ts#L28-L81)

## 内容管理接口
内容管理围绕“空间下的文章”展开，分为空间级读写与文章级写操作。

### 空间级文章接口
| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/spaces/:spaceSlug/posts` | 无需登录 | 分页列出文章；匿名只看到公开已发布。 |
| GET | `/api/spaces/:spaceSlug/posts/:postSlug` | 无需登录 | 获取文章详情；私有空间、私密文章、草稿对匿名返回 404。 |
| POST | `/api/spaces/:spaceSlug/posts` | 需要会话 | 创建文章。 |

### 文章级写操作接口
| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| PATCH | `/api/posts/:id` | 需要会话 | 更新文章。 |
| DELETE | `/api/posts/:id` | 需要会话 | 删除文章；分享链接与标签关联级联删除。 |
| PATCH | `/api/posts/series/assign` | 需要会话 | 批量加入或移出系列。 |
| PATCH | `/api/posts/:id/visibility` | 需要会话 | 切换公开或私密；草稿返回 409。 |
| POST | `/api/posts/:id/autosave` | 需要会话 | 编辑器自动保存；冲突返回 409。 |

### GET `/api/spaces/:spaceSlug/posts`
- 查询参数：分页、排序、状态过滤等。
- 响应：分页对象，包含文章摘要列表。

### GET `/api/spaces/:spaceSlug/posts/:postSlug`
- 响应：文章详情对象。
- 可见性规则：
  - 匿名：仅公开空间 + 公开已发布文章。
  - 站长：可访问更多状态，如草稿。

### POST `/api/spaces/:spaceSlug/posts`
- 请求体：标题、正文、标签、可见性、系列等。
- 响应：创建后的文章详情。

### PATCH `/api/posts/:id`
- 请求体：可更新字段。
- 响应：更新后的文章详情。

### DELETE `/api/posts/:id`
- 响应：204 无内容。
- 级联行为：删除文章时，与其关联的分享链接与标签关系会被清理。

### PATCH `/api/posts/series/assign`
- 请求体：文章 ID 集合与目标系列 ID。
- 响应：批量分配结果。

### PATCH `/api/posts/:id/visibility`
- 请求体：目标可见性。
- 响应：更新后的文章详情。
- 错误：对草稿切换可见性返回 409。

### POST `/api/posts/:id/autosave`
- 请求体：自动保存所需字段。
- 响应：更新时间戳。
- 并发：使用乐观并发，冲突返回 409。

**章节来源**
- [posts.controller.ts:37-130](file://apps/api/src/modules/posts/posts.controller.ts#L37-L130)

## 标签与系列接口

### 标签接口
| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/spaces/:spaceSlug/tags` | 无需登录 | 获取空间标签列表；私有空间对匿名返回 404。 |
| GET | `/api/spaces/:spaceSlug/tags/:tagSlug/posts` | 无需登录 | 按标签分页获取文章。 |

### 系列接口
| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/spaces/:spaceSlug/series` | 无需登录 | 获取空间系列列表。 |
| GET | `/api/spaces/:spaceSlug/series/:seriesSlug` | 无需登录 | 获取系列详情，文章按顺序排列。 |
| POST | `/api/series` | 需要会话 | 创建系列。 |
| PATCH | `/api/series/:id` | 需要会话 | 更新系列。 |
| DELETE | `/api/series/:id` | 需要会话 | 删除系列；文章外键置空。 |

**章节来源**
- [tags.controller.ts:15-42](file://apps/api/src/modules/tags/tags.controller.ts#L15-L42)
- [series.controller.ts:26-80](file://apps/api/src/modules/series/series.controller.ts#L26-L80)

## 图片管理接口
图片接口提供图片库管理与图片读取代理。

| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/images` | 需要会话 | 分页列出图片库。 |
| POST | `/api/images` | 需要会话 | 批量上传图片。 |
| GET | `/api/images/:id` | 无需登录 | 读取图片；公开空间图片匿名可读。 |
| DELETE | `/api/images/:id` | 需要会话 | 删除图片。 |

### GET `/api/images`
- 查询参数：空间 ID、分页参数。
- 响应：分页图片对象。

### POST `/api/images`
- 请求格式：`multipart/form-data`。
- 表单字段：
  - `files`：图片文件数组。
  - `spaceId`：可选，未归类时可省略。
  - `visibility`：可选，`public` 或 `private`；省略默认为 `private`。
- 限制：
  - 最多 20 个文件。
  - 单文件最大 10MB。
- 响应：上传成功的图片对象数组。

### GET `/api/images/:id`
- 查询参数：
  - `variant`：`raw` 或 `thumb`，默认 `raw`。
- 响应：图片二进制流。
- 响应头：
  - `Content-Type`
  - `Content-Length`
  - `ETag`
  - `Cache-Control`
- 限流：豁免全局限流，避免大量图片读取触发 429。

### DELETE `/api/images/:id`
- 响应：204 无内容。
- 行为：先删对象存储，再删数据库记录；对象不存在不报错。

**章节来源**
- [images.controller.ts:47-150](file://apps/api/src/modules/images/images.controller.ts#L47-L150)

## 搜索接口
搜索接口用于全文检索，支持按空间过滤。

| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/search` | 无需登录 | 搜索文章；匿名只命中公开内容。 |

### GET `/api/search`
- 查询参数：
  - `q`：搜索关键词，去空白后长度 1-100。
  - `spaceSlug`：可选，限定空间。
- 响应：搜索结果对象，包含高亮信息与匹配文章。
- 可见性：
  - 匿名：仅匹配已发布、公开文章与公开空间。
  - 站长：可搜索更多内容。

**章节来源**
- [search.controller.ts:19-31](file://apps/api/src/modules/search/search.controller.ts#L19-L31)

## 站点设置接口
站点设置接口提供站点公开信息的只读访问。

| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/settings` | 无需登录 | 获取站点公开信息。 |
| GET | `/api/about` | 无需登录 | 获取个人主页 Markdown 与社交信息。 |
| GET | `/api/sitemap` | 无需登录 | 获取站点地图条目。 |

### GET `/api/settings`
- 作用：获取站点公开信息，包括站点标题、描述、社交链接与头像 ID。
- 响应：站点设置对象。

### GET `/api/about`
- 作用：获取个人主页 Markdown、头像与社交链接。
- 响应：About 对象。

### GET `/api/sitemap`
- 作用：获取公开空间的公开已发布文章条目。
- 响应：站点地图条目数组。

**章节来源**
- [site.controller.ts:5-36](file://apps/api/src/modules/settings/site.controller.ts#L5-L36)

## 管理员站点设置接口
管理员站点设置接口提供站点配置的写入能力，复用 `SettingsService` 但增加管理员守卫保护。

| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/admin/settings` | 需要管理员会话 | 获取站点设置。 |
| PATCH | `/api/admin/settings` | 需要管理员会话 | 更新站点设置。 |
| GET | `/api/admin/about` | 需要管理员会话 | 获取 About 信息。 |
| PATCH | `/api/admin/about` | 需要管理员会话 | 更新个人主页 Markdown。 |

### GET `/api/admin/settings`
- 作用：获取站点设置。
- 权限：需要管理员会话。
- 响应：站点设置对象。

### PATCH `/api/admin/settings`
- 作用：更新站点设置。
- 权限：需要管理员会话。
- 请求体：包含可选的站点标题、描述、About Markdown、头像 ID 与社交链接。
- 响应：更新后的站点设置对象。

### GET `/api/admin/about`
- 作用：获取 About 信息。
- 权限：需要管理员会话。
- 响应：About 对象。

### PATCH `/api/admin/about`
- 作用：更新个人主页 Markdown。
- 权限：需要管理员会话。
- 请求体：包含 `aboutMd` 字段，最大 100,000 字符。
- 响应：更新后的 About 对象。

**章节来源**
- [admin-settings.controller.ts:13-47](file://apps/api/src/modules/admin/admin-settings.controller.ts#L13-L47)
- [site.ts:170-188](file://packages/shared/src/site.ts#L170-L188)
- [admin.ts:97-101](file://packages/shared/src/admin.ts#L97-L101)

## 管理员用户管理接口
管理员用户管理接口位于 `/api/admin/users`，受 `AdminAuthGuard` 保护，仅管理员会话可访问。该控制器提供用户列表、禁用启用、密码重置与删除能力。

| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/admin/users` | 需要管理员会话 | 分页列出站点用户，支持按用户名或昵称模糊搜索。 |
| PATCH | `/api/admin/users/:id/disable` | 需要管理员会话 | 禁用用户；禁用同时清空该用户全部会话。 |
| PATCH | `/api/admin/users/:id/enable` | 需要管理员会话 | 启用用户。 |
| PATCH | `/api/admin/users/:id/password` | 需要管理员会话 | 管理员直接指定新密码，不校验旧密码；重置后目标用户全部会话失效。 |
| DELETE | `/api/admin/users/:id` | 需要管理员会话 | 删除用户；名下仍有空间或图片时返回 409，不做级联删除。 |

### GET `/api/admin/users`
- 查询参数：
  - `page`：页码，整数，范围 1 到 1000，默认 1。
  - `pageSize`：每页数量，整数，范围 1 到 50，默认 20。
  - `q`：可选的用户名或昵称模糊搜索，去空白后最长 64 字符。
- 响应：分页对象，元素为 `AdminUserListItemDto`，包含用户 ID、用户名、显示名、创建时间、禁用时间与资源计数。

### PATCH `/api/admin/users/:id/disable`
- 作用：禁用用户。
- 权限：需要管理员会话。
- 行为：将用户标记为禁用，并删除该用户的全部会话，使现有登录态立即失效。
- 响应：更新后的用户项对象。

### PATCH `/api/admin/users/:id/enable`
- 作用：启用用户。
- 权限：需要管理员会话。
- 行为：清除禁用时间，恢复用户正常登录能力。
- 响应：更新后的用户项对象。

### PATCH `/api/admin/users/:id/password`
- 作用：管理员重置站点用户密码。
- 权限：需要管理员会话。
- 请求体：
  - `newPassword`：新密码，字符串，最少 8 位，最多 200 位。
  - 输入由 `AdminResetUserPasswordInputSchema` 校验，非法时返回 400。
- 行为：
  - 不校验旧密码，管理员可直接指定新密码。
  - 使用服务端哈希算法生成密码哈希。
  - 更新用户密码后，删除该用户全部会话，使所有设备登录状态立即失效。
- 响应：`{ ok: true }`。
- 典型用途：用户忘记密码、首次交付账号、强制下线可疑会话。

```mermaid
flowchart TD
Start["管理员发起密码重置"] --> Auth["校验管理员会话"]
Auth --> Validate["校验 newPassword：8 至 200 位"]
Validate --> Hash["服务端计算密码哈希"]
Hash --> Update["更新用户密码哈希"]
Update --> Invalidate["删除该用户全部会话"]
Invalidate --> Return["返回 { ok: true }"]
```

**图表来源**
- [admin-users.controller.ts:50-63](file://apps/api/src/modules/admin/admin-users.controller.ts#L50-L63)
- [admin.service.ts:98-112](file://apps/api/src/modules/admin/admin.service.ts#L98-L112)
- [admin.ts:30-37](file://packages/shared/src/admin.ts#L30-L37)

### DELETE `/api/admin/users/:id`
- 作用：删除用户。
- 权限：需要管理员会话。
- 响应：204 无内容。
- 错误：用户名下仍有空间或图片时返回 409，不会级联删除资源。

**章节来源**
- [admin-users.controller.ts:24-71](file://apps/api/src/modules/admin/admin-users.controller.ts#L24-L71)
- [admin.service.ts:85-112](file://apps/api/src/modules/admin/admin.service.ts#L85-L112)
- [admin.ts:30-57](file://packages/shared/src/admin.ts#L30-L57)

## 导入接口
导入接口支持将 Markdown 文件批量导入为草稿文章。

| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| POST | `/api/import/preview` | 需要会话 | 预览导入结果。 |
| POST | `/api/import/commit` | 需要会话 | 提交导入，写入草稿文章。 |

### POST `/api/import/preview`
- 请求格式：`multipart/form-data`。
- 表单字段：
  - `files`：`.md` 或 `.markdown` 文件。
  - `spaceId`：必填，目标空间 ID。
- 限制：
  - 仅接受 Markdown 文件。
  - 文件数量与大小受服务端限制。
- 响应：导入预览结果，包含可编辑草稿。

### POST `/api/import/commit`
- 请求体：包含预览确认与目标空间信息。
- 响应：导入结果，包含成功与失败统计。

**章节来源**
- [import.controller.ts:65-91](file://apps/api/src/modules/import/import.controller.ts#L65-L91)

## 分享接口
分享接口分为站长管理通道与公开访问通道。

### 站长管理通道
| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| POST | `/api/posts/:id/share` | 需要会话 | 为私密已发布文章生成分享链接。 |
| GET | `/api/posts/:id/share` | 需要会话 | 查询当前有效分享链接。 |
| DELETE | `/api/posts/:id/share` | 需要会话 | 撤销全部有效分享链接。 |

### 公开访问通道
| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/share/:token` | 无需登录 | 获取分享元信息。 |
| POST | `/api/share/:token/unlock` | 无需登录 | 输入密码解锁分享。 |
| GET | `/api/share/:token/post` | 无需登录 | 获取分享正文。 |
| GET | `/api/share/:token/images/:imageId` | 无需登录 | 获取分享正文中的图片。 |

### POST `/api/posts/:id/share`
- 请求体：分享配置，如有效期、密码等。
- 响应：分享对象。
- 约束：仅私密已发布文章可生成分享；公开文章返回 409。

### GET `/api/posts/:id/share`
- 响应：当前有效分享对象或 null。

### DELETE `/api/posts/:id/share`
- 响应：204 无内容。
- 幂等：重复撤销仍返回 204。

### GET `/api/share/:token`
- 响应：分享元信息。
- 状态：
  - 未解锁：不返回标题。
  - 已撤销或不存在：404。
  - 已过期：410。

### POST `/api/share/:token/unlock`
- 请求体：密码。
- 响应：`{ unlocked: true }`。
- 限流：按分享 token 计数，每分钟最多 10 次。
- Cookie：成功后下发与分享绑定的 Cookie。

### GET `/api/share/:token/post`
- 响应：分享文章对象，不包含内部 ID。
- 校验：需要有效分享且已解锁。

### GET `/api/share/:token/images/:imageId`
- 查询参数：`variant`，`raw` 或 `thumb`。
- 响应：图片二进制流。
- 缓存：`Cache-Control` 固定为私有不可缓存。
- 限流：豁免全局限流。

```mermaid
sequenceDiagram
participant Client as "客户端"
participant ShareController as "分享控制器"
participant ShareService as "分享服务"
participant Storage as "对象存储"
Client->>ShareController : "POST /api/share/ : token/unlock"
ShareController->>ShareService : "验证密码并解锁"
ShareService-->>ShareController : "返回 Cookie 名称与值"
ShareController-->>Client : "200 + Set-Cookie"
Client->>ShareController : "GET /api/share/ : token/post"
ShareController->>ShareService : "校验分享与 Cookie"
ShareService-->>Client : "返回分享文章"
```

**图表来源**
- [share.controller.ts:43-148](file://apps/api/src/modules/share/share.controller.ts#L43-L148)

**章节来源**
- [share.controller.ts:43-148](file://apps/api/src/modules/share/share.controller.ts#L43-L148)

## 限流与安全策略

### 限流策略
| 接口 | 限流键 | 额度 |
|---|---|---|
| `POST /api/auth/login` | 用户名（去空白、小写） | 5 次 / 60 秒 |
| `POST /api/admin/auth/login` | 用户名（去空白、小写） | 5 次 / 60 秒 |
| `POST /api/share/:token/unlock` | 分享 token | 10 次 / 60 秒 |
| `GET /api/images/:id` | — | 豁免 |
| `GET /api/share/:token/images/:imageId` | — | 豁免 |
| `GET /api/health` | — | 豁免 |
| 其余接口 | 客户端 IP 兜底 | 默认 100 次 / 60 秒 |

### 安全机制
- CSRF：
  - 通过 `/api/auth/csrf` 获取或复用 Token。
  - 写操作需携带 `X-CSRF-Token`。
- 会话：
  - 登录成功后下发会话 Cookie。
  - 登出后清除会话 Cookie。
- 代理信任：
  - 默认不信任 `X-Forwarded-For`。
  - 仅在反向代理明确覆盖该头部时启用 `TRUST_PROXY`。

**章节来源**
- [README.md:118-154](file://README.md#L118-L154)
- [app.module.ts:33-44](file://apps/api/src/app.module.ts#L33-L44)
- [auth.controller.ts:71-94](file://apps/api/src/modules/auth/auth.controller.ts#L71-L94)
- [share.controller.ts:88-106](file://apps/api/src/modules/share/share.controller.ts#L88-L106)

## 错误码与异常处理
系统统一通过全局异常过滤器输出结构化错误。常见错误包括：

| 场景 | HTTP 状态码 | 错误码 | 说明 |
|---|---:|---|---|
| 未授权 | 401 | `UNAUTHORIZED` | 需要先登录。 |
| 参数校验失败 | 400 | `VALIDATION_ERROR` | 请求体或查询参数不符合 schema。 |
| 资源冲突 | 409 | `CONFLICT` | 例如公开文章生成分享、草稿切换可见性、空间仍有文章。 |
| 资源不存在 | 404 | — | 私有空间、私密文章、无效分享等。 |
| 分享过期 | 410 | — | 分享链接已过期。 |
| 请求体过大 | 413 | — | 超过 12MB 或上传限制。 |
| 限流 | 429 | — | 超过限流额度。 |

**章节来源**
- [auth.controller.ts:108-125](file://apps/api/src/modules/auth/auth.controller.ts#L108-L125)
- [images.controller.ts:133-149](file://apps/api/src/modules/images/images.controller.ts#L133-L149)
- [import.controller.ts:40-58](file://apps/api/src/modules/import/import.controller.ts#L40-L58)

## 幂等性与事务说明

### 幂等性
- 登出：多次登出均返回成功。
- 撤销分享：重复撤销仍返回 204。
- 删除图片：对象不存在不报错。
- 自动保存：使用乐观并发，冲突返回 409。

### 事务与级联
- 删除文章：级联清理分享链接与标签关联。
- 删除系列：文章外键置空。
- 删除空间：空间内仍有文章时拒绝删除。
- 禁用用户：禁用时同步删除该用户全部会话。
- 重置用户密码：不校验旧密码，重置后立即删除该用户全部会话。

```mermaid
flowchart TD
Start["开始"] --> CheckAuth["检查会话与权限"]
CheckAuth --> ValidateInput["校验请求参数"]
ValidateInput --> BusinessRule["业务规则校验"]
BusinessRule --> WriteDB["写入数据库"]
WriteDB --> Cascade["级联清理或外键处理"]
Cascade --> Commit{"提交成功？"}
Commit --> |是| ReturnSuccess["返回成功响应"]
Commit --> |否| HandleError["返回冲突或错误"]
```

**图表来源**
- [posts.controller.ts:88-129](file://apps/api/src/modules/posts/posts.controller.ts#L88-L129)
- [series.controller.ts:73-79](file://apps/api/src/modules/series/series.controller.ts#L73-L79)
- [spaces.controller.ts:74-80](file://apps/api/src/modules/spaces/spaces.controller.ts#L74-L80)
- [admin.service.ts:85-112](file://apps/api/src/modules/admin/admin.service.ts#L85-L112)

**章节来源**
- [posts.controller.ts:88-129](file://apps/api/src/modules/posts/posts.controller.ts#L88-L129)
- [series.controller.ts:73-79](file://apps/api/src/modules/series/series.controller.ts#L73-L79)
- [spaces.controller.ts:74-80](file://apps/api/src/modules/spaces/spaces.controller.ts#L74-L80)
- [admin.service.ts:85-112](file://apps/api/src/modules/admin/admin.service.ts#L85-L112)

## 版本兼容性与部署要点

### 版本兼容性
- 共享契约：请求与响应类型由 `packages/shared` 定义，前后端共同维护。
- 搜索查询长度：本地控制器比共享 schema 更严格，但不改变共享契约上限，避免影响旧调用方。
- 站点设置：PATCH `/settings` 与共享契约保持一致，额外补充 `aboutMd` 长度上限。
- 管理员用户密码重置：`AdminResetUserPasswordInputSchema.newPassword` 要求 8 至 200 位，调用方应遵循该约束。

### 部署要点
- 端口：
  - Web：3000。
  - API：3001。
  - PostgreSQL：5432。
  - RustFS S3：9000。
- 环境变量：
  - `DATABASE_URL`
  - `ADMIN_USERNAME` / `ADMIN_PASSWORD`
  - `SHARE_SECRET`
  - `TRUST_PROXY`
  - `THROTTLE_GLOBAL_LIMIT`
  - `S3_ENDPOINT` / `S3_REGION` / `S3_BUCKET`
  - `S3_ACCESS_KEY` / `S3_SECRET_KEY`
  - `API_INTERNAL_URL`
  - `NEXT_PUBLIC_SITE_URL`

**章节来源**
- [search.controller.ts:8-16](file://apps/api/src/modules/search/search.controller.ts#L8-L16)
- [site.controller.ts:13-21](file://apps/api/src/modules/settings/site.controller.ts#L13-L21)
- [README.md:82-117](file://README.md#L82-L117)
- [admin.ts:30-37](file://packages/shared/src/admin.ts#L30-L37)

## 故障排查指南

### 常见问题
- 403 跨站请求：
  - 原因：缺少 `Origin` 或 CSRF Token。
  - 解决：确保请求携带 `Origin` 与 `X-CSRF-Token`。
- 429 限流：
  - 原因：登录或分享解锁频率过高。
  - 解决：降低请求频率或调整 `THROTTLE_GLOBAL_LIMIT`。
- 413 请求体过大：
  - 原因：超过 12MB 或上传限制。
  - 解决：拆分上传或减小文件体积。
- 404 私有资源：
  - 原因：访问私有空间、私密文章或未授权分享。
  - 解决：登录后重试或使用有效分享链接。
- 409 冲突：
  - 原因：公开文章生成分享、草稿切换可见性、空间仍有文章。
  - 解决：调整资源状态后再操作。
- 400 管理员用户密码重置失败：
  - 原因：`newPassword` 少于 8 位或多于 200 位。
  - 解决：按 `AdminResetUserPasswordInputSchema` 调整密码长度。

### 调试建议
- 使用健康检查接口确认服务状态。
- 查看日志中关于 `trust proxy` 与限流的提示。
- 在容器环境中确认 Cookie 的 `Secure` 属性与浏览器行为差异。
- 管理员重置用户密码后，目标用户所有设备登录态应立即失效；若仍保持登录，请检查会话清理逻辑与服务端会话存储。

**章节来源**
- [README.md:65-81](file://README.md#L65-L81)
- [main.ts:52-59](file://apps/api/src/main.ts#L52-L59)
- [admin.ts:30-37](file://packages/shared/src/admin.ts#L30-L37)
- [admin.service.ts:98-112](file://apps/api/src/modules/admin/admin.service.ts#L98-L112)

## 结论
本 API 参考文档覆盖了认证、管理员认证、空间、内容、标签、系列、图片、搜索、站点设置、管理员站点设置、管理员用户管理、导入与分享等核心接口。系统在安全性、限流、可见性与幂等方面提供了完整保障。调用方应遵循共享契约、正确携带 CSRF 与会话 Cookie，并根据限流策略合理设计请求节奏。管理员用户密码重置接口适合在用户忘记密码或需要强制下线时使用，调用时应保证新密码满足 8 至 200 位的长度约束。