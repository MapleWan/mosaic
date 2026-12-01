# Maple 个人博客 — 全栈实施计划

## 1. 交付目标

按 `docs/requirements.md` 全量实现，交付一个本地可跑、可容器化部署的个人博客：

- 同一套页面按登录态「解锁」：匿名看公开文章，站长看全部空间与草稿，分享链接持有者只看单篇。
- 服务端强制可见性过滤，私密内容对匿名一律 404，列表、标签、系列、搜索、sitemap 全部过滤。
- 前端采用 shadcn/ui，支持「薄荷绿」「牛皮纸」两套主题 × 亮/暗/跟随系统，带玻璃拟态质感。
- Docker Compose 四服务：web、api、postgres（自建镜像内置 zhparser + pgvector）、rustfs。

## 2. 锁版本清单（已实测，勿用 latest）

| 区域 | 包 | 版本 | 关键原因 |
|---|---|---|---|
| 全栈 | typescript | 6.0.3 | TS 7 会破坏 Nest 生态；Nest CLI 内部依赖 ~6.0.2 |
| 全栈 | @types/node | 22.20.7 | 对齐 Node 22，latest 26 会引入不存在的 API |
| Web | next | 16.4.6 | App Router、Turbopack 默认、cookies/params 全异步 |
| Web | react / react-dom | 19.3.1 | Next 16 peer 兼容 |
| Web | tailwindcss / @tailwindcss/postcss | 4.3.5 | CSS-first，无 tailwind.config |
| Web | @tailwindcss/typography | 0.5.20 | 正文排版 |
| Web | tw-animate-css | 1.4.0 | 取代 tailwindcss-animate |
| Web | shadcn | 4.23.1 | CLI 与 style registry |
| Web | radix-ui | 1.8.1 | 新版单包，不再逐包安装 @radix-ui/react-* |
| Web | lucide-react / class-variance-authority / clsx / tailwind-merge | 1.84.0 / 0.7.1 / 2.1.1 / 3.7.1 | UI 基座 |
| Web | sonner / cmdk | 2.0.8 / 1.1.1 | 通知与命令面板 |
| Web | @milkdown/kit / @milkdown/react / @milkdown/plugin-upload | 7.23.1 | 三者必须同版；不用 crepe（会引入 Vue 运行时） |
| Web | react-markdown / remark-gfm | 10.1.0 / 4.0.1 | 阅读页渲染 |
| Web | rehype-pretty-code / shiki | 0.14.6 / 4.6.0 | 代码高亮，支持双主题 |
| Web | rehype-slug / github-slugger | 6.0.0 / 2.0.0 | 中文标题锚点与 TOC 一致 |
| Web | date-fns | 4.4.0 | 日期格式化 |
| API | @nestjs/common / core / platform-express / testing | 12.6.3 | Nest 12 全系 ESM |
| API | @nestjs/cli / schematics | 12.0.15 / 12.0.13 | 构建 |
| API | @nestjs/config / @nestjs/throttler | 12.1.1 / 6.8.0 | 配置与限流 |
| API | prisma / @prisma/client / @prisma/adapter-pg | 7.10.1 | latest 是 8 RC，必须三包同版 |
| API | pg | 8.23.1 | Prisma 7 强制 driver adapter |
| API | zod | 4.6.7 | 共享校验；不装 nestjs-zod（peer 不支持 Nest 12） |
| API | @node-rs/argon2 | 2.2.2 | 无 node-gyp，arm64 预编译 |
| API | @aws-sdk/client-s3 | 3.1181.0 | 需设 checksum WHEN_REQUIRED |
| API | sharp | 0.35.6 | 缩略图，arm64 预编译 |
| API | tsx | 4.23.15 | 仅 seed/脚本，不用于运行 Nest（esbuild 不支持 emitDecoratorMetadata） |
| 测试 | vitest / supertest | 5.1.2 / 7.3.2 | Jest 在 Node 22 无法加载 Nest 12 ESM |

