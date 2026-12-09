# Mosaic 演进规划：智能检索 × 「记录 → 沉淀 → 发布」链路

> 状态：规划稿（未实施）
> 范围：对应演进讨论中的方向一（把预留地基用起来）与方向二（打通每日记录 → 文章的转化链路）。
> 本文以当前代码为准（`apps/api/prisma/schema.prisma`、`search` / `journal` / `posts` 模块、`packages/shared` 契约），
> 所有方案都贴着现有架构写，落地时按里程碑拆任务即可，不需要再做架构决策。

---

## 0. 现状盘点（方案的出发点）

| 事实 | 代码位置 | 对方案的影响 |
|---|---|---|
| PG 镜像已内置 pgvector + zhparser + pg_trgm，`00-extensions.sql` 幂等启用 | `docker/postgres/Dockerfile`、`docker/postgres/init/00-extensions.sql` | 语义检索**不需要动基础设施镜像**，只需加列加索引 |
| `posts` 表目前**没有** embedding 列，requirements.md 中只是"预留" | `schema.prisma` Post 模型 | 需要一次新迁移 |
| `search_vector` 由 `SearchIndexService.refresh(postId)` 唯一维护；失败只记日志不抛出；超长正文降级为仅索引标题/摘要/标签 | `apps/api/src/modules/search/search-index.service.ts` | embedding 管线复用同一钩子与同一容错哲学 |
| 全文搜索单条 `$queryRaw`，可见性条件**内联在 SQL**（匿名三条件 / 登录 OR 自己的空间），LIMIT 20，300ms 告警 | `apps/api/src/modules/search/search.service.ts` | 向量分支必须内联同一套可见性条件，绝不先查后过滤 |
| journal 三表（`daily_entries` / `todo_items` / 模板×2）全部按 `userId` 隔离，`/journal` 整体 `SessionGuard` | `apps/api/src/modules/journal/` | 转化链路天然只触碰本人数据，无跨用户泄露面 |
| 文章 `summary` 手写、标签归属空间、`posts (spaceId, slug)` 唯一 | `schema.prisma`、`packages/shared/src/posts.ts` | AI 摘要直接回填现有字段；标签建议限定在空间内 |
| 前端 journal 组件已成体系（timeline / stats-bar / today-panel 等），编辑器为 Milkdown + meta-panel | `apps/web/components/journal/`、`components/editor/` | 新 UI 以增量组件挂进现有页面，不重构 |
| 全栈无 Redis / 消息队列；限流用 `@nestjs/throttler` 内存桶 | `app.module.ts`、README 限流表 | 异步任务用**进程内队列 + cron 兜底**，不引入新中间件 |

### 总体产品叙事

```mermaid
flowchart LR
  J[每日记录 journal] -->|一键转草稿 / AI 周报| P[文章 posts]
  P -->|发布时生成 embedding| E[(pgvector)]
  E -->|混合搜索| S[搜索页]
  E -->|余弦近邻| R[相关文章推荐]
  P -->|AI 摘要 / 标签建议| P
```

三个能力互相咬合：journal 产出素材 → 文章沉淀 → 向量让内容被再次找到。

### 明确不做（本规划边界）

- 不做聊天机器人 / 对话式写作助手；AI 只做**嵌进现有工作流的单发能力**
- 不做 AI 自动发布：一切 AI 产出都是"建议 → 用户确认 → 落库"
- 不引入 Redis、独立任务服务等新基础设施
- journal 内容**不参与全站搜索、不做向量化**（它是私人工作台，不进公开检索面）
- 不做跨用户的私有内容推荐：相关推荐的候选集永远走与搜索相同的可见性口径

---

# 第一部分 · 智能能力（方向一）

## 1. 语义搜索 + 相关文章推荐

### 1.1 数据模型与迁移

新增迁移 `xxxx_posts_embedding`（`prisma migrate dev --create-only` 后手写 SQL，沿用 `search_vector` 的先例）：

