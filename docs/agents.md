# Mosaic 智能体（Agents）设计与实现说明

> 适用范围：本期交付的是**多智能体平台的骨架 + 主智能体**。
> 平台的名字取自马赛克：一块块能力（工具 / 子智能体）拼成同一个入口。
>
> 相关文档：需求见 `docs/requirements.md`，部署与环境变量落地见 `docs/deploy.md` 4.4 与 4.5，
> 表结构总览见 `docs/database.md`。

---

## 一、这一期做了什么、没做什么

**已经能跑通的链路**：登录用户从主站顶栏（或右下角浮层）发一句话 → 服务端以 LangGraph
`StateGraph` 编排一次 run → 主智能体调用只读工具 `journal.getToday` 读取**自己**当天的每日记录
→ 逐 token 流式回吐 → run 与会话落库 → 刷新页面后按同样顺序回放。

**刻意没有做的**（不是遗漏，是范围）：

| 未做 | 现状 | 接的时候要先动哪里 |
| --- | --- | --- |
| 子智能体 | `SUB_AGENTS` 是空数组，`intake` 因此恒走 direct fast-path，路由模型一次都不调用 | `registry/index.ts` 注册一项即可，编排图零改动 |
| 写工具 / Proposal UI | `propose` 节点、`proposal-executor`、`proposal-card.tsx` 全都在，但没有任何工具声明 `confirm:'proposal'`，所以这条链只被单测覆盖 | 见第九节 |
| 知识库 / RAG 检索 | 无 | 检索应作为工具接进来，而不是新节点 |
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
│   ├── assistant/assistant.agent.ts
│   └── supervisor/supervisor.prompt.ts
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
    ├── journal.tools.ts         # journal.getToday（只读）
    ├── tool-context.ts          # AgentToolContext + assertToolContext
    └── define-agent-tool.spec.ts

apps/web/
├── app/agents/{page,layout,loading}     # 完整工作台
└── components/agents/
    ├── agent-workspace.tsx      # 工作台页面形态
    ├── agent-launcher.tsx       # 全站右下角浮层（Sheet）
    ├── agent-chat.tsx           # 对话内核：两种形态共用
    ├── chat-model.ts            # 事件 → 消息条目（直播与回放同一套 reducer）
    ├── agent-message.tsx / agent-tool-trace.tsx / agent-run-status.tsx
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
          6. audit.openRun → inFlight.set(runId)     ← 从这里起可被 cancel
          7. 跑图，事件逐帧 res.write
          8. audit.closeRun + touchConversation
          9. finally: inFlight.delete + lease.release
```

**红线：能在开跑前判出来的失败，一律以普通 JSON 错误返回。** 只有进了图之后的失败才用
`run.failed` 事件表达。前端因此不需要「对着一条已打开的流猜错误」。

图内节点：

- `intake` —— 接进 state 并尽量当场定路由。三条 fast-path，`SUB_AGENTS` 为空时必然 direct，
  **一次模型调用都不多花**。
- `supervisor` —— 唯一有权决定「这轮交给谁」的地方。`intake` 已定 plan 时它一步不做；
  结构化输出失败一律降级 direct（路由是优化项，不能因为一次解析失败就把用户请求打回）。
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
- 事件顺序（一期实际会出现的）：`run.started` → `agent.started` → `tool.call` / `tool.result`*
  → `token`* → `run.finished` | `run.failed`；`artifact` / `proposal.created` 属于预留。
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

catalog、模型可见工具集、审计、提案执行器都会自动跟上，**主智能体不需要改**。
入参 schema 里永远不要出现 `userId` / `ownerId`——归属一律来自 `ctx.viewer`。

### 9.2 加一个子智能体

1. `registry/<name>/<name>.agent.ts` 导出 `AgentDefinition`；
2. 塞进 `registry/index.ts` 的 `SUB_AGENTS`；
3. 在 `supervisor.prompt.ts` 的能力清单里给它一句话描述（该文本同时喂给模型和 catalog，两处不会漂移）。

`hasRoutableAgents()` 一旦为真，`intake` 的 fast-path 自动失效，`supervisor` 节点开始产生路由调用；
编排图代码零改动（`supervisor.graph.spec.ts` 里注册假智能体即可证明）。

### 9.3 接第一个写工具（Proposal 链）

工具声明 `kind:'write', confirm:'proposal'` 后：它**不会**进模型可直接调用的集合
（`buildAgentTools` 只收 `confirm:'none'`），worker 会把候选塞进 `pendingProposals`，
`propose` 节点落提案并发 `proposal.created` 事件，run 以 `awaiting_confirm` 收尾，前端弹 `ProposalCard`。

`approve` 的三条安全约束（已在 `proposal-executor.spec.ts` 锁住）：

1. 只为注册表里存在且 `confirm:'proposal'` 的工具执行；
2. 用工具**自己的 zod schema 重新解析**库里的 args，不信任历史形状；
3. 执行用的 ctx 来自点「确认」那一刻的 viewer，而不是产生提案的那个 run；
   状态流转用 `updateMany` 做乐观锁，同一动作被执行两次在库层面就被挡住。

---

## 十、配置

环境变量（`AGENT_*`，全部可选）现在只是「引导默认值」：管理后台的站点级配置（`site_settings.agent_*`）
会覆盖它们，且每次 run 开始时读库、改完即生效。优先级：**用户值 → 站点值（DB）→ env → `AGENT_LIMITS` 默认**。
详见 `docs/deploy.md` 4.5 与 `.env.example`。要点：

- 越界值一律回落，不会把闸门调成 0 让谁都进不来；
- 硬下限与合法区间见 `packages/shared/src/agents.ts` 的 `AGENT_SETTING_BOUNDS`（宁可保守也不要「没有预算」）；
- `tokenBudget` / `dailyTokenLimit` 开放给用户在自己的「设置 → AI → 智能体额度」收紧（`users.agent_*` 两列），
  生效值 = clamp(用户值 ?? 站点上限, 硬下限, 站点上限)；其余项只有站点级；
- `AGENT_CHECKPOINT_POOL_MAX` 是**独立于 Prisma 主池**的 pg 池上限（默认 5，合法区间 1–20），
  进程内容量不可热改，保持纯 env；连接数总账见 `docs/deploy.md` 4.5。

---

## 十一、测试与验收

```bash
pnpm --filter @maple/api exec vitest run     # 单测
pnpm typecheck && pnpm build                 # 全量
bash scripts/verify-api.sh                   # 端到端（含阶段 9c）
```

- `define-agent-tool.spec.ts` —— 工具适配层：事件、失败归一化、字符预算、ctx 错配
- `supervisor.graph.spec.ts` —— 编排图：fast-path 不调模型、路由降级、预算触顶收尾
- `budget.spec.ts` —— 四道闸 + 停止原因 sticky + 面向用户文案
- `concurrency.spec.ts` —— 用户/全局两级闸门、release 幂等（双路径重复调用不得把计数减穿）
- `proposal-executor.spec.ts` —— 幂等、越权 404、过期、乐观锁、确认时刻复验
- `checkpointer.spec.ts` —— checkpoint 池上限的解析（空串 / 0 / 非整数 / 超硬上限一律回落）
- `safe-fetch.spec.ts` —— redirect 拒绝、请求前/响应后两次内网判定、signal 合并、放行开关
- `scripts/verify-api.sh` 阶段 9c —— 不依赖真实模型的端点级断言：匿名 401、catalog 内容、
  越权与不存在同形 404、参数 400、无模型 503 且**不留 run / 不建会话**、总开关关闭后一律 404 并在收尾还原
