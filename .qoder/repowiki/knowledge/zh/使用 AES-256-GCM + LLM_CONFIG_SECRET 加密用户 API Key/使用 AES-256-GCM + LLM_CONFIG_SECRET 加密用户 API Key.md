---
kind: design
name: 使用 AES-256-GCM + LLM_CONFIG_SECRET 加密用户 API Key
source: session
category: adr
---

# 使用 AES-256-GCM + LLM_CONFIG_SECRET 加密用户 API Key

_来源：ba79cf7 → ae4ebb4 提交周期内记录的编码计划——内容为规划时意图，实现可能滞后或有出入。_

**状态：** accepted

## 背景
LLM 用户级配置需要持久化第三方供应商的 API Key。项目当前只有 argon2 / HMAC / SHA-256，没有对称加密能力；同时 `SHARE_SECRET` 已被其他用途占用，复用会导致职责耦合且轮换会让全部已存 Key 失效。

## 决策驱动
- 密钥独立轮换不影响其他模块
- 可审计的密文格式便于未来升级
- 拒绝弱密钥

## 备选方案
- **复用 SHARE_SECRET 做对称加密** _（已否决）_ — 优点：无需新增环境变量；缺点：职责耦合，轮换会令所有已有 Key 失效
- **仅用 HMAC/SHA-256 摘要存储** _（已否决）_ — 优点：实现简单；缺点：无法还原明文，后续调用层无法取回 Key
- **AES-256-GCM + HKDF 派生 DEK + 独立 LLM_CONFIG_SECRET** — 优点：支持轮换、密文带版本前缀、短密钥被拒绝；缺点：需运维额外注入环境变量，缺失时功能降级为不可保存 Key

## 决策
在 `apps/api/src/common/crypto/secret-box.ts` 中实现 `HKDF-SHA256(secret, salt='mosaic-llm-config', info='api-key-v1')` 派生 32 字节 DEK，再用 `aes-256-gcm` + 12 字节随机 IV 输出 `v1:<iv_b64>:<tag_b64>:<cipher_b64>` 格式密文；密钥来自新 env `LLM_CONFIG_SECRET`，长度 < 32 视为未配置并抛 `SecretBoxUnavailableError`。

## 影响
部署必须提供 `LLM_CONFIG_SECRET`（`.env.example` / `docker-compose.yml` / `scripts/deploy.sh` 均已补齐）；密钥轮换会使历史密文全部失效，需在 `docs/deploy.md` 中说明。未配置时保存 Key 返回 503 `LLM_SECRET_UNAVAILABLE`，前端提示联系管理员。