不引入：next-themes（attribute 仅支持单值，撑不起双维度主题）、@nestjs/swagger、class-validator、passport、@tanstack/react-query、gray-matter 之外的 frontmatter 库。

## 3. 仓库结构

```
maple/
├─ apps/web/                       Next.js 16 App Router
│  ├─ app/                         (public) 路由组 + settings/images 等
│  ├─ components/                  站点壳、文章卡片、编辑器、主题控件、shadcn ui
│  ├─ lib/                         api client、toc、format、theme
│  └─ next.config.ts               rewrites /api/* → API_INTERNAL_URL
├─ apps/api/                       NestJS 12，type: module
│  ├─ src/common/                  prisma、auth、visibility、pipes、filters
│  ├─ src/modules/                 auth spaces posts tags series images search share import settings about
│  ├─ prisma/schema.prisma
│  ├─ prisma/migrations/
│  └─ prisma/seed.ts
├─ packages/shared/                zod schema + 共享类型 + 常量，唯一契约来源
├─ docker/postgres/Dockerfile
├─ docker/postgres/init/00-extensions.sql
├─ docker-compose.yml
├─ scripts/verify-api.sh
├─ pnpm-workspace.yaml
├─ package.json                    packageManager: pnpm@12.10.1
└─ .env.example
```

约定：`apps/web` 不直连数据库，只走 HTTP；所有请求/响应类型定义在 `packages/shared`，前后端同时导入，禁止各自假设字段。

## 4. 数据模型（Prisma 7）

`generator client { provider = "prisma-client"; output = "../generated/prisma" }`，`datasource` 只写 provider，URL 放 `prisma.config.ts`；运行期 `new PrismaClient({ adapter: new PrismaPg({ connectionString }) })`。

| 表 | 字段要点 |
|---|---|
| users | id, username 唯一, password_hash, created_at |
| sessions | id, user_id, token_hash 唯一, expires_at, created_at, last_seen_at, user_agent?, ip? |
| spaces | id, slug 唯一, name, description, visibility, sort_order, created_at |
| posts | id, space_id, slug, title, summary, content_md, cover_image_id?, visibility, status, series_id?, series_order?, published_at?, created_at, updated_at；唯一 (space_id, slug) |
| tags | id, space_id, name, slug；唯一 (space_id, slug) |
| post_tags | 复合主键 (post_id, tag_id) |
| series | id, space_id, slug, name, description；唯一 (space_id, slug) |
| images | id, space_id?, object_key, thumb_key?, mime, width, height, size_bytes, original_name, created_at |
| share_links | id, post_id, token 唯一, password_hash?, expires_at?, revoked_at?, created_at |
| site_settings | 单行 id='site', site_title, site_description, about_md, avatar_image_id?, social_links jsonb, updated_at |

迁移中的手写 SQL：

- `posts.search_vector tsvector`（不用 GENERATED，因为要并入标签名，由应用层维护）+ GIN 索引。
- `CREATE EXTENSION IF NOT EXISTS pg_trgm` + 标题 trigram GIN 索引，作为分词切错时的兜底。
- `share_links` 部分唯一索引：`(post_id) WHERE revoked_at IS NULL`，保证每篇只有一个有效分享。
- 预留不建的 `posts.embedding vector(1024)` 只在文档说明，本期不写列。

`search_vector` 用统一方法 `SearchIndexService.refresh(postId)` 维护：标题 A、摘要 B、标签 B、正文 C（正文截断 200000 字符规避 tsvector 1MB 上限），在文章创建/更新/发布、标签挂载/解绑、导入完成后调用。

## 5. 安全与可见性（项目地基）

### 5.1 唯一过滤入口

`apps/api/src/common/visibility/post-access.service.ts`：

