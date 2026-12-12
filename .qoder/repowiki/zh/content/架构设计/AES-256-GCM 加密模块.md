# AES-256-GCM 加密模块

<cite>
**本文引用的文件**
- [apps/api/src/common/crypto/secret-box.ts](file://apps/api/src/common/crypto/secret-box.ts)
- [apps/api/src/modules/llm/llm-model-config.service.ts](file://apps/api/src/modules/llm/llm-model-config.service.ts)
- [apps/api/src/modules/llm/llm-model-config.controller.ts](file://apps/api/src/modules/llm/llm-model-config.controller.ts)
- [apps/api/src/modules/llm/embedding-model-config.service.ts](file://apps/api/src/modules/llm/embedding-model-config.service.ts)
- [apps/api/src/modules/llm/embedding-model-config.controller.ts](file://apps/api/src/modules/llm/embedding-model-config.controller.ts)
- [apps/api/src/modules/llm/llm.module.ts](file://apps/api/src/modules/llm/llm.module.ts)
- [packages/shared/src/embedding.ts](file://packages/shared/src/embedding.ts)
- [packages/shared/src/llm.ts](file://packages/shared/src/llm.ts)
- [apps/api/prisma/schema.prisma](file://apps/api/prisma/schema.prisma)
</cite>

## 目录

1. [文档目标与范围](#文档目标与范围)
2. [项目结构定位](#项目结构定位)
3. [核心组件总览](#核心组件总览)
4. [架构与数据流](#架构与数据流)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能与安全特性](#性能与安全特性)
8. [故障排查指南](#故障排查指南)
9. [结论](#结论)

### 文档目标与范围

本文聚焦本仓库中用于保护用户级模型配置 API Key 的对称加密实现，以及它如何被「LLM 对话模型配置」和「embedding 向量模型配置」两套业务共同复用。该能力属于后端 `apps/api` 下的通用工具模块，不直接涉及前端页面；但前端通过 `/settings/ai` 相关接口间接依赖其输出格式。

当前 `secret-box.ts` 同时服务于两类配置：

| 使用方 | 配置实体 | 数据库表 | 主要用途 |
|---|---|---|---|
| LLM 对话模型 | `LlmModelConfig` | `llm_model_configs` | 保存对话模型的 baseURL、API Key、模型 ID、上下文窗口与思考强度 |
| Embedding 向量模型 | `EmbeddingModelConfig` | `embedding_model_configs` | 保存向量模型的 baseURL、API Key、模型 ID、向量维度与输入 token 上限 |

两者共享同一套 HKDF-SHA256 + AES-256-GCM 加解密流程、同一份环境变量主密钥、同一套密文版本前缀与错误语义。因此本文既说明加密算法本身，也说明它在两条业务链路中的落库、解密、错误处理与边界约束。

**本节来源**
- [apps/api/src/common/crypto/secret-box.ts:1-141](file://apps/api/src/common/crypto/secret-box.ts#L1-L141)
- [apps/api/src/modules/llm/llm-model-config.service.ts:1-653](file://apps/api/src/modules/llm/llm-model-config.service.ts#L1-L653)
- [apps/api/src/modules/llm/embedding-model-config.service.ts:1-669](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L1-L669)
- [packages/shared/src/embedding.ts:1-312](file://packages/shared/src/embedding.ts#L1-L312)

### 项目结构定位

AES-256-GCM 加密逻辑位于 `apps/api/src/common/crypto/secret-box.ts`；LLM 侧入口是 `apps/api/src/modules/llm/llm-model-config.controller.ts`，核心读写与校验逻辑在 `apps/api/src/modules/llm/llm-model-config.service.ts`；embedding 侧入口是 `apps/api/src/modules/llm/embedding-model-config.controller.ts`，核心逻辑在 `apps/api/src/modules/llm/embedding-model-config.service.ts`；NestJS 模块装配在 `apps/api/src/modules/llm/llm.module.ts`；契约定义分布在 `packages/shared/src/llm.ts` 与 `packages/shared/src/embedding.ts`；数据库模型定义在 `apps/api/prisma/schema.prisma`。

```mermaid
graph TB
Controller["LLM 控制器<br/>llm-model-config.controller.ts"] --> Service["LLM 服务<br/>llm-model-config.service.ts"]
EmbeddingController["Embedding 控制器<br/>embedding-model-config.controller.ts"] --> EmbeddingService["Embedding 服务<br/>embedding-model-config.service.ts"]
Service --> SecretBox["对称加密工具<br/>secret-box.ts"]
EmbeddingService --> SecretBox
Service --> Prisma["Prisma 客户端<br/>schema.prisma"]
EmbeddingService --> Prisma
Module["NestJS 模块<br/>llm.module.ts"] --> Controller
Module --> Service
Module --> EmbeddingController
Module --> EmbeddingService
Shared["@maple/shared<br/>llm.ts / embedding.ts"] --> Controller
Shared --> Service
Shared --> EmbeddingController
Shared --> EmbeddingService
```

**图表来源**
- [apps/api/src/modules/llm/llm-model-config.controller.ts:1-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L1-L96)
- [apps/api/src/modules/llm/llm-model-config.service.ts:1-653](file://apps/api/src/modules/llm/llm-model-config.service.ts#L1-L653)
- [apps/api/src/modules/llm/embedding-model-config.controller.ts:1-109](file://apps/api/src/modules/llm/embedding-model-config.controller.ts#L1-L109)
- [apps/api/src/modules/llm/embedding-model-config.service.ts:1-669](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L1-L669)
- [apps/api/src/common/crypto/secret-box.ts:1-141](file://apps/api/src/common/crypto/secret-box.ts#L1-L141)
- [apps/api/src/modules/llm/llm.module.ts:1-10](file://apps/api/src/modules/llm/llm.module.ts#L1-L10)
- [packages/shared/src/embedding.ts:1-312](file://packages/shared/src/embedding.ts#L1-L312)
- [packages/shared/src/llm.ts](file://packages/shared/src/llm.ts)

**本节来源**
- [apps/api/src/common/crypto/secret-box.ts:1-141](file://apps/api/src/common/crypto/secret-box.ts#L1-L141)
- [apps/api/src/modules/llm/llm-model-config.controller.ts:1-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L1-L96)
- [apps/api/src/modules/llm/llm-model-config.service.ts:1-653](file://apps/api/src/modules/llm/llm-model-config.service.ts#L1-L653)
- [apps/api/src/modules/llm/embedding-model-config.controller.ts:1-109](file://apps/api/src/modules/llm/embedding-model-config.controller.ts#L1-L109)
- [apps/api/src/modules/llm/embedding-model-config.service.ts:1-669](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L1-L669)
- [apps/api/src/modules/llm/llm.module.ts:1-10](file://apps/api/src/modules/llm/llm.module.ts#L1-L10)
- [packages/shared/src/embedding.ts:1-312](file://packages/shared/src/embedding.ts#L1-L312)

### 核心组件总览

| 组件 | 职责 | 关键行为 |
|---|---|---|
| `secret-box.ts` | 提供 AES-256-GCM 加解密、主密钥解析、密文提示生成 | 从环境变量读取主密钥；用 HKDF-SHA256 派生数据密钥；每次加密使用随机 IV；密文带版本前缀；失败时抛出专用异常 |
| `llm-model-config.service.ts` | 用户级 LLM 配置的 CRUD、API Key 三态更新、上游探测与测试 | 所有查询按 `userId` 隔离；明文不落库、不回显、不写日志；内网地址默认拒绝；解密失败区分管理员未配置与密文失效 |
| `embedding-model-config.service.ts` | 用户级 embedding 配置的 CRUD、API Key 三态更新、上游探测与测试 | 安全约定与 LLM 一致；同样复用 `encryptSecret` / `decryptSecret` / `buildSecretHint`；仅开放千问云供应商 |
| `llm-model-config.controller.ts` | HTTP 路由与参数校验 | 使用会话守卫；对 ID 做格式校验；把请求体交给 Zod 校验管道 |
| `embedding-model-config.controller.ts` | HTTP 路由与参数校验 | 与 LLM 控制器同构，额外暴露 `POST /models` 与 `POST /test` |
| `llm.module.ts` | NestJS 模块注册 | 注册控制器、服务并导出服务 |
| `schema.prisma` | 数据模型与列映射 | `LlmModelConfig` 与 `EmbeddingModelConfig` 均含 `api_key_cipher`、`api_key_hint`、`is_default` 等字段 |

**本节来源**
- [apps/api/src/common/crypto/secret-box.ts:1-141](file://apps/api/src/common/crypto/secret-box.ts#L1-L141)
- [apps/api/src/modules/llm/llm-model-config.service.ts:1-653](file://apps/api/src/modules/llm/llm-model-config.service.ts#L1-L653)
- [apps/api/src/modules/llm/embedding-model-config.service.ts:1-669](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L1-L669)
- [apps/api/src/modules/llm/llm-model-config.controller.ts:1-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L1-L96)
- [apps/api/src/modules/llm/embedding-model-config.controller.ts:1-109](file://apps/api/src/modules/llm/embedding-model-config.controller.ts#L1-L109)
- [apps/api/src/modules/llm/llm.module.ts:1-10](file://apps/api/src/modules/llm/llm.module.ts#L1-L10)
- [apps/api/prisma/schema.prisma:395-422](file://apps/api/prisma/schema.prisma#L395-L422)

### 架构与数据流

整体流程可分为三类：保存 API Key、读取已保存 API Key、以及对外暴露的配置接口。两条业务链路的加解密路径完全一致，区别只在于 DTO 字段与上游请求端点。

```mermaid
sequenceDiagram
participant Client as "客户端"
participant LlmController as "LLM 配置控制器"
participant EmbeddingController as "Embedding 配置控制器"
participant LlmService as "LLM 配置服务"
participant EmbeddingService as "Embedding 配置服务"
participant SecretBox as "对称加密模块"
participant Database as "数据库"
Client->>LlmController : "POST /llm-model-configs"
Client->>EmbeddingController : "POST /embedding-model-configs"
LlmController->>LlmService : "create(input, viewer)"
EmbeddingController->>EmbeddingService : "create(input, viewer)"
LlmService->>SecretBox : "encryptSecret(apiKey)"
EmbeddingService->>SecretBox : "encryptSecret(apiKey)"
SecretBox-->>LlmService : "v1 : <iv> : <tag> : <cipher>"
SecretBox-->>EmbeddingService : "v1 : <iv> : <tag> : <cipher>"
LlmService->>Database : "写入 LlmModelConfig"
EmbeddingService->>Database : "写入 EmbeddingModelConfig"
Database-->>LlmService : "记录"
Database-->>EmbeddingService : "记录"
LlmService-->>Client : "返回不含明文的 DTO"
EmbeddingService-->>Client : "返回不含明文的 DTO"
Client->>LlmController : "GET /llm-model-configs/ : id"
Client->>EmbeddingController : "GET /embedding-model-configs/ : id"
LlmService->>SecretBox : "decryptSecret(cipher)"
EmbeddingService->>SecretBox : "decryptSecret(cipher)"
SecretBox-->>LlmService : "明文仅内存"
SecretBox-->>EmbeddingService : "明文仅内存"
LlmService-->>Client : "只回显非敏感 DTO"
EmbeddingService-->>Client : "只回显非敏感 DTO"
```

**图表来源**
- [apps/api/src/modules/llm/llm-model-config.controller.ts:46-84](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L46-L84)
- [apps/api/src/modules/llm/embedding-model-config.controller.ts:51-96](file://apps/api/src/modules/llm/embedding-model-config.controller.ts#L51-L96)
- [apps/api/src/modules/llm/llm-model-config.service.ts:107-160](file://apps/api/src/modules/llm/llm-model-config.service.ts#L107-L160)
- [apps/api/src/modules/llm/embedding-model-config.service.ts:115-172](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L115-L172)
- [apps/api/src/modules/llm/llm-model-config.service.ts:484-502](file://apps/api/src/modules/llm/llm-model-config.service.ts#L484-L502)
- [apps/api/src/modules/llm/embedding-model-config.service.ts:498-516](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L498-L516)
- [apps/api/src/common/crypto/secret-box.ts:82-132](file://apps/api/src/common/crypto/secret-box.ts#L82-L132)

### 详细组件分析

#### 对称加密模块

`secret-box.ts` 是本项目的对称加密实现，主要承担以下职责：

1. 从环境变量 `LLM_CONFIG_SECRET` 读取主密钥。
2. 若环境变量为空或长度小于最小值，则视为未配置。
3. 使用 HKDF-SHA256 将主密钥派生出固定长度的数据密钥。
4. 使用 AES-256-GCM 进行加密和解密。
5. 每次加密生成随机 IV。
6. 输出带版本前缀的密文字符串。
7. 生成界面提示用的末四位字符串。

```mermaid
flowchart TD
Start(["调用 encryptSecret"]) --> ReadEnv["读取 LLM_CONFIG_SECRET"]
ReadEnv --> Valid{"主密钥有效？"}
Valid --> |否| ThrowUnavailable["抛出 SecretBoxUnavailableError"]
Valid --> |是| Derive["HKDF-SHA256 派生数据密钥"]
Derive --> RandomIV["生成随机 IV"]
RandomIV --> Encrypt["AES-256-GCM 加密"]
Encrypt --> AuthTag["获取认证标签"]
AuthTag --> Format["拼接 v1:iv:tag:cipher"]
Format --> Return(["返回密文"])
DecryptStart(["调用 decryptSecret"]) --> Parse["解析密文格式"]
Parse --> Version{"版本为 v1？"}
Version --> |否| Corrupted["抛出 SecretBoxCorruptedError"]
Version --> |是| DeriveDecrypt["派生数据密钥"]
DeriveDecrypt --> Verify["验证认证标签"]
Verify --> DecryptData["解密数据"]
DecryptData --> ReturnPlain(["返回明文"])
```

**图表来源**
- [apps/api/src/common/crypto/secret-box.ts:53-141](file://apps/api/src/common/crypto/secret-box.ts#L53-L141)

该模块的关键设计点包括：

| 设计点 | 实现方式 | 安全意义 |
|---|---|---|
| 主密钥来源 | 环境变量 `LLM_CONFIG_SECRET` | 避免硬编码 |
| 最小长度检查 | 小于 32 字符视为未配置 | 防止弱密钥静默生效 |
| 密钥派生 | HKDF-SHA256，固定盐与 info | 用途隔离、稳定派生 |
| 随机 IV | 每次加密生成 12 字节 IV | 相同明文产生不同密文 |
| 完整性校验 | AES-GCM 认证标签 | 篡改可检测 |
| 版本前缀 | `v1` | 支持未来算法升级并存 |
| 提示字段 | 明文末 4 位，短于 8 不存 | 界面提示「已保存」但不泄露完整 Key |

**本节来源**
- [apps/api/src/common/crypto/secret-box.ts:1-141](file://apps/api/src/common/crypto/secret-box.ts#L1-L141)

#### LLM 对话模型配置服务

`llm-model-config.service.ts` 是加密能力的早期业务集成点。它负责：

- 按用户隔离查询。
- 新增配置时对 API Key 加密。
- 更新配置时实现 API Key 三态语义。
- 解密已保存的 API Key。
- 将密文和明文严格分离到不同作用域。
- 拒绝内网地址。
- 限制每个供应商的模型数量。
- 代理拉取上游模型列表。
- 发送最小测试请求。

```mermaid
classDiagram
class LlmModelConfigService {
+list(viewer) Promise
+create(input, viewer) Promise
+update(id, input, viewer) Promise
+remove(id, viewer) Promise
+probeModels(input, viewer) Promise
+testModel(input, viewer) Promise
-assertBaseUrlAllowed(baseUrl) string
-assertRoomForModels(userId, provider, incoming) Promise
-resolveApiKey(apiKey, configId, userId) Promise
-fetchUpstreamModels(baseUrl, apiKey) Promise
-decryptApiKey(cipher) string
-encryptApiKey(plaintext) string
-toDto(row) object
-notFound() NotFoundException
}
class SecretBox {
+encryptSecret(plaintext, secret) string
+decryptSecret(payload, secret) string
+buildSecretHint(plaintext) string
+resolveSecretMaterial() string
+isSecretBoxConfigured() boolean
}
class PrismaService {
+llmModelConfig
+$transaction(callback) Promise
}
LlmModelConfigService --> SecretBox : "加密与解密"
LlmModelConfigService --> PrismaService : "读写配置"
```

**图表来源**
- [apps/api/src/modules/llm/llm-model-config.service.ts:87-574](file://apps/api/src/modules/llm/llm-model-config.service.ts#L87-L574)
- [apps/api/src/common/crypto/secret-box.ts:53-141](file://apps/api/src/common/crypto/secret-box.ts#L53-L141)

API Key 三态更新是本次加密能力中最容易出错的环节：

| 输入状态 | 含义 | 落库结果 |
|---|---|---|
| 未提供 `apiKey` | 保留现有值 | 不修改 `api_key_cipher` 与 `api_key_hint` |
| 提供 `null` | 清除 | 写入 `null` |
| 提供非空字符串 | 重新加密 | 写入新密文与新提示 |

该语义通过 `selectProvidedFields` 机制实现，避免「未填」被误判为「清除」。

**本节来源**
- [apps/api/src/modules/llm/llm-model-config.service.ts:182-255](file://apps/api/src/modules/llm/llm-model-config.service.ts#L182-L255)
- [apps/api/src/modules/llm/llm-model-config.service.ts:107-160](file://apps/api/src/modules/llm/llm-model-config.service.ts#L107-L160)
- [apps/api/src/modules/llm/llm-model-config.service.ts:484-502](file://apps/api/src/modules/llm/llm-model-config.service.ts#L484-L502)

#### Embedding 向量模型配置服务

`embedding-model-config.service.ts` 是同一加密能力的第二条业务集成线。它与 LLM 服务保持高度一致的约定：

- 所有读写都带 `userId` 过滤，查不到一律 404。
- API Key 只存 AES-256-GCM 密文，明文永不落库、永不回显、永不写日志。
- baseURL 会被服务端真实请求，必须挡住内网 / 链路本地地址。
- 供应商差异只体现在 `EMBEDDING_PROVIDER_PRESETS`，不在本文件散落判断。
- 维度只做记录与比对，服务端绝不下发 `dimensions` 请求参数。

```mermaid
classDiagram
class EmbeddingModelConfigService {
+list(viewer) Promise
+create(input, viewer) Promise
+update(id, input, viewer) Promise
+remove(id, viewer) Promise
+probeModels(input, viewer) Promise
+testModel(input, viewer) Promise
-assertProviderSupported(provider) EmbeddingProvider
-assertBaseUrlAllowed(baseUrl) string
-assertRoomForModels(userId, provider, incoming) Promise
-resolveApiKey(apiKey, configId, userId) Promise
-fetchUpstreamModels(baseUrl, apiKey) Promise
-decryptApiKey(cipher) string
-encryptApiKey(plaintext) string
-toDto(row) object
-notFound() NotFoundException
}
class SecretBox {
+encryptSecret(plaintext, secret) string
+decryptSecret(payload, secret) string
+buildSecretHint(plaintext) string
+resolveSecretMaterial() string
+isSecretBoxConfigured() boolean
}
class PrismaService {
+embeddingModelConfig
+$transaction(callback) Promise
}
EmbeddingModelConfigService --> SecretBox : "加密与解密"
EmbeddingModelConfigService --> PrismaService : "读写配置"
```

**图表来源**
- [apps/api/src/modules/llm/embedding-model-config.service.ts:96-607](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L96-L607)
- [apps/api/src/common/crypto/secret-box.ts:53-141](file://apps/api/src/common/crypto/secret-box.ts#L53-L141)

Embedding 服务的 API Key 三态语义与 LLM 完全一致：

| 输入状态 | 含义 | 落库结果 |
|---|---|---|
| 未提供 `apiKey` | 保留现有值 | 不修改 `api_key_cipher` 与 `api_key_hint` |
| 提供 `null` | 清除 | 写入 `null` |
| 提供非空字符串 | 重新加密 | 写入新密文与新提示 |

此外，Embedding 服务还实现了「现填 Key 优先、回退到指定配置密文」的 `resolveApiKey` 逻辑，供 `probeModels` 与 `testModel` 在不落库的情况下直接使用表单中填写的凭据。

**本节来源**
- [apps/api/src/modules/llm/embedding-model-config.service.ts:115-172](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L115-L172)
- [apps/api/src/modules/llm/embedding-model-config.service.ts:194-265](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L194-L265)
- [apps/api/src/modules/llm/embedding-model-config.service.ts:285-322](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L285-L322)
- [apps/api/src/modules/llm/embedding-model-config.service.ts:498-516](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L498-L516)

#### 控制器与模块

LLM 控制器负责：

- 使用 `SessionGuard` 保证请求来自登录用户。
- 使用 `@CurrentViewer()` 注入当前用户。
- 使用 `ZodValidationPipe` 校验请求体。
- 对路径参数 `id` 做 CUID 格式校验。
- 把业务调用委托给服务层。

Embedding 控制器与 LLM 控制器同构，额外暴露 `POST /embedding-model-configs/models` 与 `POST /embedding-model-configs/test`，分别用于代理拉取模型列表和发送最小向量化测试请求。

模块负责注册控制器与服务，并导出服务供其他模块复用。

**本节来源**
- [apps/api/src/modules/llm/llm-model-config.controller.ts:36-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L36-L96)
- [apps/api/src/modules/llm/embedding-model-config.controller.ts:36-109](file://apps/api/src/modules/llm/embedding-model-config.controller.ts#L36-L109)
- [apps/api/src/modules/llm/llm.module.ts:5-10](file://apps/api/src/modules/llm/llm.module.ts#L5-L10)

#### 数据模型

`LlmModelConfig` 与 `EmbeddingModelConfig` 表都包含与加密相关的字段：

| 字段 | 类型 | 说明 |
|---|---|---|
| `user_id` | String | 归属用户 |
| `provider` | Enum | 模型供应商 |
| `base_url` | String | 基地址，不含 `/chat/completions` 或 `/embeddings` |
| `api_key_cipher` | String? | AES-256-GCM 密文 |
| `api_key_hint` | String? | 末 4 位提示 |
| `model_id` | String | 模型 ID |
| `display_name` | String | 显示名 |
| `context_window` | Int | 上下文窗口（仅 LLM） |
| `reasoning_effort` | Enum | 思考强度（仅 LLM） |
| `dimensions` | Int | 向量维度（仅 Embedding） |
| `max_input_tokens` | Int | 单条输入 token 上限（仅 Embedding） |
| `is_default` | Boolean | 是否默认 |

**本节来源**
- [apps/api/prisma/schema.prisma:395-422](file://apps/api/prisma/schema.prisma#L395-L422)

### 依赖关系分析

```mermaid
graph LR
Shared["@maple/shared<br/>llm.ts / embedding.ts"] --> LlmController
Shared --> LlmService
Shared --> EmbeddingController
Shared --> EmbeddingService
Crypto["secret-box.ts"] --> LlmService
Crypto --> EmbeddingService
Prisma["prisma.service.ts"] --> LlmService
Prisma --> EmbeddingService
Schema["schema.prisma"] --> Prisma
LlmController --> LlmService
EmbeddingController --> EmbeddingService
Module --> LlmController
Module --> LlmService
Module --> EmbeddingController
Module --> EmbeddingService
```

**图表来源**
- [apps/api/src/modules/llm/llm-model-config.controller.ts:1-22](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L1-L22)
- [apps/api/src/modules/llm/llm-model-config.service.ts:1-39](file://apps/api/src/modules/llm/llm-model-config.service.ts#L1-L39)
- [apps/api/src/modules/llm/embedding-model-config.controller.ts:1-31](file://apps/api/src/modules/llm/embedding-model-config.controller.ts#L1-L31)
- [apps/api/src/modules/llm/embedding-model-config.service.ts:1-38](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L1-L38)
- [apps/api/src/modules/llm/llm.module.ts:1-10](file://apps/api/src/modules/llm/llm.module.ts#L1-L10)

依赖特点如下：

1. 加密模块不依赖业务模块，属于底层工具，被 LLM 与 Embedding 两条服务同时消费。
2. 两条服务层同时依赖加密模块与 Prisma。
3. 控制器只依赖服务层与共享类型。
4. 模块层只做装配，不包含业务逻辑。
5. 数据模型通过 Prisma 生成代码间接被服务层使用。
6. Embedding 契约复用 LLM 的 `LlmBaseUrlSchema` 与 `LLM_PROVIDER_PRESETS.qianwen`，使 baseURL 校验与预设文案保持一致。

**本节来源**
- [apps/api/src/modules/llm/llm-model-config.controller.ts:1-22](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L1-L22)
- [apps/api/src/modules/llm/llm-model-config.service.ts:1-39](file://apps/api/src/modules/llm/llm-model-config.service.ts#L1-L39)
- [apps/api/src/modules/llm/embedding-model-config.controller.ts:1-31](file://apps/api/src/modules/llm/embedding-model-config.controller.ts#L1-L31)
- [apps/api/src/modules/llm/embedding-model-config.service.ts:1-38](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L1-L38)
- [apps/api/src/modules/llm/llm.module.ts:1-10](file://apps/api/src/modules/llm/llm.module.ts#L1-L10)
- [packages/shared/src/embedding.ts:1-312](file://packages/shared/src/embedding.ts#L1-L312)

### 性能与安全特性

#### 性能特征

| 操作 | 时间复杂度 | 空间复杂度 | 说明 |
|---|---|---|---|
| 单次加密 | O(n) | O(n) | n 为 API Key 长度 |
| 单次解密 | O(n) | O(n) | n 为密文长度 |
| 列表查询 | O(k) | O(k) | k 为用户配置条数 |
| 批量创建 | O(m) | O(m) | m 为一次提交的模型数量 |
| 上游模型列表 | 受网络与响应大小限制 | 受上限限制 | 超时、重定向、体积均受控 |
| 向量测试 | 受网络与响应大小限制 | 受上限限制 | 向量响应比对话大，上限单独放宽 |

加密与解密均为线性复杂度，且只在 API Key 变更时执行。列表与更新操作不涉及全量明文处理。

#### 安全特性

| 安全措施 | 位置 | 效果 |
|---|---|---|
| 环境变量主密钥 | `secret-box.ts` | 避免硬编码 |
| 最小长度校验 | `secret-box.ts` | 拒绝弱密钥 |
| 随机 IV | `secret-box.ts` | 防重复密文 |
| GCM 认证标签 | `secret-box.ts` | 防篡改 |
| 密文版本前缀 | `secret-box.ts` | 支持算法演进 |
| 明文不落库 | `llm-model-config.service.ts`、`embedding-model-config.service.ts` | 数据库无明文 |
| 明文不回显 | `llm-model-config.service.ts`、`embedding-model-config.service.ts` | DTO 不含 API Key |
| 明文不写日志 | `llm-model-config.service.ts`、`embedding-model-config.service.ts` | 日志无敏感信息 |
| 用户隔离查询 | `llm-model-config.service.ts`、`embedding-model-config.service.ts` | 越权查不到 |
| 内网地址默认拒绝 | `llm-model-config.service.ts`、`embedding-model-config.service.ts` | 降低 SSRF 风险 |
| 上游请求超时 | `llm-model-config.service.ts`、`embedding-model-config.service.ts` | 防止长连接拖垮进程 |
| 上游响应体积限制 | `llm-model-config.service.ts`、`embedding-model-config.service.ts` | 防止大响应耗尽内存 |
| 禁止重定向 | `llm-model-config.service.ts`、`embedding-model-config.service.ts` | 防止 301 跳到内网地址绕过校验 |

**本节来源**
- [apps/api/src/common/crypto/secret-box.ts:1-141](file://apps/api/src/common/crypto/secret-box.ts#L1-L141)
- [apps/api/src/modules/llm/llm-model-config.service.ts:40-54](file://apps/api/src/modules/llm/llm-model-config.service.ts#L40-L54)
- [apps/api/src/modules/llm/llm-model-config.service.ts:512-531](file://apps/api/src/modules/llm/llm-model-config.service.ts#L512-L531)
- [apps/api/src/modules/llm/llm-model-config.service.ts:557-573](file://apps/api/src/modules/llm/llm-model-config.service.ts#L557-L573)
- [apps/api/src/modules/llm/embedding-model-config.service.ts:40-58](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L40-L58)
- [apps/api/src/modules/llm/embedding-model-config.service.ts:543-562](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L543-L562)
- [apps/api/src/modules/llm/embedding-model-config.service.ts:564-578](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L564-L578)

### 故障排查指南

| 现象 | 可能原因 | 排查方向 |
|---|---|---|
| 保存 API Key 报 503 | 未配置 `LLM_CONFIG_SECRET` 或长度不足 | 检查环境变量是否设置且至少 32 字符 |
| 读取已保存 API Key 报 503 | 主密钥缺失或密文无法解密 | 区分管理员未配置与密文失效 |
| 解密失败提示密文失效 | 主密钥轮换或密文被篡改 | 提示用户重新填写 API Key |
| 更新后 API Key 未变化 | 请求体未提供 `apiKey` | 确认是否使用三态语义 |
| 更新后 API Key 被清空 | 请求体传入 `null` | 确认前端是否误传 null |
| 新建时报冲突 | 同一供应商模型数量超限 | 减少提交数量或删除旧配置 |
| 测试模型失败 | 地址不可达、Key 无效、上游非 JSON | 查看 `ok`、`status`、`message`、`latencyMs` |
| 内网地址被拒绝 | 默认禁止本机与内网地址 | 如需本地模型，开启允许私有地址的环境变量 |
| Embedding 测试返回维度不一致 | 配置里声明的维度与上游实际返回不符 | 以测试结果为准，手动修正 `dimensions` |
| Embedding 拉取模型列表失败 | 上游非 OpenAI 规范响应结构 | 检查 `/models` 返回是否为数组或 `{ data: [...] }` |

```mermaid
flowchart TD
Error(["加密或解密异常"]) --> CheckEnv{"LLM_CONFIG_SECRET 有效？"}
CheckEnv --> |否| AdminError["返回 503：<br/>服务端未配置加密密钥"]
CheckEnv --> |是| CheckCipher{"密文格式正确？"}
CheckCipher --> |否| CorruptedError["返回 503：<br/>密文无法解密"]
CheckCipher --> |是| DecryptSuccess["返回明文"]
```

**图表来源**
- [apps/api/src/common/crypto/secret-box.ts:53-132](file://apps/api/src/common/crypto/secret-box.ts#L53-L132)
- [apps/api/src/modules/llm/llm-model-config.service.ts:484-502](file://apps/api/src/modules/llm/llm-model-config.service.ts#L484-L502)
- [apps/api/src/modules/llm/embedding-model-config.service.ts:498-516](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L498-L516)

**本节来源**
- [apps/api/src/common/crypto/secret-box.ts:53-132](file://apps/api/src/common/crypto/secret-box.ts#L53-L132)
- [apps/api/src/modules/llm/llm-model-config.service.ts:484-502](file://apps/api/src/modules/llm/llm-model-config.service.ts#L484-L502)
- [apps/api/src/modules/llm/llm-model-config.service.ts:533-547](file://apps/api/src/modules/llm/llm-model-config.service.ts#L533-L547)
- [apps/api/src/modules/llm/embedding-model-config.service.ts:498-516](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L498-L516)

### 结论

本仓库中的 AES-256-GCM 加密模块是一个轻量但完整的对称加密工具。它通过环境变量主密钥、HKDF 派生、随机 IV、GCM 认证标签与密文版本前缀，实现了可演进、可检测篡改、可区分配置状态的加密能力。

当前实现已被两条业务链路共同复用：`LlmModelConfigService` 负责对话模型配置，`EmbeddingModelConfigService` 负责向量模型配置。两者共享同一套加解密函数、同一份环境变量、同一套三态更新语义与同一套错误分类，从而避免了为每种配置类型各自维护一份加密逻辑。业务侧在落库、回显、日志、越权、内网地址、上游请求等方面形成完整的安全边界；当前重点仍在于「凭据存储安全」，而非 LLM 或 embedding 的调用层。后续如需扩展调用适配、连接测试或更多供应商，应沿用相同的隔离与防护约定。