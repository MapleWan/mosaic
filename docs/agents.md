# Mosaic 智能体（Agents）设计与实现说明

> 适用范围：平台骨架 + 主智能体 + **两个子智能体（每日记录管家 journal-keeper、知识馆员 knowledge-seeker）**。
> 平台的名字取自马赛克：一块块能力（工具 / 子智能体）拼成同一个入口。
>
> 相关文档：需求见 `docs/requirements.md`，部署与环境变量落地见 `docs/deploy.md` 4.4 与 4.5，
> 表结构总览见 `docs/database.md`。

---

## 一、这一期做了什么、没做什么

**已经能跑通的链路**：登录用户从主站顶栏（或右下角浮层）发一句话 → 服务端以 LangGraph
`StateGraph` 编排一次 run → `intake` / `supervisor` 决定交给谁 → 执行者调用工具 →
逐 token 流式回吐 → run 与会话落库 → 刷新页面后按同样顺序回放。

**子智能体（已交付两个）**：`journal-keeper`（每日记录管家）负责待办、日志与打卡：
它既能读（今天的待办与日志、历史记录、固定待办模板、当天的文章动态），
也能写（新增 / 推荐待办、生成日志、改与删待办、打卡、套用模板）——
但**所有写入都只生成待用户确认的提案**，用户点「批准执行」之后才真正落库。
`knowledge-seeker`（知识馆员）是纯只读的检索员：用户凭印象找自己写过 / 记录过的内容时，
supervisor 把问题交给它，它用 `knowledge.search` 在文章正文 / 日志 / 便笺里语义检索，
必要时 `posts.read` 深读原文，回答带出处（标题与日期）。

**刻意没有做的**（不是遗漏，是范围）：

| 未做 | 现状 | 接的时候要先动哪里 |
| --- | --- | --- |
| 子智能体的显式选择入口 | 前端可以显式点名智能体（`requestedAgentKey`），但工作台 UI 还没有「选一个智能体」的下拉 | `apps/web/components/agents/` 里把 catalog 的 items 渲染成选择器 |
| 全站（跨用户）知识检索 | 馆员只查所有者自己的库 | 预留了 `knowledge_chunks.scope` 列；开 public 库需要新的权限面与索引策略，检索工具往馆员身上加 |
| 管理后台的用量看板 | admin 只有站点开关一个入口 | `GET /api/agents/usage` 是按当前用户统计的，做全站看板需要新端点 |
| 长期记忆 / 评测 / 可观测平台 | 无 | — |

---

## 二、代码地图