- `publicWhere()` 返回 `{ status: published, visibility: public, space: { visibility: public } }`。
- `whereFor(viewer)` 匿名返回 `publicWhere()`，站长返回 `{}`。
- `assertReadable(post, viewer)`：不可读一律抛 `NotFoundException`，绝不 403，避免暴露存在性。
- 所有查询必须经由该方法拼 where：文章列表、详情、标签页、系列页、搜索原始 SQL、sitemap、首页聚合、RSS 若有。
- `SpaceAccessService` 同理控制空间列表与空间详情；匿名只返回 public 空间。

### 5.2 认证与防护

- 单账号，从环境变量引导：`ADMIN_USERNAME`、`ADMIN_PASSWORD`（seed 时 argon2id 哈希），无注册路由。
- Session 表 + 32 字节随机 token，Cookie 存明文、库内存 SHA-256；`HttpOnly`、`SameSite=Lax`、`Path=/`、生产 `Secure`、30 天滑动续期。
- CSRF：双提交 Cookie `maple_csrf`（非 HttpOnly）+ 变更请求校验 `X-CSRF-Token`，同时校验 `Origin` 与站点一致。
- 限流：`@nestjs/throttler` 全局 100/min；登录 5/min/IP；分享密码校验 10/min/（IP+token）。
- 分享会话：HMAC 签名 Cookie `maple_share`（node:crypto，含 shareId 与过期时间），不引入 JWT 库；只对匹配的分享链接生效。
- 密码比较用常量时间实现；分享密码同样。
- 上传：MIME 白名单 jpeg/png/webp/gif/avif，单文件 10MB、单次 20 个；sharp 读取真实元数据校验，object key 全由服务端生成，杜绝路径穿越。
- 图片一律私有 bucket，浏览器通过 `GET /api/images/:id` 代理读取并由服务端判定空间可见性；公开图 `Cache-Control: public, max-age=31536000, immutable`，私密图 `private, no-store`。不使用公开 bucket，也不把 RustFS 直接暴露给浏览器。

## 6. API 契约

统一前缀 `/api`。错误体 `{ statusCode, code, message, details? }`，code 取值 `VALIDATION_ERROR | UNAUTHORIZED | FORBIDDEN | NOT_FOUND | CONFLICT | RATE_LIMITED | SHARE_LOCKED | SHARE_EXPIRED`。分页 `?page=1&pageSize=12`，返回 `{ items, page, pageSize, total, totalPages }`。

| 模块 | 端点 |
|---|---|
| Auth | `POST /auth/login`、`POST /auth/logout`、`GET /auth/me`、`PATCH /auth/password` |
| Spaces | `GET /spaces`、`POST /spaces`、`PATCH /spaces/:id`、`DELETE /spaces/:id`、`PUT /spaces/order`、`GET /spaces/:slug` |
| Posts | `GET /spaces/:slug/posts`、`GET /spaces/:slug/posts/:postSlug`、`POST /spaces/:slug/posts`、`PATCH /posts/:id`、`DELETE /posts/:id`、`PATCH /posts/:id/visibility`、`POST /posts/:id/autosave` |
| Tags | `GET /spaces/:slug/tags`、`GET /spaces/:slug/tags/:tagSlug/posts` |
| Series | `GET /spaces/:slug/series`、`GET /spaces/:slug/series/:seriesSlug`、`POST /series`、`PATCH /series/:id`、`DELETE /series/:id` |
| Search | `GET /search?q=&spaceSlug=` |
| Images | `GET /images?spaceId=&page=`、`POST /images`（multipart）、`DELETE /images/:id`、`GET /images/:id?variant=thumb|raw` |
| Share | `POST /posts/:id/share`、`GET /posts/:id/share`、`DELETE /posts/:id/share`、`GET /share/:token`（元信息）、`POST /share/:token/unlock`、`GET /share/:token/post` |
| Import | `POST /import/preview`（multipart）、`POST /import/commit`（JSON） |
| Site | `GET /settings`、`PATCH /settings`、`GET /about`、`PATCH /about`、`GET /sitemap` |

关键字段约定：

