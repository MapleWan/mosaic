---
kind: design
name: 主智能体 supervisor 走结构化输出路由，模型不支持时静默降级 direct
source: session
category: adr
---

# 主智能体 supervisor 走结构化输出路由，模型不支持时静默降级 direct

_来源：eebf5b0 → e29e4f3 提交周期内记录的编码计划——内容为规划时意图，实现可能滞后或有出入。_

**状态：** accepted

## 背景
supervisor 需根据注册表动态能力清单决定 next agentKey 或 'direct'，但不同供应商对 structured output 支持度未知。

## 决策驱动
- 不阻塞用户请求
- 能力清单随注册表变化
- 避免静默降级为纯文本

## 备选方案
- **structured output + 异常降级 direct** — 优点：路由结果可校验；失败时回退到直连，保证可用性；缺点：降级后丢失 instruction 语义，需 catalog 标注不可用原因
- **固定直连 direct** — 优点：零依赖；缺点：无法扩展子智能体路由
- **强制要求所有模型支持 structured output** — 优点：行为一致；缺点：会直接 503 阻断请求

## 决策
supervisor 使用 `model.withStructuredOutput({ next: agentKey | 'direct', instruction })`，捕获异常/不支持时降级为 `direct`；catalog 中把不支持 tool calling 的模型标记为 unavailable 并返回原因。

## 影响
路由决策不再强依赖特定模型能力；新增子智能体只需改注册表，主智能体零改动。

## 实施修正（2026-12-13，本节「决策」已被替代）

实测 MiniMax（OpenAI 兼容端点）在 `withStructuredOutput` 的 JSON mode 下会把响应正文写成裸值 `journal-keeper`，
`@langchain/core` 的 `output_parsers/structured.js` 解析失败 → 被上层 catch 静默降级 direct →
子智能体永远不被调用，日志只有一行 `路由判断失败，降级 direct`。

现改为三层兜底：
1. 自己声明路由工具（`model.bindTools([tool])`）+ 自己宽松解析参数，兼容四种形态：对象、JSON 字符串、裸值、正文兜底；
2. 纯文本兜底：`invoke` 整体抛错时（端点把 tool_call 参数写成非法 JSON，LangChain 在内部就抛了，宽松解析够不着）
   改为不带工具再问一次「只回答一个词」，从不产生 tool_call 的正文里取候选名；
3. 两层都失败才降级 direct，并把失败写进审计（ok=false）。

代码位置：`apps/api/src/modules/agents/registry/supervisor/route.ts`、
`apps/api/src/modules/agents/graph/nodes/supervisor.ts`。
