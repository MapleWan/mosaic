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