```
packages/shared/src/
├── agents.ts                    # 契约：AGENT_LIMITS、DTO、输入 schema、ErrorCode 对应关系
└── agent-events.ts              # SSE 事件 union（zod），前端解析与后端发出共用一份

apps/api/src/modules/agents/
├── agents.controller.ts         # 9 个端点；SSE 手写 res.write（不用 @Sse）
├── agents.service.ts            # 只读/窄写：catalog、历史、用量、提案、取消
├── agents-enabled.guard.ts      # 站点总开关 → 404
├── agents.module.ts
├── graph/
│   ├── supervisor.graph.ts      # StateGraph 装配（5 节点 + 条件边）
│   ├── supervisor.state.ts      # StateAnnotation：消息、plan、budget、stopReason…
│   ├── supervisor.graph.spec.ts
│   ├── nodes/{intake,supervisor,worker,propose,finalize}.ts
│   ├── events.ts                # emitEvent：图内写自定义事件的唯一出口
│   ├── trim.ts                  # 历史裁剪（进模型前）
│   ├── usage.ts                 # 从 AIMessage 读 token 用量
│   └── deps.ts                  # SupervisorRunDeps：一次 run 的依赖注入面
├── registry/
│   ├── index.ts                 # DIRECT_AGENT / SUB_AGENTS / 能力清单文本
│   ├── types.ts                 # AgentDefinition
│   ├── create-agent.ts          # 按定义装配 agent（读工具 + 提案工具）
│   ├── assistant/assistant.agent.ts   # 主智能体：工具集是显式白名单（只挂 getToday）
│   ├── journal-keeper/journal-keeper.agent.ts   # 每日记录管家
│   ├── knowledge-seeker/knowledge-seeker.agent.ts   # 知识馆员（纯只读检索）
│   └── supervisor/
│       ├── supervisor.prompt.ts   # 路由 prompt 与路由结论的 schema
│       └── route.ts               # 路由工具声明 + 参数宽松解析 + 纯文本兜底
├── runtime/
│   ├── agent-runner.ts          # 装配 → 预算 → 并发 → 跑图 → 收尾（唯一退场路径是 finally）
│   ├── agent-context.ts         # ctx 组装点：身份只能来自 viewer
│   ├── budget.ts / budget.spec.ts
│   ├── concurrency.ts / concurrency.spec.ts
│   ├── checkpointer.ts          # PostgresSaver + 独立 pg 池
│   ├── audit.service.ts         # agent_runs / agent_steps 落库
│   ├── proposal-executor.ts / proposal-executor.spec.ts
│   └── preview.ts               # 审计与事件的截断口径
└── tools/
    ├── define-agent-tool.ts     # 一份定义同时喂给模型（LangChain tool）和服务端（confirm/kind）
    ├── registry.ts              # AGENT_TOOLS 常量数组 = 唯一的工具清单
    ├── journal.tools.ts         # journal.*：4 个只读 + 6 个待确认写
    ├── posts.tools.ts           # posts.listActivity / posts.search / posts.read（都只读）
    ├── notes.tools.ts           # notes.listActivity（只读）
    ├── knowledge.tools.ts       # knowledge.search（个人知识库语义检索，只读；带引用卡载荷）
    ├── tool-context.ts          # AgentToolContext + assertToolContext
    └── define-agent-tool.spec.ts

apps/web/
├── app/agents/{page,layout,loading}     # 完整工作台
└── components/agents/
    ├── agent-workspace.tsx      # 工作台页面形态
    ├── agent-launcher.tsx       # 全站右下角浮层（Sheet）
    ├── agent-chat.tsx           # 对话内核：两种形态共用
    ├── chat-model.ts            # 事件 → 消息条目（直播与回放同一套 reducer；timeline 按事件顺序交错正文段与工具调用）
    ├── agent-message.tsx / agent-tool-trace.tsx / agent-run-status.tsx
    ├── knowledge-citations.tsx  # 知识库引用卡：knowledge.search 命中的出处，整卡可点跳原文
    ├── agent-conversations.tsx  # 会话列表
    └── proposal-card.tsx        # 提案卡片（等写工具接入后才会出现）
```

---

## 三、一次 chat 的时序

```
POST /api/agents/chat
  └─ SessionGuard → AgentsEnabledGuard → Throttle(10 次/分钟/用户) → ZodValidationPipe
      └─ AgentRunner.stream
          1. 取 userId（未登录 401，走不到后面）
          2. 并发闸门 tryAcquire  ── 失败 → 429 AGENT_BUSY + Retry-After
          3. 日配额检查            ── 用完 → 429 AGENT_BUDGET_EXCEEDED
          4. 解析模型配置          ── 没有 → 503 AGENT_MODEL_UNAVAILABLE
          5. 解析/新建会话（thread_id = conversationId）
          5b. 提问配图落图片库（data URL → sharp 校验 → 私有图记录，快照写进 run）
          6. audit.openRun → inFlight.set(runId)     ← 从这里起可被 cancel
          7. 跑图，事件逐帧 res.write
          8. audit.closeRun + touchConversation
          9. finally: inFlight.delete + lease.release
```

**红线：能在开跑前判出来的失败，一律以普通 JSON 错误返回。** 只有进了图之后的失败才用
`run.failed` 事件表达。前端因此不需要「对着一条已打开的流猜错误」。

