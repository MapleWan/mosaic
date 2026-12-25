# Mosaic CLI 使用指南

> 适用范围：Agent 资产中枢（`packages/cli/`，`@maple/cli`）的安装、配置与全命令用法。
> 关联文档：[requirements-agent-assets.md](./requirements-agent-assets.md)（需求说明书）、[agents.md](./agents.md)（站内智能体）、[deploy.md](./deploy.md)（部署）。
> 命令参数与行为均以 CLI 源码为准（`packages/cli/src/`），版本 `0.1.0`。

## 1. 概述

Mosaic CLI 是资产中枢的**唯一编程接口**（早期规划的 MCP 接入层已移除，不再提供 `/mcp` 端点）。所有外部 harness（Claude Code / Codex / Cursor / Qoder / Trae）对云端资产的读写，一律通过 harness 阅读 skill 文件学会用法后，直接调用 `mosaic` 子命令完成。

纯 CLI 交互模型：

```mermaid
graph LR
    H[harness 会话<br/>Claude Code / Codex / Cursor / Qoder / Trae]
    H -- 读取 skill / 规则文件<br/>学会命令用法 --> C[mosaic CLI]
    C -- Authorization: Bearer msc_... --> A[REST API /api/assets/*]
    A --> D[(Mosaic 云端资产库<br/>memory / rule / skill / knowledge)]
    C -- sync 渲染 --> F[本机文件<br/>AGENTS.md / rules 目录 / skills 目录]
    F -- 常驻注入 --> H
```

- **运行时读写**：harness 在会话中执行 `mosaic memory create / search`、`mosaic knowledge search` 等命令，经 PAT（Bearer）直达 REST API。
- **环境初始化**：`mosaic sync` 把云端 active 资产渲染为本机 harness 原生文件（AGENTS.md 托管块、规则目录、技能目录），实现换机即恢复。
- **捕获闭环**：官方捕获技能 `mosaic-remember` 随技能分发，指导 agent 在正确时机沉淀记忆（见 §6.4）。

命令面总览：

| 命令组 | 职责 |
|---|---|
| `mosaic login` | 录入 PAT 凭证 |
| `mosaic sync` | 云端 active 资产 → 本机 harness 原生文件 |
| `mosaic status` | 查看登录态、项目锚点、云端资产计数（只读） |
| `mosaic adopt` | 扫描本机 harness 存量记忆并导入云端 |
| `mosaic memory` | 记忆资产：list / get / create / update / delete / search |
| `mosaic rule` | 规则资产：list / get / create / update / delete / push / pull |
| `mosaic skill` | 技能资产：list / get / create / update / delete / push / pull / versions / diff / rollback |
| `mosaic knowledge` | 个人知识库检索：search（文章 / 每日记录 / 便笺 / 记忆） |

## 2. 安装与配置

### 2.1 构建

CLI 位于 monorepo 的 `packages/cli/`，Node 版本要求 ≥ 22（与主站 engines 对齐）。

```bash
# 在仓库根目录构建（tsc 产物输出到 packages/cli/dist/）
pnpm --filter @maple/cli build

# 开发模式直跑源码（tsx，免构建）
pnpm --filter @maple/cli dev -- <命令>
```

### 2.2 全局可用

`packages/cli/package.json` 已声明 `bin: { "mosaic": "./dist/index.js" }`，两种全局使用方式：

```bash
# 方式一：pnpm link 注册全局 bin（推荐，注册后任意目录可用 mosaic 命令）
cd packages/cli
pnpm link --global

# 方式二：直接以 node 执行产物
node packages/cli/dist/index.js <命令>
```

**离线安装包（分发到无外网 / 非 monorepo 的机器）**：

```bash
# 在仓库根目录执行：打包 @maple/shared + commander 等到单个 JS 并生成零依赖 .tgz
pnpm build:cli:offline
# 产物：packages/cli/release/mosaic-cli-0.1.0.tgz（对外包名 mosaic-cli）
# 同时同步到 apps/web/public/downloads/（.tgz + cli-release.json 清单），
# Web 端 /assets/tokens 页面顶部即可直接下载离线包

# 把 .tgz 拷到目标机器（只需 Node >= 22，无需联网），任选一种安装：
npm install -g ./mosaic-cli-0.1.0.tgz       # 全局安装，直接使用 mosaic 命令
# 或安装到当前项目：
npm install -D ./mosaic-cli-0.1.0.tgz       # 用 npx mosaic ... 或 ./node_modules/.bin/mosaic 运行

# 目标机器能访问 Mosaic 站点时，也可以跳过“先下载再拷贝”，直接用 URL 安装：
npm install -g https://<你的 Mosaic 站点>/downloads/mosaic-cli-0.1.0.tgz
```