```sql
ALTER TABLE "posts" ADD COLUMN IF NOT EXISTS "embedding" vector(1024);
ALTER TABLE "posts" ADD COLUMN IF NOT EXISTS "embedding_hash" text;      -- 参与向量化的文本 SHA-256
ALTER TABLE "posts" ADD COLUMN IF NOT EXISTS "embedding_model" text;     -- 生成时用的模型名
ALTER TABLE "posts" ADD COLUMN IF NOT EXISTS "embedded_at" timestamp(3);

-- HNSW 余弦索引；千级文章量下构建秒级完成，无需 CONCURRENTLY 的额外复杂度
CREATE INDEX IF NOT EXISTS posts_embedding_idx
  ON "posts" USING hnsw ("embedding" vector_cosine_ops);
```

Prisma 侧沿用 `searchVector` 的处理方式，只声明存在、不直接读写：

```prisma
model Post {
  // ...
  /// 由迁移 SQL 建立、EmbeddingIndexService 维护，Prisma 不直接读写
  embedding      Unsupported("vector(1024)")?
  embeddingHash  String?   @map("embedding_hash")
  embeddingModel String?   @map("embedding_model")
  embeddedAt     DateTime? @map("embedded_at")

  @@index([embedding], type: Hnsw, map: "posts_embedding_idx")  // 若 Prisma 7 不支持 Hnsw 索引声明，则参照 trgm 索引用 raw ops 或仅在迁移中维护并注释说明
}
```

**维度决策**：固定 `vector(1024)`，对齐 BAAI/bge-m3、DashScope text-embedding-v3、SiliconFlow 等国内外常见 OpenAI 兼容 embedding 服务。
换不同维度的模型 = 一次新迁移 + 全量重算，属于破坏性变更，文档在此明示，不做运行期动态维度。

**向量化文本口径**（与全文索引权重呼应，但拼接为纯文本）：

```
title + "\n" + summary + "\n" + tagText + "\n" + left(contentMd, 8000)
```

- 正文截断 8000 字符（约 4k token 中文），控制成本与噪声；`embedding_hash` 对这段拼接文本取 SHA-256，内容没变就跳过重算
- 草稿**不生成** embedding（见 1.2 触发时机），登录用户搜自己的草稿仍走现有全文索引，体验无损

### 1.2 Embedding 生成管线

新增 `apps/api/src/modules/search/embedding-index.service.ts` + `embedding-provider.service.ts`，挂进现有 `SearchModule`：

**Provider 抽象**（OpenAI 兼容 `/embeddings` 协议）：

- 环境变量：`EMBEDDING_API_BASE` / `EMBEDDING_API_KEY` / `EMBEDDING_MODEL`（缺省回落到 `AI_API_BASE` / `AI_API_KEY`，见 §3.2）
- 未配置 → 服务整体处于关闭态：`schedule()` 直接 no-op，搜索自动退化为纯关键词（现行为），**绝不影响发布流程**
- 请求超时 10s、失败重试 1 次；批量接口一次最多 16 条（backfill 用）

**触发时机与防抖**（关键：autosave 是 1.5s 防抖，不能每敲一个字就打一次 embedding API）：

| 事件 | 行为 |
|---|---|
| 发布 / 更新已发布文章（`posts.service` 现有调 `searchIndex.refresh` 的位置） | 追加 `embeddingIndex.schedule(postId)` |
| autosave | **不触发**（草稿不向量化） |
| 删除文章 | 无需处理（行级联删除） |
| 每日 cron（`@nestjs/schedule`，凌晨低峰） | 扫 `status='published' AND (embedding IS NULL OR embedding_hash <> 当前口径hash OR embedding_model <> 当前模型)` 的文章，串行补齐；兼作失败重试与换模型后的全量重算通道 |

