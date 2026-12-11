---
kind: design
name: baseURL 只存基地址，由调用层拼接 `/chat/completions`
source: session
category: adr
---

# baseURL 只存基地址，由调用层拼接 `/chat/completions`

_来源：ba79cf7 → ae4ebb4 提交周期内记录的编码计划——内容为规划时意图，实现可能滞后或有出入。_

**状态：** accepted

## 背景
不同供应商的 endpoint 后缀不一致（如 qianwen 是 `/compatible-mode/v1`），若自动补 `/v1` 会在自建非标路径上出错；重复路径问题更适合由校验拦截而非隐式拼接处理。

## 决策驱动
- 兼容自建非标路径
- 行为可预测、错误早暴露

## 备选方案
- **自动补 `/v1` 到 baseURL** _（已否决）_ — 优点：内置 OpenAI 风格接口开箱即用；缺点：qianwen 等自带完整路径会被破坏
- **只存 base_url，调用端拼接 `/chat/completions`** — 优点：不侵入用户输入，重复路径由 `LlmBaseUrlSchema` 校验拦截；缺点：调用层需显式拼接

## 决策
数据库列 `base_url` 仅存基地址，`normalizeLlmBaseUrl` 去尾斜杠后由调用层拼接 `/chat/completions`；`LlmBaseUrlSchema` 禁止以 `/chat/completions` `/completions` `/messages` `/embeddings` 结尾。

## 影响
内置预设的 minimax / deepseek / qianwen 默认值已含 `/v1`，openai_compatible 为 null 必填；用户手改路径不会静默被改写。