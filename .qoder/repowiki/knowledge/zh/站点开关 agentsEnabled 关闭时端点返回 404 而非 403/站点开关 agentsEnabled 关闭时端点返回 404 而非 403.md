---
kind: design
name: 站点开关 agentsEnabled 关闭时端点返回 404 而非 403
source: session
category: adr
---

# 站点开关 agentsEnabled 关闭时端点返回 404 而非 403

_来源：eebf5b0 → e29e4f3 提交周期内记录的编码计划——内容为规划时意图，实现可能滞后或有出入。_

**状态：** accepted

## 背景
功能上线前需保持隐蔽，避免向未授权者泄露功能存在。

## 决策驱动
- 安全隐蔽
- 最小侵入

## 备选方案
- **AgentsEnabledGuard 读 SiteSetting.agentsEnabled，false 时全部 /api/agents/* 返回 404** — 优点：不泄露功能存在；前端入口也隐藏；缺点：运维排查需先确认开关状态
- **返回 403 或 501** — 优点：明确告知禁用；缺点：泄露功能存在

## 决策
通过 `AgentsEnabledGuard` 读取 `SiteSetting.agentsEnabled`，关闭时 `/api/agents/*` 统一返回 404；前端 `app/agents/page.tsx` 与 `AgentLauncher` 同样受该开关控制。

## 影响
一键回滚：`agentsEnabled=false` 即可关闭全部入口与端点；也可从 `app.module.ts` 移除 `AgentsModule`。