`schedule()` 实现：进程内 Map 做 per-post trailing 防抖（60s），到期后串行 worker 执行；
执行前比对 `embedding_hash`，相同则跳过。**失败只记日志绝不抛出**——与 `SearchIndexService` 同一条铁律。

进程重启丢失待办队列没关系：cron 兜底扫描保证最终一致。这是"无新中间件"约束下的标准取舍。

**写入**：`$executeRaw` 一条 UPDATE 写四列（embedding 以 `[...]` 字面量参数化传入，Prisma 7 driver adapter 下用 `Prisma.sql` 拼 `::vector` cast，落地时以实测为准）。

### 1.3 混合搜索（关键词 + 语义，RRF 融合）

改造 `SearchService.search()`，契约（`packages/shared/src/search.ts`）**不破坏现有字段**，只增不改：

```ts
SearchResultItemSchema.extend({
  matchKind: z.enum(['keyword', 'semantic', 'both']).optional(),  // 前端可展示"语义相关"角标
})
SearchResultSchema.extend({
  mode: z.enum(['keyword', 'hybrid']).optional(),  // 降级时前端可提示
})
```

执行流程：

1. **并行**发起两路召回（`Promise.all`）：
   - 关键词路：现有 SQL 原样保留（tsquery + 标题 ILIKE 兜底 + ts_rank_cd 排序），LIMIT 20
   - 语义路：先把 `q` 调 provider 算 query embedding（**超时预算 600ms**），再一条 `$queryRaw`：
     `ORDER BY embedding <=> $qvec LIMIT 20`，WHERE 内联**与关键词路完全相同**的可见性条件 + `embedding IS NOT NULL` + 可选 spaceSlug
2. **RRF 融合**（Reciprocal Rank Fusion，k=60）：`score(d) = Σ 1/(k + rank_i(d))`，两路都命中的文章自然靠前；取 top 20
3. 高亮：语义路命中的文章没有 ts_headline 可用，回退为 `summary` 前 120 字符（无 `<mark>`）；关键词路沿用现有哨兵→`<mark>` 管线
4. **降级规则**（任何一条满足即退化为纯关键词，返回 `mode:'keyword'`）：
   - provider 未配置 / query embedding 超时或失败
   - `q` 长度 ≤ 2（短查询语义收益低，省一次 API 调用）
   - 库里没有任何 embedding（冷启动期）

**延迟预算调整**：现有 300ms 告警保留给纯关键词路径；hybrid 路径目标 < 900ms（大头是 query embedding 的网络往返），超时告警阈值单独设。搜索页前端对 hybrid 模式加轻量 loading 态。

**RRF 融合函数抽成纯函数 `rrf-fuse.util.ts` + vitest 单测**（项目惯例：util + spec 同目录）。

### 1.4 相关文章推荐

新端点（挂在现有 `SpacesController` 路由族下，读侧走 RSC）：

```
GET /api/spaces/:spaceSlug/posts/:postSlug/related
→ RelatedPostsDto { items: RelatedPostItem[] }   // 最多 5 条
```

- 候选集：与搜索同口径的可见性 SQL（匿名只看公开；登录额外命中自己的空间），排除本文
- 排序：本文有 embedding → `embedding <=> 本文向量` 余弦近邻 top 5；
  本文无 embedding（草稿/未配置/冷启动）→ **确定性回退链**：同系列相邻文章（seriesOrder 前后）→ 共享标签数降序 → 同空间最新，凑满 5 条
- 返回字段：`id / title / slug / spaceSlug / spaceName / publishedAt / summary`（摘要截断 80 字符）
- 契约放 `packages/shared/src/posts.ts`；前端在文章详情页正文末尾、系列导航之后加 `related-posts.tsx` 卡片组（复用现有文章卡片视觉语言，横排 2 列、移动端 1 列）
- 草稿页不展示推荐（草稿无向量且内容未定形）

### 1.5 前端与验收要点

