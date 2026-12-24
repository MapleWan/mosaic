---
name: mosaic-asset-hub
description: 当用户需要通过 mosaic CLI 管理 Mosaic 云端资产（记忆 memory、规则 rule、技能 skill 的上传/更新/拉取/回滚、知识库检索与跨工具 sync 同步）时使用
version: 1.0.0
author: Mosaic
---

# Mosaic 资产中枢管理（mosaic CLI）

## 目的

教 Agent 使用 `mosaic` CLI 作为统一入口管理 Mosaic 云端资产：四类核心能力为 **记忆（memory）**、**规则（rule）**、**技能（skill）**，外加 **知识库检索（knowledge）** 与 **跨工具同步（sync）**。用户在换电脑或切换 AI 编码工具（Claude Code / Codex / Cursor / Qoder / Trae）后，资产都能通过它保持一致。

## 何时使用本技能

- 用户说「把这个文件夹 / zip / 规则 / 经验上传到 Mosaic」「导入技能包」「沉淀一条规则或记忆」；
- 用户要修改、查看、删除云端已有的记忆 / 规则 / 技能；
- 用户要把云端资产同步到本机各 AI 工具，或拉取（pull）到本地编辑；
- 用户要对比技能版本、回滚改坏的技能，或检索自己的个人知识库；
- 用户换机 / 初始化新环境，需要恢复或迁移本机 harness 资产。

## 前置检查（执行写操作前必做）

1. **CLI 是否可用**：`command -v mosaic`。
   - 未安装时，提示用户使用离线安装包（目标机器只需 Node >= 22）：
     `npm install -g ./mosaic-cli-0.1.0.tgz`（或最新版本号）。
2. **登录态与连通性**：`mosaic status`。
   - 若提示未登录或请求返回 HTTP 401，让用户登录 Mosaic Web，到 **`/assets/tokens`** 生成 PAT（`msc_` 开头），再执行：
     `mosaic login --server <服务器地址> --token msc_xxx`
   - 凭证保存在 `~/.config/mosaic/credentials.json`（`0600` 权限）。**不要编造 token**，也不要把 token 写进任何待上传文件。
3. **列表数据的口径**：`list` 与 `sync` 只能看到 **`active`（生效）** 资产；刚捕获的记忆处于 **`pending`（待审）** 状态，需用户在 Web 收件箱确认后才会出现在 `list` / `search` / `sync` 中。

## 命令面速查

| 命令组 | 作用 | 常用子命令 |
|---|---|---|
| `mosaic status` / `login` | 登录态与云端计数 / 录入 PAT | `login --server <url> --token msc_...` |
| `mosaic sync` / `adopt` | 云端 active 资产渲染到本机 / 导入本机存量记忆 | `sync --dry-run`、`adopt --dry-run` |
| `mosaic memory` | 个人记忆（偏好 / 事实 / 教训） | `list` `get` `create` `update` `delete` `search` |
| `mosaic rule` | 编码规则（本地单 `.md` ↔ 云端） | `list` `get` `create` `update` `delete` `push` `pull` |
| `mosaic skill` | 技能包（本地目录或 zip ↔ 云端多文件） | `list` `get` `create` `update` `delete` `push` `pull` `versions` `diff` `rollback` |
| `mosaic knowledge` | 个人知识库语义检索（文章/日记/便笺/记忆） | `search` |

> 查询类子命令大多支持 `--json` 输出结构化结果，脚本处理时优先加 `--json`。

## 一、记忆（memory）

分类 `--category`：`preference`（偏好约定）/ `fact`（事实决策）/ `lesson`（踩坑经验）。`--scope`：`user`（默认，跨项目通用）/ `project`（当前项目级）。

```bash
# 检索（语义优先，失败自动降级关键词；--limit 默认 10 最大 30）
mosaic memory search --query "包管理器约定" --scope project --json

# 捕获一条新记忆
mosaic memory create --content "完整、可执行的结论描述" --category lesson --scope project --tags "prisma,数据库"

# 更新（至少给一个字段；--tags 为整体替换）
mosaic memory update <id> --content "修正后的完整正文" --change-note "补充触发条件"

# 查看列表与删除
mosaic memory list --scope user --limit 20 --json
mosaic memory delete <id> --yes
```