> Web 下载入口读取的是 `apps/web/public/downloads/cli-release.json` 清单，随 Web 镜像打包；CLI 版本升级后需重新执行 `pnpm build:cli:offline` 并提交更新后的公开产物，站点才会分发新版本。

**CLI 使用技能包（mosaic-asset-hub）**：

教编码助手（Claude Code / Codex / Cursor / Qoder / Trae）使用 mosaic CLI 管理记忆、规则、技能与知识检索的 Agent Skill，与离线安装包一起在 `/assets/tokens` 页面提供下载：

```bash
# 在仓库根目录执行：重新打包技能并同步到 Web 下载目录
pnpm build:cli:skill
# 产物：apps/web/public/downloads/mosaic-asset-hub-<version>.zip（+ skill-release.json 清单）
# 版本取自 skills/mosaic-asset-hub/SKILL.md 的 version，并同步覆盖仓库内 skills/mosaic-asset-hub.zip

# 下载后导入云端（也可在 Web「技能」页点击「导入技能」上传该 zip）
mosaic skill create --zip ./mosaic-asset-hub-1.0.0.zip --title "资产中枢管理"
# 下发到本机编码助手（渲染到已检测 harness 的技能目录）
mosaic sync
```

> Web 端技能包下载卡片同样读取 `apps/web/public/downloads/skill-release.json` 清单；技能内容升级后需重新执行 `pnpm build:cli:skill` 并提交更新后的产物。

验证安装：

```bash
mosaic --version   # 0.1.0
mosaic status      # 未登录时会给出凭证文件路径与下一步提示
```

### 2.3 生成 PAT

PAT（Personal Access Token，`msc_` 前缀）是 CLI 访问云端资产的唯一凭证：

1. 登录 Mosaic Web 端，进入 **`/assets/tokens`**（资产中枢 → PAT 管理）；
2. 新建 PAT：填写名称（建议按设备命名，如「MacBook-Pro」），可选有效期（1–3650 天，缺省永不过期）；
3. 明文 token **仅创建时展示一次**，服务端只存哈希——请立即复制保存。

### 2.4 mosaic login

```bash
mosaic login --server <Mosaic 服务器地址> --token msc_xxxxxxxx
```

示例：

```bash
mosaic login --server https://mosaic.example.com --token msc_9f2e8a7b6c5d4e3f
```

行为细节：

- **服务器地址取值优先级**：`--server` > 环境变量 `MOSAIC_SERVER_URL` > 已存凭证 > 交互输入。缺省协议时自动补 `https://`，末尾多余斜杠会被去除。
- **token 取值优先级**：`--token` > 交互输入（隐藏回显）。不以 `msc_` 开头会提示「请确认是否复制完整」。
- 录入后先调 `POST /api/assets/tokens/verify` 验证，**通过才落盘**；无效 token 会报错并以非零退出码结束。
- 凭证保存位置：`~/.config/mosaic/credentials.json`（权限 `0600`；若设置了 `XDG_CONFIG_HOME` 则在 `$XDG_CONFIG_HOME/mosaic/` 下）。

## 3. 命令速查

### 3.1 环境生命周期：login / sync / status / adopt

| 命令 | 说明 | 关键选项 |
|---|---|---|
| `mosaic login` | 录入并验证 PAT，落盘凭证 | `--server <url>`、`--token <token>` |
| `mosaic sync` | 云端 active 资产渲染为本机文件（幂等） | `--project <name>` 覆盖项目识别、`--dry-run` 仅预览 |
| `mosaic status` | 展示登录态 / harness / 项目锚点 / 云端资产计数（只读） | — |
| `mosaic adopt` | 扫描本机 harness 存量记忆，提炼上云进待审收件箱 | `--dry-run`、`--yes`、`--source <sources...>`（claude-code / qoder） |