- 搜索页（`app/search/`）：结果项按 `matchKind` 加"语义"角标；`mode:'keyword'` 且 provider 已配置时不提示（降级是常态，不打扰用户）
- 文章页：`related-posts` 为 RSC 组件，SSR 直出，无客户端请求
- **验收红线**（进 `scripts/verify-api.sh`）：
  - 匿名搜索/相关推荐结果中绝不出现私密空间、私密文章、草稿（构造跨用户夹具断言，参照既有 PRIV_POST_ID 教训：必须另建私密空间文章）
  - provider 未配置时搜索行为与现在完全一致（回归断言）
  - 发布文章后（mock provider）embedding 四列被正确写入；hash 相同时不重复调用

## 2. AI 辅助写作（克制版）

### 2.1 原则

1. AI 是**表单旁边的一个按钮**，不是新页面、不是对话流
2. 产出永远是"建议值"：摘要回填输入框可再编辑、标签以可勾选 chip 呈现、周报落到草稿箱
3. 服务端按 `postId` 取内容并校验归属，**前端不传正文**（省流量、防越权、避免把他人内容混进 prompt）
4. 未配置 AI 时所有入口隐藏（feature flag），配置了但调用失败时按钮报错可重试，不影响任何既有功能

### 2.2 AiModule 与配置

新增 `apps/api/src/modules/ai/`：

- `ai-provider.service.ts`：OpenAI 兼容 `/chat/completions` 客户端；`AI_API_BASE` / `AI_API_KEY` / `AI_MODEL` 三个环境变量；未配置 = 模块关闭态
- `ai.controller.ts`：整体 `SessionGuard`，每端点独立限流 **10 次 / 60s / 用户**（内存桶，键用 userId，沿用登录限流"不依赖 IP"的思路）
- 输入护栏：正文截断 24k 字符；prompt 模板固定在服务端（`ai-prompts.ts` 常量），用户输入只作为数据段拼入，不接受自定义指令
- feature flag：新增轻量公开端点 `GET /api/features → { ai: boolean, semanticSearch: boolean }`（只反映"是否配置"，不含密钥信息），前端布局层取一次，控制按钮显隐

**数据出境说明**（写进 deploy.md）：启用 AI 即意味着文章/日记内容会发送到所配置的第三方 API；
provider 可指向自托管模型（Ollama / vLLM 的 OpenAI 兼容端点），敏感部署建议自托管。此决策由部署者通过环境变量做出，代码不内置任何默认外部地址。

### 2.3 能力一：一键摘要

```
POST /api/ai/summary { postId } → { summary: string }   // ≤ 120 字
```

- 校验 post 归属当前用户；取 title + contentMd（截断）
- prompt 要点：中文、一段话、不超过 120 字、不夸大不编造、直接输出摘要文本
- 前端：编辑器 `meta-panel.tsx` 的摘要输入框旁加"AI 生成"按钮 → loading → 回填输入框（走现有 autosave 落库），**不直接覆盖已填写的摘要**：已有内容时弹确认（复用现有 AlertDialog，注意既有教训：Action 里不要 preventDefault）

### 2.4 能力二：标签建议

```
POST /api/ai/tags { postId } → { existing: TagDto[], suggested: string[] }
```

- 服务端把**该空间现有标签列表** + 文章标题/正文一起给模型，要求：优先从现有标签中选（返回命中的 TagDto），确有必要才建议 ≤ 3 个新标签名
- 前端：`tag-input.tsx` 旁"AI 建议"按钮 → 弹出 chip 组，existing 直接可勾选加入，suggested 勾选后走现有标签创建流程；**不自动创建任何标签**

### 2.5 能力三：journal 周报 / 月报总结

见第二部分 §4.3——它是 AI 能力与转化链路的交点，端点与交互统一放在 journal 侧描述。

---

# 第二部分 · 「记录 → 沉淀 → 发布」链路（方向二）

## 3. journal 一键生成文章草稿

### 3.1 API

