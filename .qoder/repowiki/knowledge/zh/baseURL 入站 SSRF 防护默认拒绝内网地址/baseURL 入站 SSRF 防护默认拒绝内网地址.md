---
kind: design
name: baseURL 入站 SSRF 防护默认拒绝内网地址
source: session
category: adr
---

# baseURL 入站 SSRF 防护默认拒绝内网地址

_来源：ba79cf7 → ae4ebb4 提交周期内记录的编码计划——内容为规划时意图，实现可能滞后或有出入。_

**状态：** accepted

## 背景
LLM 配置允许用户指定任意 baseURL，若不校验可能被用于探测内网或元数据服务（如 `169.254.169.254`）。

## 决策驱动
- 防止 SSRF
- 本地 Ollama 场景需可开关

## 备选方案
- **白名单放行** _（已否决）_ — 优点：精确控制；缺点：新增供应商需改代码
- **黑名单拒绝 loopback / 内网 / 链路本地主机，通过 LLM_ALLOW_PRIVATE_BASE_URL 放开** — 优点：默认安全、本地开发可开；缺点：需运维显式开启

## 决策
Service 层权威校验 baseURL：拒绝 loopback、内网段、`169.254.169.254` 等链路本地主机，除非 `LLM_ALLOW_PRIVATE_BASE_URL=true`（本地 Ollama 场景）。

## 影响
非法 URL 返回 400；`docker-compose.yml` 透传 `LLM_ALLOW_PRIVATE_BASE_URL`，默认空即拒绝。