**图片提问**：请求体里的 `attachments` 是客户端压过的 data URL（长边 ≤1280）。图片库默认
private，外部模型端点抓不到那个地址，所以字节必须内联进 `HumanMessage` 的 `image_url` 块；
落库的是图片库快照（id / url / 尺寸），`input_attachments` 只存快照，会话回放据此还原
用户气泡。图片本身也进用户的图片库，因此删除该用户前要先清图（与既有口径一致）。

图内节点：

- `intake` —— 接进 state 并尽量当场定路由。三条 fast-path，`SUB_AGENTS` 为空时必然 direct，
  **一次模型调用都不多花**。
- `supervisor` —— 唯一有权决定「这轮交给谁」的地方。`intake` 已定 plan 时它一步不做；
  路由失败一律降级 direct（路由是优化项，不能因为一次解析失败就把用户请求打回）。
  路由结论**不走 `withStructuredOutput`**：它的基类实现要求 tool_call 参数严格符合 zod schema，
  而实测 MiniMax（OpenAI 兼容端点）会把参数写成裸字符串 `"journal-keeper"`，
  在它那里就变成一次静默降级 —— 子智能体永远不被调用。
  现在由 `registry/supervisor/route.ts` 自己声明路由工具、自己宽松解析
  （对象 / JSON 字符串 / 裸值 / 正文兜底四种形态），next 是否合法仍按候选白名单判定。
  还有一层**纯文本兜底**：端点把 tool_call 参数写成非法 JSON 时，LangChain 会在 `invoke`
  内部就抛错（参数还没到我们手里，宽松解析够不着），这时改为不带工具再问一次
  「只要一个词」，从正文里取候选名 —— 不产生 tool_call，就没有参数可解析。
  两层都失败才降级 direct，并把失败记进审计（`ok=false`）。
- `worker` —— 执行被选中的智能体，把内层流式输出接回外层 SSE。三个 spike 实测出来的约束见该文件注释，
  最关键的一条：**内层 agent 不给 checkpointer**，会话记忆只由外层图承担，避免同一 thread_id 双写漂移。
- `propose` —— 把候选写操作变成待确认提案，**只落库不执行**。一期恒为空跑。
- `finalize` —— 把「为什么停在这里」写成可回放字段（`budget` snapshot + `stopReason`）。

---

## 四、数据模型

自建 5 张表（`apps/api/prisma/schema.prisma`）：

| 表 | 作用 | 关键点 |
| --- | --- | --- |
| `agent_settings` | 用户对某个智能体的个性化（停用 / 指定模型） | `(user_id, agent_key)` 唯一 |
| `agent_conversations` | 会话 | `id` 同时是 LangGraph 的 `thread_id` |
| `agent_runs` | 一次运行 | `status` / `error_code` / `usage` / `input_preview` / `answer`，用户可见正文以此为准 |
| `agent_steps` | 步骤轨迹 | 只存 `preview`（默认 500 字），不存完整正文与凭据 |
| `agent_proposals` | 待确认的写操作 | `(user_id, idempotency_key)` 唯一，`expires_at` |

外加 LangGraph 的 4 张 `checkpoint*` 表（`checkpoints` / `checkpoint_blobs` / `checkpoint_writes` /
`checkpoint_migrations`），**由 Prisma 迁移建表，运行期只读写**。字段级约束、外键删除策略与索引
见 `docs/database.md` 4.16–4.20 与 2.5 节。

> 硬约束：`AgentCheckpointerService` 里绝不允许调用 `PostgresSaver.setup()`。
> 一旦误调，DDL 会跑到请求路径上（并发下互相抢），建表责任就从迁移里被偷走了。
> `checkpoint_migrations` 的 v=0..5 版本行也已随迁移写好。

回放数据的口径：正文一律取自 `agent_runs`（`input_preview` + `answer`），**不是** checkpoint blob ——
后者是 SDK 的内部序列化格式，不该成为对外契约。

---

## 五、六条不能破的不变量

