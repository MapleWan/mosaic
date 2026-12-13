---
kind: design
name: 工具封装统一为 define-agent-tool，异常转结构化错误并通过 writer 发事件
source: session
category: adr
---

# 工具封装统一为 define-agent-tool，异常转结构化错误并通过 writer 发事件

_来源：eebf5b0 → e29e4f3 提交周期内记录的编码计划——内容为规划时意图，实现可能滞后或有出入。_

**状态：** accepted

## 背景
工具执行可能抛异常，且需要向 SSE 输出 `tool.call` / `tool.result` 事件，同时不能把 userId/ownerId 暴露给 LLM。

## 决策驱动
- 错误可观测
- schema 安全
- 事件一致性

## 备选方案
- **define-agent-tool 包装 tool()，异常转 `{ok:false,error,retryable}` 并用 writer 发事件** — 优点：统一错误形态、统一事件、schema 自动转 JSON Schema 且不含敏感字段；缺点：每个工具需适配 zod schema
- **工具直接抛出异常** — 优点：简单；缺点：run 中断、无 tool.* 事件、schema 由调用方维护

## 决策
所有工具经 `tools/define-agent-tool.ts` 注册，zod schema 转 JSON Schema，异常转为结构化错误对象，通过 `runtime.writer` 发出 `tool.call` / `tool.result` 自定义事件。

## 影响
新增工具只需提供 zod schema 与领域 Service 调用；资源 id 一律走领域 Service 归属校验，查不到返回 404 而非泄露存在性。