- Viewer：`{ authenticated, user?, canEdit }`。
- 文章列表项含 `visibility`、`status`、`tags`、`series`、`coverImage`；匿名响应中绝不出现 draft 或 private 记录。
- 分享创建 body：`{ password?: string, expiresInDays?: number }`；响应 `{ token, url, hasPassword, expiresAt }`，token 只对站长可见。
- 导入预览项：`{ tempId, fileName, title, date, summary, tags, series, slug, contentMd, conflict: 'none'|'duplicate', reason? }`。
- 搜索响应：`{ items: [{ id, title, spaceSlug, spaceName, url, highlight, publishedAt }], total, tookMs }`。

## 7. Web 路由与页面

| 路由 | 内容 |
|---|---|
| `/` | 空间总览：公开空间卡片 + 各空间最新文章；登录后含私有空间 |
| `/[space]` | 空间首页：Hero、最新文章、标签云、系列列表 |
| `/[space]/posts/[slug]` | 文章详情：prose、代码高亮、TOC、阅读时长；登录后出现编辑/删除/可见性切换/分享入口；匿名访问私密 → 404 |
| `/[space]/tags/[tag]` | 标签文章列表 |
| `/[space]/series/[slug]` | 系列文章按序号排列 |
| `/search` | 搜索结果，`mark` 高亮，显示耗时 |
| `/s/[token]` | 分享入口：密码门 / 已解锁正文；metadata `noindex, nofollow` |
| `/about` | 个人主页；登录后可原地编辑（弹层表单） |
| `/login` | 单账号登录 |
| `/[space]/posts/new` | 新建文章 |
| `/[space]/posts/[slug]/edit` | 编辑文章 |
| `/[space]/posts/[slug]/share` | 分享管理：生成/轮换/设密码/有效期/撤销/复制链接 |
| `/images` | 图片库：按空间筛选、批量上传、复制 Markdown、删除 |
| `/settings/spaces` | 空间管理：增删改、排序、可见性 |
| `/settings/import` | 导入向导：上传 → 预览去重 → 选择空间 → 提交结果 |
| `/settings` | 站点设置：站名、描述、头像、社交链接、改密码 |
| `app/sitemap.ts`、`app/robots.ts` | sitemap 只含公开文章；robots 禁止 `/s/`、`/settings`、`/images` |
| `not-found.tsx`、`loading.tsx`、`error.tsx` | 404 与骨架屏 |

实现约定：

- 所有页面动态 SSR（需读登录态做解锁渲染），用 `cookies()` 转发给 API；API 地址走 `API_INTERNAL_URL`，浏览器走同源 `/api/*` rewrite，避免 CORS 与跨站 Cookie 问题。
- 服务端 `lib/api/server.ts` 统一 fetch：转发 cookie、透传状态码、404 转 `notFound()`；客户端 `lib/api/client.ts` 自动带 `X-CSRF-Token`，401 时跳登录。
- Next 16 注意：`params`/`searchParams`/`cookies()` 全部 `await`；不使用 `next lint`；`images.domains` 不要用。
- 文章正文 Markdown 里的图片统一写 `/api/images/{id}`，保证换域无需改数据。
- 编辑器页面结构：RSC 外壳 → `"use client"` 宿主 → `next/dynamic(..., { ssr:false })` 加载 Milkdown，禁止在 RSC 直接 dynamic。
- TOC：`lib/toc.ts` 用跳过代码围栏的逐行扫描提取 `#` 标题，配合 github-slugger 生成与 rehype-slug 一致的 id；阅读时长按中文 400 字/分钟估算。

## 8. 设计系统：双主题 × 亮暗 × 玻璃

### 8.1 主题落地方式

`<html>` 同时承载 `data-theme="mint|kraft"` 与 `class="dark"`。四个同构 CSS 块，按特异性递增书写，避免亮色规则压过暗色：

```
html                              /* 兜底 mint light */
html[data-theme="mint"]           /* mint light */
html[data-theme="mint"].dark      /* mint dark  */
html[data-theme="kraft"]          /* kraft light */
html[data-theme="kraft"].dark     /* kraft dark  */
```