**记忆特别注意：**
- `memory create` 走服务端捕获闭环（密钥检测 → 提炼 → 语义去重），返回结果可能提示 `merged=true`（已合并进既有记忆）或进入 **`pending` 待审**。
- **进入 pending 后不会被立即检索，也不会被 `sync` 下发**。不要因为「没搜到」就重复提交同一条内容；提醒用户去 Web 收件箱确认即可。
- 值得保存的时机：用户纠正了你的做法、踩坑找到根因解法、确定了长期约定。**不要**保存会话流水、临时调试变量，或把刚从 `memory search` / `knowledge search` 查到的内容原样存回去（防递归污染）。

## 二、规则（rule）

规则在本地是**单个 Markdown 文件 + 同目录 `.mosaic.json`**（与 skill 多文件目录不同）。

```bash
# 从 .md 创建（--file 必填）
mosaic rule create --file ./commit-spec.md --title "提交信息规范" --scope user --tags "git"

# 日常迭代：按同目录 .mosaic.json 自动 create / update
mosaic rule push ./commit-spec.md --change-note "新增 emoji 禁用条款"

# 更新指定 ID / 拉取到本地（.md + .mosaic.json）
mosaic rule update <id> --file ./commit-spec.md --title "新标题"
mosaic rule pull <id> ./rules/
```

## 三、技能（skill）：文件夹或 zip，一次一个

### 结构与约束

```
my-skill/
├── SKILL.md            # 必须存在且非空（对应云端正文 asset.content）
├── scripts/build.sh    # 附属文件（本机 x 权限或 zip 可执行位 → isExecutable=true）
├── references/api.md   # 附属参考资料
└── .mosaic.json        # 本地元数据（含云端 id 时 push 走更新，缺 id 走创建）
```

- **一次只上传一个技能**：zip 中必须恰好有**一个** `SKILL.md`（放根目录或套一层 `my-skill/` 目录均可，自动剥离前缀）。
- **纯文本**：仅支持 UTF-8 文本文件，拒绝二进制；单文件 ≤ 50,000 字符，附属文件 ≤ 50 个，相对路径 ≤ 500 字符。
- **自动忽略**：`.` 开头的隐藏文件/目录（含 `.mosaic.json`、`.git`、`.DS_Store`）、`__MACOSX`、`node_modules`。
- `.mosaic.json` 可写 `{ "type": "skill", "title": "标题", "scope": "user", "tags": "a,b" }` 提供默认值；打包 zip 给别人用时**去掉里面的 `id`**（用本技能附带的 `scripts/package-skill.sh` 会自动排除）。

### 上传 / 更新 / 拉取

```bash
# 先查重：确认云端是否已有同名技能
mosaic skill list --json

# 新技能：--zip 与 --dir 二选一（给 zip 就直接传 zip，无需手动解压）
mosaic skill create --zip ./my-skill.zip --title "技能标题" --scope user
mosaic skill create --dir ./my-skill --scope user

# 日常推送：位置参数自动识别目录或 zip，按 .mosaic.json 判 create / update
mosaic skill push ./my-skill --change-note "步骤 3 拆分为两步"
mosaic skill push ./my-skill.zip

# 更新指定 ID（--dir 或 --zip 二选一）
mosaic skill update <id> --zip ./my-skill.zip --change-note "同步压缩包版本"

# 推荐改法：先拉到本地再改再 push，最安全（避免覆盖云端多出来的文件）
mosaic skill pull <id> ./my-skill
mosaic skill push ./my-skill
```

**关键细节：**
- **整体替换语义**：`update` 与 `push` 更新路径会把云端附属文件**整体替换**为本次来源的文件集合——来源里没有的文件会被从云端删除！改已有技能务必先 `pull` 或基于完整目录操作。
- **目录模式会回写 `.mosaic.json`**（记录云端 `id`）；**zip 模式不会改写 zip 文件**，只会打印一条提示，后续重复更新同一个 zip 用 `mosaic skill update <id> --zip ...`。

### 版本控制（仅 skill 命令组支持）

