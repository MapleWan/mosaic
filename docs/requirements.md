# Mosaic — 需求梳理

## 1. 产品定位

- **一句话**：一套自用的写作与发布系统，同一套代码同时承载「公开博客」和「私人写作空间」。
- **核心机制**：同一套前端、同一套数据，通过 **登录态 + 文章可见性** 决定展示什么。
- 匿名访客看到的是博客的公开部分；登录后，同一套页面上"解锁"出私密文章、草稿和编辑能力。
- 支持多个**空间**（Space），每个空间是一组独立的内容集合，有独立的文章、标签、系列。

### 用户角色

| 角色 | 说明 | 是否登录 |
|---|---|---|
| 站长（你） | 唯一账号，拥有全部空间的全部权限 | 是 |
| 匿名访客 | 只能看公开空间里的公开文章 | 否 |
| 分享访问者 | 持有分享链接 + 密码，只能看被分享的那篇文章 | 否（密码会话） |

## 2. 核心设计

### 2.1 可见性模型（文章级，整个项目的地基）

每篇文章带一个 `visibility` 字段和一个发布状态：

- `visibility`：`public`（公开）/ `private`（私密，仅站长可见）
- 状态：`draft`（草稿，仅站长可见）/ `published`

| 身份 | 能看什么 | 能做什么 |
|---|---|---|
| 匿名访客 | 公开空间中 `published` 且 `visibility = public` 的文章 | 浏览、搜索 |
| 站长（已登录） | **全部空间、全部文章、草稿** | 增删改查、切换可见性、创建分享、管理空间 / 标签 / 系列 / 图片、导入 |
| 分享访问者 | 被分享的那一篇文章（输入密码后） | 阅读 |

### 2.2 分享链接与密码访问

**已发布**文章都可生成分享链接（私密空间里的公开文章对外不可达，同样需要把内容交给特定的人）：

- 作者在文章分享管理页点"生成分享链接" → 得到 `/s/[token]`（随机、不可猜测）→ 可设置访问密码（**可选**，私密内容建议必设）和有效期（可选，默认 7 天）
- 访客打开链接 → 若该链接设置了密码则先输入密码 → 通过后在该会话内可阅读这篇文章；未设密码则直接可读
- 每篇文章同时只保留一个有效分享链接；可随时撤销，撤销后立即失效
- 分享链接**不出现在任何列表、标签、归档、搜索、sitemap 中**，只能通过链接直达
- 密码校验在服务端做；密码错误次数限流

### 2.3 空间（Space）

- 空间是文章的顶层容器，例如「技术」「生活」「读书」各一个空间
- 每个空间有：名称、slug、描述、可见性（`public` / `private`）
- **私有空间**整体只有站长可见，里面所有文章对匿名访客一律 404（但分享链接仍可用）
- 标签、系列、图片归属于空间；搜索默认跨空间（匿名只搜到公开内容）
- 路径：`/[space-slug]/...`；根路径 `/` 默认进入排序最靠前的可访问空间，不再展示空间总览
- 不使用独立域名 / 子域名，所有空间共用一个域名，靠路径区分

### 2.4 不可妥协的原则

1. **权限过滤在服务端做，不能靠前端隐藏。**
   匿名请求的 API 绝不下发私密内容——列表、详情、标签、系列、搜索、sitemap 全部要过滤。前端"隐藏"只是体验层，不是安全层。
2. **登录后不切换到另一套页面，而是在同一页面上"解锁"。**
   匿名看到的博客 = 全部文章的"公开子集"，不是两套数据、两个站点。
3. **私密文章匿名访问返回 404 而不是 403。**
   避免暴露"这里有一篇你看不了的文章"。
4. **分享链接是独立的访问通道，不改变文章本身的可见性。**

## 3. 功能模块（全部为第一阶段）

