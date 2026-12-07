# 文章 CRUD 操作

<cite>
**本文引用的文件**   
- [posts.controller.ts](file://apps/api/src/modules/posts/posts.controller.ts)
- [posts.service.ts](file://apps/api/src/modules/posts/posts.service.ts)
- [post.mapper.ts](file://apps/api/src/modules/posts/post.mapper.ts)
- [schema.prisma](file://apps/api/prisma/schema.prisma)
- [posts.ts](file://packages/shared/src/posts.ts)
- [common.ts](file://packages/shared/src/common.ts)
- [slug.util.ts](file://apps/api/src/common/slug/slug.util.ts)
- [provided-fields.ts](file://apps/api/src/common/patch/provided-fields.ts)
- [post-card.tsx](file://apps/web/components/post/post-card.tsx)
- [post-list.tsx](file://apps/web/components/post/post-list.tsx)
- [post-pagination.tsx](file://apps/web/components/post/post-pagination.tsx)
</cite>

## 更新摘要
**变更内容**   
- 新增前端文章卡片与列表组件的展示层说明，补充 2:1 封面图比例、紧凑间距、无限滚动加载等特性。
- 在“详细组件分析”中增加“前端展示层：文章卡片与列表”章节，说明 `PostCard` 与 `PostList` 的职责、属性与交互行为。
- 在“API 接口规范”中补充分页参数与响应结构，使前后端契约更完整。
- 在“性能与一致性”中补充前端无限滚动的去重、AbortController 取消与哨兵预取策略。

## 目录
1. [引言](#引言)
2. [项目结构与入口](#项目结构与入口)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能与一致性](#性能与一致性)
8. [API 接口规范](#api-接口规范)
9. [故障排查指南](#故障排查指南)
10. [结论与最佳实践](#结论与最佳实践)

## 引言
本文围绕“文章”这一核心领域对象，系统性说明其创建、读取、更新、删除等 CRUD 行为，并补充前端展示层的最新实现。重点覆盖：
- `create`：slug 生成、系列分配、标签处理、封面图校验、发布状态与发布时间处理。
- `getDetail`：空间可见性控制、文章可见性断言、相邻文章查找、数据映射。
- `update`：PATCH 语义、选择性字段更新、状态转换规则、事务与标签集合替换。
- `remove`：删除逻辑与级联清理机制（标签、分享链接）。
- 前端展示层：文章卡片采用 2:1 封面图比例与紧凑间距；文章列表支持无限滚动、去重、错误重试与哨兵预取。

文档同时给出 API 请求参数、响应格式、错误码及实际使用建议，帮助前端与服务端开发者在统一契约下协作。

## 项目结构与入口
文章相关能力位于后端 NestJS 模块中，由控制器暴露 REST 接口，服务层封装业务逻辑，Prisma 模型定义数据库结构，共享包提供输入输出类型与校验 schema。前端 Next.js 应用通过 `PostCard` 与 `PostList` 渲染文章网格，并在需要时启用无限滚动加载。

```mermaid
graph TB
Client["客户端"] --> Controller["PostsController / SpacePostsController"]
Controller --> Service["PostsService"]
Service --> Prisma["PrismaService"]
Service --> SlugUtil["Slug 工具"]
Service --> Mapper["PostMapper"]
Service --> SearchIndex["SearchIndexService"]
Service --> Spaces["SpacesService"]
Service --> PostAccess["PostAccessService"]
Prisma --> DB["PostgreSQL"]
Web["Next.js 页面"] --> PostList["PostList 组件"]
PostList --> PostCard["PostCard 组件"]
PostList --> ApiClient["@maple/shared api"]
ApiClient --> Controller
```

**图表来源**
- [posts.controller.ts:37-130](file://apps/api/src/modules/posts/posts.controller.ts#L37-L130)
- [posts.service.ts:64-71](file://apps/api/src/modules/posts/posts.service.ts#L64-L71)
- [post.mapper.ts:12-46](file://apps/api/src/modules/posts/post.mapper.ts#L12-L46)
- [slug.util.ts:18-82](file://apps/api/src/common/slug/slug.util.ts#L18-L82)
- [post-list.tsx:61-262](file://apps/web/components/post/post-list.tsx#L61-L262)
- [post-card.tsx:33-171](file://apps/web/components/post/post-card.tsx#L33-L171)

**章节来源**
- [posts.controller.ts:37-130](file://apps/api/src/modules/posts/posts.controller.ts#L37-L130)
- [posts.service.ts:64-71](file://apps/api/src/modules/posts/posts.service.ts#L64-L71)
- [post-list.tsx:61-262](file://apps/web/components/post/post-list.tsx#L61-L262)
- [post-card.tsx:33-171](file://apps/web/components/post/post-card.tsx#L33-L171)

## 核心组件
- **控制器层**：负责路由、鉴权守卫、参数校验与调用服务方法。
- **服务层**：实现文章领域逻辑，包括 slug 分配、系列与标签解析、封面图校验、可见性控制、事务与搜索索引刷新。
- **映射器**：将数据库记录转换为统一的 DTO，保证列表项、详情页、相邻文章摘要的结构一致。
- **共享类型与校验**：集中定义输入输出 schema、分页、枚举、错误码等跨模块契约。
- **工具类**：slug 生成与冲突探测、PATCH 字段选择等通用能力。
- **前端文章卡片**：`PostCard` 负责单篇文章的封面图、标题、摘要、标签、系列与元信息渲染，封面图固定 2:1 比例，内部间距紧凑。
- **前端文章列表**：`PostList` 负责文章网格布局、空状态、可选无限滚动、去重追加、错误重试与哨兵预取。
- **前端分页兜底**：`PostPagination` 提供上一页/下一页导航，作为无 JS 与键盘可达的兜底。

**章节来源**
- [posts.controller.ts:37-130](file://apps/api/src/modules/posts/posts.controller.ts#L37-L130)
- [posts.service.ts:64-71](file://apps/api/src/modules/posts/posts.service.ts#L64-L71)
- [post.mapper.ts:12-105](file://apps/api/src/modules/posts/post.mapper.ts#L12-L105)
- [posts.ts:10-151](file://packages/shared/src/posts.ts#L10-L151)
- [common.ts:1-93](file://packages/shared/src/common.ts#L1-L93)
- [slug.util.ts:18-82](file://apps/api/src/common/slug/slug.util.ts#L18-L82)
- [provided-fields.ts:1-81](file://apps/api/src/common/patch/provided-fields.ts#L1-L81)
- [post-card.tsx:33-171](file://apps/web/components/post/post-card.tsx#L33-L171)
- [post-list.tsx:61-262](file://apps/web/components/post/post-list.tsx#L61-L262)
- [post-pagination.tsx:15-63](file://apps/web/components/post/post-pagination.tsx#L15-L63)

## 架构总览
文章 CRUD 的核心流程如下：
- 控制器接收请求并做基础校验；
- 服务层进行权限与可见性判断、业务规则校验；
- 通过 Prisma 执行数据库事务；
- 写完后刷新全文检索索引；
- 统一通过映射器返回 DTO；
- 前端通过 `PostList` 渲染网格，必要时启用无限滚动加载下一页。

```mermaid
sequenceDiagram
participant C as "客户端"
participant Ctrl as "PostsController"
participant Svc as "PostsService"
participant DB as "数据库"
participant SI as "搜索索引服务"
participant Web as "PostList / PostCard"
C->>Ctrl : POST /spaces/ : spaceSlug/posts
Ctrl->>Svc : create(spaceSlug, input, viewer)
Svc->>DB : 校验空间、系列、标签、封面图
Svc->>DB : 事务内创建文章 + 标签关联
Svc->>SI : refresh(postId)
Svc-->>Ctrl : PostDetailDto
Ctrl-->>C : 201/200 + PostDetailDto
C->>Web : 渲染 PostList
Web->>Ctrl : GET /spaces/ : spaceSlug/posts?page=1&pageSize=N
Ctrl->>Svc : list(...)
Svc-->>Web : Paginated<PostListItemDto>
Web->>Web : 无限滚动触发 loadMore
Web->>Ctrl : GET ...?page=2&pageSize=N
Ctrl-->>Web : 增量 PostListItemDto[]
```

**图表来源**
- [posts.controller.ts:62-94](file://apps/api/src/modules/posts/posts.controller.ts#L62-L94)
- [posts.service.ts:140-263](file://apps/api/src/modules/posts/posts.service.ts#L140-L263)
- [post-list.tsx:108-170](file://apps/web/components/post/post-list.tsx#L108-L170)

## 详细组件分析

### 创建文章：create 流程
`create` 是文章创建的完整入口，包含以下关键步骤：
1. **空间校验**：通过 `spaces.requireReadable` 确保空间存在且对当前访问者可读。
2. **系列分配**：`resolveSeries` 校验系列属于当前空间，并返回 `seriesId` 与 `seriesOrder`。
3. **标签处理**：`resolveTagIds` 支持传入 `tagIds` 或 `tagNames`，纯符号标签名会被跳过，最终得到去重后的标签 ID 集合。
4. **封面图验证**：`assertCoverImage` 检查封面图是否存在，避免外键约束导致不可读异常。
5. **slug 生成**：`allocateSlug` 优先使用显式 slug，否则基于标题转写；同空间冲突时自动追加 `-2`、`-3`，极端情况回退随机 slug。
6. **事务写入**：在事务中创建文章主记录，并在需要时批量插入标签关联。
7. **索引刷新与详情返回**：刷新搜索索引后，通过 `loadDetail` 返回统一 DTO。

```mermaid
flowchart TD
Start(["create 入口"]) --> CheckSpace["校验空间可读性"]
CheckSpace --> ResolveSeries["解析系列归属与序号"]
ResolveSeries --> ResolveTags["解析标签 IDs"]
ResolveTags --> ValidateCover["校验封面图存在"]
ValidateCover --> AllocateSlug["分配唯一 slug"]
AllocateSlug --> TxCreate["事务内创建文章"]
TxCreate --> TxTags{"是否提供标签？"}
TxTags --> |是| InsertTags["批量插入标签关联"]
TxTags --> |否| SkipTags["跳过标签写入"]
InsertTags --> RefreshIndex["刷新搜索索引"]
SkipTags --> RefreshIndex
RefreshIndex --> LoadDetail["加载详情 DTO"]
LoadDetail --> End(["返回 PostDetailDto"])
```

**图表来源**
- [posts.service.ts:140-183](file://apps/api/src/modules/posts/posts.service.ts#L140-L183)
- [posts.service.ts:470-566](file://apps/api/src/modules/posts/posts.service.ts#L470-L566)
- [slug.util.ts:70-82](file://apps/api/src/common/slug/slug.util.ts#L70-L82)

**章节来源**
- [posts.service.ts:140-183](file://apps/api/src/modules/posts/posts.service.ts#L140-L183)
- [posts.service.ts:470-566](file://apps/api/src/modules/posts/posts.service.ts#L470-L566)
- [slug.util.ts:18-82](file://apps/api/src/common/slug/slug.util.ts#L18-L82)

#### slug 生成策略
- 显式 slug：先规范化，再按标题回退。
- 标题转写：中文经拼音转写，非中文片段整体保留。
- 冲突探测：在同空间内顺序尝试 `base`、`base-2`、`base-3`……最多 100 次，失败则回退随机 slug。
- 长度限制：最大 120 字符，去除首尾连字符，避免截断后遗留连字符。

**章节来源**
- [slug.util.ts:18-82](file://apps/api/src/common/slug/slug.util.ts#L18-L82)
- [posts.service.ts:470-486](file://apps/api/src/modules/posts/posts.service.ts#L470-L486)

#### 系列分配规则
- 未传系列：不改变系列归属，可单独设置序号。
- 传系列：必须属于当前空间，否则返回 400。
- 序号：未传时保持 null，详情页会回退到发布时间排序。

**章节来源**
- [posts.service.ts:488-510](file://apps/api/src/modules/posts/posts.service.ts#L488-L510)

#### 标签处理规则
- 两者都未传：表示不改动标签集合。
- `tagIds`：全部必须属于当前空间，否则 400。
- `tagNames`：按 `(spaceId, slug)` upsert，纯符号名称被跳过。
- 最终结果：去重后的标签 ID 集合。

**章节来源**
- [posts.service.ts:518-566](file://apps/api/src/modules/posts/posts.service.ts#L518-L566)

#### 封面图验证
- 未传封面图：允许为空。
- 传了封面图但不存在：返回 400，避免数据库外键抛 500。

**章节来源**
- [posts.service.ts:568-585](file://apps/api/src/modules/posts/posts.service.ts#L568-L585)

### 读取文章详情：getDetail 流程
`getDetail` 负责返回文章的完整详情，包括正文、标签、系列、封面图以及相邻文章摘要。

核心逻辑：
1. **空间可见性控制**：私有空间对匿名直接 404，不暴露文章是否存在。
2. **文章查询**：按 `spaceId_slug` 精确查询。
3. **可见性断言**：私密或草稿对匿名一律 404，绝不 403。
4. **相邻文章查找**：
   - 若文章属于系列且有 `seriesOrder`：按同系列 `seriesOrder` 找前一篇和后一篇。
   - 否则按 `publishedAt` 找相邻文章；无发布时间则为孤立文章，返回 null。
   - 两条路径均叠加 `whereFor(viewer)`，匿名不会看到草稿或私密文章。
5. **数据映射**：通过 `toPostDetailDto` 统一返回列表项字段、正文与相邻文章摘要。

```mermaid
sequenceDiagram
participant Client as "客户端"
participant Controller as "SpacePostsController.detail"
participant Service as "PostsService.getDetail"
participant Access as "PostAccessService"
participant DB as "数据库"
Client->>Controller : GET /spaces/ : spaceSlug/posts/ : postSlug
Controller->>Service : getDetail(spaceSlug, postSlug, viewer)
Service->>DB : 查询文章
Service->>Access : assertReadable(post, viewer)
Access-->>Service : 通过或抛出 404
Service->>DB : 并行查询 prev/next
Service-->>Controller : PostDetailDto
Controller-->>Client : 200 + PostDetailDto
```

**图表来源**
- [posts.controller.ts:52-60](file://apps/api/src/modules/posts/posts.controller.ts#L52-L60)
- [posts.service.ts:123-138](file://apps/api/src/modules/posts/posts.service.ts#L123-L138)
- [posts.service.ts:428-468](file://apps/api/src/modules/posts/posts.service.ts#L428-L468)

**章节来源**
- [posts.service.ts:123-138](file://apps/api/src/modules/posts/posts.service.ts#L123-L138)
- [posts.service.ts:428-468](file://apps/api/src/modules/posts/posts.service.ts#L428-L468)
- [post.mapper.ts:93-105](file://apps/api/src/modules/posts/post.mapper.ts#L93-L105)

### 更新文章：update 的 PATCH 语义
`update` 严格遵循 PATCH 语义：只写“显式提供”的字段，未提供的字段保持库内原值。

关键点：
- **选择性更新**：通过 `selectProvidedFields` 过滤出真正提交的字段，避免 schema 默认值污染。
- **字段处理**：
  - `title`、`summary`、`contentMd`：直接赋值。
  - `visibility`：直接赋值。
  - `coverImageId`：再次校验封面图存在，允许清空为 null。
  - `seriesId` / `seriesOrder`：系列变更需重新解析；仅改序号时只更新序号。
  - `status`：发布时补首次发布时间；撤回草稿时清空发布时间。
  - `slug`：重新规范化并按标题回退，同空间冲突自动追加后缀。
- **标签集合替换**：若提供标签，先清空旧关联，再批量插入新关联，保证请求与库完全一致。
- **事务处理**：文章更新与标签替换在同一事务中完成。
- **索引刷新与详情返回**：写完后刷新搜索索引，并通过 `loadDetail` 返回统一 DTO。

```mermaid
flowchart TD
UStart(["update 入口"]) --> RequirePost["校验文章存在"]
RequirePost --> SelectPatch["selectProvidedFields 提取显式字段"]
SelectPatch --> BuildData["构建 data 对象"]
BuildData --> CoverCheck{"coverImageId 是否提供？"}
CoverCheck --> |是| ValidateCover["校验封面图存在"]
CoverCheck --> |否| SeriesCheck{"seriesId 是否提供？"}
ValidateCover --> SeriesCheck
SeriesCheck --> |是| ResolveSeries["解析系列归属与序号"]
SeriesCheck --> |否| StatusCheck{"status 是否提供？"}
ResolveSeries --> StatusCheck
StatusCheck --> |是| ApplyStatus["应用状态转换规则"]
StatusCheck --> |否| SlugCheck{"slug 是否提供？"}
ApplyStatus --> SlugCheck
SlugCheck --> |是| ReallocSlug["重新分配 slug"]
SlugCheck --> |否| TagCheck{"tagIds/tagNames 是否提供？"}
ReallocSlug --> TagCheck
TagCheck --> |是| ReplaceTags["清空旧标签并插入新标签"]
TagCheck --> |否| CommitTx["提交事务"]
ReplaceTags --> CommitTx
CommitTx --> RefreshIndex["刷新搜索索引"]
RefreshIndex --> ReturnDetail["返回 PostDetailDto"]
```

**图表来源**
- [posts.service.ts:185-257](file://apps/api/src/modules/posts/posts.service.ts#L185-L257)
- [provided-fields.ts:57-81](file://apps/api/src/common/patch/provided-fields.ts#L57-L81)

**章节来源**
- [posts.service.ts:185-257](file://apps/api/src/modules/posts/posts.service.ts#L185-L257)
- [provided-fields.ts:1-81](file://apps/api/src/common/patch/provided-fields.ts#L1-L81)

#### PATCH 语义保障
- 更新 schema 从“无默认值”的基座派生，避免 parse 注入默认值。
- ZodValidationPipe 把原始请求体真实键集挂到解析结果上。
- 服务层用 `selectProvidedFields` 与真实键集取交集，即使 schema 被误改回带默认值，也不会写库。

**章节来源**
- [posts.ts:65-100](file://packages/shared/src/posts.ts#L65-L100)
- [provided-fields.ts:1-81](file://apps/api/src/common/patch/provided-fields.ts#L1-L81)

### 删除文章：remove 与级联清理
`remove` 负责删除文章及其关联数据：
- 先校验文章存在。
- 删除文章时，数据库外键配置会自动级联删除：
  - `PostTag`： onDelete: Cascade。
  - `ShareLink`： onDelete: Cascade。
- 控制器返回 204 No Content，表示资源已删除且无响应体。

```mermaid
flowchart TD
DStart(["remove 入口"]) --> RequirePost["校验文章存在"]
RequirePost --> DeletePost["删除文章"]
DeletePost --> CascadeTags["级联删除 PostTag"]
CascadeTags --> CascadeShares["级联删除 ShareLink"]
CascadeShares --> DEnd(["返回 204"])
```

**图表来源**
- [posts.service.ts:259-263](file://apps/api/src/modules/posts/posts.service.ts#L259-L263)
- [schema.prisma:126-136](file://apps/api/prisma/schema.prisma#L126-L136)
- [schema.prisma:177-189](file://apps/api/prisma/schema.prisma#L177-L189)

**章节来源**
- [posts.service.ts:259-263](file://apps/api/src/modules/posts/posts.service.ts#L259-L263)
- [schema.prisma:126-136](file://apps/api/prisma/schema.prisma#L126-L136)
- [schema.prisma:177-189](file://apps/api/prisma/schema.prisma#L177-L189)

### 前端展示层：文章卡片与列表
**更新** 本节新增，用于说明前端文章卡片与列表的最新实现，包括 2:1 封面图比例、紧凑间距、无限滚动加载等特性。

- **PostCard**
  - 封面图容器使用 `aspect-[2/1]`，有封面时使用 `object-cover` 填充，无封面时使用渐变占位并保持相同比例，保证网格高度一致。
  - 卡片内部使用 `gap-1.5`、`p-4`、`pt-2.5` 等紧凑间距，标题行高收紧，摘要与标签区域预留最小高度，底部对齐。
  - 支持显示作者、空间、时间、私密标记、草稿标记、系列序号与标签，标签最多显示三个，超出以 `+N` 提示。
  - 封面图地址统一经 `/api/images/:id` 代理，服务端判定可见性。

- **PostList**
  - 支持 1/2/3 列网格布局，移动端自适应。
  - 当传入 `infinite` 时启用无限滚动：底部哨兵距视口 320px 时触发下一页加载，避免触底空档。
  - 使用 `IntersectionObserver` 观察哨兵元素，加载状态分为 idle/loading/error，错误时提供重试按钮。
  - 增量数据通过 `Set` 去重，避免重复渲染；以服务端回传的 `totalPages` 为准，空页直接收尾。
  - 使用 `AbortController` 在换页或卸载时取消在途请求，防止旧响应污染新页。
  - 首屏沿用原有错峰动画，后续追加批次按批内偏移重新错峰。

- **PostPagination**
  - 提供上一页/下一页导航，作为无 JS 与键盘可达的兜底。
  - 当 `totalPages <= 1` 时不渲染，避免多余控件。

```mermaid
flowchart TD
AStart(["PostList 渲染"]) --> RenderGrid["渲染首屏 posts"]
RenderGrid --> HasInfinite{"是否传入 infinite？"}
HasInfinite --> |否| ShowPagination["可选 PostPagination"]
HasInfinite --> |是| SetupSentinel["挂载 IntersectionObserver 哨兵"]
SetupSentinel --> SentinelVisible{"哨兵进入视口？"}
SentinelVisible --> |是| LoadMore["loadMore 请求下一页"]
LoadMore --> Dedup["去重增量数据"]
Dedup --> Append["追加到网格"]
Append --> UpdateMeta["更新 totalPages / loadedPage"]
UpdateMeta --> SentinelVisible
SentinelVisible --> |否| Idle["idle 状态"]
Idle --> SentinelVisible
ShowPagination --> AEnd(["结束"])
```

**图表来源**
- [post-list.tsx:108-170](file://apps/web/components/post/post-list.tsx#L108-L170)
- [post-card.tsx:58-86](file://apps/web/components/post/post-card.tsx#L58-L86)
- [post-pagination.tsx:15-63](file://apps/web/components/post/post-pagination.tsx#L15-L63)

**章节来源**
- [post-card.tsx:33-171](file://apps/web/components/post/post-card.tsx#L33-L171)
- [post-list.tsx:61-262](file://apps/web/components/post/post-list.tsx#L61-L262)
- [post-pagination.tsx:15-63](file://apps/web/components/post/post-pagination.tsx#L15-L63)

## 依赖关系分析
文章模块依赖多个内部服务与工具：
- **SpacesService**：空间可读性校验。
- **PostAccessService**：文章可见性控制与 where 条件拼接。
- **SearchIndexService**：全文检索索引刷新。
- **Slug 工具**：slug 规范化、转写与冲突探测。
- **PostMapper**：数据库记录到 DTO 的统一映射。
- **PrismaService**：数据库访问与事务管理。
- **前端组件**：`PostList` 依赖 `PostCard` 与 `@maple/shared` 的 `api` 客户端，`PostPagination` 提供兜底导航。

```mermaid
classDiagram
class PostsService {
+list()
+getDetail()
+create()
+update()
+remove()
+setVisibility()
+assignSeries()
+autosave()
-findNeighbor()
-allocateSlug()
-resolveSeries()
-resolveTagIds()
-assertCoverImage()
-requirePost()
-loadDetail()
}
class PostsController {
+list()
+detail()
+create()
+update()
+remove()
+assignSeries()
+setVisibility()
+autosave()
}
class SpacesService
class PostAccessService
class SearchIndexService
class SlugUtil
class PostMapper
class PrismaService
class PostList {
+infinite
+loadMore()
}
class PostCard {
+imageUrl()
}
class PostPagination
PostsController --> PostsService : "调用"
PostsService --> SpacesService : "空间校验"
PostsService --> PostAccessService : "可见性控制"
PostsService --> SearchIndexService : "索引刷新"
PostsService --> SlugUtil : "slug 生成"
PostsService --> PostMapper : "DTO 映射"
PostsService --> PrismaService : "数据库访问"
PostList --> PostCard : "渲染"
PostList --> api : "获取分页数据"
PostList --> PostPagination : "兜底导航"
```

**图表来源**
- [posts.controller.ts:37-130](file://apps/api/src/modules/posts/posts.controller.ts#L37-L130)
- [posts.service.ts:64-71](file://apps/api/src/modules/posts/posts.service.ts#L64-L71)
- [post.mapper.ts:12-46](file://apps/api/src/modules/posts/post.mapper.ts#L12-L46)
- [slug.util.ts:18-82](file://apps/api/src/common/slug/slug.util.ts#L18-L82)
- [post-list.tsx:61-262](file://apps/web/components/post/post-list.tsx#L61-L262)
- [post-card.tsx:33-171](file://apps/web/components/post/post-card.tsx#L33-L171)
- [post-pagination.tsx:15-63](file://apps/web/components/post/post-pagination.tsx#L15-L63)

**章节来源**
- [posts.controller.ts:37-130](file://apps/api/src/modules/posts/posts.controller.ts#L37-L130)
- [posts.service.ts:64-71](file://apps/api/src/modules/posts/posts.service.ts#L64-L71)
- [post-list.tsx:61-262](file://apps/web/components/post/post-list.tsx#L61-L262)
- [post-card.tsx:33-171](file://apps/web/components/post/post-card.tsx#L33-L171)
- [post-pagination.tsx:15-63](file://apps/web/components/post/post-pagination.tsx#L15-L63)

## 性能与一致性
- **事务一致性**：创建与更新中的文章主记录与标签关联在同一事务中完成，避免中间态。
- **并发安全**：自动保存使用乐观并发（`updatedAt`），冲突返回 409 并携带最新时间戳。
- **索引刷新**：所有写操作后刷新搜索索引，保证检索结果与数据一致。
- **查询优化**：列表查询使用事务并行 count 与 findMany，减少往返次数。
- **相邻文章并行查询**：详情中 prev/next 并行查询，降低延迟。
- **前端无限滚动优化**：哨兵预取 320px，避免触底空档；增量数据去重；AbortController 取消旧请求；空页直接收尾，避免无效轮询。

**章节来源**
- [posts.service.ts:100-121](file://apps/api/src/modules/posts/posts.service.ts#L100-L121)
- [posts.service.ts:132-138](file://apps/api/src/modules/posts/posts.service.ts#L132-L138)
- [posts.service.ts:337-390](file://apps/api/src/modules/posts/posts.service.ts#L337-L390)
- [post-list.tsx:108-170](file://apps/web/components/post/post-list.tsx#L108-L170)

## API 接口规范

### 创建文章
- **方法**：POST
- **路径**：`/spaces/:spaceSlug/posts`
- **鉴权**：需要会话登录（SessionGuard）
- **请求体**：`CreatePostInputSchema`
  - `title`：必填，1-200 字符
  - `slug`：可选，slug 格式
  - `summary`：可选，最多 500 字符
  - `contentMd`：可选，默认空字符串，最大 2,000,000 字符
  - `visibility`：可选，默认 `private`
  - `status`：可选，默认 `draft`
  - `seriesId`：可选，可为 null
  - `seriesOrder`：可选，非负整数，可为 null
  - `tagIds`：可选，标签 ID 数组
  - `tagNames`：可选，标签名称数组
  - `coverImageId`：可选，可为 null
- **成功响应**：201/200 + `PostDetailDto`
- **错误响应**：
  - 400：系列不属于当前空间、标签不属于当前空间、封面图不存在
  - 404：空间不存在或不可读
  - 409：自动保存冲突（不适用于 create）
  - 401/403：未登录或无权编辑

**章节来源**
- [posts.controller.ts:62-70](file://apps/api/src/modules/posts/posts.controller.ts#L62-L70)
- [posts.ts:87-93](file://packages/shared/src/posts.ts#L87-L93)
- [posts.ts:26-60](file://packages/shared/src/posts.ts#L26-L60)

### 获取文章详情
- **方法**：GET
- **路径**：`/spaces/:spaceSlug/posts/:postSlug`
- **鉴权**：无需登录（但受可见性控制）
- **成功响应**：200 + `PostDetailDto`
- **错误响应**：
  - 404：空间不可读、文章不存在、私密或草稿对匿名访问

**章节来源**
- [posts.controller.ts:52-60](file://apps/api/src/modules/posts/posts.controller.ts#L52-L60)
- [posts.service.ts:123-138](file://apps/api/src/modules/posts/posts.service.ts#L123-L138)

### 更新文章
- **方法**：PATCH
- **路径**：`/posts/:id`
- **鉴权**：需要会话登录（SessionGuard）
- **请求体**：`UpdatePostInputSchema`
  - 所有字段可选，语义为“未提供 = 不修改”
  - 支持字段：`title`、`slug`、`summary`、`contentMd`、`visibility`、`status`、`seriesId`、`seriesOrder`、`tagIds`、`tagNames`、`coverImageId`
- **成功响应**：200 + `PostDetailDto`
- **错误响应**：
  - 400：系列不属于当前空间、标签不属于当前空间、封面图不存在
  - 404：文章不存在
  - 409：自动保存冲突（不适用于普通 update）
  - 401/403：未登录或无权编辑

**章节来源**
- [posts.controller.ts:78-86](file://apps/api/src/modules/posts/posts.controller.ts#L78-L86)
- [posts.ts:95-100](file://packages/shared/src/posts.ts#L95-L100)

### 删除文章
- **方法**：DELETE
- **路径**：`/posts/:id`
- **鉴权**：需要会话登录（SessionGuard）
- **成功响应**：204 No Content
- **错误响应**：
  - 404：文章不存在
  - 401/403：未登录或无权编辑

**章节来源**
- [posts.controller.ts:88-94](file://apps/api/src/modules/posts/posts.controller.ts#L88-L94)
- [posts.service.ts:259-263](file://apps/api/src/modules/posts/posts.service.ts#L259-L263)

### 切换可见性
- **方法**：PATCH
- **路径**：`/posts/:id/visibility`
- **鉴权**：需要会话登录（SessionGuard）
- **请求体**：`VisibilityInputSchema`
  - `visibility`：必填，`public` 或 `private`
- **成功响应**：200 + `PostDetailDto`
- **错误响应**：
  - 409：草稿文章不能切换可见性
  - 404：文章不存在
  - 401/403：未登录或无权编辑

**章节来源**
- [posts.controller.ts:109-118](file://apps/api/src/modules/posts/posts.controller.ts#L109-L118)
- [posts.service.ts:265-282](file://apps/api/src/modules/posts/posts.service.ts#L265-L282)

### 批量归集系列
- **方法**：PATCH
- **路径**：`/posts/series/assign`
- **鉴权**：需要会话登录（SessionGuard）
- **请求体**：`AssignSeriesInputSchema`
  - `ids`：必填，文章 ID 数组，最多 50 个
  - `seriesId`：必填，可为 null（移出系列）
  - `startOrder`：可选，起始序号，1-10000
- **成功响应**：200 + `AssignSeriesResultDto`
- **错误响应**：
  - 400：系列不属于当前空间或不存在
  - 404：部分文章不存在或已被删除
  - 401/403：未登录或无权编辑

**章节来源**
- [posts.controller.ts:96-107](file://apps/api/src/modules/posts/posts.controller.ts#L96-L107)
- [posts.ts:117-140](file://packages/shared/src/posts.ts#L117-L140)
- [posts.service.ts:284-335](file://apps/api/src/modules/posts/posts.service.ts#L284-L335)

### 自动保存
- **方法**：POST
- **路径**：`/posts/:id/autosave`
- **鉴权**：需要会话登录（SessionGuard）
- **请求体**：`AutosaveInputSchema`
  - `title`：可选
  - `summary`：可选
  - `contentMd`：可选
  - `updatedAt`：必填，ISO 8601 时间字符串
- **成功响应**：200 + `{ updatedAt: string }`
- **错误响应**：
  - 404：文章不存在
  - 409：乐观并发冲突，携带最新 `updatedAt`
  - 401/403：未登录或无权编辑

**章节来源**
- [posts.controller.ts:120-129](file://apps/api/src/modules/posts/posts.controller.ts#L120-L129)
- [posts.ts:102-109](file://packages/shared/src/posts.ts#L102-L109)
- [posts.service.ts:337-390](file://apps/api/src/modules/posts/posts.service.ts#L337-L390)

### 列表分页与无限滚动
- **方法**：GET
- **路径**：`/spaces/:spaceSlug/posts`
- **查询参数**：
  - `page`：页码，从 1 开始
  - `pageSize`：每页条数，与前端 `PostList.infinite.pageSize` 保持一致
  - 其他筛选参数如 `tagSlug`、`author` 等由页面决定
- **成功响应**：`Paginated<PostListItemDto>`
  - `items`：文章列表
  - `totalPages`：总页数
  - `page`：当前页
- **前端行为**：
  - `PostList` 在哨兵进入视口时请求下一页，增量数据去重后追加。
  - 错误时显示重试按钮，用户手动触发 `loadMore`。
  - 空页时直接收尾，不再观察哨兵。

**章节来源**
- [post-list.tsx:108-170](file://apps/web/components/post/post-list.tsx#L108-L170)
- [post-list.tsx:23-33](file://apps/web/components/post/post-list.tsx#L23-L33)

## 故障排查指南
- **正文被清空**：检查是否误用带默认值的更新 schema，确认 PATCH 语义由 `selectProvidedFields` 保障。
- **slug 冲突**：查看 `allocateSlug` 日志，确认是否触发 `-2`、`-3` 后缀或随机回退。
- **系列归属错误**：确认 `resolveSeries` 是否返回 400，检查系列与文章是否同属一个空间。
- **标签不一致**：确认 `resolveTagIds` 是否返回 400，检查标签是否属于当前空间。
- **封面图无效**：确认 `assertCoverImage` 是否返回 400，检查封面图是否存在。
- **自动保存冲突**：检查客户端是否正确传递 `updatedAt`，服务端返回 409 时携带最新时间戳。
- **可见性切换失败**：确认文章状态是否为 `published`，草稿不允许切换可见性。
- **前端卡片比例异常**：检查 `PostCard` 封面图容器是否仍为 `aspect-[2/1]`，无封面占位是否同步。
- **无限滚动重复渲染**：检查 `PostList` 增量去重逻辑是否生效，确认 `Set` 基于 `post.id`。
- **无限滚动卡在第一页**：确认哨兵 `rootMargin` 为 320px，且 observer 随 `loadedPage` 重建。
- **错误后无法重试**：确认 `PostList` 错误状态下的重试按钮绑定了 `loadMore`。

**章节来源**
- [posts.service.ts:185-257](file://apps/api/src/modules/posts/posts.service.ts#L185-L257)
- [posts.service.ts:265-282](file://apps/api/src/modules/posts/posts.service.ts#L265-L282)
- [posts.service.ts:337-390](file://apps/api/src/modules/posts/posts.service.ts#L337-L390)
- [post-card.tsx:58-86](file://apps/web/components/post/post-card.tsx#L58-L86)
- [post-list.tsx:108-170](file://apps/web/components/post/post-list.tsx#L108-L170)

## 结论与最佳实践
- **始终使用 PATCH 语义**：更新接口应只提交需要修改的字段，避免 schema 默认值污染。
- **明确 slug 策略**：优先显式 slug，其次标题转写，最后随机回退。
- **系列与标签分离**：系列归属与标签集合分别处理，避免耦合。
- **封面图前置校验**：在写入前校验封面图存在，避免数据库外键异常。
- **事务包裹写操作**：文章主记录与标签关联应在同一事务中完成。
- **索引刷新后置**：所有写操作完成后刷新搜索索引，保证检索一致性。
- **可见性控制统一入口**：所有查询都应通过 `PostAccessService.whereFor` 与 `assertReadable` 控制。
- **前端卡片保持 2:1 比例**：封面图与占位容器统一使用 `aspect-[2/1]`，保证网格对齐。
- **无限滚动去重与取消**：增量数据基于 `post.id` 去重，换页或卸载时取消在途请求。
- **哨兵预取提升体验**：设置 320px 哨兵边距，避免触底空档。
- **分页兜底可用**：`PostPagination` 作为无 JS 与键盘可达的兜底，应与无限滚动并存。