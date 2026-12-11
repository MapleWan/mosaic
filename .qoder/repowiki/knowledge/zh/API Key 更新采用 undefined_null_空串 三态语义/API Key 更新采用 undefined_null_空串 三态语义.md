---
kind: design
name: API Key 更新采用 undefined/null/空串 三态语义
source: session
category: adr
---

# API Key 更新采用 undefined/null/空串 三态语义

_来源：ba79cf7 → ae4ebb4 提交周期内记录的编码计划——内容为规划时意图，实现可能滞后或有出入。_

**状态：** accepted

## 背景
PATCH 半更新场景下，表单留空既可能是「保持原值」也可能是「清除」，若统一按空串处理会把「没填」误判为「清除」。

## 决策驱动
- 与 ZodValidationPipe provided-keys 机制一致
- 避免误删用户已保存的 Key

## 备选方案
- **空串 = 清除** _（已否决）_ — 优点：语义直观；缺点：Zod 校验后空串与未传字段无法区分
- **undefined 保留、null 清除、非空串重加密** — 优点：复用 `selectProvidedFields` 的 provided-keys 机制，语义明确；缺点：前端需刻意不发空串

## 决策
`patch` 走 `selectProvidedFields(input)`：`apiKey` 为 `undefined` 保留原值、`null` 清除（置 `apiKeyCipher = null`）、非空串重新加密落库；合并后若目标 provider 要求 apiKey 但无新值则返回 400。

## 影响
前端编辑时留空即不发该字段，「清除已保存的 Key」按钮显式发 `apiKey: null` 并二次确认。