| 模块 | 说明 |
|---|---|
| **空间管理** | 创建 / 编辑 / 排序空间；设置空间可见性；仅登录可见 |
| **文章** | Markdown 编辑器（实时预览、自动保存、粘贴 / 拖拽上传图片）；标题、摘要、封面图；保存草稿 / 发布；发布时选择公开或私密；归属一个空间、可选归属一个系列并设置序号 |
| **标签** | 文章可打多个标签，标签归属空间；标签页列出该标签下的文章（匿名只看公开） |
| **系列 / 专栏** | 归属空间；在「设置 · 系列管理」里新建 / 改名 / 改 slug / 删除（删除只把文章的 seriesId 置空，不删文章）；可在该页行内「批量加入文章」一次把多篇归入系列（单批 ≤ 50 篇，可指定起始序号）；系列页按序号列出文章；文章编辑器里可选择系列并调整顺序 |
| **搜索** | 全文搜索（标题 + 正文 + 标签），支持中文分词；跨空间；匿名只返回公开文章；结果高亮 |
| **图片管理** | 粘贴 / 拖拽 / 批量上传；生成缩略图；图片库页面（按空间筛选、复制 Markdown 链接、删除）；存储在自建 **RustFS**（S3 兼容） |
| **导入 Markdown** | 批量上传 `.md` 文件；解析 frontmatter（title / date / tags / series）；导入前预览、选择目标空间；可重复执行，按 title + date 去重 |
| **个人主页（About）** | 头像、简介、社交链接；登录后可直接编辑 |
| **登录** | 单账号，密码登录，无注册入口 |

### 明确不做

- 多用户注册、用户管理
- 独立的 admin 后台（登录后直接在原页面编辑）
- 社交类功能（好友、动态流、留言板、评论等）

## 4. 页面与路由草图（前台一份代码）

```
/                                   默认进入排序最靠前的可访问空间；无空间时显示空状态
/[space]                            空间首页：最新文章 + 标签云 + 系列列表
/[space]/posts/[slug]               文章详情；登录后显示编辑 / 删除 / 可见性 / 分享按钮；匿名访问私密 → 404
/[space]/tags/[tag]                 标签页
/[space]/series/[slug]              系列页
/search?q=                          搜索结果（跨空间，匿名只含公开）
/s/[token]                          分享链接入口；有密码则先显示密码输入页
/about                              个人主页
/login                              登录（唯一入口）

# 以下仅登录可见
/[space]/posts/new                  新建文章
/[space]/posts/[slug]/edit          编辑文章
/[space]/posts/[slug]/share         管理分享链接（生成 / 设密码 / 撤销）
/images                             图片库
/settings/spaces                    空间管理
/settings/series                    系列管理（新建 / 改名 / 改 slug / 删除 / 批量加入文章）
/settings/import                    导入 Markdown
/settings                           站点设置、改密码
```

### 登录态下的"解锁"效果

- 顶部导航多出：写文章、图片库、设置
- 文章旁多出：编辑 / 删除 / **一键切换公开 ↔ 私密** / 生成分享链接
- 列表中的私密文章带 🔒 标记、草稿带"草稿"标记（只对站长显示）
- 空间切换器显示所有空间（含私有）；匿名只显示公开空间

## 5. 数据模型草图（PostgreSQL）

```
users          id, username, password_hash, created_at
spaces         id, slug, name, description, visibility(public/private), sort_order, created_at
posts          id, space_id → spaces, slug, title, summary, content_md, cover_image_id → images,
               visibility(public/private), status(draft/published), series_id → series?, series_order?,
               published_at?, created_at, updated_at, search_vector(tsvector)
tags           id, space_id → spaces, name, slug           -- 唯一键 (space_id, slug)
post_tags      post_id → posts, tag_id → tags
series         id, space_id → spaces, slug, name, description
images         id, space_id → spaces?, object_key, mime, width, height, size_bytes, created_at
share_links    id, post_id → posts, token, password_hash?, expires_at?, revoked_at?, created_at
```

