# Mosaic Agent 资产中枢 — 需求说明书

> 版本：v1.0（2026-12）
> 关联文档：[requirements.md](./requirements.md)（主站需求）、[agents.md](./agents.md)（站内智能体）、[database.md](./database.md)
> 状态：需求已对齐，待按里程碑实施（M0–M5，见 §12）

## 1. 背景与产品定位

### 1.1 要解决的问题

用户日常在多个 agent harness（Qoder、Trae、Cursor、Codex、Claude Code、WorkBuddy 等）之间切换工作。调研确认的行业现状：

1. **各家 harness 都有记忆机制，但全部本机私有**：Claude Code Auto Memory 官方明确不跨机器同步；Qoder 记忆存本机；Trae 记忆在 `~/.trae/memory/`。换电脑、换工具 = 资产清零。
2. **内容格式已收敛为三个开放标准**：规则用 `AGENTS.md`（Claude Code 2.1.277 起亦支持）、技能用 `SKILL.md`（agentskills 开放标准）、运行时读写用 MCP（Streamable HTTP + Bearer）。无需为每家做内容适配，只需维护「文件放置位置」映射表。
3. **同类竞品（mem0/OpenMemory、basic-memory、claude-mem、supermemory）只管记忆**，不管规则与技能，且普遍缺失「策展（Manage）」环节——这是记忆类产品噪音积累、最终弃用的头号死因。

### 1.2 产品定位

- **一句话**：Mosaic 是用户所有 AI 工具的「外置海马体」——任何 harness 里产生的值得留下的东西沉淀到 Mosaic；任何一台新机器上的任何 harness，从 Mosaic 恢复工作状态。
- **定位边界**：做「资产的可移植层」，不做「又一个记忆系统」。不替代 harness 原生记忆，各家 Auto Memory 照常工作，Mosaic 负责跨工具、跨机器的部分。
- **与主站的关系**：资产中枢是 Mosaic 的新增能力域，复用现有用户体系、LLM 配置（ChatModelFactory）、RAG 管线（knowledge_chunks + EmbeddingClientService）与 Web 设置中心；不改变主站写作/发布链路。

### 1.3 差异化（相对竞品）

| 能力 | 竞品现状 | Mosaic |
|---|---|---|
| 记忆 + 知识统一 | 只有记忆条目 | 外部 harness 可语义检索用户的文章/日志/便笺（现有 RAG 直接桥接） |
| 策展工作台 | 缺失或简陋 | Web 设置中心天然承载：收件箱、编辑、合并、晋升 |
| 策展智能 | 需另配 LLM key | 复用用户已配置的模型做服务端提炼/去重 |
| 资产类型 | 仅记忆 | 记忆 + 规则 + 技能 + 知识，四类统一模型 |

## 2. 术语表

| 术语 | 定义 |
|---|---|
| **资产（Asset）** | 沉淀到 Mosaic 的可复用内容，四类：记忆 / 规则 / 技能 / 知识 |
| **记忆（Memory）** | 从会话中提炼的结论性条目：偏好、事实、教训。不是会话日志 |
| **规则（Rule）** | 希望每次会话都遵守的稳定约定（代码规范、工作流纪律），标准 Markdown |
| **技能（Skill）** | 封装好的任务流程，标准 SKILL.md 目录（可含 scripts/references/assets） |
| **知识（Knowledge）** | 主站已有内容（posts/journal/notes），不复制，通过检索桥接 |
| **harness** | 驱动 agent 的执行框架/客户端（Qoder、Claude Code、Cursor 等） |
| **PAT** | Personal Access Token，外部 harness 与 CLI 访问 Mosaic 的凭证，每设备一枚 |
| **项目锚点** | 资产的归属项目身份，以 git remote URL 归一化哈希为主键 |
| **常驻层 / 按需层** | 常驻 = 每次会话注入（规则、记忆索引）；按需 = 触发才加载（技能、记忆正文、知识） |
| **托管块** | 渲染进本地文件的标记区间（begin/end），区间内归 Mosaic 管，区间外永不触碰 |
| **策展（Curate）** | 对资产做确认、编辑、合并、晋升、归档的人工把关环节 |
| **晋升** | 记忆被反复验证后升级为规则，从按需层进入常驻层 |