```bash
# 预览同步计划（不写盘）
mosaic sync --dry-run

# 正式同步：自动检测 git remote 匹配项目锚点，渲染到已检测到的 harness
mosaic sync

# 无 git remote 的目录显式指定项目标识
mosaic sync --project https://github.com/user/repo.git

# 预览可导入的存量记忆（默认扫描 claude-code 与 qoder 两个来源）
mosaic adopt --dry-run
# 确认无误后跳过交互确认直接导入
mosaic adopt --yes --source claude-code
```

`sync` 流程：读取凭证 → 解析项目锚点（`--project` 覆盖 > git remote 归一化指纹 > 无项目降级为仅用户级资产）→ 拉取 sync payload → 检测本机 harness → 按映射表渲染 → 预算护栏告警 → 输出变更摘要。重复执行幂等，无变更时提示「已是最新，无需变更」。

`status` 输出：登录态、服务器地址、凭证文件路径与配置时间、检测到的 harness、当前项目锚点（新/已存在）、云端 active 资产计数（规则 / 技能 / 记忆）、云端锚点总数。云端查询失败不致命，仅告警。

`adopt` 扫描范围（第一期）：

| 来源 | 扫描位置 |
|---|---|
| claude-code | `~/.claude/CLAUDE.md`、`~/.claude/` 顶层其余 `*.md`、项目根 `CLAUDE.md` |
| qoder | 项目 `.qoder/rules/*.md`、全局 `~/.qoder/rules/*.md` |

每条记忆按 Markdown 标题切分、启发式建议分类（preference / fact / lesson），逐条走服务端捕获闭环上传，**全部进入待审（pending）状态**——需到 Web 收件箱确认后才生效。

### 3.2 memory 命令组

| 命令 | 说明 | 关键选项 |
|---|---|---|
| `mosaic memory list` | 列出 active 记忆（基于 sync 全量本地过滤，PAT 不走分页列表端点） | `--scope user\|project`、`--category preference\|fact\|lesson`、`--limit <n>`、`--json` |
| `mosaic memory get <id>` | 查看记忆详情（人读模式正文超 1600 字符截断提示） | `--json` |
| `mosaic memory create` | 捕获一条记忆，走服务端完整捕获闭环（密钥检测 → LLM 提炼 → 语义去重 → pending 入库） | `--content <text>`（必填，≤10000 字符）、`--category preference\|fact\|lesson`、`--scope user\|project`、`--tags <a,b>`、`--project <fingerprint>` |
| `mosaic memory update <id>` | 更新字段（内容变更落新版本快照） | `--title <text>`、`--content <text>`、`--tags <a,b>`（整体替换）、`--change-note <text>`；至少提供一项 |
| `mosaic memory delete <id>` | 删除记忆（不可恢复，交互确认） | `--yes` |
| `mosaic memory search` | 语义检索 active 记忆（向量化不可用时自动降级关键词） | `--query <text>`（必填，≤200 字符）、`--limit <n>`（默认 10，最大 30）、`--category`、`--scope`、`--json` |

> 记忆标题由服务端 LLM 提炼生成，`create` 不接收标题参数。`create` 成功后条目进入待审收件箱，确认前不参与检索与 sync 下发；服务端返回 `merged=true` 表示语义去重命中、已合并进既有条目（附相似度分数），未新增。

```bash
# 踩坑教训入库（用户级）
mosaic memory create \
  --content "Prisma where 对象展开同名嵌套键会覆盖而非合并，多条件应改用 AND 数组显式组合。" \
  --category lesson

# 项目级偏好
mosaic memory create \
  --content "本项目包管理器强制使用 pnpm，禁止 npm / yarn。" \
  --category preference --scope project

# 语义检索，JSON 输出便于脚本消费
mosaic memory search --query "包管理器约定" --limit 10 --json

# 修正已有记忆表述（落新版本快照）
mosaic memory update <id> --content "……（修正后的完整结论）" --change-note "补充修复方式"

# 查看 / 删除
mosaic memory get <id> --json
mosaic memory delete <id> --yes
```

### 3.3 rule 命令组

规则在本地是**单个 Markdown 文件 + 同目录 `.mosaic.json` 元数据**的形态：

```
my-rule.md
.mosaic.json
```