```
POST /api/journal/to-post
{
  days: string[],          // 'YYYY-MM-DD'，1~31 个，允许不连续（时间线上勾选）
  spaceId: string,         // 必须是当前用户自己的空间
  title?: string,          // 缺省自动生成
  includeTodos: boolean    // 默认 true
}
→ PostDto                  // status=draft, visibility=private（与编辑器新建文章同默认）
```

- 挂 `JournalController`（已整体 SessionGuard），契约放 `packages/shared/src/journal.ts`
- 校验：days 去重排序、日期格式与范围（复用 `day.util.ts` 的 Asia/Shanghai 口径）、spaceId 归属、单次 ≤ 31 天
- 幂等性：**不做**自动去重（同一批天可以反复生成不同草稿，写作场景合理）；返回的 PostDto 带 slug，前端直接跳编辑页

### 3.2 内容组装规则（确定性拼接，v1 不经过 AI）

抽纯函数 `journal-to-post.util.ts` + vitest 单测（项目惯例）：

```markdown
# {title}                        ← 标题不进正文，仅示意结构

## 12月1日 周一

{entry.contentMd 原文}

**当日待办**
- [x] 09:00–10:30 写周报
- [ ] 20:00 读书

## 12月3日 周三
...
```

- 每天一节：`## M月D日 周X`（周几由 day.util 计算）；跳过无记录的天（勾选了但当天无 entry → 忽略）
- 待办按 `sortOrder` 排列，`done` 映射 checkbox，有时刻的加 `HH:mm–HH:mm` 前缀（只有开始时刻则只写开始）
- 默认标题：单天 → `YYYY年M月D日 记录`；多天 → `M月D日–M月D日 记录`
- slug 走现有 `lib/slug.ts` 同款生成逻辑（服务端 posts.service 已有），冲突自动加后缀
- **图片**：journal 正文里的 `/api/images/:id` 引用原样保留——图片与文章同属一个 owner，可见性模型不变；
  发布时沿用 posts 管线现有的图片可见性同步逻辑（`image-visibility.util.ts`），转化本身不改任何图片状态
- 全部天都没有内容且不含待办 → 400（空草稿无意义）

### 3.3 前端交互

- `day-timeline.tsx` 的时间线节点加多选模式：头部"整理成文"按钮 → 节点出现 checkbox → 底部浮出操作条（已选 N 天 / 选择目标空间下拉 / 是否含待办 / 生成草稿）
- 目标空间下拉只列**当前用户自己的空间**（与顶栏空间切换器同口径）
- 生成成功 → `router.push('/{spaceSlug}/posts/{slug}/edit')`，toast 提示"已生成草稿，原文记录保持不变"
- journal 原数据**只读消费，零修改**——转化是复制不是搬运，用户记录永远完整

## 4. 回看体系：热力图、月度回顾与 AI 周报

### 4.1 统计 API（热力图数据源）

```
GET /api/journal/stats?from=YYYY-MM-DD&to=YYYY-MM-DD   // 跨度 ≤ 366 天
→ JournalStatsDto {
    days: [{ day, hasEntry, checkedIn, todoTotal, todoDone }],
    totals: { activeDays, checkedInDays, todoDone, todoTotal }
  }
```

- 一条聚合 SQL（`daily_entries` LEFT JOIN `todo_items` GROUP BY day），按 userId 隔离
- 无记录的天不返回行，前端按日历补零

### 4.2 打卡热力图

- 新组件 `components/journal/streak-heatmap.tsx`：GitHub 风格年视图（53 列 × 7 行），色阶 4 档
  （无记录 / 有记录 / 有打卡 / 打卡且待办全清），用现有主题 CSS 变量取色——**注意既有教训：OKLCH 下不要用 color-mix 与 transparent 混合**，色阶用预定义的显式 token
