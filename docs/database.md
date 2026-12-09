# Mosaic 数据库设计

本文整理 Mosaic 项目的数据库设计：数据模型、实体关系（ER 图）、字段含义、外键删除策略、
索引与全文检索方案，以及迁移历史。

- 数据模型源文件：[apps/api/prisma/schema.prisma](file:///Users/maplewan/Documents/keep-going/codes/5_projects/maple/apps/api/prisma/schema.prisma)
- 迁移目录：`apps/api/prisma/migrations/`
- 扩展初始化：[docker/postgres/init/00-extensions.sql](file:///Users/maplewan/Documents/keep-going/codes/5_projects/maple/docker/postgres/init/00-extensions.sql)
- 连接注入：[apps/api/prisma.config.ts](file:///Users/maplewan/Documents/keep-going/codes/5_projects/maple/apps/api/prisma.config.ts)

---

## 一、总览

| 项 | 约定 |
|---|---|
| 数据库 | PostgreSQL 16（自建镜像，内置 zhparser / pg_trgm / vector） |
| ORM | Prisma 7（generator `prisma-client`，产物在 `apps/api/src/generated/prisma`） |
| 主键 | 全部为 `cuid()` 字符串主键，无自增序列 |
| 表名 / 列名 | 一律 snake_case，通过 `@@map` / `@map` 显式映射，便于手写 SQL 与 psql 排查 |
| 时间戳 | `created_at` / `updated_at`；`updated_at` 由 `@updatedAt` 自动维护 |
| 敏感数据 | 密码存 argon2id 哈希；会话 token、邀请 token 只存 SHA-256 |
| 软删除 | 仅 `users.disabled_at` 一个软禁用标记，其余用物理删除 + 外键级联 |
| JSON 字段 | `social_links`、`daily_todo_templates.items` 使用 JSONB，结构由 `@maple/shared` 的 zod schema 约束 |

共 **17 张表**，按业务域分为四块：

| 域 | 表 |
|---|---|
| 身份与权限 | `admin_users`、`admin_sessions`、`invitations`、`users`、`sessions` |
| 内容创作 | `spaces`、`posts`、`tags`、`post_tags`、`series`、`share_links` |
| 资源与站点 | `images`、`site_settings` |
| 每日记录 | `daily_entries`、`todo_items`、`daily_templates`、`daily_todo_templates` |

---

## 二、ER 图

### 2.1 全量 ER 图

```mermaid
erDiagram
    USERS {
        text id PK
        text username UK
        text password_hash
        text display_name
        text bio
        text about_md
        json social_links
        datetime disabled_at
        datetime created_at
        text avatar_image_id FK
        text default_space_id FK
        HomeView home_view
    }
    SESSIONS {
        text id PK
        text user_id FK
        text token_hash UK
        datetime expires_at
        datetime created_at
        datetime last_seen_at
        text user_agent
        text ip
    }
    ADMIN_USERS {
        text id PK
        text username UK
        text password_hash
        datetime created_at
    }
    ADMIN_SESSIONS {
        text id PK
        text admin_id FK
        text token_hash UK
        datetime expires_at
        datetime created_at
        datetime last_seen_at
        text user_agent
        text ip
    }
    INVITATIONS {
        text id PK
        text token_hash UK
        text created_by_id FK
        datetime expires_at
        datetime used_at
        text used_by_id FK
        datetime revoked_at
        datetime created_at
    }
    SPACES {
        text id PK
        text slug UK
        text name
        text description
        Visibility visibility
        int sort_order
        text owner_id FK
        datetime created_at
    }
    POSTS {
        text id PK
        text space_id FK
        text slug
        text title
        text summary
        text content_md
        text cover_image_id FK
        Visibility visibility
        PostStatus status
        text series_id FK
        int series_order
        datetime published_at
        datetime created_at
        datetime updated_at
        tsvector search_vector
    }
    TAGS {
        text id PK
        text space_id FK
        text name
        text slug
    }
    POST_TAGS {
        text post_id PK
        text tag_id PK
    }
    SERIES {
        text id PK
        text space_id FK
        text slug
        text name
        text description
    }
    IMAGES {
        text id PK
        text owner_id FK
        text space_id FK
        text object_key
        text thumb_key
        text mime
        int width
        int height
        int size_bytes
        text original_name
        Visibility visibility
        datetime created_at
    }
    SHARE_LINKS {
        text id PK
        text post_id FK
        text token UK
        text password_hash
        datetime expires_at
        datetime revoked_at
        datetime created_at
    }
    SITE_SETTINGS {
        text id PK
        text site_title
        text site_description
        text about_md
        text avatar_image_id FK
        json social_links
        datetime updated_at
    }
    DAILY_ENTRIES {
        text id PK
        text user_id FK
        date day
        text content_md
        boolean checked_in
        datetime checked_in_at
        text template_id FK
        datetime created_at
        datetime updated_at
    }
    TODO_ITEMS {
        text id PK
        text user_id FK
        text entry_id FK
        text text
        boolean done
        datetime done_at
        int sort_order
        text start_time
        text end_time
        datetime created_at
        datetime updated_at
    }
    DAILY_TEMPLATES {
        text id PK
        text user_id FK
        text name
        text content_md
        boolean is_default
        datetime created_at
        datetime updated_at
    }
    DAILY_TODO_TEMPLATES {
        text id PK
        text user_id FK
        text name
        json items
        boolean is_default
        datetime created_at
        datetime updated_at
    }

    USERS ||--o{ SESSIONS : "登录会话"
    USERS ||--o{ SPACES : "拥有空间"
    USERS ||--o{ IMAGES : "上传图片"
    USERS ||--o{ DAILY_ENTRIES : "每日记录"
    USERS ||--o{ TODO_ITEMS : "待办"
    USERS ||--o{ DAILY_TEMPLATES : "正文模板"
    USERS ||--o{ DAILY_TODO_TEMPLATES : "待办模板"
    USERS o|--o| IMAGES : "头像(UserAvatar)"
    USERS o|--o| SPACES : "默认空间(UserDefaultSpace)"
    USERS o|--o| INVITATIONS : "使用邀请"

    ADMIN_USERS ||--o{ ADMIN_SESSIONS : "后台会话"
    ADMIN_USERS ||--o{ INVITATIONS : "签发邀请"

    SPACES ||--o{ POSTS : "包含文章"
    SPACES ||--o{ TAGS : "包含标签"
    SPACES ||--o{ SERIES : "包含系列"
    SPACES o|--o{ IMAGES : "空间图片"

    POSTS ||--o{ POST_TAGS : "打标签"
    TAGS ||--o{ POST_TAGS : "被打标签"
    POSTS o|--o{ SERIES : "归属系列"
    POSTS o|--o| IMAGES : "封面(PostCoverImage)"
    POSTS ||--o{ SHARE_LINKS : "分享链接"

    SITE_SETTINGS o|--o| IMAGES : "站点头像(SiteAvatar)"

    DAILY_ENTRIES ||--o{ TODO_ITEMS : "当天待办"
    DAILY_TEMPLATES o|--o{ DAILY_ENTRIES : "套用溯源"
```

### 2.2 身份与权限域

管理员体系与站点用户体系完全隔离，两套会话互不相通；站点用户只能通过管理员签发的邀请链接注册。

```mermaid
erDiagram
    ADMIN_USERS ||--o{ ADMIN_SESSIONS : ""
    ADMIN_USERS ||--o{ INVITATIONS : "签发"
    INVITATIONS o|--o| USERS : "使用即注册"
    USERS ||--o{ SESSIONS : ""

    ADMIN_USERS {
        text id PK
        text username UK
        text password_hash
        datetime created_at
    }
    ADMIN_SESSIONS {
        text id PK
        text admin_id FK
        text token_hash UK
        datetime expires_at
        datetime last_seen_at
        text user_agent
        text ip
    }
    INVITATIONS {
        text id PK
        text token_hash UK
        text created_by_id FK
        datetime expires_at
        datetime used_at
        text used_by_id FK
        datetime revoked_at
        datetime created_at
    }
    USERS {
        text id PK
        text username UK
        text password_hash
        text avatar_image_id FK
        text default_space_id FK
        HomeView home_view
        datetime disabled_at
        datetime created_at
    }
    SESSIONS {
        text id PK
        text user_id FK
        text token_hash UK
        datetime expires_at
        datetime last_seen_at
        text user_agent
        text ip
    }
```

### 2.3 内容创作域

空间是内容的顶层容器；文章、标签、系列都挂在空间下；文章与标签通过中间表多对多。

```mermaid
erDiagram
    SPACES ||--o{ POSTS : ""
    SPACES ||--o{ TAGS : ""
    SPACES ||--o{ SERIES : ""
    SPACES o|--o{ IMAGES : ""
    POSTS ||--o{ POST_TAGS : ""
    TAGS ||--o{ POST_TAGS : ""
    POSTS o|--o{ SERIES : ""
    POSTS o|--o| IMAGES : "封面"
    POSTS ||--o{ SHARE_LINKS : ""

    SPACES {
        text id PK
        text slug UK
        text name
        text description
        Visibility visibility
        int sort_order
        text owner_id FK
    }
    POSTS {
        text id PK
        text space_id FK
        text slug
        text title
        text summary
        text content_md
        Visibility visibility
        PostStatus status
        text series_id FK
        int series_order
        datetime published_at
        tsvector search_vector
    }
    TAGS {
        text id PK
        text space_id FK
        text name
        text slug
    }
    POST_TAGS {
        text post_id PK
        text tag_id PK
    }
    SERIES {
        text id PK
        text space_id FK
        text slug
        text name
        text description
    }
    SHARE_LINKS {
        text id PK
        text post_id FK
        text token UK
        text password_hash
        datetime expires_at
        datetime revoked_at
    }
    IMAGES {
        text id PK
        text owner_id FK
        text space_id FK
        text object_key
        text thumb_key
        Visibility visibility
    }
```

### 2.4 每日记录域

独立的「每日记录工作台」数据域，与内容域不共享表，按 `user_id` 强隔离。

```mermaid
erDiagram
    USERS ||--o{ DAILY_ENTRIES : ""
    USERS ||--o{ TODO_ITEMS : ""
    USERS ||--o{ DAILY_TEMPLATES : ""
    USERS ||--o{ DAILY_TODO_TEMPLATES : ""
    DAILY_ENTRIES ||--o{ TODO_ITEMS : ""
    DAILY_TEMPLATES o|--o{ DAILY_ENTRIES : "溯源"

    DAILY_ENTRIES {
        text id PK
        text user_id FK
        date day
        text content_md
        boolean checked_in
        datetime checked_in_at
        text template_id FK
        datetime created_at
        datetime updated_at
    }
    TODO_ITEMS {
        text id PK
        text user_id FK
        text entry_id FK
        text text
        boolean done
        datetime done_at
        int sort_order
        text start_time
        text end_time
        datetime created_at
        datetime updated_at
    }
    DAILY_TEMPLATES {
        text id PK
        text user_id FK
        text name
        text content_md
        boolean is_default
    }
    DAILY_TODO_TEMPLATES {
        text id PK
        text user_id FK
        text name
        json items
        boolean is_default
    }
```

---

## 三、枚举类型

| 枚举 | 取值 | 使用位置 | 含义 |
|---|---|---|---|
| `Visibility` | `public` / `private` | `spaces.visibility`、`posts.visibility`、`images.visibility` | 资源是否允许匿名访问 |
| `PostStatus` | `draft` / `published` | `posts.status` | 草稿仅登录用户可见；已发布才可能对外 |
| `HomeView` | `site` / `space` / `journal` | `users.home_view` | 登录后首页默认打开：社区动态 / 我的默认空间 / 每日记录 |

可见性判定规则（服务端统一执行）：

- 匿名访客：`posts.status = published` 且 `posts.visibility = public` 且所属 `spaces.visibility = public`；
- 登录用户：在上述基础上额外可见 `draft` 与 `private`；
- 私密内容对匿名返回 **404**（不返回 403），避免暴露文章存在性。

---

## 四、表结构明细

### 4.1 `users` — 站点用户

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | text | PK | cuid |
| `username` | text | UK | 登录名 |
| `password_hash` | text | | argon2id 哈希，不存明文 |
| `display_name` | text | default `''` | 展示名 |
| `bio` | text | default `''` | 个人简介 |
| `about_md` | text | default `''` | 关于页 Markdown |
| `social_links` | jsonb | default `[]` | 社交链接数组，结构见 `SocialLinkSchema` |
| `disabled_at` | datetime | null | 非空表示账号被禁用 |
| `created_at` | datetime | default now | |
| `avatar_image_id` | text | FK → `images.id`，SET NULL | 头像 |
| `default_space_id` | text | FK → `spaces.id`，SET NULL | 首页视图为 `space` 时打开的空间 |
| `home_view` | HomeView | default `site` | 首页默认视图 |

### 4.2 `sessions` / `admin_sessions` — 登录会话

结构对称，仅外键指向不同主体：

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | text | PK | cuid |
| `user_id` / `admin_id` | text | FK → `users.id` / `admin_users.id`，CASCADE | 主体 |
| `token_hash` | text | UK | 只存 SHA-256；Cookie 里是明文 token |
| `expires_at` | datetime | | 过期时间 |
| `created_at` / `last_seen_at` | datetime | default now | 最后活跃时间 |
| `user_agent` / `ip` | text | null | 客户端信息，用于审计 |

### 4.3 `admin_users` — 管理员账号

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | text | PK | cuid |
| `username` | text | UK | 后台登录名 |
| `password_hash` | text | | argon2id |
| `created_at` | datetime | default now | |

### 4.4 `invitations` — 一次性邀请

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | text | PK | cuid |
| `token_hash` | text | UK | 只存 SHA-256，明文仅创建时返回一次 |
| `created_by_id` | text | FK → `admin_users.id`，CASCADE | 签发人 |
| `expires_at` | datetime | | 过期时间 |
| `used_at` | datetime | null | 使用时间 |
| `used_by_id` | text | FK → `users.id`，SET NULL，UK | 使用者；唯一保证一人一码 |
| `revoked_at` | datetime | null | 撤销时间 |

### 4.5 `spaces` — 空间

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | text | PK | cuid |
| `slug` | text | UK | 路由片段，全站唯一（`/[space]`） |
| `name` | text | | 显示名 |
| `description` | text | default `''` | 描述 |
| `visibility` | Visibility | default `public` | 私有空间内文章对匿名一律 404 |
| `sort_order` | int | default 0 | 排序权重，根路径默认进入排序最靠前的可访问空间 |
| `owner_id` | text | FK → `users.id`，RESTRICT | 归属者 |
| `created_at` | datetime | default now | |

反向关系：`default_for_users`（把它设为默认空间的用户集合，来自 `users.default_space_id`）。

### 4.6 `posts` — 文章

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | text | PK | cuid |
| `space_id` | text | FK → `spaces.id`，RESTRICT | 所属空间 |
| `slug` | text | 与 `space_id` 组成 UK | 空间内唯一 |
| `title` | text | | 标题 |
| `summary` | text | default `''` | 摘要，参与全文检索 B 权重 |
| `content_md` | text | default `''` | Markdown 正文原文 |
| `cover_image_id` | text | FK → `images.id`，SET NULL | 封面图 |
| `visibility` | Visibility | default `private` | 文章级可见性，默认可见性从紧 |
| `status` | PostStatus | default `draft` | 草稿 / 已发布 |
| `series_id` | text | FK → `series.id`，SET NULL | 所属系列 |
| `series_order` | int | null | 系列内顺序；为空时回退按发布时间排序 |
| `published_at` | datetime | null | 发布即写入；草稿为空 |
| `created_at` / `updated_at` | datetime | | |
| `search_vector` | tsvector | null | Prisma 用 `Unsupported` 声明，只用于「让 Prisma 知道这列存在」，实际由迁移 SQL + `SearchIndexService` 维护 |

### 4.7 `tags` / `post_tags` — 标签与关联

| 表 | 字段 | 约束 | 说明 |
|---|---|---|---|
| `tags` | `id` / `space_id` / `name` / `slug` | PK；FK → `spaces.id` CASCADE；`space_id + slug` UK | 标签空间内唯一 |
| `post_tags` | `post_id` / `tag_id` | 复合 PK；两侧 FK 均 CASCADE | 文章-标签多对多 |

### 4.8 `series` — 系列

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | text | PK | cuid |
| `space_id` | text | FK → `spaces.id`，CASCADE | 所属空间 |
| `slug` | text | 与 `space_id` 组成 UK | 空间内唯一 |
| `name` | text | | 系列名 |
| `description` | text | default `''` | 描述 |

删除系列时文章不删除，只把 `posts.series_id` 置空（SET NULL）。

### 4.9 `images` — 图片元信息

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | text | PK | cuid |
| `owner_id` | text | FK → `users.id`，RESTRICT | 上传者，图片库按此隔离 |
| `space_id` | text | FK → `spaces.id`，SET NULL | 可选空间归属 |
| `object_key` | text | | RustFS（S3 兼容）对象 key，服务端生成 |
| `thumb_key` | text | null | 缩略图 key |
| `mime` / `width` / `height` / `size_bytes` / `original_name` | | | 元信息 |
| `visibility` | Visibility | default `private` | `public` 图片匿名可读 |
| `created_at` | datetime | default now | |

一张图片可同时被引用为：某篇文章封面（`PostCoverImage`）、站点头像（`SiteAvatar`）、用户头像（`UserAvatar`）。

### 4.10 `share_links` — 分享链接

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | text | PK | cuid |
| `post_id` | text | FK → `posts.id`，CASCADE | 目标文章 |
| `token` | text | UK | 随机不可猜，对应路由 `/s/[token]` |
| `password_hash` | text | null | 可选访问密码 |
| `expires_at` | datetime | null | 可选有效期 |
| `revoked_at` | datetime | null | 撤销时间 |

额外约束：**部分唯一索引** `share_links_one_active_per_post`（`post_id` WHERE `revoked_at IS NULL`），
保证每篇文章同时只有一个未撤销的分享链接。该索引由迁移手写 SQL 建立，Prisma schema 无法表达。

### 4.11 `site_settings` — 站点设置

单行表，`id` 固定为 `'site'`（默认值即 `'site'`）。

| 字段 | 类型 | 说明 |
|---|---|---|
| `site_title` | text | default `Mosaic` |
| `site_description` | text | default `''` |
| `about_md` | text | default `''` |
| `avatar_image_id` | text | FK → `images.id`，SET NULL |
| `social_links` | jsonb | default `[]` |
| `updated_at` | datetime | `@updatedAt` |

### 4.12 `daily_entries` — 每日记录

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | text | PK | cuid |
| `user_id` | text | FK → `users.id`，CASCADE | 归属用户 |
| `day` | date | 与 `user_id` 组成 UK | 自然日，Asia/Shanghai 口径 |
| `content_md` | text | default `''` | 当天日志正文 |
| `checked_in` | boolean | default false | 是否打卡 |
| `checked_in_at` | datetime | null | 打卡时刻 |
| `template_id` | text | FK → `daily_templates.id`，SET NULL | 套用模板溯源，模板删除后置空 |
| `created_at` / `updated_at` | datetime | | |

### 4.13 `todo_items` — 待办

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | text | PK | cuid |
| `user_id` | text | FK → `users.id`，CASCADE | **冗余**一份，便于按用户直接做隔离查询 |
| `entry_id` | text | FK → `daily_entries.id`，CASCADE | 所属当天的记录 |
| `text` | text | | 待办内容 |
| `done` | boolean | default false | 完成状态 |
| `done_at` | datetime | null | 完成时刻 |
| `sort_order` | int | default 0 | 同日排序 |
| `start_time` / `end_time` | text | null | `HH:mm` 字符串；不跨天，所以只存时刻不存日期 |

### 4.14 `daily_templates` / `daily_todo_templates` — 模板

| 表 | 关键字段 | 说明 |
|---|---|---|
| `daily_templates` | `user_id`、`name`、`content_md`、`is_default` | 日志正文模板；`is_default` 用于新建当日记录时预填正文 |
| `daily_todo_templates` | `user_id`、`name`、`items`(jsonb)、`is_default` | 待办条目模板；`items` 为 `{text, startTime?, endTime?}[]`，顺序即套用顺序，不含完成状态 |

「只有一个默认模板」不是数据库约束，而是服务层在事务内 `updateMany` 清掉其它默认项来保证。

---

## 五、外键与删除策略

| 关系 | 删除策略 | 设计意图 |
|---|---|---|
| `sessions.user_id` | CASCADE | 删用户即清会话 |
| `admin_sessions.admin_id` | CASCADE | 删管理员即清会话 |
| `invitations.created_by_id` | CASCADE | 删管理员即清其签发的邀请 |
| `invitations.used_by_id` | SET NULL | 删用户保留邀请记录 |
| `spaces.owner_id` | **RESTRICT** | 用户仍有空间时禁止删除，防止误删内容 |
| `images.owner_id` | **RESTRICT** | 同上，保护图片资产 |
| `posts.space_id` | **RESTRICT** | 空间仍有文章时禁止删除 |
| `posts.cover_image_id` | SET NULL | 删图保留文章，封面置空 |
| `posts.series_id` | SET NULL | 删系列保留文章 |
| `tags.space_id` / `series.space_id` | CASCADE | 删空间连带清理标签 / 系列 |
| `post_tags.post_id` / `post_tags.tag_id` | CASCADE | 中间表随两端清理 |
| `images.space_id` | SET NULL | 删空间保留图片 |
| `share_links.post_id` | CASCADE | 删文章连带清理分享链接 |
| `site_settings.avatar_image_id` | SET NULL | 删头像保留站点设置 |
| `users.avatar_image_id` | SET NULL | 删头像保留用户 |
| `users.default_space_id` | SET NULL | 删空间保留用户，默认空间置空 |
| `daily_entries.user_id` | CASCADE | 删用户连带清理日志 |
| `daily_entries.template_id` | SET NULL | 删模板保留日志 |
| `todo_items.user_id` / `todo_items.entry_id` | CASCADE | 删用户 / 删当天记录连带清理待办 |
| `daily_templates.user_id` / `daily_todo_templates.user_id` | CASCADE | 删用户连带清理模板 |

策略口诀：**归属类外键用 RESTRICT**（空间/图片归属者不可误删），**引用类外键用 SET NULL**
（封面、系列、头像、默认空间、模板溯源），**纯从属数据用 CASCADE**（会话、中间表、待办、模板）。

---

## 六、索引策略

| 表 | 索引 | 类型 | 支撑的查询 |
|---|---|---|---|
| `users` | `username` | UNIQUE | 登录 |
| `users` | `default_space_id` | btree | 反查把某空间设为默认的用户 |
| `sessions` | `token_hash` / `user_id` | UNIQUE / btree | 会话校验、按用户列会话 |
| `admin_sessions` | `token_hash` / `admin_id` | UNIQUE / btree | 同上 |
| `invitations` | `token_hash` / `used_by_id` / `created_at` | UNIQUE / UNIQUE / btree | 邀请校验、限制一码一人、后台列表 |
| `spaces` | `slug` / `owner_id` | UNIQUE / btree | 路由解析、列出我的空间 |
| `posts` | `(space_id, slug)` | UNIQUE | 空间内 slug 唯一 |
| `posts` | `(space_id, status, visibility, published_at)` | btree | 文章列表 + 可见性过滤 + 时间排序（核心复合索引） |
| `posts` | `search_vector` | GIN (`posts_search_idx`) | 中文全文检索 |
| `posts` | `title` | GIN trigram (`posts_title_trgm_idx`) | 标题模糊兜底（zhparser 切词不准时仍能 ILIKE 命中） |
| `tags` | `(space_id, slug)` | UNIQUE | 空间内标签唯一 |
| `post_tags` | `tag_id` | btree | 按标签查文章 |
| `series` | `(space_id, slug)` | UNIQUE | 空间内系列唯一 |
| `images` | `owner_id` / `space_id` | btree | 图片库按上传者、按空间筛选 |
| `share_links` | `token` | UNIQUE | 分享链接直达 |
| `share_links` | `post_id` WHERE `revoked_at IS NULL` | UNIQUE（部分） | 每篇最多一个有效分享链接 |
| `daily_entries` | `(user_id, day)` | UNIQUE | 每人每天一条记录 |
| `todo_items` | `(user_id, done)` / `entry_id` | btree | 按用户与完成状态筛选 / 按天取待办 |
| `daily_templates` | `user_id` | btree | 列出我的模板 |
| `daily_todo_templates` | `user_id` | btree | 同上 |

---

## 七、全文检索与扩展

### 7.1 扩展（`docker/postgres/init/00-extensions.sql`）

| 扩展 | 用途 |
|---|---|
| `zhparser` | 中文分词解析器，支撑 `public.chinese` 文本检索配置 |
| `pg_trgm` | 标题 trigram 模糊匹配兜底 |
| `vector` | pgvector，预留语义检索能力（当前未建 embedding 列） |

`public.chinese` 配置映射 23 种 token 类型到 `simple` 词典，**刻意不映射 `w`（标点）**，
避免更换解析器或词典后标点漂移进入 tsvector。脚本全部使用 `IF NOT EXISTS` / `DO $$ ... $$` 判空，
保证空数据卷首次 initdb 与已有数据卷的 db-init 两种挂载方式都可重复执行。

### 7.2 检索向量维护

`SearchIndexService` 是 `posts.search_vector` 的唯一维护入口：

- 权重：标题 `A` / 摘要 `B` / 标签 `B` / 正文 `C`；
- 标签名在 TS 侧聚合，避免相关子查询；
- 正文按 `VECTOR_CONTENT_LIMIT = 200000` 字符截断，规避 PostgreSQL 单个 tsvector 1MB 上限（54000）；
- 命中超限时**降级**为只索引标题/摘要/标签，绝不抛出阻断发布流程；
- 失败只记日志，不影响业务写入。

---

## 八、迁移历史

| 迁移 | 内容 |
|---|---|
| `20261130144507_init` | 建全部基础表；手写 SQL 创建 `search_vector` 列、GIN 全文索引、标题 trigram 索引、分享链接部分唯一索引 |
| `20261130235500_images_visibility` | `images` 增加 `visibility`，默认 `private`，存量数据无需回填 |
| `20261201063917_rebrand_mosaic` | 站点标题默认值由 `Maple` 改为 `Mosaic` |
| `20261201120000_fix_mojibake_file_names` | 修复历史 latin1 误解码导致的中文文件名乱码，并同步修正正文 Markdown alt |
| `20261203134817_multi_user_platform` | 拆出管理员体系与邀请表；`spaces`/`images` 增加 `owner_id`（先可空 → 回填归属 → 再 SET NOT NULL） |
| `20261208003401_daily_journal` | 建 `daily_entries` / `todo_items` / `daily_templates` |
| `20261208011119_daily_todo_templates` | 建 `daily_todo_templates` |
| `20261208012519_todo_time_range` | `todo_items` 增加 `start_time` / `end_time` |
| `20261208103000_user_home_view_default_space` | 新增 `HomeView` 枚举；`users` 增加 `default_space_id` 与 `home_view` |

迁移约定：

- 业务表与扩展分离：扩展 / 文本检索配置由初始化脚本负责，业务表与索引由 Prisma 迁移负责；
- **Prisma 7 的 `migrate dev` 不会自动重新生成 client**，改完 schema 必须显式 `prisma generate`，
  验证顺序为「migrate → generate → typecheck」；
- schema 字段必须显式写 `@map`，与手写 migration 的列名逐字一致，否则运行期直接 500。

---

## 九、数据一致性与事务

- 多表写入统一包事务（如批量把文章移入/移出系列、切换默认模板）；
- 「每人每天一条记录」由唯一键 `(user_id, day)` 保证，而不是应用层先查后写；
- 「每篇最多一个有效分享链接」由部分唯一索引保证，绕开并发竞态；
- 列表类查询统一在服务端做可见性过滤，匿名请求绝不下发私密内容；
- 批量索引刷新先 `Set` 去重再串行执行，避免打满连接池。