```bash
mosaic skill versions <id>             # 版本历史（--json 看明细）
mosaic skill diff <id> 3               # v3 与当前版本正文对比
mosaic skill diff <id> 3 5             # v3 与 v5 对比
mosaic skill rollback <id> 3 --yes     # 回滚到 v3（回滚前自动存快照，可再回滚撤销）
```

## 四、检索与同步到本机 harness

### 知识库检索（knowledge search）

检索用户的文章（post）、每日记录（journal）、便笺（note）、记忆（memory），返回带出处的片段：

```bash
mosaic knowledge search --query "RAG 管线是怎么设计的" --source post note --limit 6
```

### 同步下发到本机（sync）

云端 `active` 资产不会自动出现在本机，执行 `sync` 后才会渲染：

```bash
mosaic sync --dry-run   # 先预览计划，不写盘
mosaic sync             # 正式同步（幂等，无变更不写文件）
```

- **渲染位置**（自动检测本机已安装的 harness）：
  - 技能 → `<skillsDir>/<slugify(技能标题)>/SKILL.md`（中文标题保留中文，如 `~/.claude/skills/我的技能/`），附属文件按相对路径还原并恢复可执行权限；
  - 规则 → Qoder/Trae `.qoder/rules`、`.trae/rules`，Cursor `.cursor/rules/*.mdc`；
  - 规则正文 + 记忆标题索引 → 项目 `AGENTS.md` 的托管块 `<!-- mosaic:begin -->` ~ `<!-- mosaic:end -->`（预算上限 8192 字节，超限时优先保规则、截断记忆索引）。
- **不要手动编辑托管块内内容**（下次 sync 会被覆盖）；托管块外的用户手写内容不会被触碰。
- 也可只拉单条到指定位置：`mosaic skill pull <id> ./目标目录`、`mosaic rule pull <id> ./目标.md`。

### 迁移本机存量记忆（adopt）

用户想把本机 Claude Code / Qoder 已积累的记忆批量导入 Mosaic 时：

```bash
mosaic adopt --dry-run            # 先预览扫描到的条目
mosaic adopt --yes                # 确认后跳过交互确认上传（全部进 pending 收件箱）
```

## 辅助脚本：把技能目录打包成规范 zip

本技能目录下自带 `scripts/package-skill.sh`（同步到本机后，位于该技能 `SKILL.md` 同级目录的 `scripts/` 下）：

```bash
bash scripts/package-skill.sh ./my-skill ./my-skill.zip
mosaic skill create --zip ./my-skill.zip
```

脚本会校验顶层非空 `SKILL.md`、排除 `.mosaic.json` 与隐藏文件/`node_modules`，并保留脚本可执行权限位。

## 常见报错速查

| 报错 | 处理 |
|---|---|
| `尚未登录` / HTTP 401 | 提示用户 `mosaic login`，不要盲重试 |
| `一次只能上传一个技能…多个 SKILL.md` | zip 含多个技能入口，让用户确认要哪一个或拆开打包 |
| `缺少 SKILL.md` / `内容为空` | 补齐顶层 `SKILL.md` 后重传 |
| `不支持二进制文件` / `超过…50,000 字符上限` | 移除二进制或拆分精简超长文件 |
| 传了普通文件给 `push` / `--zip` | 报错 `仅支持技能目录或 .zip 压缩包`，确认路径后缀 `.zip` |
| HTTP 429（120 次/分钟限流） | 等待约 1 分钟后再试，禁止高频循环调用 |

## 红线（不可违反）

1. **绝不写入或上传密钥**：API Key、密码、PAT、私钥、数据库连接串一律不得放进 memory/rule/skill（服务端也会拦截，但源头先自查）。
2. **删除前必须用户明确授权**：`memory delete` / `rule delete` / `skill delete` 加 `--yes` 会跳过确认且**不可恢复**，绝不在用户未明确要求时自行加 `--yes` 删除。
3. **不重复捕获 pending 记忆**，不把从 Mosaic 检索到的已有内容再存回云端。
4. **不手改 `AGENTS.md` 托管块内文本**；批量覆盖规则或技能前优先 `pull` / `get` 核对现有内容。
