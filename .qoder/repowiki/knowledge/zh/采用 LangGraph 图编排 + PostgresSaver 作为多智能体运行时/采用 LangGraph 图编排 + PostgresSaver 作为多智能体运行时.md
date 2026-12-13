---
kind: design
name: 采用 LangGraph 图编排 + PostgresSaver 作为多智能体运行时
source: session
category: adr
---

# 采用 LangGraph 图编排 + PostgresSaver 作为多智能体运行时

_来源：eebf5b0 → e29e4f3 提交周期内记录的编码计划——内容为规划时意图，实现可能滞后或有出入。_

**状态：** accepted

## 背景
Mosaic 需要支持多轮会话记忆、并发控制、预算限制、审计与取消，同时主智能体需按 intake→supervisor→worker→propose→finalize 的节点流转。

## 决策驱动
- 结构化输出路由能力
- 跨请求会话持久化
- 可审计与可取消的运行生命周期

## 备选方案
- **LangGraph 图 + PostgresSaver** — 优点：原生支持 structured output 路由、checkpoint 持久化、streaming 事件；与 langchain v1 API 对齐；缺点：需手写 checkpoint 建表 SQL 并同步 schema.prisma 声明，避免 migrate dev 漂移误删
- **自研状态机 + Redis 会话** — 优点：完全可控；缺点：需自行实现 checkpoint、流式事件映射、超时/取消等横切逻辑，迁移成本高
- **纯函数式 agent 无状态调用** — 优点：简单；缺点：无法支撑多轮对话、预算与审计

## 决策
使用 `createAgent` + `Annotation.Root` 定义 supervisor state，以 `PostgresSaver` 持久化 checkpoint（thread_id=conversationId），运行期不调用 `setup()`，仅通过 `fromConnString` 自建 `pg.Pool({max:5})` 注入。

## 影响
checkpoint 4 张表必须同时在 `schema.prisma` 声明且迁移用 `CREATE TABLE IF NOT EXISTS` 插入 `checkpoint_migrations` 版本行；连接池上限需与 Prisma 池叠加评估，避免耗尽数据库连接。