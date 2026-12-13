---
kind: design
name: Proposal 审批走幂等 key 与 zod schema 复验，写工具注册表为空仅留骨架
source: session
category: adr
---

# Proposal 审批走幂等 key 与 zod schema 复验，写工具注册表为空仅留骨架

_来源：eebf5b0 → e29e4f3 提交周期内记录的编码计划——内容为规划时意图，实现可能滞后或有出入。_

**状态：** accepted

## 背景
write 工具需审批才能执行，但本期无写工具，需预留骨架并确保 approve 链路安全。

## 决策驱动
- 幂等提交
- 参数二次校验
- 越权防护

## 备选方案
- **approve 时校验归属 + pending+未过期 + zod schema 复验 args → 调领域 Service → 写 applied/appliedResult** — 优点：重复提交返回同一 Proposal；参数在服务端再次校验；失败写 failed；缺点：需维护 idempotencyKey 唯一索引
- **直接执行工具** — 优点：简单；缺点：无审批、无幂等、无参数校验

## 决策
`runtime/proposal-executor.ts` 在 approve 时校验归属（404）、`status=pending` 且未过期，再用工具 zod schema 复验 args，成功后写 `applied` + `appliedResult`，失败写 `failed`；`idempotencyKey` 唯一索引保证幂等。

## 影响
本期写工具注册表为空，链路仅骨架 + 单测覆盖；未来接入写工具无需改动审批流程。