## 3. 用户角色与核心场景

### 3.1 角色

| 角色 | 说明 | 认证方式 |
|---|---|---|
| 资产所有者（登录用户） | 拥有全部资产，Web 端策展 | 现有浏览器会话 |
| 外部 harness | 代表用户读写资产 | PAT（Bearer） |
| mosaic-cli | 代表用户做环境初始化与渲染 | PAT |

资产严格按 userId 隔离，与 knowledge_chunks 同口径。第一期无团队共享。

### 3.2 核心用户故事

| # | 故事 | 验收口径 |
|---|---|---|
| US-1 | 我在 Claude Code 里纠正了 agent 的一个做法，希望它以后在任何工具里都记得 | 会话中 agent 调用 memory.save；下次在 Qoder 里检索能命中该结论 |
| US-2 | 我调教好了一个重构工作流，希望 Cursor 和 Codex 也能用 | 技能存云端，`mosaic sync` 后两家 skills 目录均出现且可触发 |
| US-3 | 我换了新电脑，希望 10 分钟内恢复全部工作状态 | `install → login → sync` 三步后，规则/技能/MCP 配置/记忆检索全部就位 |
| US-4 | 我已经用了半年 Claude Code，历史记忆不想丢 | `mosaic adopt` 扫描本机记忆目录，提炼上云，进待审收件箱 |
| US-5 | agent 自动存的东西我不放心，想把把关 | Web 收件箱批量确认/丢弃；只有 active 资产参与分发 |
| US-6 | 我在外部工具里想查自己写过的某篇技术文章 | harness 调 knowledge.search，语义命中主站文章并返回摘录 |
| US-7 | 某台旧电脑不再用了，担心凭证泄露 | Web 端按设备吊销 PAT，立即失效 |

## 4. 总体设计

### 4.1 资产飞轮

```
捕获 Capture ──→ 策展 Curate ──→ 分发 Distribute ──→ 使用 Use
     ↑                                                 │
     └─────────────────────────────────────────────────┘
```

- **捕获**：skill 引导 agent 在产生值得留下的结论时调用 MCP 写入；服务端统一提炼兜底质量。
- **策展**：新捕获进 pending 收件箱，用户确认后 active；服务端做去重/合并/矛盾标记。
- **分发**：双通道——MCP 管运行时动态读写，CLI 管环境初始化（渲染本地文件）。
- **使用**：harness 消费资产产生新结论，回到捕获。

### 4.2 双通道分工（不可互相替代）

| 通道 | 职责 | 为什么必需 |
|---|---|---|
| 远程 MCP（API `/mcp` 端点，PAT 认证） | 会话中动态读写：记忆存取、知识检索 | 规则/技能文件是静态的，记忆需要实时检索与写入 |
| mosaic-cli | 云端资产渲染为本机原生文件 + 写入各 harness 的 MCP 配置 | MCP 工具不会自动被调用；常驻规则必须落成文件才会每次注入 |

### 4.3 同步模型

- **云端是唯一真相（source of truth），本地渲染文件是派生产物**（类比 `dist/`）。
- 不做双向合并。本地对托管块的改动在下次 sync 时被覆盖（CLI 先展示 diff）；块外内容永不触碰。
- 存量资产通过 `mosaic adopt` 显式导入，不做静默双向同步。

### 4.4 不可妥协的原则

1. **隔离在服务端做**：所有资产读写以 PAT 所属 userId 收窄，SQL 内联过滤，与 knowledge_chunks 同口径。A 的 token 永远搜不到 B 的资产。
2. **密钥零容忍**：密码、API Key、token 等敏感凭据一律拒收——skill 条款 + 服务端模式检测双重防线。这条是记忆类产品的信任生死线。
3. **只有 active 资产参与分发**：pending 条目不出现在渲染产物与检索结果中（策展者本人在 Web 端可见）。
4. **托管块外内容永不触碰**：CLI 渲染不得破坏用户手写内容与其他工具的配置。
5. **索引/提炼失败不阻断捕获**：与主站 RAG 管线同口径，失败记日志，原始素材保底入库。
6. **PAT 通道与浏览器会话完全隔离**：PAT 不能访问会话制 API，MCP/CLI 端点不走 CSRF 双提交（Bearer 即凭证）。