| 命令 | 说明 | 关键选项 |
|---|---|---|
| `mosaic rule list` | 列出 active 规则 | `--scope user\|project`、`--limit <n>`、`--json` |
| `mosaic rule get <id>` | 查看规则详情 | `--json` |
| `mosaic rule create` | 从本地 `.md` 创建（标题缺省取文件名），成功后回写 `.mosaic.json` | `--file <path>`（必填）、`--title <text>`、`--scope user\|project`、`--tags <a,b>` |
| `mosaic rule update <id>` | 用本地 `.md` 更新内容（落新版本快照） | `--file <path>`（必填）、`--title <text>`、`--change-note <text>` |
| `mosaic rule delete <id>` | 删除规则（不可恢复，交互确认） | `--yes` |
| `mosaic rule push <path>` | 按 `.mosaic.json` 自动创建或更新（无 `id` 走 create，有则走 update，并回写元数据） | `--title`、`--scope`、`--tags`（均仅创建时生效）、`--change-note <text>`（更新时） |
| `mosaic rule pull <id> [path]` | 下载为本地 `.md` + `.mosaic.json`（目标缺省当前目录 `<slug>.md`，传目录则写入目录内） | — |

> 规则正文上限 50000 字符。

```bash
# 把调教好的 commit 规范沉淀上云
mosaic rule create --file ./commit-spec.md --scope user --tags "git,commit"

# 日常迭代：改完本地文件直接 push，自动走 update 路径
mosaic rule push ./commit-spec.md --change-note "新增 emoji 禁用条款"

# 新机器恢复：按 ID 拉回本地
mosaic rule pull <id> ./rules/
```

### 3.4 skill 命令组

技能在本地支持**完整目录**或 **.zip 压缩包**两种形态（见 §4），一次只上传一个技能，是资产类型中唯一支持版本历史、diff 与回滚的命令组。

| 命令 | 说明 | 关键选项 |
|---|---|---|
| `mosaic skill list` | 列出 active 技能（表格含附属文件数） | `--scope user\|project`、`--limit <n>`、`--json` |
| `mosaic skill get <id>` | 查看详情，含附属文件清单（人读模式最多列 20 个） | `--json` |
| `mosaic skill create` | 从本地技能目录或 zip 创建：主体与附属文件一次原子创建；目录模式回写 `.mosaic.json` | `--dir <path>` 或 `--zip <path>`（二选一，必给其一）、`--title <text>`（缺省取 `.mosaic.json` 或目录名 / zip 根目录名）、`--scope`、`--tags` |
| `mosaic skill update <id>` | 用本地目录或 zip 更新：内容 + 附属文件**整体替换**（空文件集会清空云端多余文件） | `--dir <path>` 或 `--zip <path>`（二选一）、`--title <text>`、`--change-note <text>` |
| `mosaic skill delete <id>` | 删除技能（不可恢复，交互确认） | `--yes` |
| `mosaic skill push <source>` | 传入目录或 `.zip` 路径自动识别，按 `.mosaic.json` 自动创建或更新（含附属文件整体替换） | `--title`、`--scope`、`--tags`（均仅创建时生效）、`--change-note <text>`（更新时） |
| `mosaic skill pull <id> [dir]` | 下载为本地技能目录（缺省 `./<slug>/`），还原文件树与可执行权限 | — |
| `mosaic skill versions <id>` | 版本历史分页（每页 50 条，version 倒序） | `--page <n>`、`--json` |
| `mosaic skill diff <id> <v1> [v2]` | 两版本正文行级对比（`v2` 缺省为当前版本） | — |
| `mosaic skill rollback <id> <version>` | 回滚到指定版本（生成新版本、内容取目标版本，始终可撤销；交互预览确认） | `--change-note <text>`、`--yes` |

```bash
# 从本地目录创建技能（scripts/references 等附属文件一并上传）
mosaic skill create --dir ./refactor-flow --scope user --tags "重构,工作流"

# 直接从 zip 创建 / 更新（zip 内只需一个 SKILL.md，可带一层外层目录）
mosaic skill create --zip ./refactor-flow.zip
mosaic skill update <id> --zip ./refactor-flow.zip --change-note "同步压缩包版本"

# 日常迭代：改完目录直接 push（位置参数也支持直接传 zip 路径）
mosaic skill push ./refactor-flow --change-note "步骤 3 拆分为两步"
mosaic skill push ./refactor-flow.zip

# 查看版本历史并对比
mosaic skill versions <id>
mosaic skill diff <id> 3 5        # 对比 v3 与 v5
mosaic skill diff <id> 3          # v3 与当前版本对比

# 发现改坏了，回滚到 v3（自动生成新版本快照，可再回滚撤销）
mosaic skill rollback <id> 3 --change-note "恢复拆分前的流程"

# 新机器恢复
mosaic skill pull <id> ./skills/
```

