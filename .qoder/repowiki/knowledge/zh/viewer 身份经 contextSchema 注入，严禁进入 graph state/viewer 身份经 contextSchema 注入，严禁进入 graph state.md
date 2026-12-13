---
kind: design
name: viewer 身份经 contextSchema 注入，严禁进入 graph state
source: session
category: adr
---

# viewer 身份经 contextSchema 注入，严禁进入 graph state

_来源：eebf5b0 → e29e4f3 提交周期内记录的编码计划——内容为规划时意图，实现可能滞后或有出入。_

**状态：** accepted

## 背景
graph state 会被序列化写入 checkpoint 并用于 SSE 回放，若包含 viewer 将导致跨用户数据泄露风险。

## 决策驱动
- 安全隔离
- state 最小化
- 工具层统一鉴权

## 备选方案
- **contextSchema 承载 viewer，state 仅含可见消息/artifact/budget** — 优点：checkpoint 不含身份；工具通过 runtime.context 取 viewer 做归属校验；缺点：需在每个 node 显式从 context 取 viewer
- **viewer 放入 state** — 优点：node 内取值方便；缺点：checkpoint 携带身份，存在泄露面

## 决策
在 `registry/assistant/assistant.agent.ts` 中通过 `contextSchema` 注入 `{ viewer, prisma, services, signal, runId }`，state 只保留 `messages`、`plan`、`artifacts`、`pendingProposals`、`budget`、`activeAgent`、`stopReason`。

## 影响
所有工具与 node 必须从 `runtime.context` 取 viewer；resume 前需校验 `conversation.userId === viewer.user.id`，否则 404。