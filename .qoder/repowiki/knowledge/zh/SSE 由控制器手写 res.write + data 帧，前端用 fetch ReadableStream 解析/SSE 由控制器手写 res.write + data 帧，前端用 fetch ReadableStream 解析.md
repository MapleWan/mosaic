---
kind: design
name: 'SSE 由控制器手写 res.write + data: 帧，前端用 fetch ReadableStream 解析'
source: session
category: adr
---

# SSE 由控制器手写 res.write + data: 帧，前端用 fetch ReadableStream 解析

_来源：eebf5b0 → e29e4f3 提交周期内记录的编码计划——内容为规划时意图，实现可能滞后或有出入。_

**状态：** accepted

## 背景
langgraph 图输出需以 SSE 形式逐帧推送 token/tool/result/proposal 事件，且需支持 `Last-Event-ID` 断点续传。

## 决策驱动
- 逐帧低延迟
- 兼容 Next rewrite
- 前端复用同一内核

## 备选方案
- **控制器手写 SSE + 前端 fetch ReadableStream** — 优点：精确控制 data: 帧与 Last-Event-ID；两种前端形态共用同一内核；缺点：需自行处理 connection abort 与重试
- **Next Route Handler 中转 pipe** — 优点：框架集成；缺点：standalone 下 rewrites 不生效，需额外验证
- **WebSocket** — 优点：双向通信；缺点：增加协议复杂度，与既有 SSE 风格不一致

## 决策
`agents.controller.ts` 的 `/api/agents/chat` 使用 `res.write('data: ...\n\n')` 逐帧推送，前端 `apps/web/lib/api/agents.ts` 用 `fetch` + `ReadableStream` 解析，并带 `csrfHeadersSync()`。

## 影响
`/agents` 单栏工作台与全站右下角浮层共享同一 SSE 内核；需实测 SSE 穿透 Next rewrite，不通则启用 route handler 中转备选方案。