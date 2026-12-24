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

共 **28 张表**（24 张业务表 + 4 张 LangGraph checkpoint 表），按业务域分为六块：

| 域 | 表 |
|---|---|
| 身份与权限 | `admin_users`、`admin_sessions`、`invitations`、`users`、`sessions` |
| 内容创作 | `spaces`、`posts`、`post_views`、`tags`、`post_tags`、`series`、`share_links` |
| 资源与站点 | `images`、`site_settings` |
| 每日记录 | `daily_entries`、`todo_items`、`daily_templates`、`daily_todo_templates` |
| 模型配置 | `llm_model_configs`、`embedding_model_configs` |
| 智能体 | `agent_settings`、`agent_conversations`、`agent_runs`、`agent_steps`、`agent_proposals`，外加 `checkpoints`、`checkpoint_blobs`、`checkpoint_writes`、`checkpoint_migrations` |

> 智能体域的设计动机、不变量与端点口径见 `docs/agents.md`，本节只记录表结构与约束。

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
    LLM_MODEL_CONFIGS {
        text id PK
        text user_id FK
        LlmProvider provider
        text base_url
        text api_key_cipher
        text api_key_hint
        text model_id
        text display_name
        int context_window
        LlmReasoningEffort reasoning_effort
        boolean is_default
        datetime created_at
        datetime updated_at
    }
    EMBEDDING_MODEL_CONFIGS {
        text id PK
        text user_id FK
        LlmProvider provider
        text base_url
        text api_key_cipher
        text api_key_hint
        text model_id
        text display_name
        int dimensions
        int max_input_tokens
        boolean is_default
        datetime created_at
        datetime updated_at
    }
    AGENT_SETTINGS {
        text id PK
        text user_id FK
        text agent_key
        boolean enabled
        text model_config_id FK
        int version_pin
        datetime created_at
        datetime updated_at
    }
    AGENT_CONVERSATIONS {
        text id PK
        text user_id FK
        text title
        datetime created_at
        datetime updated_at
    }
    AGENT_RUNS {
        text id PK
        text conversation_id FK
        text user_id FK
        text status
        text input_preview
        text answer
        json usage
        text error_code
        text error_message
        datetime started_at
        datetime finished_at
    }
    AGENT_STEPS {
        text id PK
        text run_id FK
        int index
        text agent_key
        text kind
        text tool_key
        text args_preview
        text result_preview
        boolean ok
        int latency_ms
        int tokens_in
        int tokens_out
        datetime created_at
    }
    AGENT_PROPOSALS {
        text id PK
        text run_id FK
        text user_id FK
        text agent_key
        text tool_key
        json args
        text summary
        text status
        text idempotency_key
        json applied_result
        text error_message
        datetime expires_at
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

    USERS ||--o{ LLM_MODEL_CONFIGS : "聊天模型"
    USERS ||--o{ EMBEDDING_MODEL_CONFIGS : "向量模型"
    USERS ||--o{ AGENT_SETTINGS : "智能体偏好"
    AGENT_SETTINGS o|--o| LLM_MODEL_CONFIGS : "指定模型"

    USERS ||--o{ AGENT_CONVERSATIONS : "会话"
    USERS ||--o{ AGENT_RUNS : "运行"
    USERS ||--o{ AGENT_PROPOSALS : "提案"
    AGENT_CONVERSATIONS ||--o{ AGENT_RUNS : "多轮"
    AGENT_RUNS ||--o{ AGENT_STEPS : "步骤轨迹"
    AGENT_RUNS o|--o{ AGENT_PROPOSALS : "候选写操作"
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

### 2.5 智能体与 checkpoint 域

上层是我们自己的审计与业务态（全部以 `user_id` 收窄），下层 4 张 `checkpoint*` 表是对话消息
的真实状态，由 `@langchain/langgraph-checkpoint-postgres` 读写。**两者之间没有外键**，
靠 `agent_conversations.id = checkpoints.thread_id` 逻辑对齐 —— 因此删会话不会级联删 checkpoint，
需要两边一起清（见 `docs/agents.md` 第四节）。

```mermaid
erDiagram
    AGENT_CONVERSATIONS {
        text id PK
        text user_id FK
        text title
        datetime updated_at
    }
    AGENT_RUNS {
        text id PK
        text conversation_id FK
        text user_id FK
        text status
        json usage
        text error_code
    }
    AGENT_STEPS {
        text id PK
        text run_id FK
        int index
        text kind
        text tool_key
    }
    AGENT_PROPOSALS {
        text id PK
        text run_id FK
        text user_id FK
        text tool_key
        text status
        text idempotency_key
    }
    AGENT_SETTINGS {
        text id PK
        text user_id FK
        text agent_key
        boolean enabled
    }
    CHECKPOINTS {
        text thread_id PK
        text checkpoint_ns PK
        text checkpoint_id PK
        text parent_checkpoint_id
        json checkpoint
        json metadata
    }
    CHECKPOINT_BLOBS {
        text thread_id PK
        text checkpoint_ns PK
        text channel PK
        text version PK
        bytes blob
    }
    CHECKPOINT_WRITES {
        text thread_id PK
        text checkpoint_ns PK
        text checkpoint_id PK
        text task_id PK
        int idx PK
        text channel
        bytes blob
    }
    CHECKPOINT_MIGRATIONS {
        int v PK
    }

    AGENT_CONVERSATIONS ||--o{ AGENT_RUNS : "多轮"
    AGENT_RUNS ||--o{ AGENT_STEPS : "步骤"
    AGENT_RUNS o|--o{ AGENT_PROPOSALS : "提案"
    AGENT_CONVERSATIONS ||--o{ CHECKPOINTS : "thread_id（无外键）"
    CHECKPOINTS ||--o{ CHECKPOINT_BLOBS : "通道值"
    CHECKPOINTS ||--o{ CHECKPOINT_WRITES : "任务写入"
```

---

## 三、枚举类型

| 枚举 | 取值 | 使用位置 | 含义 |
|---|---|---|---|
| `Visibility` | `public` / `private` | `spaces.visibility`、`posts.visibility`、`images.visibility` | 资源是否允许匿名访问 |
| `PostStatus` | `draft` / `published` | `posts.status` | 草稿仅登录用户可见；已发布才可能对外 |
| `HomeView` | `site` / `space` / `journal` | `users.home_view` | 登录后首页默认打开：社区动态 / 我的默认空间 / 每日记录 |
| `LlmProvider` | `minimax` / `deepseek` / `qianwen` / `openai_compatible` | `llm_model_configs.provider`、`embedding_model_configs.provider` | 上游供应商，决定 reasoning / 兼容端点的参数写法 |
| `LlmReasoningEffort` | `auto` / `none` / `minimal` / `low` / `medium` / `high` / `xhigh` / `max` | `llm_model_configs.reasoning_effort` | 推理强度；`auto` 表示不下发该参数 |

智能体相关的状态（`agent_runs.status`、`agent_steps.kind`、`agent_proposals.status`）**故意不用数据库枚举**，
而是 text + 代码侧 zod 约束：状态机还会加值（如 `awaiting_confirm`），走枚举每次都要 `CREATE TYPE` 迁移。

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
| `agent_token_budget` | int | null | 用户自定义的单次 run token 预算；null = 跟随站点默认；**允许任意正整数，不再受站点上限抦截**（BYO Key、费用自担） |
| `agent_daily_token_limit` | int | null | 用户自定义的每日 token 额度，口径同上 |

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
| `view_count` | int | default 0 | 累计阅读量，与 `post_views` 行数同轨；owner 自己访问不 +1 |
| `created_at` / `updated_at` | datetime | | |
| `search_vector` | tsvector | null | Prisma 用 `Unsupported` 声明，只用于「让 Prisma 知道这列存在」，实际由迁移 SQL + `SearchIndexService` 维护 |

### 4.6.1 `post_views` — 文章阅读明细

一个 `(post_id, viewer_key, day)` 元组至多一行，给 `posts.view_count` 做日级去重。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | text | PK | cuid |
| `post_id` | text | FK → `posts.id`，CASCADE | 所属文章 |
| `viewer_key` | text | | 登录用户：`u:<user_id>`；匿名：`a:v:<sha256(浏览器访客标识 Cookie maple_vid) 前 32 位>`，标识缺失时退化 `a:<sha256(ip\|ua) 前 32 位>`——不落原始标识 / IP / UA |
| `day` | date | | Asia/Shanghai 自然日（与 `daily_entries.day` 同口径），跨零点重新计数 |
| `created_at` | datetime | default now | |

索引：`UK(post_id, viewer_key, day)` 作为去重保障；`IDX(post_id, day)` 支撑后续按天聚合。
写入时机：文章详情页客户端挂载后调用 `POST /api/spaces/:spaceSlug/posts/:postSlug/view` 显式上报（`PostsService.trackView`），命中唯一冲突当作当日已计过；失败不阻断阅读，只在服务端留一条 `Logger.warn`。详情 GET 不再写库：GET 必须无副作用，否则 Next.js Link 预取 / generateMetadata 等非真实阅读的请求会把所有文章的阅读量刷高。匿名访客用浏览器级 Cookie 标识（`maple_vid`，一年有效，随机 UUID）而不是 IP：详情走 Next 服务端反代时 API 看到的 ip/ua 是 Next 容器而非终端访客，无法区分匿名访客；同一浏览器当日只计一次，换设备 / 清 Cookie 会得到新标识并正常计数。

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
| `agents_enabled` | boolean | default `false`，智能体总开关 |
| `agent_max_steps` … `agent_daily_token_limit_cap` | int | null | 智能体站点级预算/闸门覆盖共 7 列（`agent_max_steps`、`agent_wall_clock_ms`、`agent_user_concurrency`、`agent_global_concurrency`、`agent_busy_retry_after_seconds`、`agent_token_budget_cap`、`agent_daily_token_limit_cap`）；null = 回落 `AGENT_*` 环境变量；两个 cap 列同时是用户自定义值的天花板 |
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
同一口径也用在 `llm_model_configs.is_default` 与 `embedding_model_configs.is_default` 上，
但这两张表的 partial unique index（`WHERE "is_default"`）把「每用户至多一条默认」兜到了库层。

### 4.15 `llm_model_configs` / `embedding_model_configs` — 模型配置

| 字段 | 说明 |
|---|---|
| `provider` | `LlmProvider`，决定 reasoning 参数与端点拼接方式 |
| `base_url` | 只存基地址；它是不可信输入，出站请求由 `safe-fetch` 拦住内网地址（防 SSRF） |
| `api_key_cipher` | AES-256-GCM 密文 `v1:<iv>:<tag>:<cipher>`，明文永不落库也不回显；无 Key 时为 null |
| `api_key_hint` | 只存末 4 位供界面提示；明文长度 < 8 时不存 |
| `model_id` / `display_name` / `context_window` | 聊天模型上下文窗口参与历史裁剪 |
| `dimensions` / `max_input_tokens` | 仅 embedding：如实记录上游实际返回的维度与单条输入上限 |
| `reasoning_effort` | 仅聊天模型；`auto` 代表不下发该参数 |

### 4.16 `agent_settings` — 智能体偏好

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | text | PK | cuid |
| `user_id` | text | FK → `users.id`，CASCADE；与 `agent_key` 组成 UK | 主体 |
| `agent_key` | text | | 代码侧注册表里的 key（本期只有 `assistant`） |
| `enabled` | boolean | default true | 用户自行停用某个智能体 |
| `model_config_id` | text | null，FK → `llm_model_configs.id`，SET NULL | 为空则回落用户的 `is_default` 配置 |
| `version_pin` | int | null | 版本灰度预留，本期恒为空 |

system prompt 与工具集**故意不落库**：可版本控制、可 review，也让代码与能力清单不会漂移。

### 4.17 `agent_conversations` / `agent_runs` — 会话与运行

| 表 | 关键字段 | 说明 |
|---|---|---|
| `agent_conversations` | `id`、`user_id`、`title`、`updated_at` | `id` 同时是 LangGraph 的 `thread_id`；标题取首条用户消息截断 |
| `agent_runs` | `conversation_id`、`user_id`、`status`、`input_preview`、`answer`、`usage`、`error_code`、`error_message`、`started_at`、`finished_at` | 一次 run = 一条用户消息到终态；`status` 取 `queued/running/awaiting_confirm/succeeded/failed/cancelled` |

回放给用户的正文一律取自 `agent_runs`（`input_preview` + `answer`），**不是** checkpoint blob：
后者是 SDK 的内部序列化格式，不该变成对外契约。`conversation_id` 可空且 SET NULL，
删会话不会删除审计意义上的 run 记录；取消的 run 写 `error_code = CANCELLED`，**不计为故障**。

### 4.18 `agent_steps` — 步骤轨迹

| 字段 | 类型 | 说明 |
|---|---|---|
| `run_id` | FK → `agent_runs.id`，CASCADE | 随 run 清理 |
| `index` | int | run 内单调递增，回放按它排序（索引 `(run_id, index)`） |
| `kind` | text | `model` / `tool` / `handoff` / `proposal` |
| `tool_key` | text | 仅工具步骤 |
| `args_preview` / `result_preview` | text | 截断 500 字；**绝不存** apiKey、baseUrl 凭据或文章正文 |
| `ok` / `latency_ms` / `tokens_in` / `tokens_out` | | 排错与用量聚合用 |

### 4.19 `agent_proposals` — 待确认的写操作

工具不直接落库，先写提案；用户点「确认」才执行。关键字段：

- `args`（jsonb）：工具入参原始 JSON；`approve` 时用工具**自己的 zod schema 重新解析**，不信任库里的历史形状；
- `(user_id, idempotency_key)` UNIQUE：同一 run 里重复提交命中唯一键，复用同一行而不是多建一条提案；
- `status`：`pending / approved / rejected / applied / failed / expired`，流转用 `updateMany` 做乐观锁，
  条件里带 `status = 'pending'`，同一动作被执行两次在库层就被挡住；
- `expires_at`：默认 24 小时（`AGENT_LIMITS.proposalTtlMs`），过期后先置 `expired` 再拒接确认；
- `run_id` 可空且 SET NULL：提案比产生它的 run 活得更久，run 清理不应误删待确认的写操作。

### 4.20 `checkpoint*` — LangGraph 私有表

`checkpoints` / `checkpoint_blobs` / `checkpoint_writes` / `checkpoint_migrations` 四张表由
`@langchain/langgraph-checkpoint-postgres` 读写，本系统代码从不直接访问。两个硬约束：

1. **表必须由 Prisma 迁移建**，代码里绝不允许调 `PostgresSaver.setup()` —— 否则 DDL 会跑到请求路径上
   （并发下互相抢），建表责任从迁移里被偷走；`checkpoint_migrations` 的 v=0..5 版本行也随迁移写好。
2. 这四张表仍必须在 `schema.prisma` 里声明（列名与类型与包内 `getMigrations()` 逐字一致），
   否则 `migrate dev` 会把它们判为 schema 漂移并生成 `DropTable`。

主键都是复合键（如 `checkpoints` 为 `thread_id + checkpoint_ns + checkpoint_id`），
没有外键指向业务表 —— 删用户不会自动清 checkpoint，需要按 `thread_id` 另行处理。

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
| `llm_model_configs.user_id` / `embedding_model_configs.user_id` | CASCADE | 删用户连带清理其模型配置与加密凭据 |
| `agent_settings.user_id` | CASCADE | 删用户连带清理偏好 |
| `agent_settings.model_config_id` | **SET NULL** | 删模型配置只解绑，该智能体随后回落用户的默认配置 |
| `agent_conversations.user_id` / `agent_runs.user_id` / `agent_proposals.user_id` | CASCADE | 会话与审计随用户清理（但 `checkpoint*` 不受外键约束，见 4.20） |
| `agent_runs.conversation_id` | **SET NULL** | run 是用量统计与审计的事实源，删会话不应把历史运行一并抹掉 |
| `agent_steps.run_id` | CASCADE | 步骤是 run 的纯从属数据 |
| `agent_proposals.run_id` | **SET NULL** | 提案比产生它的 run 活得更久（TTL 24h），run 清理不能误删待确认的写操作 |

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
| `llm_model_configs` / `embedding_model_configs` | `user_id` | btree | 列出我的模型配置 |
| `llm_model_configs` / `embedding_model_configs` | `user_id` WHERE `is_default` | UNIQUE（部分） | 每用户至多一条默认配置（同分享链接的做法） |
| `agent_settings` | `(user_id, agent_key)` | UNIQUE | 一个用户对一个智能体只有一行偏好 |
| `agent_conversations` | `(user_id, updated_at)` | btree | 会话列表按最近活跃排序（`user_id` 已在索引前缀里） |
| `agent_runs` | `(user_id, started_at)` | btree | 用量面板按日聚合（当日 token 上限就靠它算） |
| `agent_runs` | `conversation_id` | btree | 会话详情取 runs |
| `agent_steps` | `(run_id, index)` | btree | 回放按步骤顺序取轨迹 |
| `agent_proposals` | `(user_id, idempotency_key)` | UNIQUE | 重复提交复用同一行提案 |
| `agent_proposals` | `(user_id, status)` / `run_id` | btree | 待确认列表 / 按 run 取提案 |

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
| `20261209101500_user_must_change_password` | `users` 增加 `must_change_password`，默认 `false` |
| `20261210103000_llm_model_configs` | 新增 `LlmProvider` / `LlmReasoningEffort` 枚举与 `llm_model_configs` 表；`user_id` 索引 + 「每用户至多一条默认」部分唯一索引 |
| `20261212021708` | 只有一条 `DROP INDEX users_default_space_id_idx`（迁移名未带说明）；该索引已由下方迁移恢复 |
| `20261212073203_agents_skeleton` | `site_settings` 增加 `agents_enabled`（默认 `false`）；建 5 张 `agent_*` 表与 4 张 `checkpoint*` 表，并写入 `checkpoint_migrations` 的 v=0..5 |
| `20261212080301_agent_run_answer` | `agent_runs` 增加 `answer`（会话回放的正文源，不再去解 checkpoint JSON） |
| `20261212103000_embedding_model_configs` | 建 `embedding_model_configs` 表（含 `dimensions` / `max_input_tokens`）与两个索引 |
| `20261212113000_restore_users_default_space_id_idx` | `CREATE INDEX IF NOT EXISTS` 恢复 `users_default_space_id_idx` |
| `20261213090000_agent_budget_settings` | `users` 增加 `agent_token_budget` / `agent_daily_token_limit`；`site_settings` 增加 7 个 `agent_*` 覆盖列；全部可空 Int、无新增索引 |
| `20261213141036_add_sticky_notes` | 建 `sticky_notes` 表，`(user_id, pinned, updated_at)` 索引支撑用户级排序 |
| `20261215120000_agent_conversation_model_config` | `agent_conversations` 增加 `model_config_id`（会话级模型记忆，不建外键） |
| `20261215130000_post_view_counts` | `posts` 增加 `view_count`（默认 0）；建 `post_views` 明细表 + `(post_id, viewer_key, day)` UK + `(post_id, day)` 索引，CASCADE 到 `posts` |
| `20261224120000_skill_s3_storage` | 技能文件迁移对象存储：`agent_assets` / `asset_revisions` 增加 `main_object_key`，`agent_asset_files` 增加 `object_key`（均默认 `''`） |

### 技能文件的对象存储约定（`type = 'skill'`）

- **正文存私有 S3（RustFS）**：`SKILL.md` 与全部附属文件正文写入对象存储，key 形如 `skills/{assetId}/head-{uuid}/...`（当前生效文件）与 `skills/{assetId}/revisions/v{version}-{uuid}/...`（历史快照独立副本，与当前态绝不共享 key）。
- **DB 只存指针与摘要**：`agent_assets.main_object_key` 指向当前 `SKILL.md`（`agent_assets.content` 同步保留一份文本作列表摘要/搜索缓存，详情与 `sync` 以 S3 读取为准）；`agent_asset_files.object_key` 指向各附件（`content` 列恒写 `''`，不存附件正文）；`asset_revisions.main_object_key` + `files_snapshot`（`[{path, objectKey, isExecutable}]`）记录快照指针（`asset_revisions.content` 对技能新快照写 `''`）。
- **兼容与迁移**：指针列为空时回退读取 DB 旧正文列；API 启动后（`onApplicationBootstrap`）后台异步把存量技能和旧格式快照上传到 S3 并回填指针。
- **删除与裁剪**：更新/回滚/替换文件后删除旧 head 对象，裁剪超过 100 条的历史版本（`pruneOld`）时同步删除对应 S3 快照副本，删除技能时按 `skills/{assetId}/` 前缀清理全部对象；均放在 DB 事务提交成功后执行。S3 未就绪时技能文件读写返回 503 明确报错。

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