## 5. 资产模型

### 5.1 四类资产与加载经济学

设计基石：**常驻层必须精简，按需层可以丰富**。harness 对常驻内容有硬限制（如 Qoder：AGENTS.md 单文件 24KiB、规则单文件 8KiB），常驻资产膨胀会被截断或挤掉正文。

| 类型 | 层 | 内容举例 | scope | 落地形态 |
|---|---|---|---|---|
| 记忆 | 常驻索引 + 按需正文 | 偏好（"始终用 pnpm"）、项目事实、踩坑教训 | 用户级 / 项目级 | 结构化条目；精简索引可渲染注入，正文走 MCP 检索 |
| 规则 | 常驻 | 代码规范、代理配置、commit 约定 | 用户级 / 项目级 | 标准 Markdown → AGENTS.md / rules 目录 |
| 技能 | 按需 | 重构套路、发布 checklist | 用户级 / 项目级 | SKILL.md 目录 → 各家 skills 目录 |
| 知识 | 按需 | 主站文章/日志/便笺 | 复用现有隔离模型 | 不复制，knowledge.search 桥接 |

### 5.2 记忆条目结构（需求级）

每条记忆至少包含：

- **类别**：`preference`（偏好）/ `fact`（事实）/ `lesson`（教训）
- **标题**：一句话结论（用于精简索引，目标 ≤ 50 token）
- **正文**：完整结论与必要上下文
- **scope**：`user`（跨项目）/ `project`（绑定项目锚点）
- **状态**：`pending`（新捕获待审）→ `active` → `archived`；另有 `stale` 标记（矛盾/过期待复核）
- **来源**：捕获 harness 标识、项目锚点、捕获时间、原始素材（提炼前文本，供策展对照）
- **标签**：可选，自由文本

### 5.3 项目锚点

- 主身份：git remote URL 归一化（去协议/`.git` 后缀/大小写）后的哈希。换目录、换 worktree、换机器均可对上。
- 无 remote 的仓库：按显式项目名绑定；两者皆无时资产归用户级。
- 项目锚点在 Web 端可见、可改名、可合并（同一仓库多 remote 的归一）。

### 5.4 生命周期与晋升

- 捕获 → pending →（用户确认）→ active →（可选）晋升为规则 / 归档。
- **晋升**：active 记忆一键转为同 scope 的规则，进入常驻层；原记忆标记已晋升，避免重复分发。
- 服务端矛盾检测（M6 增强）：同主题新旧结论冲突时打 stale 标记进待审，不自动覆盖。

## 6. 功能需求

### FR-A 资产存储（M0）

| 编号 | 需求 |
|---|---|
| FR-A1 | 统一资产表承载记忆/规则/技能，类型字段区分；记忆专有字段见 §5.2 |
| FR-A2 | 项目锚点表；资产可空绑定（空 = 用户级） |
| FR-A3 | 记忆写入即触发分块索引（复用 knowledge 管线，scope 区分资产来源），失败不阻断 |
| FR-A4 | 规则/技能内容为标准 Markdown / SKILL.md 文本；第一期技能支持单文件形态，完整目录树在 M5 |
| FR-A5 | 所有资产 CRUD 走 userId 收窄；删除为软删或物理删需保证索引同步清理（对齐 notes removeSource 口径） |

### FR-B PAT 认证与管理（M0）