每个块必须定义全量 token（漏一个就会掉回 mint light 值）。`@theme inline` 必须加 `inline`，否则 `[data-theme]` 覆盖失效、`bg-background/80` 透明度也会坏。暗色 variant 用 `@custom-variant dark (&:where(.dark, .dark *));`，写在 `@import "tailwindcss";` 之后。

### 8.2 配色 token（OKLCH）

| token | mint light | mint dark | kraft light | kraft dark |
|---|---|---|---|---|
| background | 0.985 0.008 165 | 0.185 0.014 165 | 0.945 0.022 85 | 0.195 0.016 65 |
| foreground | 0.24 0.02 165 | 0.95 0.01 165 | 0.29 0.028 65 | 0.92 0.018 82 |
| card | 0.995 0.004 165 | 0.225 0.016 165 | 0.975 0.014 85 | 0.24 0.018 65 |
| primary | 0.55 0.10 166 | 0.78 0.11 166 | 0.42 0.045 62 | 0.78 0.075 78 |
| primary-foreground | 0.99 0.005 165 | 0.2 0.02 165 | 0.98 0.01 85 | 0.2 0.02 65 |
| muted / border | 0.96 0.01 165 / 0.89 0.012 165 | 0.26 0.015 165 / 白 12% | 0.915 0.022 82 / 0.85 0.025 80 | 0.27 0.018 68 / 白 12% |
| accent | 0.93 0.035 168 | 0.3 0.03 168 | 0.86 0.05 78 | 0.33 0.03 70 |
| ring | 0.62 0.09 166 | 0.72 0.1 166 | 0.55 0.05 68 | 0.7 0.07 78 |
| radius | 0.75rem | 0.75rem | 0.375rem | 0.375rem |

视觉语言差异：

- 薄荷绿：冷白、圆角偏大、无衬线、细腻薄荷辉光、卡片轻悬停上浮。
- 牛皮纸：暖米色、圆角偏小、标题衬线、纸张噪点纹理（内联 SVG feTurbulence，透明度约 3%，`position: fixed` 不随滚动重绘）、细边框与胶片感阴影。
- 字体不引入 next/font/google，避免构建期外网依赖：拉丁用 `ui-sans-serif` / `ui-serif`，中文用 `PingFang SC / Songti SC / Microsoft YaHei / SimSun / Noto Sans SC / Noto Serif SC` 系统栈；kraft 的 `--font-body` 切衬线栈。

### 8.3 主题切换（无闪烁）

自研 Provider，不用 next-themes：

- `cookies()` 在 root layout 读取会令全站动态化，因此保持 root layout 静态：`<html data-theme="mint" suppressHydrationWarning>`，`<head>` 内联同步脚本在首帧前读 `maple_palette` 与 `maple_mode` Cookie，写入 `dataset.theme`、`classList.toggle('dark')`、`style.colorScheme`。
- `mode=system` 时监听 `matchMedia` 变化，并清理监听。
- 客户端状态用 `useSyncExternalStore`，`getServerSnapshot` 返回 `mint + false`。
- 切换时写 Cookie（一年、SameSite=Lax），立即改 DOM，并对 `body` 加一帧 `transition: none` 防止整页过渡。
- 头部放 `ThemeControls`：两枚色板按钮切换 mint/kraft，一个三态按钮切换 light/dark/system，带 aria-label 与键盘可达。

### 8.4 玻璃质感

- 顶级玻璃：sticky 顶栏 `bg-background/70 backdrop-blur-xl` + 底部 1px 描边；TOC 侧栏、搜索弹层、分享卡片、编辑器浮动工具条同款。
- 卡片默认给不透明 `bg-card`，再用 `supports-[backdrop-filter:blur(1px)]:bg-card/60` 升级，保证不支持时文字仍可读。
- 暗色加 `border-white/10` 与顶部内高光 `shadow-[inset_0_1px_0_0_rgb(255_255_255/0.08)]`；亮色高光透明度 0.6。
- 全局 `.glass-panel` 写 `@media (prefers-reduced-transparency: reduce)` 回退为实心背景；`backdrop-filter` 只用于导航、卡片、弹层，避免大面积嵌套掉帧。
- 动效统一 150-250ms，`prefers-reduced-motion` 下关闭位移与缩放。