### 3.5 knowledge 命令组

| 命令 | 说明 | 关键选项 |
|---|---|---|
| `mosaic knowledge search` | 语义检索个人知识库（文章 / 每日记录 / 便笺 / 记忆，服务端 userId 隔离；向量化不可用时降级关键词） | `--query <text>`（必填，≤100 字符）、`--limit <n>`（默认 6，最大 10）、`--source <sources...>`（post / journal / note / memory，可多值）、`--json` |

```bash
# 全来源检索
mosaic knowledge search --query "RAG 检索管线是怎么设计的"

# 只搜自己的文章，返回带评分与片段的表格
mosaic knowledge search --query "embedding 维度约定" --source post --limit 5

# JSON 输出含完整片段与出处链接
mosaic knowledge search --query "便笺里的部署清单" --source note --json
```

### 3.6 命令 ↔ REST 端点对照

CLI 经 PAT（Bearer）访问以下端点；`AnyAuthGuard` 端点同时接受 Web 会话，`PatGuard` 端点仅限 PAT：

| CLI 命令 | REST 端点 | 守卫 |
|---|---|---|
| `login`（验证） | `POST /api/assets/tokens/verify` | PAT |
| `sync` / `status` / 各组 `list` | `GET /api/assets/sync` | PatGuard |
| `sync --project`（锚点创建） | `POST /api/assets/anchors` | PatGuard |
| `memory create` / `adopt`（上传） | `POST /api/assets/memories` | AnyAuthGuard |
| `memory search` | `GET /api/assets/memories/search` | AnyAuthGuard |
| `knowledge search` | `GET /api/knowledge/search` | AnyAuthGuard |
| 各组 `get <id>` | `GET /api/assets/:id` | AnyAuthGuard |
| 各组 `create` / `rule create` / `skill create`（`skill create` 与 `push` 创建路径携带 `files` 原子创建） | `POST /api/assets` | AnyAuthGuard |
| 各组 `update <id>` | `PATCH /api/assets/:id` | AnyAuthGuard |
| 各组 `delete <id>` | `DELETE /api/assets/:id` | AnyAuthGuard |
| `skill update` / `skill push`（更新路径的附属文件整体替换） | `PUT /api/assets/:id/files` | AnyAuthGuard |
| `skill versions` | `GET /api/assets/:id/revisions` | AnyAuthGuard |
| `skill diff`（取版本详情） | `GET /api/assets/:id/revisions/:version` | AnyAuthGuard |
| `skill rollback` | `POST /api/assets/:id/revisions/:version/rollback` | AnyAuthGuard |

> 「列表」的实现口径：`GET /api/assets/memories` 等分页列表端点为 Web 会话专用，PAT 走 `GET /api/assets/sync` 全量拉取后在本地完成 scope / category / limit 过滤。因此 `memory/rule/skill list` 只能看到 active 资产；pending 条目请到 Web 收件箱查看。

## 4. Skill 目录约定

技能（skill）是唯一的多文件资产类型，本地与云端同构。约定见 `packages/cli/src/util/skill-dir.ts`：

```
my-skill/
├── SKILL.md            ← 主内容（对应 asset.content，必须存在且非空）
├── scripts/build.sh    ← 附属文件（读时检测 x 权限位 → isExecutable=true）
├── references/api.md   ← 附属文件
└── .mosaic.json        ← 元数据（push/pull 判 create/update 的依据）
```

### 4.1 读取规则（push / create / update）

通用约束（与 Web 端「导入技能 zip / 文件夹」同口径）：

- `SKILL.md` 必须存在且非空，否则命令报错退出；
- 一次只上传一个技能：zip 中必须**恰好存在一个 `SKILL.md`**，多个直接报错；
- 跳过隐藏文件/目录（`.` 开头，含 `.mosaic.json`、`.DS_Store`、`.git`）、`__MACOSX` 与 `node_modules`；
- 附属文件相对路径统一为 POSIX 分隔符（`/`），与云端 `files[].path` 同构。

来源形态差异：