- 挂在 `/journal` 总览页 `stats-bar.tsx` 下方，默认展示最近 26 周，可展开全年
- 点击格子 → 跳转该天的时间轴锚点（复用现有 day-picker / timeline 定位逻辑）
- RSC 取数（`lib/api/public.ts` 加 `getJournalStats`），格子 hover 提示为纯 CSS title，无客户端状态

### 4.3 AI 周报 / 月报（AI × 转化链路的交点）

```
POST /api/ai/digest
{ from: string, to: string }        // ≤ 31 天，journal 数据
→ { markdown: string }              // 总结正文，不落库
```

- 服务端取该用户区间内 entries + todos，拼成结构化素材（日期 / 正文 / 待办完成情况）交给模型
- prompt 要点：按主题归纳而非流水账、突出完成与未完成、不编造未记录的事实、输出 Markdown
- 前端入口两处：
  1. 热力图上方"AI 总结本周期"按钮（区间 = 当前视图范围）
  2. §3.3 的"整理成文"操作条里加可选开关"AI 归纳模式"——开启时先调 digest 预览，用户确认后把 markdown 作为正文创建草稿（复用 to-post 端点，加可选 `contentOverride` 字段，服务端校验长度 ≤ 100k）
- 未配置 AI：入口隐藏；调用失败：预览面板报错可重试，**确定性拼接模式永远可用**（AI 是增强不是依赖）

### 4.4 月度回顾页（轻量，不新增路由）

- `/journal` 总览页加"月度回顾"折叠区：本月热力图片段 + totals 统计 + 当月打卡率 / 待办完成率 + "生成月度回顾草稿"按钮（直达 §4.3 流程，区间 = 本自然月）
- 不做独立 `/journal/review/[month]` 路由——现有总览页承载足够，避免页签结构膨胀（现有页签结构：总览 + 工作日志 + 今日待办）

---

## 5. 公共基础设施汇总

### 5.1 新增环境变量（全部可选，缺省 = 功能关闭）

| 变量 | 说明 |
|---|---|
| `AI_API_BASE` | OpenAI 兼容 API 基地址（chat + embedding 共用兜底） |
| `AI_API_KEY` | API 密钥 |
| `AI_MODEL` | chat 模型名（摘要 / 标签 / 周报） |
| `EMBEDDING_API_BASE` | 可选，embedding 单独指向另一服务时覆盖 |
| `EMBEDDING_API_KEY` | 可选，同上 |
| `EMBEDDING_MODEL` | embedding 模型名，**输出维度必须为 1024** |

- 同步更新 `.env.example`（带注释说明维度约束与数据出境提示）、`docker-compose.yml` api 服务 environment 透传、`docs/deploy.md`
- `GET /api/features` 只暴露布尔开关；密钥永不进任何响应 / 日志

### 5.2 新增依赖

| 依赖 | 用途 | 注意 |
|---|---|---|
| `@nestjs/schedule` | embedding 补齐 cron | 纯 JS，无需进 allowBuilds |
| （无其他） | HTTP 调用用 Node 22 内置 fetch；RRF / 组装 / 哈希全部手写纯函数 | 不引 AI SDK，OpenAI 兼容协议足够简单，少一个供应链面 |

### 5.3 迁移清单（按实施顺序）

| # | 迁移 | 内容 | 破坏性 |
|---|---|---|---|
| 1 | `xxxx_posts_embedding` | posts 加 4 列 + HNSW 索引 | 无（纯新增，可空列） |

journal 转化、统计、AI 全部复用现有表，**零新表**。
Reminder：Prisma 7 `migrate dev` 后必须显式 `pnpm db:generate`（既有坑）。

### 5.4 契约变更清单（packages/shared）