### 8.5 shadcn 装配

- `pnpm dlx shadcn@4.23.1 init` 在 `apps/web` 执行，style 采用 CLI 默认（registry 为 radix-nova 系），baseColor `stone`，cssVariables true，rsc true，iconLibrary lucide，别名 `@/components`、`@/components/ui`、`@/lib`、`@/hooks`、`@/lib/utils`。
- 需要的组件：button card input textarea label dialog alert-dialog sheet dropdown-menu select badge tabs sonner tooltip command separator skeleton switch scroll-area popover。
- `sonner` 生成文件默认 import next-themes，必须改造成自研 `useTheme`，否则编译失败。
- shadcn 初始化后以其真实产物（globals.css、@custom-variant 写法）为准，再覆盖为本计划的四套 token。

## 9. 编辑器与图片管线

- 编辑器：`@milkdown/react` 的 `MilkdownProvider` + `Milkdown`，插件用 `@milkdown/kit` 的 commonmark、gfm、history、listener、cursor、clipboard 与 `@milkdown/plugin-upload`；不使用 Crepe。
- 粘贴/拖拽上传直接用官方 `uploadConfig.uploader` 注入，不需要自写 ProseMirror 插件：上传 FormData 到 `/api/images`，用返回的 `{ id, width, height }` 插入 image 节点，src 为 `/api/images/{id}`。
- 元信息面板：标题、slug（可自动由 pinyin-pro 生成，可手改）、摘要、封面（从图片库选择）、空间、系列与序号、标签多选（可新建）、可见性、状态。
- 自动保存：内容或元信息变更后 1.5s 防抖调用 autosave；显示「保存中 / 已保存 HH:mm / 保存失败」；`beforeunload` 拦截未保存离开；带 `updatedAt` 做乐观并发，冲突返回 409 由前端提示重新载入。
- 发布流：草稿 → 选公开/私密 → 发布；取消发布回到草稿。私有文章才显示「生成分享链接」。
- 图片管线：sharp 提取宽高、统一生成 800px 宽 webp 缩略图；原图与缩略图分别存 `object_key`、`thumb_key`；bucket 在 API 启动时 HeadBucket 不存在则 CreateBucket（私有）；上传后返回图片实体，前端不接触对象存储地址。

## 10. 搜索与导入

搜索：

- 查询走 `$queryRaw`：`websearch_to_tsquery('public.chinese', $1)` + `ts_rank_cd` + 标题 ILIKE 兜底，where 内联可见性条件（published + public + 空间 public）。
- 高亮用 `ts_headline`，以哨兵字符包裹命中词，先做 HTML 转义再把哨兵替换为 `mark`，避免注入；返回 `highlight` 字段由前端以安全 HTML 渲染。
- 结果按「标题命中优先、rank 次之、发布时间再次」排序，limit 20，目标 P95 小于 300ms。

导入：

- 预览：接收多份 `.md`（最多 50 份、单份 5MB），gray-matter 解析 title/date/tags/series/summary，生成 slug，计算与目标空间的重复（title + date 同日判定）并标记 duplicate。
- 提交：前端回传选中项 JSON；服务端在事务内创建缺失标签与系列、写入文章（默认 draft + private，需明确选择后才发布）、批量刷新 search_vector、返回 `{ created, skipped, failed }`。
- 可重复执行，重复项跳过而不报错。

## 11. 基础设施与部署