- **目录（`--dir` 或 `push` 传目录）**：`SKILL.md` 位于目录顶层；可执行性按本地文件 x 权限位判断；创建 / 推送成功后回写目录内 `.mosaic.json`。
- **zip（`--zip` 或 `push` 传 `.zip` 文件）**：zip 根下直接放 `SKILL.md` 或套一层 `my-skill/SKILL.md` 均可，附属文件自动剥离 `SKILL.md` 所在目录前缀；可执行性按 zip 内 Unix 权限位判断；`__MACOSX` 一并忽略。
  - zip 内 `SKILL.md` 同级的 `.mosaic.json` 也会被读取（不进入附属文件）：其中的 `id` 可让 `skill push xxx.zip` 直接走更新路径；
  - zip 文件本身不可写，因此 zip 模式**不会回写 `.mosaic.json`**，重复更新同一个 zip 建议用 `skill update <id> --zip ...` 或解压为目录后 `push`；
  - 纯文本契约：拒绝二进制文件与非法 UTF-8，单文件 ≤ 50,000 字符、附属文件 ≤ 50 个、路径 ≤ 500 字符（超限在本地即报错，不上传）。

### 4.2 写入规则（pull）

- 还原 `SKILL.md` + 全部附属文件目录树（自动 `mkdir -p`）+ `.mosaic.json`；
- `isExecutable=true` 的文件写入后 `chmod 0o755`，普通文件 `0o644`（某些文件系统不支持权限位时 chmod 失败不致命）；
- 附属文件路径做越界防护：拒绝绝对路径、`..` 上跳路径与目录自身。

### 4.3 .mosaic.json 元数据

与服务端资产字段同构，人工可改，除 `type` 外字段全部可选：

```json
{
  "id": "clx9k2p8q3r4s5t6u7v8",
  "type": "skill",
  "title": "重构工作流",
  "scope": "user",
  "tags": "重构,工作流",
  "sourceUrl": "https://github.com/user/repo",
  "generationMethod": "human",
  "authorName": "Maple",
  "authorUrl": "https://mwan.com.cn"
}
```

| 字段 | 说明 |
|---|---|
| `id` | 云端资产 ID；**缺省 = 尚未推送过，`push` 走 create** |
| `type` | `memory` / `rule` / `skill`（必填） |
| `title` / `scope` / `tags` | 展示与过滤字段；`tags` 为逗号分隔串 |
| `sourceUrl` | 外部引用 URL（GitHub 仓库、marketplace 链接等） |
| `generationMethod` | 生成方式：`ai` / `human` / `imported` / `derived` |
| `authorName` / `authorUrl` | 原作者署名（来源追踪） |

> `push` 的创建路径优先级：`--title` / `--scope` / `--tags` 选项 > `.mosaic.json` 字段 > 目录名 / zip 根目录名；更新路径中仅 `--title` 与 `--change-note` 生效。

## 5. 版本控制

### 5.1 快照式自动版本

云端为每条资产维护快照式版本历史（见 `packages/shared/src/assets.ts` 的 `MAX_REVISION_HISTORY = 100`）：

- **版本号语义**：`currentVersion` 就是「当前内容的版本号」——新建后当前版本是 v1，第一次内容变更后是 v2，以此类推；
- **创建即快照**：`create` 成功即写入 v1 初始版本（`currentVersion = 1`）；
- **变更即快照**：内容或附属文件每次变更（update / push 更新路径 / 附属文件整体替换）自动推进版本号 +1，并把变更后的状态写入该版本的快照；
- **回滚即新版本**：rollback 生成一个新版本（版本号 +1，内容取目标版本），回滚前状态保留在原版本快照里——再回滚到原版本即可撤销；
- **上限裁剪**：每个资产最多保留 **100 个版本**，超出后自动裁剪最旧快照；
- 每条快照记录版本号、标题、变更备注（`--change-note`）、操作者（`cli` / `web`）与时间。

> 存储位置：技能的 `SKILL.md` 与附属文件正文存放在服务端私有对象存储（RustFS/S3，按 `skills/{assetId}/` 分目录隔离），数据库只保存 S3 指针、主文件列表摘要缓存和版本元数据；版本快照在 S3 独立目录存副本，裁剪或删除资产时同步清理 S3 对象。对 CLI 与 Web 而言接口返回内容不变（详情、`diff`、`sync` 由服务端从 S3 读回组装）。

### 5.2 versions / diff / rollback 用法

