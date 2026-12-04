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
- [admin-users.controller.ts](file://apps/api/src/modules/admin/admin-users.controller.ts)
- [admin-content.controller.ts](file://apps/api/src/modules/admin/admin-content.controller.ts)
- [admin-settings.controller.ts](file://apps/api/src/modules/admin/admin-settings.controller.ts)
- [admin-invitations.controller.ts](file://apps/api/src/modules/admin/admin-invitations.controller.ts)
- [profile.controller.ts](file://apps/api/src/modules/profile/profile.controller.ts)
- [invitations.controller.ts](file://apps/api/src/modules/invitations/invitations.controller.ts)
</cite>

## 更新摘要
**变更内容**   
- 新增管理员认证接口章节，包含后台登录、会话管理和权限控制
- 新增用户管理接口章节，支持用户列表查询、启用/禁用和删除操作
- 新增邀请系统接口章节，包含邀请生成、列表管理和接受注册流程
- 新增用户资料接口章节，支持个人资料读写和公开主页访问
- 新增管理员内容管理接口，提供全站内容查看和管理能力
- 新增管理员站点设置接口，迁移自主站设置功能
- 更新现有接口的权限说明和安全策略

## 目录
1. [简介](#简介)
2. [项目结构与入口](#项目结构与入口)
3. [通用约定](#通用约定)
4. [认证接口](#认证接口)
5. [管理员认证接口](#管理员认证接口)
6. [用户管理接口](#用户管理接口)
7. [邀请系统接口](#邀请系统接口)
8. [用户资料接口](#用户资料接口)
9. [空间管理接口](#空间管理接口)
10. [内容管理接口](#内容管理接口)
11. [标签与系列接口](#标签与系列接口)
12. [图片管理接口](#图片管理接口)
13. [搜索接口](#搜索接口)
14. [站点设置接口](#站点设置接口)
15. [导入接口](#导入接口)
16. [分享接口](#分享接口)
17. [限流与安全策略](#限流与安全策略)
18. [错误码与异常处理](#错误码与异常处理)
19. [幂等性与事务说明](#幂等性与事务说明)
20. [版本兼容性与部署要点](#版本兼容性与部署要点)
21. [故障排查指南](#故障排查指南)
22. [结论](#结论)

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
管理员认证接口位于 `/api/admin/auth`，使用独立的会话 Cookie (`maple_admin_session`) 和 CSRF 机制，提供后台管理功能的安全认证。

| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/admin/auth/csrf` | 无需登录 | 获取或复用后台 CSRF Token。 |
| GET | `/api/admin/auth/me` | 无需登录 | 返回当前管理员身份；未登录返回未认证信息。 |
| POST | `/api/admin/auth/login` | 无需登录 | 管理员登录，成功后下发后台会话 Cookie。 |
| POST | `/api/admin/auth/logout` | 无需登录 | 登出并清除后台会话 Cookie。 |
| PATCH | `/api/admin/auth/password` | 需要管理员会话 | 修改管理员密码。 |

### GET `/api/admin/auth/csrf`
- 作用：获取后台 CSRF Token；若已有 Cookie 则复用。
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
- 响应主体：管理员对象，包含是否已认证等信息。
- 示例响应：
  ```json
  { "authenticated": false }
  ```

### POST `/api/admin/auth/login`
- 作用：管理员登录。
- 请求头：
  - `Content-Type: application/json`
  - `X-CSRF-Token`：来自 `/api/admin/auth/csrf` 或已有 Cookie。
- 请求体：包含管理员用户名与密码。
- 响应主体：管理员对象。
- 限流：按用户名计数，每分钟最多 5 次。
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
  { "id": "...", "username": "admin", "authenticated": true }
  ```

### POST `/api/admin/auth/logout`
- 作用：登出并清理后台会话。
- 请求头：携带后台会话 Cookie。
- 响应主体：`{ ok: true }`。
- 示例响应：
  ```json
  { "ok": true }
  ```

### PATCH `/api/admin/auth/password`
- 作用：修改管理员密码。
- 权限：需要管理员会话。
- 请求体：包含旧密码与新密码。
- 响应主体：`{ ok: true }`。

**章节来源**
- [admin-auth.controller.ts:44-130](file://apps/api/src/modules/admin/admin-auth.controller.ts#L44-L130)

## 用户管理接口
用户管理接口位于 `/api/admin/users`，提供站点用户的全面管理能力，包括列表查询、启用/禁用和删除操作。

| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/admin/users` | 需要管理员会话 | 分页列出用户；支持用户名模糊搜索。 |
| PATCH | `/api/admin/users/:id/disable` | 需要管理员会话 | 禁用用户；立即踢出该用户全部会话。 |
| PATCH | `/api/admin/users/:id/enable` | 需要管理员会话 | 启用被禁用的用户。 |
| DELETE | `/api/admin/users/:id` | 需要管理员会话 | 删除用户；名下仍有空间或图片时返回 409。 |

### GET `/api/admin/users`
- 查询参数：
  - `page`：页码，默认 1，范围 1-1000。
  - `pageSize`：每页数量，默认 20，范围 1-50。
  - `q`：用户名模糊搜索关键词。
- 响应：分页用户对象数组。
- 示例响应：
  ```json
  {
    "items": [
      {
        "id": "...",
        "username": "user1",
        "displayName": "用户一",
        "createdAt": "2024-01-01T00:00:00Z",
        "disabledAt": null,
        "spaceCount": 2,
        "postCount": 10
      }
    ],
    "total": 100,
    "page": 1,
    "pageSize": 20
  }
  ```

### PATCH `/api/admin/users/:id/disable`
- 作用：禁用用户账户。
- 权限：需要管理员会话。
- 行为：立即踢出该用户的全部会话。
- 响应：更新后的用户对象。
- 示例响应：
  ```json
  {
    "id": "...",
    "username": "user1",
    "displayName": "用户一",
    "disabledAt": "2024-01-01T00:00:00Z"
  }
  ```

### PATCH `/api/admin/users/:id/enable`
- 作用：启用被禁用的用户账户。
- 权限：需要管理员会话。
- 响应：更新后的用户对象。

### DELETE `/api/admin/users/:id`
- 作用：删除用户账户。
- 权限：需要管理员会话。
- 响应：204 无内容。
- 错误：用户名下仍有空间或图片时返回 409。

**章节来源**
- [admin-users.controller.ts:21-54](file://apps/api/src/modules/admin/admin-users.controller.ts#L21-L54)

## 邀请系统接口
邀请系统提供两种类型的接口：管理员管理的邀请生成接口和公开的邀请接受接口。

### 管理员邀请管理接口
| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| POST | `/api/admin/invitations` | 需要管理员会话 | 创建邀请链接；明文 token 仅在创建响应中返回一次。 |
| GET | `/api/admin/invitations` | 需要管理员会话 | 列出所有邀请；不包含明文 token。 |
| DELETE | `/api/admin/invitations/:id` | 需要管理员会话 | 撤销邀请；已使用的邀请返回 409。 |

### POST `/api/admin/invitations`
- 作用：创建新的邀请链接。
- 权限：需要管理员会话。
- 请求体：包含有效期天数（1-30天，默认7天）。
- 响应：邀请对象，包含明文 token。
- 示例请求：
  ```
  POST /api/admin/invitations
  Content-Type: application/json
  Body: { "expiresInDays": 7 }
  ```
- 示例响应：
  ```json
  {
    "id": "...",
    "token": "invitation-token-value",
    "expiresAt": "2024-01-08T00:00:00Z",
    "createdAt": "2024-01-01T00:00:00Z",
    "status": "pending"
  }
  ```

### GET `/api/admin/invitations`
- 作用：列出所有邀请。
- 权限：需要管理员会话。
- 响应：邀请对象数组，不包含明文 token。
- 示例响应：
  ```json
  [
    {
      "id": "...",
      "expiresAt": "2024-01-08T00:00:00Z",
      "createdAt": "2024-01-01T00:00:00Z",
      "usedAt": null,
      "revokedAt": null,
      "status": "pending"
    }
  ]
  ```

### DELETE `/api/admin/invitations/:id`
- 作用：撤销邀请。
- 权限：需要管理员会话。
- 响应：204 无内容。
- 错误：已使用的邀请返回 409。

### 公开邀请接受接口
| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/invite/info?token=` | 无需登录 | 预校验邀请链接有效性。 |
| POST | `/api/invite/:token/accept` | 无需登录 | 接受邀请并注册新用户，自动登录。 |

### GET `/api/invite/info`
- 作用：预校验邀请链接有效性。
- 查询参数：
  - `token`：邀请令牌，长度 16-256 字符。
- 响应：邀请信息对象。
- 示例请求：
  ```
  GET /api/invite/info?token=invitation-token-value
  ```
- 示例响应：
  ```json
  {
    "valid": true,
    "expiresAt": "2024-01-08T00:00:00Z"
  }
  ```

### POST `/api/invite/:token/accept`
- 作用：接受邀请并注册新用户。
- 权限：无需登录。
- 请求头：
  - `Content-Type: application/json`
- 请求体：包含用户名和密码。
- 响应：包含新创建的 viewer 信息和默认空间 slug。
- 行为：注册成功后自动登录，下发会话 Cookie 和 CSRF Cookie。
- 示例请求：
  ```
  POST /api/invite/invitation-token-value/accept
  Content-Type: application/json
  Body: { "username": "newuser", "password": "secure-password" }
  ```
- 示例响应：
  ```json
  {
    "viewer": {
      "id": "...",
      "username": "newuser",
      "displayName": "newuser"
    },
    "spaceSlug": "newuser"
  }
  ```

**章节来源**
- [admin-invitations.controller.ts:21-46](file://apps/api/src/modules/admin/admin-invitations.controller.ts#L21-L46)
- [invitations.controller.ts:35-87](file://apps/api/src/modules/invitations/invitations.controller.ts#L35-L87)

## 用户资料接口
用户资料接口分为自己的资料接口和公开个人主页接口。

### 自己的资料接口
| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/profile` | 需要会话 | 获取当前用户的个人资料。 |
| PATCH | `/api/profile` | 需要会话 | 更新当前用户的个人资料。 |

### GET `/api/profile`
- 作用：获取当前登录用户的个人资料。
- 权限：需要会话。
- 响应：个人资料对象。
- 示例响应：
  ```json
  {
    "username": "user1",
    "displayName": "用户一",
    "bio": "个人简介",
    "aboutMd": "# About\n这是我的个人主页",
    "avatarImageId": "image-id",
    "socialLinks": [
      { "platform": "github", "url": "https://github.com/user" }
    ]
  }
  ```

### PATCH `/api/profile`
- 作用：更新个人资料。
- 权限：需要会话。
- 请求头：
  - `Content-Type: application/json`
  - `X-CSRF-Token`：CSRF Token。
- 请求体：包含要更新的字段（PATCH 语义，未提供的字段不修改）。
- 响应：更新后的个人资料对象。
- 示例请求：
  ```
  PATCH /api/profile
  Content-Type: application/json
  X-CSRF-Token: csrf-token-value
  Body: { "displayName": "新显示名", "bio": "新的个人简介" }
  ```
- 示例响应：
  ```json
  {
    "username": "user1",
    "displayName": "新显示名",
    "bio": "新的个人简介",
    "aboutMd": "# About\n这是我的个人主页",
    "avatarImageId": "image-id",
    "socialLinks": []
  }
  ```

### 公开个人主页接口
| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/users/:username` | 无需登录 | 获取指定用户的公开个人主页。 |

### GET `/api/users/:username`
- 作用：获取指定用户的公开个人主页。
- 权限：无需登录。
- 路径参数：
  - `username`：用户名，格式验证通过后进行查询。
- 响应：公开个人资料对象，包含用户的公开空间列表。
- 错误：用户名格式不合法或用户不存在时返回 404。
- 示例请求：
  ```
  GET /api/users/user1
  ```
- 示例响应：
  ```json
  {
    "username": "user1",
    "displayName": "用户一",
    "bio": "个人简介",
    "aboutMd": "# About\n这是公开的个人主页",
    "createdAt": "2024-01-01T00:00:00Z",
    "spaces": [
      {
        "id": "...",
        "slug": "public",
        "name": "公开空间",
        "private": false
      }
    ]
  }
  ```

**章节来源**
- [profile.controller.ts:16-59](file://apps/api/src/modules/profile/profile.controller.ts#L16-L59)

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
内容管理围绕"空间下的文章"展开，分为空间级读写与文章级写操作。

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
站点设置接口提供站点公开信息与站长管理功能。

| 方法 | URL | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/settings` | 无需登录 | 获取站点公开信息。 |
| PATCH | `/api/settings` | 需要会话 | 更新站点设置。 |
| GET | `/api/about` | 无需登录 | 获取个人主页 Markdown 与社交信息。 |
| PATCH | `/api/about` | 需要会话 | 更新个人主页 Markdown。 |
| GET | `/api/sitemap` | 无需登录 | 获取站点地图条目。 |

**章节来源**
- [site.controller.ts:23-62](file://apps/api/src/modules/settings/site.controller.ts#L23-L62)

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
- 撤销邀请：重复撤销仍返回 204。

### 事务与级联
- 删除文章：级联清理分享链接与标签关联。
- 删除系列：文章外键置空。
- 删除空间：空间内仍有文章时拒绝删除。
- 禁用用户：立即踢出该用户的全部会话。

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

**章节来源**
- [posts.controller.ts:88-129](file://apps/api/src/modules/posts/posts.controller.ts#L88-L129)
- [series.controller.ts:73-79](file://apps/api/src/modules/series/series.controller.ts#L73-L79)
- [spaces.controller.ts:74-80](file://apps/api/src/modules/spaces/spaces.controller.ts#L74-L80)

## 版本兼容性与部署要点

### 版本兼容性
- 共享契约：请求与响应类型由 `packages/shared` 定义，前后端共同维护。
- 搜索查询长度：本地控制器比共享 schema 更严格，但不改变共享契约上限，避免影响旧调用方。
- 站点设置：PATCH `/settings` 与共享契约保持一致，额外补充 `aboutMd` 长度上限。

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

### 调试建议
- 使用健康检查接口确认服务状态。
- 查看日志中关于 `trust proxy` 与限流的提示。
- 在容器环境中确认 Cookie 的 `Secure` 属性与浏览器行为差异。

**章节来源**
- [README.md:65-81](file://README.md#L65-L81)
- [main.ts:52-59](file://apps/api/src/main.ts#L52-L59)

## 结论
本 API 参考文档覆盖了认证、管理员认证、用户管理、邀请系统、用户资料、空间、内容、标签、系列、图片、搜索、站点设置、导入与分享等核心接口。系统在安全性、限流、可见性与幂等方面提供了完整保障。调用方应遵循共享契约、正确携带 CSRF 与会话 Cookie，并根据限流策略合理设计请求节奏。

新增的管理员接口提供了完整的后台管理能力，包括用户生命周期管理、邀请系统控制和全站内容监控。邀请系统支持安全的用户注册流程，用户资料接口提供了个性化的个人信息管理功能。这些新功能进一步增强了系统的多用户支持和内容管理能力。