| 编号 | 需求 |
|---|---|
| FR-B1 | 用户可在 Web 设置中心生成 PAT：命名（建议按设备）、可选有效期；明文仅展示一次，服务端存哈希 |
| FR-B2 | PAT 列表展示名称/创建时间/最近使用时间/过期状态；支持吊销，吊销后立即失效 |
| FR-B3 | PAT 仅可访问资产域端点（MCP + CLI 专用 REST），不能访问浏览器会话制 API |
| FR-B4 | 无效/过期/吊销 PAT 一律 401；错误响应不泄露资产存在性 |
| FR-B5 | PAT 端点独立限流（按 token 维度），防止单设备失控刷写 |

### FR-C MCP 运行时通道（M1）

| 编号 | 需求 |
|---|---|
| FR-C1 | API 暴露 Streamable HTTP `/mcp` 端点，Bearer PAT 认证；兼容主流 harness 的远程 MCP 配置写法 |
| FR-C2 | 第一期工具面刻意极简（工具越多模型选择准确率越低），见下表 |
| FR-C3 | memory.search 返回精简目录（每条 ≈ 标题 + 类别 + scope + id，目标 ≤ 50 token/条，条数上限可配），memory.get 才取全文——渐进式披露控制 token 成本 |
| FR-C4 | 检索走语义召回（复用 embedding 管线），无向量配置/维度不符时降级关键词检索，不报错 |
| FR-C5 | knowledge.search 直接桥接现有 KnowledgeSearchService，权限口径不变（仅本人内容） |
| FR-C6 | 所有写调用落审计记录（token、工具、时间、结果概要），审计失败不阻断 |
| FR-C7 | 交付「各 harness 接入配置速查」文档：Claude Code / Codex / Cursor / Qoder / Trae 的 URL + header 配置写法 |

**第一期 MCP 工具面**：

| 工具 | 输入（需求级） | 行为 |
|---|---|---|
| `memory.save` | 原始素材文本、可选类别/scope/项目标识 | 经服务端提炼后以 pending 入库（无 LLM 配置时原样入库）；返回条目 id 与状态 |
| `memory.search` | 查询文本、可选类别/scope 过滤、条数上限 | 语义/关键词检索 active 记忆，返回精简目录 |
| `memory.get` | 条目 id（支持批量） | 返回全文；非本人条目返回不存在 |
| `knowledge.search` | 查询文本、条数上限 | 桥接主站 RAG，返回内容摘录与来源引用 |

规则/技能的 MCP 读取工具（rules.get / skills.list）为二期可选——第一期规则/技能经 CLI 落文件即生效，不依赖 MCP 读取。

### FR-D 捕获闭环（M2）

| 编号 | 需求 |
|---|---|
| FR-D1 | 官方捕获 skill `mosaic-remember`（标准 SKILL.md），随接入速查分发；指导 agent 在「用户纠正做法 / 踩坑后找到解法 / 确定约定」时调用 memory.save，而非每轮都存 |
| FR-D2 | skill 明确红线：不存密钥凭据；来自 Mosaic 注入的上下文不得再次保存（防递归污染） |
| FR-D3 | 服务端提炼：save 的原始素材经用户已配置 LLM 做提取/规范化/去重/与既有记忆合并；产出 pending 条目 |
| FR-D4 | 去重口径：同一事实重复保存不产生重复条目（语义相似 + 同 scope 判重，命中则合并/更新而非新增） |
| FR-D5 | 服务端密钥模式检测：命中常见凭据模式（API key、私钥块、password= 等）拒收并返回明确错误 |
| FR-D6 | 无 LLM 配置时降级：原样入库 pending，不阻断捕获；Web 端提示「未配置模型，提炼不可用」 |
| FR-D7 | 捕获入口统一为同一 API；二期 hooks 只是新增触发器，不改契约 |

### FR-E CLI 与分发渲染（M3 / M5）