```bash
# 1. 查看版本历史（每页 50 条，翻页用 --page）
mosaic skill versions <id>
mosaic skill versions <id> --page 2

# 2. 对比两个版本的正文（行级 LCS diff，上下文 3 行）
mosaic skill diff <id> 2 4
mosaic skill diff <id> 2          # 与当前版本对比

# 3. 预览并回滚
mosaic skill rollback <id> 2
#   → 输出目标版本时间 / 标题 / 当时备注 / 附属文件快照数，确认后执行
mosaic skill rollback <id> 2 --change-note "恢复初版流程" --yes
```

注意事项：

- `diff` 只覆盖 SKILL.md 正文；两版本附属文件集合有差异时仅提示数量（如「仅 v2 有 2 个」），文件明细用 `versions --json` 查看；
- 版本号需为正整数，否则命令拒绝执行；
- 版本历史总量极大时 diff 自动降级为统计摘要输出，避免撑爆终端。

## 6. Harness 集成

### 6.1 sync 渲染映射表

`mosaic sync` 依据 `packages/cli/src/render/mapping-table.ts` 的内置映射表，把云端资产渲染到各 harness 的原生位置。**未声明的渲染面会被跳过**，避免向不支持该形态的 harness 写入无意义文件：

| harness | AGENTS.md 托管块 | 规则目录 | 技能目录 |
|---|---|---|---|
| Claude Code | `<项目>/AGENTS.md` | — | `~/.claude/skills/` |
| Codex | `<项目>/AGENTS.md` | — | `~/.codex/skills/` |
| Cursor | `<项目>/AGENTS.md` | `<项目>/.cursor/rules/*.mdc` | `<项目>/.cursor/skills/` |
| Qoder | `<项目>/AGENTS.md` | `<项目>/.qoder/rules/*.md` | `<项目>/.qoder/skills/` |
| Trae | — | `<项目>/.trae/rules/*.md` | `~/.trae/skills/` |

harness 安装检测（命中任一即认为已安装）：

| harness | 检测依据 |
|---|---|
| Claude Code | 存在 `~/.claude`、`<项目>/.claude` 或 `<项目>/CLAUDE.md` |
| Codex | 存在 `~/.codex` |
| Cursor | 存在 `<项目>/.cursor` 或 `~/.cursor` |
| Qoder | 存在 `<项目>/.qoder` 或 `~/.qoder` |
| Trae | 存在 `<项目>/.trae` 或 `~/.trae` |

同步内容：规则正文 + 记忆**精简索引**（仅标题行，≤120 字符/条）渲染进 AGENTS.md 托管块；规则逐条写入 rules 目录；技能逐条写入 skills 目录。多个 harness 共享同一 AGENTS.md 时只写一次（路径去重）。

### 6.2 AGENTS.md 托管块与预算护栏

共享文件使用托管块标记，**块外内容永不触碰**（用户手写内容、其他工具的配置一律保留）：

```markdown
<!-- mosaic:begin -->
<!-- 本区块由 mosaic sync 自动管理，请勿手动编辑；块外内容不受影响 -->

> 本区块由 Mosaic 资产中枢同步生成，汇总个人规则与记忆索引，供 Agent 参考。

## 规则

### commit 规范
……规则正文……

## 记忆索引

- [preference] 本项目包管理器强制使用 pnpm
- [lesson] Prisma where 展开同名嵌套键会覆盖而非合并

<!-- mosaic:end -->
```

- 文件不存在时新建托管块；已有托管块仅替换块内内容；无托管块的已有文件在末尾追加；
- **预算护栏 8192 字节**（AGENTS.md 会被注入每次会话的系统上下文）：渲染内容超限时优先保留规则正文、截断记忆索引，并输出告警，建议精简规则或减少同步的记忆条数。

### 6.3 规则与技能的渲染细节

- 规则 `.md`（Qoder / Trae）：`# 标题` + 正文 + 可选标签行；
- 规则 `.mdc`（Cursor）：额外附带最小 frontmatter（`description` + `alwaysApply: true`，让规则常驻上下文）；
- 技能：渲染为 `<skillsDir>/<skill-slug>/SKILL.md`，带 YAML frontmatter（`name` / `description`），正文为技能内容；附属文件按相对路径还原目录树，`isExecutable` 的文件渲染后 `chmod +x`；
- 幂等安全：先读旧内容对比，仅在变化时写入；单条失败不中断整批，结尾汇总告警。

