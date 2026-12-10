# LLM 模型配置管理

<cite>
**本文引用的文件**   
- [llm-model-config.controller.ts](file://apps/api/src/modules/llm/llm-model-config.controller.ts)
- [llm-model-config.service.ts](file://apps/api/src/modules/llm/llm-model-config.service.ts)
- [llm.module.ts](file://apps/api/src/modules/llm/llm.module.ts)
- [schema.prisma](file://apps/api/prisma/schema.prisma)
- [migration.sql](file://apps/api/prisma/migrations/20261210103000_llm_model_configs/migration.sql)
- [llm.ts](file://packages/shared/src/llm.ts)
- [index.ts](file://packages/shared/index.ts)
- [llm-model-configs.ts](file://apps/web/lib/api/llm-model-configs.ts)
- [page.tsx](file://apps/web/app/settings/ai/page.tsx)
- [llm-model-config-manager.tsx](file://apps/web/components/settings/llm-model-config-manager.tsx)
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

本模块为登录用户提供「用户级 LLM 模型配置」能力：每条配置归属一个用户，包含供应商、服务基地址、加密后的 API Key、模型 ID、显示名、上下文窗口与思考强度；对外暴露 REST 接口，并在 `/settings/ai` 提供完整的前端配置界面。

本轮实现的是配置管理与诊断能力，不包含 LLM 调用层、连接测试之外的 embedding 配置。API Key 使用 AES-256-GCM 加密存储，明文不落库、不回显、不写日志；所有查询都按当前登录用户隔离，查不到一律返回 404，避免泄露其他用户的配置是否存在。

## 项目结构

该功能横跨后端 NestJS 模块、Prisma 数据模型、共享类型契约以及 Next.js 前端页面与组件：

```mermaid
graph TB
subgraph "前端"
AiPage["设置页<br/>settings/ai/page.tsx"]
Manager["配置管理器<br/>llm-model-config-manager.tsx"]
ApiClient["浏览器客户端封装<br/>lib/api/llm-model-configs.ts"]
end
subgraph "共享契约"
SharedLlm["LLM 类型与校验<br/>packages/shared/src/llm.ts"]
end
subgraph "后端 API"
Controller["控制器<br/>llm-model-config.controller.ts"]
Service["业务逻辑<br/>llm-model-config.service.ts"]
Module["NestJS 模块<br/>llm.module.ts"]
end
subgraph "数据层"
PrismaSchema["Prisma 模型<br/>schema.prisma"]
Migration["数据库迁移<br/>migration.sql"]
end
AiPage --> Manager
Manager --> ApiClient
ApiClient --> Controller
Controller --> Service
Service --> PrismaSchema
PrismaSchema --> Migration
Manager --> SharedLlm
ApiClient --> SharedLlm
Controller --> SharedLlm
Service --> SharedLlm
```

**图表来源**
- [page.tsx:1-55](file://apps/web/app/settings/ai/page.tsx#L1-L55)
- [llm-model-config-manager.tsx:1-800](file://apps/web/components/settings/llm-model-config-manager.tsx#L1-L800)
- [llm-model-configs.ts:1-83](file://apps/web/lib/api/llm-model-configs.ts#L1-L83)
- [llm-model-config.controller.ts:1-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L1-L96)
- [llm-model-config.service.ts:1-653](file://apps/api/src/modules/llm/llm-model-config.service.ts#L1-L653)
- [llm.module.ts:1-10](file://apps/api/src/modules/llm/llm.module.ts#L1-L10)
- [schema.prisma:395-423](file://apps/api/prisma/schema.prisma#L395-L423)
- [migration.sql:1-37](file://apps/api/prisma/migrations/20261210103000_llm_model_configs/migration.sql#L1-L37)

**章节来源**
- [page.tsx:1-55](file://apps/web/app/settings/ai/page.tsx#L1-L55)
- [llm-model-config-manager.tsx:1-800](file://apps/web/components/settings/llm-model-config-manager.tsx#L1-L800)
- [llm-model-configs.ts:1-83](file://apps/web/lib/api/llm-model-configs.ts#L1-L83)
- [llm-model-config.controller.ts:1-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L1-L96)
- [llm-model-config.service.ts:1-653](file://apps/api/src/modules/llm/llm-model-config.service.ts#L1-L653)
- [llm.module.ts:1-10](file://apps/api/src/modules/llm/llm.module.ts#L1-L10)
- [schema.prisma:395-423](file://apps/api/prisma/schema.prisma#L395-L423)
- [migration.sql:1-37](file://apps/api/prisma/migrations/20261210103000_llm_model_configs/migration.sql#L1-L37)

## 核心组件

| 组件 | 职责 | 关键行为 |
|---|---|---|
| `LlmModelConfigController` | 暴露 REST 路由并绑定会话鉴权 | 列表、批量新增、拉取模型列表、测试模型、单条更新、删除；ID 格式非法与不存在统一返回 404 |
| `LlmModelConfigService` | 用户级配置的业务逻辑 | 用户隔离查询、默认项互斥、API Key 加解密、baseURL 安全校验、上游请求防护、DTO 白名单输出 |
| `LlmModule` | NestJS 模块装配 | 注册控制器与服务，导出服务供外部复用 |
| `LlmModelConfigDto` | 对外数据结构 | 不含明文 API Key，只含 `hasApiKey` 与末 4 位提示 |
| `LlmProvider` / `LlmReasoningEffort` | 供应商与思考强度枚举 | 内置 MiniMax、DeepSeek、千问、OpenAI Compatible；支持 `auto`、`none` 及官方档位 |
| `LlmModelConfigManager` | 前端配置界面 | 供应商选择、模型列表拉取、批量新增、编辑、默认项切换、逐条或表单内测试 |
| `AiSettingsPage` | 设置页入口 | 服务端渲染时拉取当前用户配置列表，失败时展示可重试的错误页 |

**章节来源**
- [llm-model-config.controller.ts:23-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L23-L96)
- [llm-model-config.service.ts:78-574](file://apps/api/src/modules/llm/llm-model-config.service.ts#L78-L574)
- [llm.module.ts:1-10](file://apps/api/src/modules/llm/llm.module.ts#L1-L10)
- [llm.ts:395-597](file://packages/shared/src/llm.ts#L395-L597)
- [llm-model-config-manager.tsx:236-800](file://apps/web/components/settings/llm-model-config-manager.tsx#L236-L800)
- [page.tsx:17-55](file://apps/web/app/settings/ai/page.tsx#L17-L55)

## 架构总览

系统采用前后端分离的 REST 架构：Next.js 页面负责身份校验与首屏数据获取，浏览器通过封装好的客户端调用后端；后端由 NestJS 控制器接收请求，服务层完成权限、校验、加密与上游通信，最终通过 Prisma 访问 PostgreSQL。

```mermaid
sequenceDiagram
participant User as "用户浏览器"
participant Page as "设置页 page.tsx"
participant Manager as "配置管理器 llm-model-config-manager.tsx"
participant Client as "浏览器客户端 llm-model-configs.ts"
participant Controller as "LlmModelConfigController"
participant Service as "LlmModelConfigService"
participant Database as "PostgreSQL"
User->>Page : 打开 /settings/ai
Page->>Page : requireUser()
Page->>Client : GET /llm-model-configs
Client->>Controller : 携带会话 Cookie
Controller->>Service : list(viewer)
Service->>Database : 按 userId 查询
Database-->>Service : 当前用户配置
Service-->>Controller : DTO 列表
Controller-->>Client : 配置列表
Client-->>Page : 列表数据
Page-->>Manager : 传入 items
Manager->>Client : 新增 / 更新 / 删除 / 测试
Client->>Controller : 对应 REST 方法
Controller->>Service : 执行业务逻辑
Service->>Database : 读写 llm_model_configs
Database-->>Service : 结果
Service-->>Controller : DTO 或错误
Controller-->>Manager : 响应
Manager-->>User : 更新界面或展示测试结果
```

**图表来源**
- [page.tsx:17-55](file://apps/web/app/settings/ai/page.tsx#L17-L55)
- [llm-model-configs.ts:26-83](file://apps/web/lib/api/llm-model-configs.ts#L26-L83)
- [llm-model-config.controller.ts:36-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L36-L96)
- [llm-model-config.service.ts:91-267](file://apps/api/src/modules/llm/llm-model-config.service.ts#L91-L267)
- [schema.prisma:395-423](file://apps/api/prisma/schema.prisma#L395-L423)

## 关键组件详解

### 数据模型与数据库设计

`LlmModelConfig` 是用户级配置的核心实体，字段围绕「供应商 + 端点 + 凭据 + 模型 + 能力参数」组织。API Key 以密文形式保存，同时保留末 4 位用于界面提示；`isDefault` 保证每个用户至多一条默认配置。

| 字段 | 含义 | 约束 |
|---|---|---|
| `id` | 主键 | cuid |
| `userId` | 归属用户 | 外键关联 `users.id`，级联删除 |
| `provider` | 供应商 | `minimax`、`deepseek`、`qianwen`、`openai_compatible` |
| `baseUrl` | 服务基地址 | 不含 `/chat/completions` 等请求路径 |
| `apiKeyCipher` | AES-256-GCM 密文 | 无 Key 时为 null |
| `apiKeyHint` | 末 4 位提示 | 明文长度不足时不存 |
| `modelId` | 模型 ID | 必填 |
| `displayName` | 显示名 | 必填 |
| `contextWindow` | 上下文窗口 | token 整数 |
| `reasoningEffort` | 思考强度 | 默认 `auto` |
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
USER ||--o{ LLM_MODEL_CONFIG : "拥有"
```

**图表来源**
- [schema.prisma:58-92](file://apps/api/prisma/schema.prisma#L58-L92)
- [schema.prisma:395-423](file://apps/api/prisma/schema.prisma#L395-L423)
- [migration.sql:1-37](file://apps/api/prisma/migrations/20261210103000_llm_model_configs/migration.sql#L1-L37)

**章节来源**
- [schema.prisma:395-423](file://apps/api/prisma/schema.prisma#L395-L423)
- [migration.sql:1-37](file://apps/api/prisma/migrations/20261210103000_llm_model_configs/migration.sql#L1-L37)

### 控制器与路由

控制器位于 `/llm-model-configs`，全部受会话守卫保护。它把输入交给 Zod 校验管道，再委托给服务层；对 `:id` 做格式校验，非法 ID 与查不到记录都返回 404，不泄露存在性。

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/llm-model-configs` | 返回当前用户的全部配置 |
| `POST` | `/llm-model-configs` | 批量新增模型，共享同一份供应商、地址与 Key |
| `POST` | `/llm-model-configs/models` | 代理拉取上游模型列表，不落库 |
| `POST` | `/llm-model-configs/test` | 向上游发最小对话请求，验证可用性 |
| `PATCH` | `/llm-model-configs/:id` | 只更新显式提供的字段 |
| `DELETE` | `/llm-model-configs/:id` | 删除指定配置 |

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
LlmModelConfigController --> LlmModelConfigService : "委托业务逻辑"
```

**图表来源**
- [llm-model-config.controller.ts:36-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L36-L96)
- [llm-model-config.service.ts:88-574](file://apps/api/src/modules/llm/llm-model-config.service.ts#L88-L574)

**章节来源**
- [llm-model-config.controller.ts:23-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L23-L96)

### 服务层：权限、校验、加密与上游通信

服务层承担主要安全与业务规则：

1. **用户隔离**：所有查询都带 `userId`，找不到记录直接抛 404。
2. **默认项互斥**：创建或更新时若设置 `isDefault`，先清除同用户旧默认项。
3. **供应商限额**：同一用户在同一供应商下最多保存固定数量的模型。
4. **API Key 三态**：未提供表示保留；`null` 表示清除；非空串重新加密。
5. **baseURL 安全**：默认拒绝本机、内网与链路本地地址；可通过环境变量允许自建端点。
6. **DTO 白名单**：响应体不含 `apiKey` 或 `apiKeyCipher`，只暴露 `hasApiKey` 与 `apiKeyHint`。
7. **上游请求防护**：限制超时、禁止重定向、限制响应大小与解析结果。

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
- [llm-model-config.service.ts:182-255](file://apps/api/src/modules/llm/llm-model-config.service.ts#L182-L255)
- [llm-model-config.service.ts:516-547](file://apps/api/src/modules/llm/llm-model-config.service.ts#L516-L547)

**章节来源**
- [llm-model-config.service.ts:78-574](file://apps/api/src/modules/llm/llm-model-config.service.ts#L78-L574)

### 模型列表拉取与测试流程

`/models` 用于列出上游可用模型，`/test` 则真正发起一次最小对话请求，验证地址、Key、模型与思考参数组合是否可用。两者都不落库，但前者失败会抛出网关异常，后者把上游失败包装成 `ok=false` 的诊断结果。

```mermaid
sequenceDiagram
participant UI as "前端界面"
participant Client as "llm-model-configs.ts"
participant Controller as "控制器"
participant Service as "服务层"
participant Upstream as "LLM 上游"
UI->>Client : probeLlmModels(baseUrl, apiKey?, configId?)
Client->>Controller : POST /llm-model-configs/models
Controller->>Service : probeModels(input, viewer)
Service->>Service : resolveApiKey()
Service->>Upstream : GET {baseUrl}/models
Upstream-->>Service : 模型列表
Service-->>Controller : 归一化后的模型信息
Controller-->>Client : LlmModelListDto
Client-->>UI : 下拉候选
UI->>Client : testLlmModelConfig(provider, baseUrl, modelId, effort?, apiKey?, configId?)
Client->>Controller : POST /llm-model-configs/test
Controller->>Service : testModel(input, viewer)
Service->>Service : 判断思考强度是否下发
Service->>Upstream : POST {baseUrl}/chat/completions
Upstream-->>Service : 成功或错误响应
Service-->>Controller : ok + 摘要
Controller-->>Client : LlmModelTestResultDto
Client-->>UI : 展示延迟、内容摘要与失败原因
```

**图表来源**
- [llm-model-config.service.ts:269-428](file://apps/api/src/modules/llm/llm-model-config.service.ts#L269-L428)
- [llm-model-configs.ts:57-83](file://apps/web/lib/api/llm-model-configs.ts#L57-L83)

**章节来源**
- [llm-model-config.service.ts:269-428](file://apps/api/src/modules/llm/llm-model-config.service.ts#L269-L428)
- [llm-model-configs.ts:57-83](file://apps/web/lib/api/llm-model-configs.ts#L57-L83)

### 前端配置界面

设置页在服务端完成用户身份校验并拉取配置列表，随后交给 `LlmModelConfigManager` 处理交互。界面支持：

- 按供应商分组展示；
- 新建时选择供应商、填写地址与 Key、勾选多个模型；
- 编辑时只提交变化字段；
- 清空或替换已保存的 API Key；
- 将某条配置设为默认；
- 从上游拉取模型列表；
- 在编辑表单、批量新增和列表行上分别测试模型；
- 根据模型能力动态决定思考强度可选档位。

```mermaid
flowchart TD
Open(["打开 /settings/ai"]) --> LoadList["服务端拉取当前用户配置"]
LoadList --> Render["渲染配置管理器"]
Render --> Action{"用户操作"}
Action --> |新增| NewForm["选择供应商 → 填地址与 Key → 选模型"]
Action --> |编辑| EditForm["修改单条模型字段"]
Action --> |测试| TestFlow["调用 /test 接口"]
Action --> |删除| DeleteFlow["调用 DELETE 接口"]
NewForm --> SubmitCreate["POST /llm-model-configs"]
EditForm --> SubmitUpdate["PATCH /llm-model-configs/:id"]
TestFlow --> ShowResult["展示延迟、内容摘要或失败原因"]
DeleteFlow --> Refresh["刷新列表"]
SubmitCreate --> Refresh
SubmitUpdate --> Refresh
```

**图表来源**
- [page.tsx:17-55](file://apps/web/app/settings/ai/page.tsx#L17-L55)
- [llm-model-config-manager.tsx:236-800](file://apps/web/components/settings/llm-model-config-manager.tsx#L236-L800)

**章节来源**
- [page.tsx:17-55](file://apps/web/app/settings/ai/page.tsx#L17-L55)
- [llm-model-config-manager.tsx:236-800](file://apps/web/components/settings/llm-model-config-manager.tsx#L236-L800)

## 依赖关系分析

模块之间通过共享类型、NestJS 依赖注入与 REST 协议解耦：

```mermaid
graph LR
Shared["packages/shared/src/llm.ts"]
Index["packages/shared/index.ts"]
WebApi["apps/web/lib/api/llm-model-configs.ts"]
WebPage["apps/web/app/settings/ai/page.tsx"]
WebManager["apps/web/components/settings/llm-model-config-manager.tsx"]
Controller["apps/api/src/modules/llm/llm-model-config.controller.ts"]
Service["apps/api/src/modules/llm/llm-model-config.service.ts"]
Module["apps/api/src/modules/llm/llm.module.ts"]
Schema["apps/api/prisma/schema.prisma"]
Migration["apps/api/prisma/migrations/.../migration.sql"]
Index --> Shared
WebApi --> Shared
WebPage --> WebManager
WebManager --> WebApi
WebManager --> Shared
Controller --> Shared
Controller --> Service
Service --> Schema
Module --> Controller
Module --> Service
Schema --> Migration
```

**图表来源**
- [index.ts](file://packages/shared/index.ts)
- [llm.ts:1-597](file://packages/shared/src/llm.ts#L1-L597)
- [llm-model-configs.ts:1-83](file://apps/web/lib/api/llm-model-configs.ts#L1-L83)
- [page.tsx:1-55](file://apps/web/app/settings/ai/page.tsx#L1-L55)
- [llm-model-config-manager.tsx:1-800](file://apps/web/components/settings/llm-model-config-manager.tsx#L1-L800)
- [llm-model-config.controller.ts:1-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L1-L96)
- [llm-model-config.service.ts:1-653](file://apps/api/src/modules/llm/llm-model-config.service.ts#L1-L653)
- [llm.module.ts:1-10](file://apps/api/src/modules/llm/llm.module.ts#L1-L10)
- [schema.prisma:395-423](file://apps/api/prisma/schema.prisma#L395-L423)
- [migration.sql:1-37](file://apps/api/prisma/migrations/20261210103000_llm_model_configs/migration.sql#L1-L37)

**章节来源**
- [llm.module.ts:1-10](file://apps/api/src/modules/llm/llm.module.ts#L1-L10)
- [llm.ts:1-597](file://packages/shared/src/llm.ts#L1-L597)

## 性能与安全特性

### 性能考虑

- **列表排序**：默认项优先，其次按更新时间倒序，便于最近使用的配置靠前。
- **批量新增**：同一批模型共享供应商、地址与 Key，并在事务中写入，减少锁竞争与不一致风险。
- **上游请求限流**：拉取模型列表与测试请求都有超时、响应大小与条目上限，防止不可信上游拖垮进程。
- **DTO 投影**：查询只读取必要字段，避免把密文或多余列带入响应。
- **前端增量更新**：保存成功后先更新本地列表，再触发页面刷新，提升交互体验。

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

**章节来源**
- [llm-model-config.service.ts:40-54](file://apps/api/src/modules/llm/llm-model-config.service.ts#L40-L54)
- [llm-model-config.service.ts:78-86](file://apps/api/src/modules/llm/llm-model-config.service.ts#L78-L86)
- [llm-model-config.service.ts:484-547](file://apps/api/src/modules/llm/llm-model-config.service.ts#L484-L547)
- [llm-model-configs.ts:1-12](file://apps/web/lib/api/llm-model-configs.ts#L1-L12)

## 故障排查指南

| 现象 | 可能原因 | 排查方向 |
|---|---|---|
| 保存 API Key 报 503 | 服务端未配置 LLM 配置加密密钥 | 检查 `LLM_CONFIG_SECRET` 环境变量 |
| 读取已保存 Key 报 503 | 加密密钥已轮换或密文损坏 | 提示用户重新填写 API Key |
| 测试返回 `ok=false` | 上游 401、404、5xx、超时或非 JSON | 查看返回的 `message`、`status`、`latencyMs` |
| 测试报 400 | baseURL 指向内网或缺少必需 Key | 检查服务地址与供应商 Key 要求 |
| 测试报 404 | `configId` 不属于当前用户 | 确认传入的是自己的配置 ID |
| 新增报 409 | 同一供应商模型数超限 | 减少本次新增数量或删除已有配置 |
| 列表为空 | 当前用户没有配置 | 正常情况；新建后刷新即可 |
| 编辑后其他模型被影响 | 误以为 PATCH 会波及同供应商其他模型 | PATCH 只改当前行；不同 Key 应视为独立配置 |

**章节来源**
- [llm-model-config.service.ts:162-180](file://apps/api/src/modules/llm/llm-model-config.service.ts#L162-L180)
- [llm-model-config.service.ts:295-312](file://apps/api/src/modules/llm/llm-model-config.service.ts#L295-L312)
- [llm-model-config.service.ts:321-428](file://apps/api/src/modules/llm/llm-model-config.service.ts#L321-L428)
- [llm-model-config.service.ts:484-547](file://apps/api/src/modules/llm/llm-model-config.service.ts#L484-L547)
- [llm-model-config.controller.ts:86-96](file://apps/api/src/modules/llm/llm-model-config.controller.ts#L86-L96)

## 结论

本模块实现了用户级 LLM 模型配置的完整闭环：数据模型、迁移、REST 接口、加密存储、用户隔离、上游诊断与前端配置界面均已就位。设计上强调安全边界——API Key 仅密文落库、baseURL 默认拒绝内网、越权一律 404、上游异常不泄露原始响应；同时保持扩展性，后续可在调用层引入适配器、token 预算与 embedding 配置，而不必改动现有配置契约。