- `docker/postgres/Dockerfile`：多阶段，`pgvector/pgvector:pg16` 为基底，编译 SCWS 1.2.3（xunsearch 源，失败回退 GitHub 1.2.3 tag + autotools）与 zhparser 固定 commit `21ee29212e9f3b3c34bafb096e184f26c84111b5`（不用 V2.3，存在 64 位指针截断 bug）；运行阶段只拷贝 `.so`、control、升级脚本与 dict.utf8.xdb、rules.utf8.ini，并断言 vector.control 与 zhparser.control 同时存在。
- `docker/postgres/init/00-extensions.sql`：幂等创建 vector、zhparser、pg_trgm，创建 `public.chinese` 文本检索配置并补齐 n,v,a,i,e,l,m,t,s,f,b,z,j,h,k,g,o,p,q,r,u,y,x 映射；同一份文件挂给 `docker-entrypoint-initdb.d` 与一次性 `db-init` 服务，保证已有数据卷也能就位。
- `docker-compose.yml`：postgres（自定义镜像、healthcheck、5432）、db-init（跑完退出）、rustfs（1.0.7，9000/9001，RUSTFS_ACCESS_KEY/SECRET_KEY 强制来自 .env，healthcheck 用 `/health`）、api（依赖 postgres healthy + db-init completed + rustfs healthy）、web（standalone，依赖 api）；统一 `platform: linux/arm64`；卷 pgdata、rustfs-data、rustfs-logs。
- API 的 S3 客户端：`forcePathStyle: true`、`region us-east-1`、`requestChecksumCalculation` 与 `responseChecksumValidation` 均为 `WHEN_REQUIRED`，规避 RustFS 校验和兼容问题。
- `apps/api/Dockerfile` 用 `node:22-bookworm-slim`，`apps/web/Dockerfile` 用 Next standalone 并配置 `outputFileTracingRoot` 指向 monorepo 根。
- `.env.example` 列全：POSTGRES_*、DATABASE_URL、ADMIN_USERNAME、ADMIN_PASSWORD、SESSION_SECRET、SHARE_SECRET、S3_*、API_INTERNAL_URL、NEXT_PUBLIC_SITE_URL。
- 根脚本：`dev`、`dev:web`、`dev:api`、`build`、`typecheck`、`db:migrate`、`db:seed`、`infra:up`、`infra:down`、`verify:api`。
- README 写清启动顺序：`pnpm install` → `pnpm infra:up` → `pnpm db:migrate` → `pnpm db:seed` → `pnpm dev`。

## 12. 实施顺序与依赖

| 阶段 | 内容 | 依赖 | 完成标准 |
|---|---|---|---|
| P0 | git init -b main、.gitignore、根 workspace、TS 基座、shared 包、.env.example | 无 | `pnpm install` 成功，shared 可构建 |
| P1 | PG 镜像、初始化 SQL、compose、RustFS 拉取 | P0 | zhparser 分词 SQL 返回正确 lexeme，RustFS 健康 |
| P2 | Prisma schema、迁移、seed、Nest 基座、可见性服务、Auth、Settings | P0 P1 | 登录/登出/会话/限流可用，匿名过滤器有单测 |
| P3 | Spaces、Posts、Tags、Series API | P2 | CRUD 与 404 语义通过接口测试 |
| P4 | Search、Images、Share、Import、Sitemap API | P3 | 中文搜索、上传缩略图、分享密码、导入去重通过接口测试 |
| P5 | Web 基座：Tailwind/shadcn、四套 token、主题脚本与控件、玻璃样式、布局壳、API client | P0 P1 | 主题四态无闪烁，构建通过 |
| P6 | 公开页面：首页、空间、文章、标签、系列、搜索、About、登录、404、sitemap/robots | P3 P5 | 匿名浏览全链路可用，SEO 元信息齐全 |
| P7 | 站长能力：编辑器、图片库、分享管理、空间管理、导入向导、站点设置、站内解锁操作 | P4 P6 | 登录后原地解锁，写作-上传-发布-分享闭环 |
| P8 | 容器化、端到端验证、截图、清理 | P7 | compose 全栈起得来，验证清单全绿 |