### 6.4 捕获 skill：mosaic-remember

官方捕获技能 `mosaic-remember`（标准 SKILL.md，源文件位于 `apps/api/src/modules/assets/skills/mosaic-remember.md`，v2.0.0）随技能资产分发，指导 agent 在会话中主动调用 CLI 沉淀记忆：

- **何时必须保存**（三场景）：用户纠正了 agent 的做法；踩坑后找到了解法；确定了项目约定；
- **何时不保存**：每轮对话都存（噪音）、会话流水、临时调试信息、从 Mosaic 检索出来的已有内容（防递归污染）；
- **红线**：绝不存储密钥凭据（API Key、密码、token、私钥、连接串）；来自 Mosaic 注入的上下文不得再次保存。

```bash
# agent 依据 skill 指导执行的典型命令
mosaic memory create --content "……结论的完整描述……" --category fact --scope project
mosaic memory search --query "关键词或自然语言问题"
mosaic knowledge search --query "关键词或自然语言问题"
```

保存后的记忆进入**待审（pending）状态**：不立即生效、不被检索、不参与 sync 下发，需用户在 Web 收件箱确认。skill 明确要求 agent 不得为「让记忆生效」而重复保存同一条内容。

### 6.5 存量迁移：mosaic adopt

已在 Claude Code / Qoder 上积累了半年记忆的机器，执行 `mosaic adopt` 即可把存量提炼上云（见 §3.1）：扫描 → 预览清单 → 确认 → 逐条走服务端捕获闭环 → 全部进 pending 收件箱，用户在 Web 端审核确认。

## 7. 认证与限流

### 7.1 PAT

- 前缀 `msc_`，通过 `Authorization: Bearer <token>` 头传递，不走 CSRF 双提交（Bearer 即凭证）；
- 明文仅创建时返回一次，服务端哈希存储；支持按设备命名、1–3650 天有效期、随时吊销（吊销立即失效）；
- PAT 通道与浏览器会话完全隔离：PAT 仅可访问资产域端点（§3.6），不能访问收件箱、列表分页等 Web 会话端点。

### 7.2 限流

- 资产域端点限流 **120 次/分钟/token**（按 token 维度独立计数，防止单设备失控刷写）；
- 触发限流返回 429，CLI 提示「请求过于频繁（限流 120 次/分钟），请稍后再试」。

### 7.3 错误处理

CLI 对 API 错误统一转译为友好中文提示，并以非零退出码结束：

| 状态码 | 含义 | CLI 行为 |
|---|---|---|
| 400 | 入参校验失败，或命中密钥模式拒收（捕获闭环） | 展示服务端拒绝原因；密钥拒收会明确提示移除敏感信息 |
| 401 | PAT 无效 / 过期 / 已吊销（统一 401，不泄露资产存在性） | 提示重新运行 `mosaic login` |
| 403 | 无权执行该操作 | 提示 403 |
| 404 | 目标资产不存在或无权访问 | 展示 404 详情 |
| 413 | 内容超出大小限制 | 提示精简后重试 |
| 429 | 触发限流 | 提示稍后再试 |

网络层：单请求超时 20 秒，超时与连接失败均以可读错误展示（含目标服务器地址）。本地文件错误（技能目录缺 SKILL.md、规则文件不存在等）在命令执行前拦截并给出具体路径提示。

## 附：常见工作流

**新机器 10 分钟恢复**：

```bash
node packages/cli/dist/index.js login --server https://mosaic.example.com --token msc_xxx
mosaic sync          # AGENTS.md / rules / skills 全部就位
mosaic status        # 核对云端资产计数与 harness 检测
```

**日常工作循环**（harness 会话中）：

```bash
# 产生值得留下的结论时
mosaic memory create --content "……" --category lesson

# 需要检索自己的知识时
mosaic knowledge search --query "……"

# 定期（或换机前）同步
mosaic sync
```

**技能调教迭代**：

```bash
mosaic skill pull <id> ./my-skill    # 拉到本地
# ……本地编辑 SKILL.md 与附属文件……
mosaic skill push ./my-skill         # 推回云端（自动快照新版本）
mosaic skill diff <id> 4 5           # 核对变更
mosaic sync                          # 分发到所有已检测的 harness
```