| 编号 | 需求 |
|---|---|
| FR-E1 | 新包 mosaic-cli，命令面：`login`（PAT 录入，存本机用户配置目录）、`sync`、`status`、`adopt`（M5） |
| FR-E2 | 项目识别：git remote 归一化匹配云端锚点；无 remote 按显式项目名；支持 `--project` 覆盖 |
| FR-E3 | sync 将云端 active 资产渲染为本机文件，映射表见下；映射表可扩展，新 harness 只加表项不改内容层 |
| FR-E4 | 渲染进共享文件（AGENTS.md 等）用托管块标记；块外内容永不触碰；块内本地改动下次 sync 覆盖，覆盖前展示 diff |
| FR-E5 | sync 幂等：重复执行产物一致；无变更时明确提示「已是最新」 |
| FR-E6 | sync 同时为检测到的 harness 写入 MCP 配置（URL + PAT 引用）；只合并 mosaic 条目，不覆盖其他 server 配置；PAT 不明文写入共享配置文件（用环境变量引用或用户级配置） |
| FR-E7 | 常驻渲染产物有预算护栏：记忆索引 + 规则合计超阈值（默认 8KB/文件）时告警并建议晋升/归档，不静默截断 |
| FR-E8 | `status` 展示：登录态、当前项目锚点、云端资产计数、本地渲染产物与云端的差异摘要 |
| FR-E9 | `adopt`（M5）：扫描本机 Claude Code / Qoder 记忆目录与 rules 文件，提炼上云（走 FR-D3 同一管线），全部进 pending；扫描范围与结果先预览后执行 |
| FR-E10 | 完整 SKILL.md 目录支持（M5）：scripts/references/assets 云端存储与渲染对齐，渲染后脚本可执行权限保留 |

**渲染映射表（第一期目标 harness）**：

| 资产 | Claude Code | Codex | Cursor | Qoder | Trae |
|---|---|---|---|---|---|
| 规则 + 记忆索引 | AGENTS.md 托管块 | AGENTS.md 托管块 | AGENTS.md + `.cursor/rules/*.mdc` | AGENTS.md + `.qoder/rules/*.md` | `.trae/rules/*.md` |
| 技能 | `~/.claude/skills/` | `~/.codex/skills/` | `.cursor/skills/` | 对应 skills 目录 | `~/.trae/skills/` |
| MCP 配置 | 用户级 MCP 配置 | `~/.codex/config.toml` | `~/.cursor/mcp.json` | 对应 MCP 配置 | 对应 MCP 配置 |

> 注：各 harness 目录与配置格式以实施时官方文档为准，映射表集中维护、随版本演进更新；内容层永远标准格式，格式漂移只改表。

### FR-F Web 策展工作台（M4）

| 编号 | 需求 |
|---|---|
| FR-F1 | 设置中心新增「Agent 资产」区，容器与页头复用 layout.tsx + SettingsHeader 现有规范 |
| FR-F2 | 待审收件箱：pending 列表，展示提炼结果与原始素材对照、来源（harness/项目/时间）；支持单条与批量确认/丢弃 |
| FR-F3 | 记忆管理：active/archived 列表，按类别/scope/项目筛选；编辑、归档、删除 |
| FR-F4 | 晋升：active 记忆一键转为同 scope 规则；原记忆标记已晋升 |
| FR-F5 | 规则/技能管理：列表 + Markdown 编辑；技能第一期单文件编辑，M5 支持目录树 |
| FR-F6 | PAT 管理页（FR-B1/B2 的载体） |
| FR-F7 | 项目锚点管理：列表、改名、合并 |
| FR-F8 | 收件箱确认率可观测（确认数/捕获数统计展示），作为产品质量信号 |

### FR-G 知识桥接（M1）

| 编号 | 需求 |
|---|---|
| FR-G1 | 外部 harness 经 knowledge.search 检索本人 posts/journal/notes，返回摘录 + 来源（标题/类型/可定位引用） |
| FR-G2 | 不复制知识内容进资产表；检索实时走现有 KnowledgeSearchService |
| FR-G3 | 权限与主站完全一致：仅本人内容，私密空间文章不外泄 |

## 7. 非功能需求

### 7.1 安全与隐私

- 密钥拒收双重防线（FR-D2/D5）；资产内容不做任何公开分享通道。
- PAT 哈希存储、明文一次性展示、可吊销、可过期；审计记录写调用。
- MCP/CLI 端点独立限流；PAT 错误响应不泄露存在性。
- 资产检索 SQL 内联 userId 过滤（对齐 knowledge_chunks 的 ADR 口径）。

