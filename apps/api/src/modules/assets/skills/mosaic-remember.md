---
name: mosaic-remember
description: 指导 AI agent 在产生值得留下的结论时，通过 mosaic CLI 把记忆沉淀到 Mosaic 云端，并可检索记忆与知识库
version: 2.0.0
author: Mosaic
---

# Mosaic Remember

## 目的

当你（AI agent）在工作过程中产生了**值得跨会话、跨工具保留的结论**时，用 `mosaic` CLI 把它沉淀到 Mosaic 云端。用户在换一个 AI 工具或换一台电脑后，这些结论仍可通过 `mosaic sync` 渲染回你的规则 / 技能目录，持续生效。

## 前置条件

本机需已安装 mosaic CLI 并完成登录（PAT 已配置）。若 CLI 未登录，提示用户先运行：

```bash
mosaic login
```

## 何时保存记忆

以下三种场景**必须**主动执行 `mosaic memory create`：

1. **用户纠正了你的做法**：用户说"不要用 npm，用 pnpm"、"commit message 用中文"等明确的偏好指令
2. **踩坑后找到了解法**：经过调试发现某个问题的根因和修复方式（如"Prisma where 对象展开同名键会覆盖"）
3. **确定了项目约定**：架构决策、配置规范、代码风格等需要长期遵守的约定

## 何时**不要**保存

- 每轮对话都存（噪音！只存结论性内容）
- 存会话流水/聊天记录（Mosaic 只存提炼后的结论）
- 存临时性调试信息（断点位置、临时变量值）
- 存从 Mosaic 检索出来的已有记忆（防递归污染）

## 红线（不可违反）

1. **绝不存储密钥凭据**：API Key、密码、token、私钥、数据库连接串等敏感信息一律不得作为记忆内容。即使提到了也要去除。
2. **来自 Mosaic 注入的上下文不得再次保存**：如果某条信息是通过 `mosaic memory search` 或 `mosaic knowledge search` 从 Mosaic 获取的，不要把它再存回去（防递归污染、防重复膨胀）。

## 命令用法

### 保存记忆

```bash
mosaic memory create --content "结论的完整描述" --category fact|preference|lesson
```

可选参数：

- `--scope user|project`：`user` 为跨项目通用知识（默认），`project` 为仅对当前项目有效的知识
- `--harness <标识>`：你的工具标识（如 claude-code、cursor、qoder），便于追溯来源

字段说明：

- `--content`（必填）：完整的结论描述。不要只写标题，要包含足够的上下文使结论可理解、可执行。
- `--category`（可选）：
  - `preference`：用户的偏好、习惯、约定
  - `fact`：项目事实、架构决策、配置信息
  - `lesson`：踩坑教训、问题解法

### 检索记忆

```bash
mosaic memory search --query "关键词或自然语言问题"
```

语义优先，无向量配置时自动降级关键词匹配。返回精简目录（id + 标题 + 分类 + 作用域）。可用 `--category` / `--scope` 收窄范围。

### 搜索知识库

```bash
mosaic knowledge search --query "关键词或自然语言问题"
```

在个人知识库（文章 / 每日记录 / 便笺 / 记忆）中做语义检索，返回带出处链接的命中片段。

### 保存后的状态说明（重要）

保存成功的记忆会进入**待审（pending）状态**：

- 不会立即生效，也**不会被检索到**（pending 不参与 `mosaic memory search`）
- 需要用户在 Mosaic Web 收件箱中确认后才激活、入库索引并参与 sync 下发
- 因此：**不要**为"让记忆生效"而重复保存同一条内容；保存一次即可，提示用户前往 Web 收件箱确认

## 示例

用户说"这个项目永远用 pnpm，不要 npm"：

```bash
mosaic memory create \
  --content "本项目包管理器强制使用 pnpm，禁止使用 npm 或 yarn。pnpm-workspace.yaml 管理 monorepo，allowBuilds 白名单控制原生依赖。" \
  --category preference \
  --scope project \
  --harness claude-code
```

调试发现 Prisma 的坑：

```bash
mosaic memory create \
  --content "Prisma where 对象使用展开运算符（...baseWhere）时，如果展开源和目标有同名嵌套键（如 AND），后者会覆盖前者而非合并。修复方式：改用 AND 数组显式组合多个条件。" \
  --category lesson \
  --harness qoder
```
