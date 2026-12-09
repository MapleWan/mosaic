---
kind: design
name: Journal 作为独立 bounded module 与 /journal 顶级路由，不复用 Post/Space
source: session
category: adr
---

# Journal 作为独立 bounded module 与 /journal 顶级路由，不复用 Post/Space

_来源：e177c6a → 22913f7 提交周期内记录的编码计划——内容为规划时意图，实现可能滞后或有出入。_

**状态：** accepted

## 背景
需要为所有登录用户提供按用户隔离的「每日记录」工作台（时间线、日志、待办、打卡、模板），但现有 Post/Space 模型承载 feed、全文搜索(tsvector)与可见性过滤链路。

## 决策驱动
- 数据域清晰隔离
- 避免污染既有 feed 与搜索链路
- 复用主站 Next.js 专属能力(MarkdownRenderer/RSC/主题/CSRF)
- 降低多 app 容器成本

## 备选方案
- **复用 Post/Space 承载日志条目** _（已否决）_ — 优点：无需新表、可复用已有 feed/搜索/权限链；缺点：待办勾选、打卡连续、按天唯一、模板套壳会污染 feed；tsvector 全文搜索与可见性过滤链路被侵入；后续扩展成本高
- **新建独立前端 app（如 admin 模式）** _（已否决）_ — 优点：前后端完全解耦；缺点：受众与主站相同，需同一 Session/CSRF/Viewer；MarkdownRenderer(async RSC + shiki)、主题系统、site-header、components/ui/*、lib/api 读写分层均为 Next.js 专属，独立 app 需整套重造且多一个容器无隔离收益
- **新增独立 bounded module + 主站 /journal 路由** — 优点：自带表与 CRUD/查询口径，边界清晰；复用主站全部 UI/鉴权基础设施；与 apps/admin 的受众/会话前提相反，无需额外隔离

## 决策
在 `apps/api/src/modules/journal/` 新增独立 bounded module（含 `DailyEntry`/`TodoItem`/`DailyTemplate` 三张表及 CRUD/查询口径），并在 `apps/web` 下以 `/journal` 顶级路由接入，不复用 Post/Space，也不新建独立前端 app。

## 影响
Journal 数据域自洽，不污染 feed/tsvector/可见性过滤；共享契约集中在 `packages/shared/src/journal.ts`；后续若需公开/分享需显式扩展权限面。