### 7.2 Token 经济学

- 检索渐进式披露：目录 → 全文两段式（FR-C3）。
- 常驻渲染预算护栏（FR-E7）；记忆索引条目标题 ≤ 50 token 目标。
- 技能按需加载（SKILL.md 渐进披露天然支持），不进常驻层。

### 7.3 可靠性

- 提炼/索引失败不阻断捕获（原则 5）；降级路径明确（无 LLM → 原样入库；无向量 → 关键词检索）。
- sync 幂等、可重复执行；渲染失败单文件报错不中断整批。
- 复用现有进程内防抖 + 兜底 timer 模式，不引入新中间件（Redis/队列）。

### 7.4 兼容性

- 远程 MCP 用 Streamable HTTP + Bearer，为所有目标 harness 的最大公约数；OAuth 浏览器授权为二期增强。
- 内容层只用三个开放标准（AGENTS.md / SKILL.md / MCP），harness 差异收敛在映射表。
- CLI 支持 macOS / Linux；Node ≥ 22（对齐主站 engines）。

## 8. 明确不做（第一期）

1. **全量会话捕获/压缩**（claude-mem 路线）——重、噪音大、隐私面大；存「提炼后的结论」，不存对话流水。
2. **图数据库 / 复杂记忆推理**——行业架构未收敛，pgvector + 全文混合召回足够。
3. **双向文件同步**——只做云端→本地渲染 + adopt 显式导入。
4. **团队共享资产**——另一个权限模型，单独立项。
5. **替代 harness 原生记忆**——Mosaic 是叠加层。
6. ** hooks 强制捕获**——二期按捕获率数据决定（M6）。
7. **OAuth 授权流**——二期体验增强（M6）。

## 9. 验收标准（里程碑红线）

| 里程碑 | 红线 |
|---|---|
| M0 地基 | 迁移成功；PAT 调通受保护试点端点；错误/过期/吊销 token 均 401；浏览器会话链路回归不受影响 |
| M1 MCP | ≥2 个真实 harness（Claude Code + Qoder）完成 save→search→get 全链路；无向量配置降级不报错；跨用户隔离验证通过 |
| M2 捕获 | 真实工作一周自然产生 ≥10 条 pending 且噪音可接受；重复事实不产生重复条目；含密钥内容被拒收 |
| M3 CLI | 干净目录 sync 后，Claude Code 与 Qoder 首会话即体现云端规则与已知偏好；重复 sync 幂等；托管块外手写内容不被破坏 |
| M4 策展 | 收件箱确认率可观测；晋升后的规则下次 sync 出现在渲染产物；全流程不碰数据库 |
| M5 迁移 | 「用过半年 Claude Code」的机器 adopt 后历史偏好在新 harness 可见；带脚本 skill 渲染后在两个 harness 可触发 |

## 10. 验证指标（三个核心假设）

| 假设 | 指标 | 检验点 | 不达标对策 |
|---|---|---|---|
| 捕获可行 | 一周 ≥10 条有效记忆（非噪音） | M2 结束 | 修 skill 措辞/提炼质量；仍不足则上 hooks（M6） |
| 分发无缝 | 新机器 sync 后首会话即生效 | M3 结束 | 修映射表/常驻注入位置 |
| 质量可控 | 收件箱确认率 >50% | M4 运行两周 | 优先修服务端提炼，而非加功能 |

## 11. 风险与开放问题

### 风险（按序）

1. **记忆噪音积累导致弃用**（头号死因）——对策：服务端提炼（FR-D3）+ 收件箱把关（FR-F2）为生死线，不可砍。
2. **skill 引导捕获率不足**（依赖模型自觉）——对策：预期管理 + M6 hooks 兜底；架构上捕获入口统一，hooks 零重构接入。
3. **harness 格式漂移**——对策：内容层永远标准格式，漂移只改映射表。
4. **常驻上下文膨胀**——对策：预算护栏 + 晋升/归档机制 + 渐进披露。