并行建议：P2 与 P5 可并行；P3 与 P6 的静态部分可并行；P4 与 P6 可并行；P7 必须等 P4 与 P6。

## 13. 验证计划

1. 基础设施：`docker compose up -d postgres db-init rustfs`，断言扩展列表含 vector/zhparser/pg_trgm，`to_tsvector('public.chinese','中文分词测试')` 切出 3 个词，RustFS `/health` 通过。
2. 数据层：`prisma migrate deploy` + `prisma db seed`，检查 search_vector 索引、分享部分唯一索引存在。
3. 质量门：根 `pnpm typecheck`、`pnpm --filter web build`、`pnpm --filter api build`、API Vitest 全绿。
4. 接口矩阵（scripts/verify-api.sh，真实 curl）：
   - 错误密码 401 且第 6 次触发 429；
   - 匿名访问私密文章 404，列表不含私密与草稿；
   - 站长发一篇公开 + 一篇私密，匿名搜索只出公开；
   - 中文搜索命中并返回高亮；
   - 分享：生成 → 错误密码受限流 → 正确密码 200 → 撤销后 404；
   - 图片：上传 201、匿名取公开空间图 200、匿名取私有空间图 404、删除后 404。
5. 浏览器端到端（Browser 子代理，真实操作）：匿名浏览首页/空间/文章/搜索；登录；写文章并粘贴上传图片；一键切公开/私密；生成分享链接并在无痕会话用密码打开；切换薄荷绿/牛皮纸 × 亮/暗共四态截图；390px 移动视口检查导航与编辑器；键盘 Tab 走查主题控件与搜索。
6. 清理：停掉临时服务与容器，删除测试脚本产物、截图以外的临时文件，确认工作区只剩交付物。

## 14. 风险与回退

| 风险 | 处置 |
|---|---|
| zhparser 镜像构建失败（SCWS 源站单点） | 构建期重试 3 次；备选 GitHub 1.2.3 源码 + autotools；再不行把两个 tar 包 vendor 进 `docker/vendor` 离线构建 |
| zhparser 2.4 无 release tag | 固定 commit 拉取，禁止用 master 漂移版本或 V2.3 |
| RustFS 镜像拉取失败 | 用加速器镜像或 digest 指定；最终兜底换 MinIO，仅改 compose 的 image、凭据变量与 healthcheck，业务代码零改动 |
| Nest 12 ESM + Rspack 构建摩擦 | 先按官方默认；若阻塞，改 tsc 产物 + `node dist/main.js`，不用 esbuild/tsx 运行 Nest（缺 emitDecoratorMetadata） |
| Prisma 7 强制 driver adapter | PrismaService 统一用 PrismaPg 构造；web 不引 Prisma，规避 Next Turbopack 兼容坑 |
| shadcn CLI 产物与预期不符 | 以 init 实际生成文件为准，再覆盖 token；若默认 style 异常则显式指定 new-york |
| Milkdown 插件导出路径变动 | 以安装包 exports 为准，先跑通最小编辑器再挂 upload 插件 |
| 中文分词切错导致搜不到 | 标题 ILIKE + pg_trgm 兜底，并在 README 记录自定义词典维护方式 |
| 超长正文触发 tsvector 1MB 上限 | 索引正文截断 200000 字符，原文仍完整入库 |
| 玻璃效果在 Safari/低端机掉帧或不可读 | supports 渐进增强 + 不透明底色兜底 + reduced-transparency 回退，仅关键区域使用 |

## 15. 假设与非目标

假设：单站长账号；时区 Asia/Shanghai；站点单机部署、单域名路径区分空间；图片经 API 代理而非 RustFS 直出；`docs/requirements.md` 不改动；需求里引用的 `docs/editor-comparison.html` 当前缺失，本期不生成该对比页。

非目标：多用户与注册、评论/点赞等社交、独立 admin 后台、向量语义搜索（仅保留扩展与字段说明）、RSS、i18n、对象存储直传与 CDN。发布前不做 git commit（除非明确要求）。