1. **身份只来自 `ctx.viewer`**。`viewer` 不进 LangGraph state（会被 checkpoint 序列化进库），
   也不进工具的入参 schema（会被模型看到、被用户改写）。工具与 ctx 之间靠闭包绑定，
   不走 `config.context` —— spike 证明那条路依赖 SDK 是否做 schema 收窄，静默丢 `viewer` 是最坏的失败形态。
2. **工具不抛异常**。统一返回 `{ ok:false, error, retryable }`，让模型自己决定换路径；
   抛出去会变成 ToolMessage 里的上游堆栈摘要，既污染审计又让模型学到内部细节。
   面向用户的错误文案在 `describeError` 里收敛（404→「没有找到对应记录」、403→「当前账号无权访问该记录」…）。
3. **预算有四道闸**：步数 / 单次 token / 墙钟 / 当日累计。首个触顶的原因会被记住，
   后续更严重的越界不改口；触顶提示由 `BUDGET_STOP_MESSAGE` 给出，是给用户看的话，不出现「预算」这类内部词。
4. **取消是一条正常路径**。客户端断开、关掉浮层、点「停止」都汇成同一个 `AbortController`；
   run 以 `cancelled` + `error_code=CANCELLED` 收尾，已跑完的步骤保留。
   两种取消文案不同（`你取消了这次运行` / `客户端在中途关闭了连接`），但都**不算故障**，
   前端只在 `state === 'failed'` 时画红框。
5. **越权与不存在给同一个 404**。会话、run、提案都是按用户隔离的私有数据；
   查询条件里永远带 `userId`，形态不合法的 id 直接 404 不查库，免得变成一条探测入口。
6. **LLM 外发只走 `safe-fetch`**。`baseUrl` 是不可信输入，且保存时校验一次不够——重定向能把请求
   从公网地址搬到 `169.254.169.254`。所以强制 `redirect:'error'`，并在请求前与响应后各判一次内网。
   详见 `apps/api/src/modules/llm/safe-fetch.ts`。

---

## 六、HTTP 端点