- 唯一键：`posts (space_id, slug)`；`share_links.token` 唯一
- 索引：`posts.search_vector` GIN；`posts (space_id, status, visibility, published_at)`
- 预留：`posts.embedding vector(n)` + pgvector 索引，后续做语义搜索

## 6. 非功能需求

| 类别 | 要求 |
|---|---|
| **安全** | 密码哈希（argon2 / bcrypt）；登录限流防爆破；HttpOnly Cookie Session；CSRF 防护；分享密码校验限流；私密内容绝不下发到匿名端 |
| **SEO** | 公开文章 SSR；sitemap 只包含公开空间中的公开文章；分享页 `noindex` |
| **阅读体验** | 代码高亮、目录、响应式排版；薄荷绿 / 牛皮纸 / 暮光紫 / 青瓷蓝 / 樱花粉 / 水墨黑六套配色，均支持亮色、暗色与跟随系统 |
| **写作体验** | Markdown 编辑 + 预览；自动保存；手机上也能改错字 |
| **搜索** | 中文分词；响应 < 300ms；结果高亮 |
| **图片** | 上传后生成缩略图；通过 RustFS 直出或经 API 签名 URL 访问；单文件大小限制 |
| **备份** | PostgreSQL 定期 dump + RustFS 数据目录定期备份 |
| **部署** | Docker Compose：web、api、postgres（自定义镜像，内置 zhparser + pgvector）、rustfs；镜像由仓库内 Dockerfile 构建 |

## 7. 技术架构

### 技术栈

| 层 | 选型 | 说明 |
|---|---|---|
| 语言 | TypeScript 全栈 | 前后端共享类型 |
| 前端 | **Next.js（App Router）+ React** | SSR 满足 SEO；同一套页面按登录态"解锁" |
| 后端 | **NestJS** | REST API；Guard 统一做鉴权 + 可见性过滤 |
| 数据库 | **PostgreSQL** | 后续接入 pgvector 做向量检索 |
| ORM | **Prisma** | 与 PostgreSQL 配合成熟，migration 工具链完整 |
| 对象存储 | **RustFS**（自建，S3 兼容） | 用 `@aws-sdk/client-s3` 接入 |
| 图片处理 | sharp | 缩略图、尺寸提取 |
| Markdown 编辑器 | **Milkdown**（`@milkdown/react`） | 所见即所得，ProseMirror + remark，Markdown AST 即文档模型，存库 / 导入 / 导出均为 .md 原文；编辑页整页 `"use client"`，`next/dynamic` 加载；图片上传需自写 paste / drop 插件（对比见 `docs/editor-comparison.html`） |
| Markdown 渲染 | react-markdown + shiki（或 rehype-highlight） | 阅读页与编辑器预览共用同一套渲染器 |
| 搜索 | PostgreSQL 全文检索（tsvector + GIN），中文分词用 **zhparser** 扩展 | 自建 PG 镜像内置 zhparser；Prisma 不直接支持 tsquery，搜索走 `$queryRaw`；后续可叠加 pgvector 语义搜索 |
| 认证 | 自建 Session（Cookie）或 Auth.js Credentials | 单账号，不做注册 |
| 仓库 | pnpm workspace monorepo | 保持"一份代码" |

### 目录结构建议

```
maple/
├── apps/
│   ├── web/          Next.js 前端
│   └── api/          NestJS 后端
├── packages/
│   └── shared/       前后端共享的类型、校验 schema（zod）、常量
├── docs/
└── docker-compose.yml  web / api / postgres / rustfs
```

### 后端模块划分（NestJS）

`Auth` · `Spaces` · `Posts` · `Tags` · `Series` · `Images` · `Search` · `Share` · `Import` · `Settings`

每个模块的查询统一经过一个 **可见性过滤中间件 / 服务方法**（如 `PostAccessService.scope(query, user)`），避免某个接口漏过滤。

## 8. 待确认问题

无。需求已全部确认，可进入实施计划。