| 文件 | 变更 |
|---|---|
| `search.ts` | SearchResultItem 增 `matchKind?`；SearchResult 增 `mode?`（均可选，向后兼容） |
| `posts.ts` | 新增 `RelatedPostItemSchema` / `RelatedPostsDtoSchema` |
| `journal.ts` | 新增 `JournalToPostInputSchema`、`JournalStatsQuerySchema` / `JournalStatsDtoSchema`；Update 类 schema 注意 zod v4 `.partial()` 不剥离 `.default()` 的既有坑，派生自无默认值基座 |
| `common.ts` 或新 `features.ts` | `FeaturesDtoSchema` |
| 新 `ai.ts` | `AiSummaryInput/Result`、`AiTagsInput/Result`、`AiDigestInput/Result` |

## 6. 里程碑与验收

依赖关系：M1 → M2；M3 独立可并行；M4 依赖 M3 的素材组装 + §2.2 的 AiModule。

### M1 · Embedding 地基（后端为主）

- 迁移 + Provider + EmbeddingIndexService + 防抖队列 + cron 补齐
- 验收：mock provider 的单测（hash 跳过 / 失败不抛 / 草稿不算）；配置真实 provider 后发布一篇文章，psql 可见四列写入；未配置时全链路行为与现在逐字节一致

### M2 · 混合搜索 + 相关推荐

- RRF 融合 + 语义路 SQL + 降级 + related 端点 + 前端角标与推荐卡片
- 验收：`rrf-fuse.util.spec.ts`；verify-api.sh 新增断言组——匿名可见性红线（跨用户私密夹具）、降级回归、related 回退链（无 embedding 时同系列优先）；中文同义改写查询（如"怎么部署"vs"上线流程"）能命中语义结果

### M3 · journal 转化 + 回看（不依赖 AI）

- to-post 端点 + 组装纯函数 + 时间线多选 UI + stats 端点 + 热力图 + 月度回顾区
- 验收：`journal-to-post.util.spec.ts`（空天跳过 / 待办格式 / 时刻前缀 / 31 天上限 / 空内容 400）；转化后 journal 原数据逐字段不变；热力图点击定位正确；**本里程碑交付后产品叙事已完整，AI 全部关闭也可用**

### M4 · AI 三能力

- AiModule + features 端点 + 摘要 / 标签 / digest + 前端按钮与确认流
- 验收：未配置时所有入口隐藏、端点 404/501；配置后限流生效（11 次触发 429）；越权 postId 返回 404；摘要不覆盖已填内容；digest → 草稿链路端到端冒烟

每个里程碑完成后跑：`pnpm typecheck` + `pnpm --filter @maple/api exec vitest run` + `pnpm verify:api` + 生产构建。

## 7. 风险与开放问题

| 风险 | 应对 |
|---|---|
| embedding API 延迟拖慢搜索 | 600ms 硬超时 + 无条件降级关键词路；搜索永远可用 |
| 换 embedding 模型 / 维度 | 维度变更需新迁移 + cron 全量重算；`embedding_model` 列保证可识别待重算行 |
| AI 产出质量不稳定 | 全部走"建议 → 确认"流，无自动落库路径；prompt 固定在服务端可迭代 |
| 内容出境合规 | provider 完全由部署者配置，支持自托管端点；deploy.md 明示 |
| Prisma 7 对 vector / HNSW 的声明支持度 | 落地 M1 时先验证 `Unsupported("vector(1024)")` + 索引声明的 migrate diff 行为；若 Prisma 误判索引，参照 trgm 索引的 raw ops 先例或仅迁移维护（schema 注释说明） |
| 长文向量化的 token 成本 | 正文截断 8000 字符 + hash 去重 + 仅已发布文章，成本上界可控 |
| 时间线多选与现有"点节点编辑"交互冲突 | 多选为显式模式（按钮进入 / ESC 退出），常态交互不变 |

**开放问题（实施前确认）**：
1. embedding / chat 供应商选型与预算（决定 `AI_MODEL` / `EMBEDDING_MODEL` 默认推荐值，不影响架构）
2. 相关推荐是否要在匿名端展示"语义相关"标识（当前方案：不展示，matchKind 角标仅搜索页用）