全部 `@UseGuards(SessionGuard, AgentsEnabledGuard)`，**没有任何匿名路径**。
`:id` 必须匹配 `/^c[a-z0-9]{20,32}$/`，否则直接 404（省一次必然落空的查询，也让「乱填」与
「填了别人的 cuid」得到同一个响应）。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/agents/catalog` | 能力清单：智能体、工具、**服务端生效的**预算、每个智能体是否可用及原因 |
| POST | `/api/agents/chat` | SSE 对话；限流 10 次/分钟/用户；200 之后才是流 |
| GET | `/api/agents/conversations` | 会话列表（分页） |
| GET | `/api/agents/conversations/:id` | 会话详情：runs 正序，每条带步骤轨迹与提案 |
| POST | `/api/agents/runs/:id/cancel` | 停止一条正在跑的 run（幂等） |
| GET | `/api/agents/proposals` | 待确认提案 |
| POST | `/api/agents/proposals/:id/approve` | 批准并立即执行 |
| POST | `/api/agents/proposals/:id/reject` | 拒绝（可带备注） |
| GET | `/api/agents/usage` | 今日 token / run 数 / 剩余配额 / 待确认数 |

开跑前可能返回的 JSON 错误：

| 状态 | code | 场景 |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | 消息为空或超长 |
| 401 | `UNAUTHORIZED` | 未登录 |
| 404 | `NOT_FOUND` | 站点开关关闭；会话 / run / 提案不属于你 |
| 429 | `AGENT_BUSY` | 并发闸门（带 `Retry-After`） |
| 429 | `AGENT_BUDGET_EXCEEDED` | 当日 token 配额已用完 |
| 503 | `AGENT_MODEL_UNAVAILABLE` | 没有可用聊天模型配置 |

---

## 七、SSE 协议

- 帧格式：`id: <序号>\nevent: <类型>\ndata: <json>\n\n`，类型见 `packages/shared/src/agent-events.ts`。
- 事件顺序（实际会出现的）：`run.started` → `agent.started` → `tool.call` / `tool.result`*
  → `token`* → `proposal.created`* → `run.finished` | `run.failed`；
  `proposal.created` 带 `args`（即将写入的内容，已做深度截断），供前端渲染提案卡。
- `tool.result` 可带结构化 `payload`（引用卡等展示载荷）：工具声明 `resultPayload` 钩子，
  经 `ToolResultPayloadSchema` 校验后随事件下发并落库 `agent_steps.result_payload`，
  回放里 `AgentStepDto.payload` 同源同形 —— 前端不解析截断的 `resultPreview`。
  目前只有 `knowledge.search` 声明（`kind:'knowledge-citations'`，无命中不发）；
  命中是块级的，载荷生成时按来源去重只留最相关一条，前端每条一行「标题 + 来源类型」可点跳原文。
- 模型步也落载荷（`kind:'answer-text'`，worker 中间件记录该轮模型产出的正文段）：
  回放靠它重建「正文段 ↔ 工具调用」的交错时间线（前端 `timeline`），刷新前后顺序一致；
  supervisor 路由步不带此载荷。旧行无载荷时退回「全文在上、工具在下」；
  重建文本与 `run.answer` 对不上时同样退回，内容完整优先。步骤载荷联合见 `StepResultPayloadSchema`。
- 心跳：每 15 秒 `event: heartbeat`，只保活（长工具调用期间没有任何字节流出，中间层会掐连接），前端忽略即可。
- **不支持断线续传**：POST + fetch 流不会自动重连，事件也没有服务端缓冲。真需要恢复时靠的是
  「run 已落库 → 重新 `GET /conversations/:id` 回放」，而不是重放这条流。
- 响应头带 `Cache-Control: no-cache, no-transform` 与 `X-Accel-Buffering: no`。
  `next dev` / `next start` 的 `/api/:path*` rewrite **已实测逐帧透传**（帧按 0.1s / 1.9s / 3.4s 分批到达），
  不需要额外加 Route Handler 中转；宿主 nginx 仍需 `proxy_buffering off`，见 `docs/deploy.md`。

---

## 八、前端形态与站点开关

两种形态共用同一个对话内核（`agent-chat.tsx` + `chat-model.ts`），差别只在布局：

- `/agents`：单栏完整工作台（会话列表 + 对话 + 建议问 + 今日用量）。
- 全站右下角浮层：Radix Sheet，`dynamic ssr:false`，任何页面可唤起，Esc 关闭即断流（run 以 cancelled 收尾）。

入口出现条件（`app/layout.tsx` 合成）：

```
agentsEnabled = 站点总开关 === true && 已登录
```

未登录看不到入口，也不该为匿名请求去查一次必然 401 的接口。

**开关在哪**：管理后台 → 站点设置 → 智能体（`site_settings.agents_enabled`，迁移默认 **false**）。
关掉时：9 个端点全部 404、顶栏入口消失、右下角浮层不渲染、`BackToTop` 自动落回原位置。
模型配置不在这里，仍由各用户在自己的「设置 → AI 模型」里维护。

---

## 九、扩展指南

### 9.1 加一个只读工具

1. 在 `packages/shared/src/agents.ts` 的 `ToolKeySchema` 允许的空间里定 key（`namespace.action`）；
2. `tools/*.tools.ts` 里 `defineAgentTool({ key, title, description, kind:'read', confirm:'none', schema, run })`；
3. 把它加进 `tools/registry.ts` 的 `AGENT_TOOLS`。

catalog、模型可见工具集、审计、提案执行器都会自动跟上，**主智能体不会自动拿到它** ——
主智能体的工具集是显式白名单（见 `registry/assistant/assistant.agent.ts`），
只读工具默认归子智能体，需要时手动加进白名单。
入参 schema 里永远不要出现 `userId` / `ownerId`——归属一律来自 `ctx.viewer`。
想把结果直接展示给用户（而不只是让模型转述），再声明 `resultPayload` 钩子：
返回值过契约校验后随 `tool.result` 事件下发并落库，前端按 `kind` 渲染（如引用卡）；
不合契约 / 抛异常一律丢弃，不会把主链路带崩。

### 9.2 加一个子智能体

1. `registry/<name>/<name>.agent.ts` 导出 `AgentDefinition`；
2. 塞进 `registry/index.ts` 的 `SUB_AGENTS`；
3. 在 `supervisor.prompt.ts` 的能力清单里给它一句话描述（该文本同时喂给模型和 catalog，两处不会漂移）。

`hasRoutableAgents()` 一旦为真，`intake` 的 fast-path 自动失效，`supervisor` 节点开始产生路由调用；
编排图代码零改动（`supervisor.graph.spec.ts` 里注册假智能体即可证明）。

已落地的例子：`journal-keeper`（每日记录管家），它同时拿到了读工具与写工具——
装配时两者都在模型可见集合里，但写工具走的是 `buildProposalTools`（只登记候选，不执行）；
以及 `knowledge-seeker`（知识馆员），它只有读工具，`sideEffects: 'read'`，永远不会产生提案。

### 9.3 接第一个写工具（Proposal 链）

工具声明 `kind:'write', confirm:'proposal'` 后：它**不会**进模型可直接调用的集合
（`buildAgentTools` 只收 `confirm:'none'`），而是进 `buildProposalTools`——
模型调用它只会把 `{ toolKey, args, summary, idempotencyKey }` 登记成候选，
worker 把候选塞进 `pendingProposals`，`propose` 节点落提案并发 `proposal.created` 事件，
run 以 `awaiting_confirm` 收尾，前端弹 `ProposalCard`。

幂等键 = `sha256(userId | runId | toolKey | 键排序后的 args)`：同一次 run 里重复提交同一动作会复用
同一条提案，不会产生第二个待确认；带上 runId 是为了让下一个 run 重新得到一条新的。

`approve` 的三条安全约束（已在 `proposal-executor.spec.ts` 锁住）：

1. 只为注册表里存在且 `confirm:'proposal'` 的工具执行；
2. 用工具**自己的 zod schema 重新解析**库里的 args，不信任历史形状；
3. 执行用的 ctx 来自点「确认」那一刻的 viewer，而不是产生提案的那个 run；
   状态流转用 `updateMany` 做乐观锁，同一动作被执行两次在库层面就被挡住。

### 9.4 已接入的写工具

| 工具 | 作用 | 备注 |
| --- | --- | --- |
| `journal.addTodos` | 批量追加待办 | 与套用模板共用追加语义：完全相同的未完成项自动跳过 |
| `journal.saveEntry` | 写入日志正文 | `mode` 默认 `append`（追加到已有正文之后），`replace` 只在用户明确要求覆盖时用 |
| `journal.updateTodo` | 改文本 / 完成状态 / 时间 | PATCH 语义，未提供的字段保持不变 |
| `journal.deleteTodo` | 删除待办 | |
| `journal.checkin` | 打卡 / 取消打卡 | 连续天数随之重算 |
| `journal.applyTodoTemplate` | 套用固定待办模板 | |

读工具：`journal.getToday` / `journal.getDay` / `journal.getTimeline` / `journal.listTodoTemplates`
/ `posts.listActivity`（当天动过的文章，只给短摘录，给生成日志当素材）
/ `posts.search`（按标题与摘要在自己空间里定位文章，最多 20 条候选）
/ `posts.read`（某一篇的 Markdown 正文）
/ `notes.listActivity`（当天新增或编辑过的便笺，`createdToday` 区分新建与编辑；生成日志时与 `posts.listActivity` 并列取素材）
/ `knowledge.search`（个人知识库语义检索：文章正文 + 每日记录 + 便笺的分块，最多 10 条命中，无向量配置时降级为关键词匹配）。
管家与馆员都持有 `knowledge.search`，但职责不同：管家用它给生成日志草稿搜料，
「帮我查查我写过 X」这类**纯检索**问题由 supervisor 路由给馆员（见 `supervisor.prompt.ts` 的路由规则）。

文章那三个工具是一条链：`listActivity`（只看当天）或 `search`（不限日期）先拿到 id，再用 `posts.read` 读正文；
都不碰别人的空间 —— 搜出一堆 `read` 读不到的文章只是给模型挖坑。按正文内容找文章走 `knowledge.search`
（knowledge_chunks 分块 + pgvector，SQL 内联 `user_id = 当前用户` 收窄），同样不碰全站 `SearchService`，
也不碰别人的内容。便笺没有深读工具：命中片段（400 字）就是全部事实，便笺的价值在轻。

`posts.read` 按字符窗口回正文（默认 4000，上限 8000）：工具结果会进对话 state，而智能体的
`maxContextChars` 只有 24000，一次吐完整篇会把同轮其它事实挤出去。结果里带
`totalChars` / `from` / `nextFrom`，模型用 `from=nextFrom` 自己往下翻。`posts.read`（10000）、
`posts.search`（8000）、`notes.listActivity`（10000）与 `knowledge.search`（8000）是仅有的几个需要把 `resultCharBudget` 抬到默认 4000 之上的工具
（否则回给模型的是一个被拦腰砍断的 JSON 串）。

---

## 十、配置

环境变量（`AGENT_*`，全部可选）现在只是「引导默认值」：管理后台的站点级配置（`site_settings.agent_*`）
会覆盖它们，且每次 run 开始时读库、改完即生效。优先级：**用户值 → 站点值（DB）→ env → `AGENT_LIMITS` 默认**。
详见 `docs/deploy.md` 4.5 与 `.env.example`。要点：

- 低于硬下限 / 超出防呆区间的 env 值一律回落，不会把闸门调成 0 让谁都进不来；token 两项只保留硬下限，不设上限；
- env 引导值的硬下限与防呆区间见 `packages/shared/src/agents.ts` 的 `AGENT_SETTING_BOUNDS`（宁可保守也不要「没有预算」）；
- `tokenBudget` / `dailyTokenLimit` 开放给用户在自己的「设置 → AI → 智能体额度」自定义（`users.agent_*` 两列），
  **任意正整数即可，不设上限、不设区间**，生效值 = 用户值 ?? 站点默认（BYO Key、费用自担）；其余项只有站点级；
- `AGENT_CHECKPOINT_POOL_MAX` 是**独立于 Prisma 主池**的 pg 池上限（默认 5，合法区间 1–20），
  进程内容量不可热改，保持纯 env；连接数总账见 `docs/deploy.md` 4.5。

---

## 十一、测试与验收

```bash
pnpm --filter @maple/api exec vitest run     # 单测
pnpm typecheck && pnpm build                 # 全量
bash scripts/verify-api.sh                   # 端到端（含阶段 9c）
```

- `define-agent-tool.spec.ts` —— 工具适配层：事件、失败归一化、字符预算、ctx 错配、提案登记不执行、展示载荷（事件与落库同源 / 坏载荷丢弃）
- `supervisor.graph.spec.ts` —— 编排图：fast-path 不调模型、路由到子智能体、预算触顶收尾、写工具只登记候选；
  路由参数形态异常（裸字符串 / 整体抛错）时仍能路由到子智能体，两层兜底都失败才降级 direct
- `budget.spec.ts` —— 四道闸 + 停止原因 sticky + 面向用户文案
- `concurrency.spec.ts` —— 用户/全局两级闸门、release 幂等（双路径重复调用不得把计数减穿）
- `proposal-executor.spec.ts` —— 幂等、越权 404、过期、乐观锁、确认时刻复验
- `checkpointer.spec.ts` —— checkpoint 池上限的解析（空串 / 0 / 非整数 / 超硬上限一律回落）
- `safe-fetch.spec.ts` —— redirect 拒绝、请求前/响应后两次内网判定、signal 合并、放行开关
- `scripts/verify-api.sh` 阶段 9c —— 不依赖真实模型的端点级断言：匿名 401、catalog 内容、
  越权与不存在同形 404、参数 400、无模型 503 且**不留 run / 不建会话**、总开关关闭后一律 404 并在收尾还原