### 开放问题（实施前需确认）

| # | 问题 | 倾向 |
|---|---|---|
| OQ-1 | 记忆索引是否默认渲染进常驻层，还是仅规则常驻、记忆全走 MCP 检索？ | 默认渲染精简索引（条数上限），可配置关闭 |
| OQ-2 | CLI 包名与发布渠道（npm 公网 / 私有 registry / 仅仓库内使用） | 先仓库内 `pnpm --filter` 使用，验证后再发布 |
| OQ-3 | adopt 扫描是否包含 Cursor/Trae 存量（第一期只列了 Claude Code/Qoder） | 映射表可扩展，首期两家验证后补齐 |
| OQ-4 | 服务端提炼用哪个模型（用户默认聊天模型 or 单独指定轻量模型） | 复用用户默认模型，M6 再考虑专用配置 |

## 12. 里程碑概览

详细 Roadmap 见会话规划（M0–M5 约 12–15 个工作日）：

```
M0 资产地基（数据模型 + PAT）        1–2d
M1 MCP 运行时通道（save/search/get + knowledge 桥接）  2–3d
M2 捕获闭环（skill + 服务端提炼）    2d
M3 CLI 与分发渲染（login/sync/status）  3d
M4 Web 策展工作台（收件箱/晋升/PAT 页）  2–3d
M5 迁移收尾（adopt + 完整 SKILL.md + 文档）  2d
─────────────────────────────────────
M6+ 增强期（验证后排期）：hooks 兜底 / 矛盾检测 / OAuth / 会话时间线 / 团队版
```

排序逻辑：先「存得进、取得出」（M0–M2），再「铺得开」（M3），最后「管得住、搬得走」（M4–M5）。M2 结束即可在真实 harness 中日常使用并验证价值。

## 13. 变更记录

> 本章节追加于原需求正文之后。正文（§1–§12）为立项时的历史基线，保留不改；架构演进以本章节为准。

### 2026-12-24：纯 CLI 架构定型

| 变更项 | 说明 |
|---|---|
| **MCP 接入层移除，改为纯 CLI 模式** | 原规划的远程 MCP 通道（FR-C，`/mcp` Streamable HTTP 端点与 memory.* 工具面）不再实现；harness 通过 skill 文件学会用法后直接调用 `mosaic` 子命令读写云端资产，PAT 经 Bearer 头直达 REST API。CLI 成为资产中枢的唯一编程接口 |
| **CLI 升级为全资产管理** | CLI 命令面从 `login / sync / status / adopt` 扩展至覆盖 memory / rule / skill 三类资产的完整 CRUD 与 push/pull（本地目录 ↔ 云端双向），并新增 `knowledge search` 个人知识库检索；实现细节见 [cli-guide.md](./cli-guide.md) |
| **资产 Web 入口迁移至 `/assets`** | 原挂在设置中心的 `/settings/assets` 升级为顶级路由 `/assets`（含 memories / rules / skills / projects / tokens 五个子页），PAT 管理入口随之变为 `/assets/tokens` |
| **新增快照式版本控制** | 资产创建即写初始版本快照，内容与附属文件每次变更自动落新版本；每资产最多保留 100 个版本（超出裁剪最旧）；CLI 提供 `skill versions / diff / rollback`，回滚前自动快照、始终可撤销 |
| **新增四维来源追踪** | 资产新增 `sourceUrl`（外部引用）、`generationMethod`（ai / human / imported / derived）、`derivedFromId`（派生来源）与 `authorName / authorUrl`（原作者署名）来源字段，经 `PATCH /api/assets/:id/source` 独立更新、不触发内容快照；`.mosaic.json` 同步承载这些字段 |
| **PATCH/DELETE 资产端点开放 PAT 通道** | `PATCH /api/assets/:id` 与 `DELETE /api/assets/:id` 由 SessionGuard 改为 AnyAuthGuard 双通道（PAT 或会话），CLI 完整 CRUD 不再依赖 Web 端补操作 |