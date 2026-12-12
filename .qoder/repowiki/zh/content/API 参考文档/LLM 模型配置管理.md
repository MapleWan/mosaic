# LLM 与 Embedding 模型配置管理

<cite>
**本文引用的文件**   
- [llm-model-config.controller.ts](file://apps/api/src/modules/llm/llm-model-config.controller.ts)
- [llm-model-config.service.ts](file://apps/api/src/modules/llm/llm-model-config.service.ts)
- [embedding-model-config.controller.ts](file://apps/api/src/modules/llm/embedding-model-config.controller.ts)
- [embedding-model-config.service.ts](file://apps/api/src/modules/llm/embedding-model-config.service.ts)
- [llm.module.ts](file://apps/api/src/modules/llm/llm.module.ts)
- [schema.prisma](file://apps/api/prisma/schema.prisma)
- [20261210103000_llm_model_configs/migration.sql](file://apps/api/prisma/migrations/20261210103000_llm_model_configs/migration.sql)
- [20261212103000_embedding_model_configs/migration.sql](file://apps/api/prisma/migrations/20261212103000_embedding_model_configs/migration.sql)
- [llm.ts](file://packages/shared/src/llm.ts)
- [embedding.ts](file://packages/shared/src/embedding.ts)
- [index.ts](file://packages/shared/index.ts)
- [llm-model-configs.ts](file://apps/web/lib/api/llm-model-configs.ts)
- [embedding-model-configs.ts](file://apps/web/lib/api/embedding-model-configs.ts)
- [page.tsx](file://apps/web/app/settings/ai/page.tsx)
- [llm-model-config-manager.tsx](file://apps/web/components/settings/llm-model-config-manager.tsx)
- [embedding-model-config-manager.tsx](file://apps/web/components/settings/embedding-model-config-manager.tsx)
</cite>

## 目录

1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [关键组件详解](#关键组件详解)
6. [依赖关系分析](#依赖关系分析)
7. [性能与安全特性](#性能与安全特性)
8. [故障排查指南](#故障排查指南)
9. [结论](#结论)

## 简介

本模块为登录用户提供两类「用户级 AI 模型配置」能力：对话模型（LLM）与向量模型（Embedding）。两者都归属单个用户，包含供应商、服务基地址、加密后的 API Key、模型 ID、显示名与能力参数；对外暴露 REST 接口，并在 `/settings/ai` 提供完整的前端配置界面。

对话模型配置用于文本生成与推理，字段包括上下文窗口与思考强度；向量模型配置用于向量化输入，字段包括输出维度与单条输入 token 上限。两者共享同一套安全约定——API Key 使用 AES-256-GCM 加密存储，明文不落库、不回显、不写日志；所有查询都按当前登录用户隔离，查不到一律返回 404，避免泄露其他用户的配置是否存在。

本轮新增 embedding 模型配置系统，与既有 LLM 配置并列存在：它们共用 `LlmProvider` 枚举列与 `secret-box` 加解密工具，但各自有独立的表、路由、契约与前端管理器。后续调用层可在同一份凭据基础上分别接入对话适配器与向量化能力。

## 项目结构

该功能横跨后端 NestJS 模块、Prisma 数据模型、共享类型契约以及 Next.js 前端页面与组件：

```mermaid
graph TB
subgraph "前端"
AiPage["设置页<br/>settings/ai/page.tsx"]
Tabs["AI 设置标签页<br/>ai-settings-tabs.tsx"]
LlmManager["对话模型管理器<br/>llm-model-config-manager.tsx"]
EmbManager["向量模型管理器<br/>embedding-model-config-manager.tsx"]
LlmClient["浏览器客户端封装<br/>lib/api/llm-model-configs.ts"]
EmbClient["浏览器客户端封装<br/>lib/api/embedding-model-configs.ts"]
end
subgraph "共享契约"
SharedLlm["LLM 类型与校验<br/>packages/shared/src/llm.ts"]
SharedEmb["Embedding 类型与校验<br/>packages/shared/src/embedding.ts"]
end
subgraph "后端 API"
LlmController["对话控制器<br/>llm-model-config.controller.ts"]
EmbController["向量控制器<br/>embedding-model-config.controller.ts"]
LlmService["对话业务逻辑<br/>llm-model-config.service.ts"]
EmbService["向量业务逻辑<br/>embedding-model-config.service.ts"]
Module["NestJS 模块<br/>llm.module.ts"]
end
subgraph "数据层"
PrismaSchema["Prisma 模型<br/>schema.prisma"]
LlmMigration["对话迁移<br/>20261210103000_llm_model_configs"]
EmbMigration["向量迁移<br/>20261212103000_embedding_model_configs"]
end
AiPage --> Tabs
Tabs --> LlmManager
Tabs --> EmbManager
LlmManager --> LlmClient
EmbManager --> EmbClient
LlmClient --> LlmController
EmbClient --> EmbController
LlmController --> LlmService
EmbController --> EmbService
LlmService --> PrismaSchema
EmbService --> PrismaSchema
PrismaSchema --> LlmMigration
PrismaSchema --> EmbMigration
LlmManager --> SharedLlm
EmbManager --> SharedEmb
LlmClient --> SharedLlm
EmbClient --> SharedEmb
LlmController --> SharedLlm
EmbController --> SharedEmb
LlmService --> SharedLlm
EmbService --> SharedEmb
```

**图表来源**
- [page.tsx:17-65](file://apps/web/app/settings/ai/page.tsx#L17-L65)
- [llm-model-config-manager.tsx:1-800](file://apps/web/components/settings/llm-model-config-manager.tsx#L1-L800)
- [embedding-model-config-manager.tsx:1-800](file://apps/web/components/settings/embedding-model-config-manager.tsx#L1-L800)
- [llm-model-configs.ts:1-83](file://apps/web/lib/api/llm-model-configs.ts#L1-L83)
- [embedding-model-configs.ts:1-90](file://apps/web/lib/api/embedding-model-configs.ts#L1-L90)
- [llm-model-config.controller.ts:1-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L1-L96)
- [embedding-model-config.controller.ts:1-109](file://apps/api/src/modules/llm/embedding-model-config.controller.ts#L1-L109)
- [llm-model-config.service.ts:1-653](file://apps/api/src/modules/llm/llm-model-config.service.ts#L1-L653)
- [embedding-model-config.service.ts:1-669](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L1-L669)
- [llm.module.ts:1-10](file://apps/api/src/modules/llm/llm.module.ts#L1-L10)
- [schema.prisma:395-455](file://apps/api/prisma/schema.prisma#L395-L455)
- [20261210103000_llm_model_configs/migration.sql:1-37](file://apps/api/prisma/migrations/20261210103000_llm_model_configs/migration.sql#L1-L37)
- [20261212103000_embedding_model_configs/migration.sql:1-30](file://apps/api/prisma/migrations/20261212103000_embedding_model_configs/migration.sql#L1-L30)

**章节来源**
- [page.tsx:17-65](file://apps/web/app/settings/ai/page.tsx#L17-L65)
- [llm-model-config-manager.tsx:1-800](file://apps/web/components/settings/llm-model-config-manager.tsx#L1-L800)
- [embedding-model-config-manager.tsx:1-800](file://apps/web/components/settings/embedding-model-config-manager.tsx#L1-L800)
- [llm-model-configs.ts:1-83](file://apps/web/lib/api/llm-model-configs.ts#L1-L83)
- [embedding-model-configs.ts:1-90](file://apps/web/lib/api/embedding-model-configs.ts#L1-L90)
- [llm-model-config.controller.ts:1-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L1-L96)
- [embedding-model-config.controller.ts:1-109](file://apps/api/src/modules/llm/embedding-model-config.controller.ts#L1-L109)
- [llm-model-config.service.ts:1-653](file://apps/api/src/modules/llm/llm-model-config.service.ts#L1-L653)
- [embedding-model-config.service.ts:1-669](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L1-L669)
- [llm.module.ts:1-10](file://apps/api/src/modules/llm/llm.module.ts#L1-L10)
- [schema.prisma:395-455](file://apps/api/prisma/schema.prisma#L395-L455)
- [20261210103000_llm_model_configs/migration.sql:1-37](file://apps/api/prisma/migrations/20261210103000_llm_model_configs/migration.sql#L1-L37)
- [20261212103000_embedding_model_configs/migration.sql:1-30](file://apps/api/prisma/migrations/20261212103000_embedding_model_configs/migration.sql#L1-L30)

## 核心组件

| 组件 | 职责 | 关键行为 |
|---|---|---|
| `LlmModelConfigController` | 暴露对话模型 REST 路由并绑定会话鉴权 | 列表、批量新增、拉取模型列表、测试模型、单条更新、删除；ID 格式非法与不存在统一返回 404 |
| `LlmModelConfigService` | 对话模型的业务逻辑 | 用户隔离查询、默认项互斥、API Key 加解密、baseURL 安全校验、上游请求防护、DTO 白名单输出 |
| `EmbeddingModelConfigController` | 暴露向量模型 REST 路由并绑定会话鉴权 | 列表、批量新增、拉取模型列表、测试模型、单条更新、删除；ID 格式非法与不存在统一返回 404 |
| `EmbeddingModelConfigService` | 向量模型的业务逻辑 | 用户隔离查询、默认项互斥、API Key 加解密、baseURL 安全校验、`/embeddings` 最小测试、DTO 白名单输出 |
| `LlmModule` | NestJS 模块装配 | 注册两个控制器与服务，导出服务供外部复用 |
| `LlmModelConfigDto` / `EmbeddingModelConfigDto` | 对外数据结构 | 不含明文 API Key，只含 `hasApiKey` 与末 4 位提示 |
| `LlmProvider` / `EmbeddingProvider` | 供应商与能力枚举 | 对话支持 MiniMax、DeepSeek、千问、OpenAI Compatible；向量目前仅开放千问 |
| `LlmModelConfigManager` | 对话模型前端界面 | 供应商选择、模型列表拉取、批量新增、编辑、默认项切换、逐条或表单内测试 |
| `EmbeddingModelConfigManager` | 向量模型前端界面 | 固定千问云、勾选多个模型、维度与输入上限记录、逐条或表单内测试 |
| `AiSettingsPage` | 设置页入口 | 服务端渲染时并行拉取对话与向量配置列表，失败时降级对应页签 |

**章节来源**
- [llm-model-config.controller.ts:23-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L23-L96)
- [embedding-model-config.controller.ts:46-109](file://apps/api/src/modules/llm/embedding-model-config.controller.ts#L46-L109)
- [llm-model-config.service.ts:78-574](file://apps/api/src/modules/llm/llm-model-config.service.ts#L78-L574)
- [embedding-model-config.service.ts:95-607](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L95-L607)
- [llm.module.ts:1-10](file://apps/api/src/modules/llm/llm.module.ts#L1-L10)
- [llm.ts:395-597](file://packages/shared/src/llm.ts#L395-L597)
- [embedding.ts:20-312](file://packages/shared/src/embedding.ts#L20-L312)
- [llm-model-config-manager.tsx:236-800](file://apps/web/components/settings/llm-model-config-manager.tsx#L236-L800)
- [embedding-model-config-manager.tsx:183-1574](file://apps/web/components/settings/embedding-model-config-manager.tsx#L183-L1574)
- [page.tsx:17-65](file://apps/web/app/settings/ai/page.tsx#L17-L65)

## 架构总览

系统采用前后端分离的 REST 架构：Next.js 页面负责身份校验与首屏数据获取，浏览器通过封装好的客户端调用后端；后端由 NestJS 控制器接收请求，服务层完成权限、校验、加密与上游通信，最终通过 Prisma 访问 PostgreSQL。对话与向量两条链路在控制器层完全独立，但在 `secret-box` 加解密、baseURL 校验与 `LLM_ALLOW_PRIVATE_BASE_URL` 开关上复用同一实现。

```mermaid
sequenceDiagram
participant User as "用户浏览器"
participant Page as "设置页 page.tsx"
participant Tabs as "AI 设置标签页"
participant LlmManager as "对话管理器 llm-model-config-manager.tsx"
participant EmbManager as "向量管理器 embedding-model-config-manager.tsx"
participant LlmClient as "浏览器客户端 llm-model-configs.ts"
participant EmbClient as "浏览器客户端 embedding-model-configs.ts"
participant LlmController as "LlmModelConfigController"
participant EmbController as "EmbeddingModelConfigController"
participant LlmService as "LlmModelConfigService"
participant EmbService as "EmbeddingModelConfigService"
participant Database as "PostgreSQL"
User->>Page : 打开 /settings/ai
Page->>Page : requireUser()
Page->>LlmClient : GET /llm-model-configs
Page->>EmbClient : GET /embedding-model-configs
LlmClient->>LlmController : 携带会话 Cookie
EmbClient->>EmbController : 携带会话 Cookie
LlmController->>LlmService : list(viewer)
EmbController->>EmbService : list(viewer)
LlmService->>Database : 按 userId 查询 llm_model_configs
EmbService->>Database : 按 userId 查询 embedding_model_configs
Database-->>LlmService : 当前用户对话配置
Database-->>EmbService : 当前用户向量配置
LlmService-->>LlmController : DTO 列表
EmbService-->>EmbController : DTO 列表
LlmController-->>Page : 对话列表
EmbController-->>Page : 向量列表
Page-->>Tabs : 传入两份 items
Tabs->>LlmManager : 渲染对话配置
Tabs->>EmbManager : 渲染向量配置
LlmManager->>LlmClient : 新增 / 更新 / 删除 / 测试
EmbManager->>EmbClient : 新增 / 更新 / 删除 / 测试
LlmClient->>LlmController : 对应 REST 方法
EmbClient->>EmbController : 对应 REST 方法
LlmController->>LlmService : 执行业务逻辑
EmbController->>EmbService : 执行业务逻辑
LlmService->>Database : 读写 llm_model_configs
EmbService->>Database : 读写 embedding_model_configs
Database-->>LlmService : 结果
Database-->>EmbService : 结果
LlmService-->>LlmController : DTO 或错误
EmbService-->>EmbController : DTO 或错误
LlmController-->>LlmManager : 响应
EmbController-->>EmbManager : 响应
LlmManager-->>User : 更新界面或展示测试结果
EmbManager-->>User : 更新界面或展示测试结果
```

**图表来源**
- [page.tsx:17-65](file://apps/web/app/settings/ai/page.tsx#L17-L65)
- [llm-model-configs.ts:26-83](file://apps/web/lib/api/llm-model-configs.ts#L26-L83)
- [embedding-model-configs.ts:26-90](file://apps/web/lib/api/embedding-model-configs.ts#L26-L90)
- [llm-model-config.controller.ts:36-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L36-L96)
- [embedding-model-config.controller.ts:51-109](file://apps/api/src/modules/llm/embedding-model-config.controller.ts#L51-L109)
- [llm-model-config.service.ts:91-267](file://apps/api/src/modules/llm/llm-model-config.service.ts#L91-L267)
- [embedding-model-config.service.ts:99-277](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L99-L277)
- [schema.prisma:395-455](file://apps/api/prisma/schema.prisma#L395-L455)

## 关键组件详解

### 数据模型与数据库设计

对话模型与向量模型各有一张用户级配置表，字段围绕「供应商 + 端点 + 凭据 + 模型 + 能力参数」组织。API Key 以密文形式保存，同时保留末 4 位用于界面提示；`isDefault` 保证每个用户至多一条默认配置。

对话模型表 `llm_model_configs` 包含上下文窗口与思考强度；向量模型表 `embedding_model_configs` 包含输出维度与单条输入 token 上限。两张表都通过 `user_id` 外键关联 `users.id`，级联删除，并按 `userId` 建索引、用 partial unique index 约束每用户唯一默认项。

| 字段 | 含义 | 约束 |
|---|---|---|
| `id` | 主键 | cuid |
| `userId` | 归属用户 | 外键关联 `users.id`，级联删除 |
| `provider` | 供应商 | `minimax`、`deepseek`、`qianwen`、`openai_compatible`（对话）；`qianwen`（向量） |
| `baseUrl` | 服务基地址 | 不含 `/chat/completions` 或 `/embeddings` 等请求路径 |
| `apiKeyCipher` | AES-256-GCM 密文 | 无 Key 时为 null |
| `apiKeyHint` | 末 4 位提示 | 明文长度不足时不存 |
| `modelId` | 模型 ID | 必填 |
| `displayName` | 显示名 | 必填 |
| `contextWindow` | 上下文窗口 | token 整数（仅对话） |
| `reasoningEffort` | 思考强度 | 默认 `off`（仅对话） |
| `dimensions` | 输出向量维度 | 1–8192（仅向量） |
| `maxInputTokens` | 单条输入 token 上限 | 1–1,000,000（仅向量） |
| `isDefault` | 是否默认 | 每用户唯一 |
| `createdAt` / `updatedAt` | 时间戳 | 自动维护 |

```mermaid
erDiagram
USER {
string id PK
string username UK
boolean must_change_password
timestamp created_at
}
LLM_MODEL_CONFIG {
string id PK
string user_id FK
enum provider
text base_url
text api_key_cipher
text api_key_hint
text model_id
text display_name
int context_window
enum reasoning_effort
boolean is_default
timestamp created_at
timestamp updated_at
}
EMBEDDING_MODEL_CONFIG {
string id PK
string user_id FK
enum provider
text base_url
text api_key_cipher
text api_key_hint
text model_id
text display_name
int dimensions
int max_input_tokens
boolean is_default
timestamp created_at
timestamp updated_at
}
USER ||--o{ LLM_MODEL_CONFIG : "拥有"
USER ||--o{ EMBEDDING_MODEL_CONFIG : "拥有"
```

**图表来源**
- [schema.prisma:58-92](file://apps/api/prisma/schema.prisma#L58-L92)
- [schema.prisma:395-455](file://apps/api/prisma/schema.prisma#L395-L455)
- [20261210103000_llm_model_configs/migration.sql:1-37](file://apps/api/prisma/migrations/20261210103000_llm_model_configs/migration.sql#L1-L37)
- [20261212103000_embedding_model_configs/migration.sql:1-30](file://apps/api/prisma/migrations/20261212103000_embedding_model_configs/migration.sql#L1-L30)

**章节来源**
- [schema.prisma:395-455](file://apps/api/prisma/schema.prisma#L395-L455)
- [20261210103000_llm_model_configs/migration.sql:1-37](file://apps/api/prisma/migrations/20261210103000_llm_model_configs/migration.sql#L1-L37)
- [20261212103000_embedding_model_configs/migration.sql:1-30](file://apps/api/prisma/migrations/20261212103000_embedding_model_configs/migration.sql#L1-L30)

### 控制器与路由

对话控制器位于 `/llm-model-configs`，向量控制器位于 `/embedding-model-configs`，全部受会话守卫保护。它们把输入交给 Zod 校验管道，再委托给服务层；对 `:id` 做格式校验，非法 ID 与查不到记录都返回 404，不泄露存在性。

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/llm-model-configs` | 返回当前用户的全部对话配置 |
| `POST` | `/llm-model-configs` | 批量新增对话模型，共享同一份供应商、地址与 Key |
| `POST` | `/llm-model-configs/models` | 代理拉取上游模型列表，不落库 |
| `POST` | `/llm-model-configs/test` | 向上游发最小对话请求，验证可用性 |
| `PATCH` | `/llm-model-configs/:id` | 只更新显式提供的字段 |
| `DELETE` | `/llm-model-configs/:id` | 删除指定配置 |
| `GET` | `/embedding-model-configs` | 返回当前用户的全部向量配置 |
| `POST` | `/embedding-model-configs` | 批量新增向量模型，共享同一份供应商、地址与 Key |
| `POST` | `/embedding-model-configs/models` | 代理拉取上游模型列表，不落库 |
| `POST` | `/embedding-model-configs/test` | 向上游发一次最小向量化请求，验证可用性 |
| `PATCH` | `/embedding-model-configs/:id` | 只更新显式提供的字段 |
| `DELETE` | `/embedding-model-configs/:id` | 删除指定配置 |

```mermaid
classDiagram
class LlmModelConfigController {
+list(viewer) LlmModelConfigListDto
+create(input, viewer) LlmModelConfigListDto
+probeModels(input, viewer) LlmModelListDto
+testModel(input, viewer) LlmModelTestResultDto
+update(id, input, viewer) LlmModelConfigDto
+remove(id, viewer) void
-assertIdFormat(id) void
}
class EmbeddingModelConfigController {
+list(viewer) EmbeddingModelConfigListDto
+create(input, viewer) EmbeddingModelConfigListDto
+probeModels(input, viewer) EmbeddingModelListDto
+testModel(input, viewer) EmbeddingModelTestResultDto
+update(id, input, viewer) EmbeddingModelConfigDto
+remove(id, viewer) void
-assertIdFormat(id) void
}
class LlmModelConfigService {
+list(viewer) LlmModelConfigListDto
+create(input, viewer) LlmModelConfigListDto
+update(id, input, viewer) LlmModelConfigDto
+remove(id, viewer) void
+probeModels(input, viewer) LlmModelListDto
+testModel(input, viewer) LlmModelTestResultDto
-resolveApiKey(apiKey, configId, userId) string
-fetchUpstreamModels(baseUrl, apiKey) LlmModelInfo[]
-decryptApiKey(cipher) string
-encryptApiKey(plaintext) string
-assertBaseUrlAllowed(baseUrl) string
-notFound() NotFoundException
-toDto(row) LlmModelConfigDto
}
class EmbeddingModelConfigService {
+list(viewer) EmbeddingModelConfigListDto
+create(input, viewer) EmbeddingModelConfigListDto
+update(id, input, viewer) EmbeddingModelConfigDto
+remove(id, viewer) void
+probeModels(input, viewer) EmbeddingModelListDto
+testModel(input, viewer) EmbeddingModelTestResultDto
-resolveApiKey(apiKey, configId, userId) string
-fetchUpstreamModels(baseUrl, apiKey) EmbeddingModelInfo[]
-decryptApiKey(cipher) string
-encryptApiKey(plaintext) string
-assertBaseUrlAllowed(baseUrl) string
-notFound() NotFoundException
-toDto(row) EmbeddingModelConfigDto
}
LlmModelConfigController --> LlmModelConfigService : "委托业务逻辑"
EmbeddingModelConfigController --> EmbeddingModelConfigService : "委托业务逻辑"
```

**图表来源**
- [llm-model-config.controller.ts:36-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L36-L96)
- [embedding-model-config.controller.ts:51-109](file://apps/api/src/modules/llm/embedding-model-config.controller.ts#L51-L109)
- [llm-model-config.service.ts:88-574](file://apps/api/src/modules/llm/llm-model-config.service.ts#L88-L574)
- [embedding-model-config.service.ts:99-607](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L99-L607)

**章节来源**
- [llm-model-config.controller.ts:23-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L23-L96)
- [embedding-model-config.controller.ts:46-109](file://apps/api/src/modules/llm/embedding-model-config.controller.ts#L46-L109)

### 服务层：权限、校验、加密与上游通信

两个服务层承担相似的安全与业务规则，差异集中在请求路径与能力参数：

1. **用户隔离**：所有查询都带 `userId`，找不到记录直接抛 404。
2. **默认项互斥**：创建或更新时若设置 `isDefault`，先清除同用户旧默认项。
3. **供应商限额**：同一用户在同一供应商下最多保存固定数量的模型（均为 10）。
4. **API Key 三态**：未提供表示保留；`null` 表示清除；非空串重新加密。
5. **baseURL 安全**：默认拒绝本机、内网与链路本地地址；可通过环境变量允许自建端点。
6. **DTO 白名单**：响应体不含 `apiKey` 或 `apiKeyCipher`，只暴露 `hasApiKey` 与 `apiKeyHint`。
7. **上游请求防护**：限制超时、禁止重定向、限制响应大小与解析结果。

对话服务的 `/test` 发 POST `{baseUrl}/chat/completions`，可附带思考强度；向量服务的 `/test` 发 POST `{baseUrl}/embeddings`，刻意不下发 `dimensions` 参数，因为多数上游不接受该参数，静默下发只会换来 400。向量测试额外返回实际维度、维度是否匹配、向量前若干维预览与用量摘要。

```mermaid
flowchart TD
Start(["进入 create / update"]) --> LoadPreset["加载供应商预设"]
LoadPreset --> NormalizeBase["规范化 baseURL"]
NormalizeBase --> CheckPrivate{"是否内网地址"}
CheckPrivate --> |是| RejectPrivate["返回 400：不允许内网地址"]
CheckPrivate --> |否| CheckApiKey{"供应商是否需要 API Key"}
CheckApiKey --> |需要且缺失| RejectApiKey["返回 400：需要填写 API Key"]
CheckApiKey --> |通过| EncryptKey["加密 API Key"]
EncryptKey --> CheckLimit{"是否超过供应商限额"}
CheckLimit --> |超过| RejectLimit["返回 409：超出模型数量"]
CheckLimit --> |通过| Transaction["事务中写入配置"]
Transaction --> ClearOldDefault{"是否设置默认"}
ClearOldDefault --> |是| ClearPrev["清除同用户旧默认项"]
ClearOldDefault --> |否| WriteRow["写入新行"]
ClearPrev --> WriteRow
WriteRow --> ToDto["转换为 DTO"]
ToDto --> End(["返回配置列表"])
RejectPrivate --> End
RejectApiKey --> End
RejectLimit --> End
```

**图表来源**
- [llm-model-config.service.ts:107-160](file://apps/api/src/modules/llm/llm-model-config.service.ts#L107-L160)
- [embedding-model-config.service.ts:115-172](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L115-L172)
- [llm-model-config.service.ts:182-255](file://apps/api/src/modules/llm/llm-model-config.service.ts#L182-L255)
- [embedding-model-config.service.ts:194-265](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L194-L265)
- [llm-model-config.service.ts:516-547](file://apps/api/src/modules/llm/llm-model-config.service.ts#L516-L547)
- [embedding-model-config.service.ts:564-578](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L564-L578)

**章节来源**
- [llm-model-config.service.ts:78-574](file://apps/api/src/modules/llm/llm-model-config.service.ts#L78-L574)
- [embedding-model-config.service.ts:95-607](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L95-L607)

### 模型列表拉取与测试流程

`/models` 用于列出上游可用模型，`/test` 则真正发起一次最小请求，验证地址、Key、模型与能力参数组合是否可用。两者都不落库，但前者失败会抛出网关异常，后者把上游失败包装成 `ok=false` 的诊断结果。

对话测试关注延迟、内容摘要与失败原因；向量测试额外报告实际维度、维度是否匹配配置、向量前 8 维预览与 prompt/total token 用量。向量测试的超时与响应上限比对话更大，因为向量响应体可能达到数十 KB。

```mermaid
sequenceDiagram
participant UI as "前端界面"
participant LlmClient as "llm-model-configs.ts"
participant EmbClient as "embedding-model-configs.ts"
participant LlmController as "对话控制器"
participant EmbController as "向量控制器"
participant LlmService as "对话服务层"
participant EmbService as "向量服务层"
participant Upstream as "LLM 上游"
UI->>LlmClient : probeLlmModels(baseUrl, apiKey?, configId?)
UI->>EmbClient : probeEmbeddingModels(baseUrl, apiKey?, configId?)
LlmClient->>LlmController : POST /llm-model-configs/models
EmbClient->>EmbController : POST /embedding-model-configs/models
LlmController->>LlmService : probeModels(input, viewer)
EmbController->>EmbService : probeModels(input, viewer)
LlmService->>LlmService : resolveApiKey()
EmbService->>EmbService : resolveApiKey()
LlmService->>Upstream : GET {baseUrl}/models
EmbService->>Upstream : GET {baseUrl}/models
Upstream-->>LlmService : 模型列表
Upstream-->>EmbService : 模型列表
LlmService-->>LlmController : 归一化后的模型信息
EmbService-->>EmbController : 归一化后的模型信息
LlmController-->>LlmClient : LlmModelListDto
EmbController-->>EmbClient : EmbeddingModelListDto
LlmClient-->>UI : 下拉候选
EmbClient-->>UI : 下拉候选
UI->>LlmClient : testLlmModelConfig(...)
UI->>EmbClient : testEmbeddingModelConfig(...)
LlmClient->>LlmController : POST /llm-model-configs/test
EmbClient->>EmbController : POST /embedding-model-configs/test
LlmController->>LlmService : testModel(input, viewer)
EmbController->>EmbService : testModel(input, viewer)
LlmService->>Upstream : POST {baseUrl}/chat/completions
EmbService->>Upstream : POST {baseUrl}/embeddings
Upstream-->>LlmService : 成功或错误响应
Upstream-->>EmbService : 成功或错误响应
LlmService-->>LlmController : ok + 摘要
EmbService-->>EmbController : ok + 维度 + 向量预览 + 用量
LlmController-->>LlmClient : LlmModelTestResultDto
EmbController-->>EmbClient : EmbeddingModelTestResultDto
LlmClient-->>UI : 展示延迟、内容摘要与失败原因
EmbClient-->>UI : 展示延迟、实际维度、向量预览与失败原因
```

**图表来源**
- [llm-model-config.service.ts:269-428](file://apps/api/src/modules/llm/llm-model-config.service.ts#L269-L428)
- [embedding-model-config.service.ts:279-439](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L279-L439)
- [llm-model-configs.ts:57-83](file://apps/web/lib/api/llm-model-configs.ts#L57-L83)
- [embedding-model-configs.ts:61-90](file://apps/web/lib/api/embedding-model-configs.ts#L61-L90)

**章节来源**
- [llm-model-config.service.ts:269-428](file://apps/api/src/modules/llm/llm-model-config.service.ts#L269-L428)
- [embedding-model-config.service.ts:279-439](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L279-L439)
- [llm-model-configs.ts:57-83](file://apps/web/lib/api/llm-model-configs.ts#L57-L83)
- [embedding-model-configs.ts:61-90](file://apps/web/lib/api/embedding-model-configs.ts#L61-L90)

### 前端配置界面

设置页在服务端完成用户身份校验后，并行拉取对话与向量配置列表；任一接口不可用都不会拖垮另一侧，而是把失败信息传给标签页降级处理。随后交给对应的管理器处理交互。

对话管理器支持按供应商分组展示、新建时选择供应商与地址、清空或替换已保存的 API Key、将某条配置设为默认、从上游拉取模型列表、在编辑表单、批量新增和列表行上分别测试模型、根据模型能力动态决定思考强度可选档位。

向量管理器固定供应商为千问云，不提供供应商选择；新增时填地址与 Key、勾选一个或多个模型、填写默认维度与默认输入上限，保存后可逐条修改显示名、维度与输入上限。它同样支持从上游拉取模型列表、在编辑表单与列表行上测试模型，并把看起来不像向量模型的条目折叠起来，避免误勾。

```mermaid
flowchart TD
Open(["打开 /settings/ai"]) --> LoadList["服务端并行拉取对话与向量配置"]
LoadList --> Render["渲染 AI 设置标签页"]
Render --> Action{"用户操作"}
Action --> |对话新增| LlmNewForm["选择供应商 → 填地址与 Key → 选模型"]
Action --> |对话编辑| LlmEditForm["修改单条对话模型字段"]
Action --> |向量新增| EmbNewForm["填地址与 Key → 勾选模型 → 填维度与输入上限"]
Action --> |向量编辑| EmbEditForm["修改单条向量模型字段"]
Action --> |测试| TestFlow["调用 /test 接口"]
Action --> |删除| DeleteFlow["调用 DELETE 接口"]
LlmNewForm --> SubmitCreate["POST /llm-model-configs"]
LlmEditForm --> SubmitUpdate["PATCH /llm-model-configs/:id"]
EmbNewForm --> SubmitEmbCreate["POST /embedding-model-configs"]
EmbEditForm --> SubmitEmbUpdate["PATCH /embedding-model-configs/:id"]
TestFlow --> ShowResult["展示延迟、内容摘要或失败原因"]
DeleteFlow --> Refresh["刷新列表"]
SubmitCreate --> Refresh
SubmitUpdate --> Refresh
SubmitEmbCreate --> Refresh
SubmitEmbUpdate --> Refresh
```

**图表来源**
- [page.tsx:17-65](file://apps/web/app/settings/ai/page.tsx#L17-L65)
- [llm-model-config-manager.tsx:236-800](file://apps/web/components/settings/llm-model-config-manager.tsx#L236-L800)
- [embedding-model-config-manager.tsx:183-1574](file://apps/web/components/settings/embedding-model-config-manager.tsx#L183-L1574)

**章节来源**
- [page.tsx:17-65](file://apps/web/app/settings/ai/page.tsx#L17-L65)
- [llm-model-config-manager.tsx:236-800](file://apps/web/components/settings/llm-model-config-manager.tsx#L236-L800)
- [embedding-model-config-manager.tsx:183-1574](file://apps/web/components/settings/embedding-model-config-manager.tsx#L183-L1574)

## 依赖关系分析

模块之间通过共享类型、NestJS 依赖注入与 REST 协议解耦；对话与向量两条链路在控制器与服务层相互独立，只在 `secret-box` 加解密、baseURL 校验与 `LLM_ALLOW_PRIVATE_BASE_URL` 开关上共享实现。

```mermaid
graph LR
SharedLlm["packages/shared/src/llm.ts"]
SharedEmb["packages/shared/src/embedding.ts"]
Index["packages/shared/index.ts"]
WebApiLlm["apps/web/lib/api/llm-model-configs.ts"]
WebApiEmb["apps/web/lib/api/embedding-model-configs.ts"]
WebPage["apps/web/app/settings/ai/page.tsx"]
WebManagerLlm["apps/web/components/settings/llm-model-config-manager.tsx"]
WebManagerEmb["apps/web/components/settings/embedding-model-config-manager.tsx"]
ControllerLlm["apps/api/src/modules/llm/llm-model-config.controller.ts"]
ControllerEmb["apps/api/src/modules/llm/embedding-model-config.controller.ts"]
ServiceLlm["apps/api/src/modules/llm/llm-model-config.service.ts"]
ServiceEmb["apps/api/src/modules/llm/embedding-model-config.service.ts"]
Module["apps/api/src/modules/llm/llm.module.ts"]
Schema["apps/api/prisma/schema.prisma"]
MigrationLlm["apps/api/prisma/migrations/.../llm_model_configs"]
MigrationEmb["apps/api/prisma/migrations/.../embedding_model_configs"]
Index --> SharedLlm
Index --> SharedEmb
WebApiLlm --> SharedLlm
WebApiEmb --> SharedEmb
WebPage --> WebManagerLlm
WebPage --> WebManagerEmb
WebManagerLlm --> WebApiLlm
WebManagerEmb --> WebApiEmb
WebManagerLlm --> SharedLlm
WebManagerEmb --> SharedEmb
ControllerLlm --> SharedLlm
ControllerEmb --> SharedEmb
ControllerLlm --> ServiceLlm
ControllerEmb --> ServiceEmb
ServiceLlm --> Schema
ServiceEmb --> Schema
Module --> ControllerLlm
Module --> ControllerEmb
Module --> ServiceLlm
Module --> ServiceEmb
Schema --> MigrationLlm
Schema --> MigrationEmb
```

**图表来源**
- [index.ts](file://packages/shared/index.ts)
- [llm.ts:1-597](file://packages/shared/src/llm.ts#L1-L597)
- [embedding.ts:1-312](file://packages/shared/src/embedding.ts#L1-L312)
- [llm-model-configs.ts:1-83](file://apps/web/lib/api/llm-model-configs.ts#L1-L83)
- [embedding-model-configs.ts:1-90](file://apps/web/lib/api/embedding-model-configs.ts#L1-L90)
- [page.tsx:1-65](file://apps/web/app/settings/ai/page.tsx#L1-L65)
- [llm-model-config-manager.tsx:1-800](file://apps/web/components/settings/llm-model-config-manager.tsx#L1-L800)
- [embedding-model-config-manager.tsx:1-800](file://apps/web/components/settings/embedding-model-config-manager.tsx#L1-L800)
- [llm-model-config.controller.ts:1-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L1-L96)
- [embedding-model-config.controller.ts:1-109](file://apps/api/src/modules/llm/embedding-model-config.controller.ts#L1-L109)
- [llm-model-config.service.ts:1-653](file://apps/api/src/modules/llm/llm-model-config.service.ts#L1-L653)
- [embedding-model-config.service.ts:1-669](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L1-L669)
- [llm.module.ts:1-10](file://apps/api/src/modules/llm/llm.module.ts#L1-L10)
- [schema.prisma:395-455](file://apps/api/prisma/schema.prisma#L395-L455)
- [20261210103000_llm_model_configs/migration.sql:1-37](file://apps/api/prisma/migrations/20261210103000_llm_model_configs/migration.sql#L1-L37)
- [20261212103000_embedding_model_configs/migration.sql:1-30](file://apps/api/prisma/migrations/20261212103000_embedding_model_configs/migration.sql#L1-L30)

**章节来源**
- [llm.module.ts:1-10](file://apps/api/src/modules/llm/llm.module.ts#L1-L10)
- [llm.ts:1-597](file://packages/shared/src/llm.ts#L1-L597)
- [embedding.ts:1-312](file://packages/shared/src/embedding.ts#L1-L312)

## 性能与安全特性

### 性能考虑

- **列表排序**：默认项优先，其次按更新时间倒序，便于最近使用的配置靠前。
- **批量新增**：同一批模型共享供应商、地址与 Key，并在事务中写入，减少锁竞争与不一致风险。
- **上游请求限流**：拉取模型列表与测试请求都有超时、响应大小与条目上限，防止不可信上游拖垮进程。
- **DTO 投影**：查询只读取必要字段，避免把密文或多余列带入响应。
- **前端增量更新**：保存成功后先更新本地列表，再触发页面刷新，提升交互体验。
- **首屏并行加载**：对话与向量配置列表并行请求，任一失败只降级对应页签。

### 安全约定

| 风险 | 防护措施 |
|---|---|
| 越权访问 | 所有查询带 `userId`，查不到返回 404 |
| API Key 泄露 | AES-256-GCM 密文落库；明文不落库、不回显、不写日志 |
| SSRF | 默认拒绝本机、内网与链路本地地址；禁止重定向 |
| 密钥轮换 | 加密失败区分「未配置密钥」与「密文失效」，返回可读的 503 |
| 上游异常 | 测试接口把上游失败包装为 `ok=false`，入参非法才抛异常 |
| CSRF | 写操作与敏感读操作通过客户端封装附加 CSRF 头 |
| 默认项冲突 | 设置默认前先清除同用户旧默认项 |
| 供应商滥用 | 同一用户同一供应商有模型数量上限 |
| 向量维度漂移 | 维度只做记录与比对，不上发给上游，测试时报告是否匹配 |

**章节来源**
- [llm-model-config.service.ts:40-54](file://apps/api/src/modules/llm/llm-model-config.service.ts#L40-L54)
- [llm-model-config.service.ts:78-86](file://apps/api/src/modules/llm/llm-model-config.service.ts#L78-L86)
- [llm-model-config.service.ts:484-547](file://apps/api/src/modules/llm/llm-model-config.service.ts#L484-L547)
- [embedding-model-config.service.ts:83-94](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L83-L94)
- [embedding-model-config.service.ts:498-516](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L498-L516)
- [embedding-model-config.service.ts:564-578](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L564-L578)
- [llm-model-configs.ts:1-12](file://apps/web/lib/api/llm-model-configs.ts#L1-L12)
- [embedding-model-configs.ts:1-12](file://apps/web/lib/api/embedding-model-configs.ts#L1-L12)

## 故障排查指南

| 现象 | 可能原因 | 排查方向 |
|---|---|---|
| 保存 API Key 报 503 | 服务端未配置 LLM 配置加密密钥 | 检查 `LLM_CONFIG_SECRET` 环境变量 |
| 读取已保存 Key 报 503 | 加密密钥已轮换或密文损坏 | 提示用户重新填写 API Key |
| 对话测试返回 `ok=false` | 上游 401、404、5xx、超时或非 JSON | 查看返回的 `message`、`status`、`latencyMs` |
| 向量测试返回 `ok=false` | 上游 401、404、5xx、超时、非 JSON 或向量维度为空 | 查看 `message`、`status`、`latencyMs`、`dimensions`、`vectorPreview` |
| 向量测试报告维度不匹配 | 配置里声明的维度与实际返回不同 | 按实际维度修改配置，不阻断保存 |
| 测试报 400 | baseURL 指向内网或缺少必需 Key | 检查服务地址与供应商 Key 要求 |
| 测试报 404 | `configId` 不属于当前用户 | 确认传入的是自己的配置 ID |
| 新增报 409 | 同一供应商模型数超限 | 减少本次新增数量或删除已有配置 |
| 列表为空 | 当前用户没有配置 | 正常情况；新建后刷新即可 |
| 编辑后其他模型被影响 | 误以为 PATCH 会波及同供应商其他模型 | PATCH 只改当前行；不同 Key 应视为独立配置 |
| 向量模型列表拉不到 | 上游 /models 返回结构不符合预期 | 查看探针报错，仍可直接手填 Model ID |
| 向量测试报「无法连接服务地址或请求超时」 | 网络不可达、DNS 失败或超时 | 检查 baseURL 与 `LLM_ALLOW_PRIVATE_BASE_URL` |

**章节来源**
- [llm-model-config.service.ts:162-180](file://apps/api/src/modules/llm/llm-model-config.service.ts#L162-L180)
- [llm-model-config.service.ts:295-312](file://apps/api/src/modules/llm/llm-model-config.service.ts#L295-L312)
- [llm-model-config.service.ts:321-428](file://apps/api/src/modules/llm/llm-model-config.service.ts#L321-L428)
- [llm-model-config.service.ts:484-547](file://apps/api/src/modules/llm/llm-model-config.service.ts#L484-L547)
- [llm-model-config.controller.ts:86-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L86-L96)
- [embedding-model-config.service.ts:174-192](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L174-L192)
- [embedding-model-config.service.ts:279-439](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L279-L439)
- [embedding-model-config.service.ts:498-516](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L498-L516)
- [embedding-model-config.service.ts:564-578](file://apps/api/src/modules/llm/embedding-model-config.service.ts#L564-L578)
- [embedding-model-config.controller.ts:98-109](file://apps/api/src/modules/llm/embedding-model-config.controller.ts#L98-L109)

## 结论

本模块实现了用户级 LLM 对话模型配置与 Embedding 向量模型配置的完整闭环：数据模型、迁移、REST 接口、加密存储、用户隔离、上游诊断与前端配置界面均已就位。设计上强调安全边界——API Key 仅密文落库、baseURL 默认拒绝内网、越权一律 404、上游异常不泄露原始响应；同时保持扩展性，后续可在调用层引入对话适配器、token 预算与 embedding 调用能力，而不必改动现有配置契约。

对话与向量两条链路在控制器、服务、契约与前端层面各自独立，但共享 `LlmProvider` 枚举列、AES-256-GCM 加解密、baseURL 安全校验与 `LLM_ALLOW_PRIVATE_BASE_URL` 开关。这种「能力分离、基础设施复用」的结构让新增更多 AI 能力（如图像生成、语音识别）时可以沿用同一套凭据与鉴权模式，而不会污染既有对话或向量配置。