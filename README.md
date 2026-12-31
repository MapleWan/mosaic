# Mosaic

一套平台化的多用户写作与发布系统：同一套主站代码承载公开博客与个人写作空间，用户通过管理员生成的一次性邀请链接注册，每人拥有自己的空间；匿名访客只能看到公开文章，登录用户在自己空间内解锁私密文章、草稿与编辑能力；私密文章可生成带密码与有效期的独立分享链接。管理员是独立的账号体系，在单独的 Vue3 管理后台（apps/admin）运营平台。

## 技术栈

| 层 | 选型 |
|---|---|
| 前端 | Next.js 16（App Router）+ React 19 + Tailwind CSS 4 |
| 管理后台 | Vue 3 + Vite（apps/admin，nginx 托管，独立管理员账号） |
| 后端 | NestJS 12（ESM）+ zod 校验 |
| 数据 | PostgreSQL 16（pgvector + zhparser + pg_trgm）+ Prisma 7（driver adapter） |
| 对象存储 | RustFS（S3 兼容，经 API 代理读图，不暴露浏览器） |
| 智能体 | LangGraph `StateGraph` + LangChain（均在 apps/api 内），会话记忆由 PostgresSaver 承载；默认关闭，后台手动开启 |
| 工程 | pnpm workspace monorepo，TypeScript 6 |

## 目录结构

```
maple/
├─ apps/web/            Next.js 前端（App Router）+ 生产镜像 Dockerfile
├─ apps/api/            NestJS REST API + Prisma schema / migrations / seed + Dockerfile
├─ packages/shared/     前后端共享的 zod schema、类型与常量（唯一契约来源）
├─ docker/postgres/     自建 PG 镜像（pgvector + zhparser/SCWS）与 init/00-extensions.sql
├─ docs/                requirements.md（需求）、database.md（表设计）、agents.md（智能体）、deploy.md（部署）与 screenshots/
├─ scripts/verify-api.sh  交付级 API 端到端冒烟脚本（见「验收与冒烟」）
├─ docker-compose.yml   postgres / db-init / rustfs / seed / api / web 六服务
└─ pnpm-workspace.yaml
```

约定：`apps/web` 不直连数据库，只走 HTTP；所有请求 / 响应类型定义在 `packages/shared`，前后端同时导入。

## 启动顺序

两条路径按用途选：**改代码走第 1 条（宿主机 dev + 容器化基础设施），演示与部署走第 2 条（整栈容器，与生产同构）。**

### 1. 宿主机开发（只有基础设施进容器）

开发配置在 `.env.develop`：**只启动 postgres / db-init / rustfs，自建镜像使用 `maple/*` 组，api / web 在宿主机运行**。

```bash
pnpm env:dev          # 将 .env.develop 同步为根 .env（原 .env 自动备份为 .env.bak）
pnpm install          # 安装依赖并构建 workspace 链接
pnpm data:init:dev    # 建好开发数据目录（~/mosaic/data-develop）并修属主，只跑一次
pnpm infra:up:dev     # 只起 postgres / db-init / rustfs（maple 组镜像，不构建 web/api）
pnpm db:migrate       # = prisma migrate dev：开发期生成并应用迁移
pnpm db:seed          # 写入管理员账号与初始站点设置（幂等，可重复执行）
pnpm dev              # 并行启动 web(3000)、api(3001) 与 admin(5173)
```

`pnpm dev:web` / `pnpm dev:api` 可单独启动；`pnpm infra:down:dev` 停止并移除开发中间件容器，**数据目录 `~/mosaic/data-develop` 里的东西全部保留**（用的是 bind mount，不是 docker 命名卷），重新 `infra:up:dev` 后数据还在。另外两个常用命令：生产构建 `pnpm build`，全量类型检查 `pnpm typecheck`。

> **为什么要 `pnpm env:dev`**：宿主机 api / prisma 读仓库根 `.env`，而 compose 用 `--env-file .env.develop` 读取容器配置。把 `.env.develop` 同步成 `.env` 可以保证两边的数据库密码、S3 凭据完全一致，否则宿主机 API 会连不上容器里的中间件。
>
> 数据落在宿主机目录而不是命名卷：开发数据库、对象存储、日志都在 `~/mosaic/data-develop` 下（`postgres/`、`rustfs/data/`、`rustfs/logs/`），备份和迁移直接对这个目录做，**不会被 `docker compose down` 删除**。路径可用 `.env.develop` 的 `DATA_DIR` 改，改完记得重跑 `pnpm data:init:dev`。
>
> 注意：数据库文件归容器内 postgres 用户（uid 999）所有且权限 0700，**普通用户直接 cat 是读不到的** —— 备份请用 `pg_dump`（见 `docs/deploy.md`）；图片对象在 `rustfs/data/`，权限 0777，可直接查看。

### 2. 整栈容器（与生产同构）

生产配置在 `.env.production`：**启动完整容器栈，自建镜像使用 `mosaic/*` 组，数据目录 `~/mosaic/data`**。

```bash
pnpm data:init:prod   # 创建 ~/mosaic/data 并修属主
pnpm stack:up:prod    # = docker compose --env-file .env.production up -d --build
```

等价于直接执行 `docker compose --env-file .env.production up -d --build`（postgres → db-init → rustfs → api → web）。web 对外 `3000`，api 只绑 `127.0.0.1:3001`；停止用 `pnpm stack:down:prod`。这条路里 web/api 是镜像产物，改源码必须重新 `--build` 才生效，所以日常开发仍用第 1 条。

### 3. 一键部署（推荐给不熟悉手动步骤的人）

```bash
pnpm deploy
```

一条命令完成全部工作：**生成 .env（密钥随机）→ 建数据目录 → 构建镜像 → 按序启动 → 等健康检查 → 写管理员账号 → 冒烟验证**。首次运行后访问 `http://localhost:3000` 是主站，`http://127.0.0.1:5173` 是管理后台（管理员账号见 `.env` 的 `ADMIN_USERNAME` / `ADMIN_PASSWORD`）。

```bash
pnpm deploy            # 完整部署
pnpm deploy:status     # 看服务状态
pnpm deploy:logs       # 跟踪日志
pnpm deploy:backup     # 备份数据库 + 图片到 $DATA_DIR/backups
pnpm deploy:down       # 停止（数据保留在 $DATA_DIR）

bash scripts/deploy.sh up --no-build   # 跳过构建，复用已有镜像
bash scripts/deploy.sh up --rebuild    # 强制重建（不用缓存）
bash scripts/deploy.sh logs api        # 只看某个服务
```

脚本会按本机架构自动纠正 `DOCKER_PLATFORM`（x86_64 机器上 `.env.example` 默认的 `linux/arm64` 会导致镜像只能靠 QEMU 模拟，构建极慢），并按站点地址决定是否关掉 Cookie 的 Secure 标记。已存在的 `.env` 只补缺失项，**绝不覆盖你已填的值**。

**迁移分工（重要）**：

| 场景 | 命令 | 行为 |
|---|---|---|
| 开发期改 schema | `pnpm db:migrate`（`prisma migrate dev`） | 生成新迁移目录并应用；**不要在生产用** |
| 生产 / CI / 整栈升级 | `pnpm db:deploy`（`prisma migrate deploy`） | 只应用 `prisma/migrations` 里已有的迁移，绝不生成新的 |

API 镜像的 entrypoint 已经在启动时自动执行一次 `prisma migrate deploy`（失败即非 0 退出，不带病启动），因此整栈形态下通常不需要手工跑 `db:deploy`；只有从宿主机直连 `127.0.0.1:5432` 做升级或回滚验证时才显式执行。**种子数据**：生产整栈通过 compose 的 `seed` 服务自动写入（依赖 API 健康，保证迁移已完成）；宿主机开发则用 `pnpm db:seed`（走 `.env` 里的 `DATABASE_URL`，PostgreSQL 端口已映射到 127.0.0.1）。

## 验收与冒烟

```bash
pnpm verify:api                                    # 默认打 http://localhost:3001/api
BASE_URL=http://127.0.0.1:3001/api pnpm verify:api # 指定目标
VERIFY_DB_CHECK=0 pnpm verify:api                  # 跳过 docker/psql 的库内计数核对
```

`scripts/verify-api.sh` 是纯 bash + curl（JSON 解析优先用 python3，缺失时退化为 grep，不依赖 jq）的端到端断言脚本，覆盖 100 项：健康检查、CSRF 双提交、登录限流（5×401 + 429）、会话与登出、空间 / 文章 / 图片 / 标签创建、匿名可见性过滤、中文搜索高亮、sitemap 白名单、分页上限、12MB 体积上限（413）、分享链接全生命周期（创建 / 错密 / 解锁 / 正文图片 URL 重写 / 撤销 / 公开文章 409）、图片可读性与删除，最后核对库里回到「1 user + 1 site_settings + 内容表全 0」。

前置条件与注意点：

- API 必须在运行（容器 `mosaic-api-1` 或宿主机 `pnpm dev:api`），且 `.env` 里有 `ADMIN_USERNAME` / `ADMIN_PASSWORD`（脚本只读键值，**任何情况下都不打印密码**）。
- 容器里 `NODE_ENV=production`，`Set-Cookie` 带 `Secure`，curl 走 http 时**不会自动回传**会话 Cookie；脚本因此不用 cookie jar，而是自己解析 `mosaic_session` / `mosaic_csrf` / `mosaic_share_*` 再拼 `Cookie` 头。
- 每个请求带 `Origin: $SITE_ORIGIN`（取 `.env` 的 `NEXT_PUBLIC_SITE_URL`），否则 CSRF 的 Origin 校验会 403。
- 自建数据全部带 `verify-<时间戳>` 前缀，退出时由 `trap` 清理（失败 / Ctrl-C 同样清理），开头还有一次 preflight 清历史残留，因此可以反复执行、也能直接丢进 CI。

## 端口约定

| 服务 | 端口 |
|---|---|
| web（Next.js） | 3000 |
| api（NestJS，统一前缀 `/api`） | 3001 |
| PostgreSQL | 5432（仅绑 127.0.0.1） |
| RustFS S3 API | 9000（仅绑 127.0.0.1） |
| RustFS 控制台 | 9001（仅绑 127.0.0.1） |

RustFS 的控制台端口 **始终映射**，但控制台进程由 `RUSTFS_CONSOLE_ENABLE`（compose 默认 `false`）控制，默认并没有在监听 9001；本地要用的话在 `.env` 设 `RUSTFS_CONSOLE_ENABLE=true` 后 `docker compose up -d rustfs`。

浏览器侧所有请求走同源 `/api/*`，由 Next rewrites 代理到 `API_INTERNAL_URL`，避免 CORS 与跨站 Cookie。注意：rewrites **不会**追加真实客户端 IP（详见下文「部署与限流」）。

## 环境变量

复制 `.env.example` 为 `.env` 并填入真实值；两份文件都位于仓库根目录，API 与 web 都会读取。`.env` 不提交版本库。

| 变量 | 说明 |
|---|---|
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | PostgreSQL 初始化参数；缺失时 compose 拒绝启动 |
| `DATABASE_URL` | API 连接串；密码含特殊字符时需 URL 编码 |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | 管理后台独立账号（与站点用户隔离），seed 时以 argon2id 哈希写入；站点用户只能经邀请链接注册 |
| `SHARE_SECRET` | 分享链接签名密钥，**至少 32 个字符**（`openssl rand -hex 32`），不足时 API 启动即失败 |
| `TRUST_PROXY` | 反向代理信任范围，**默认留空 = 不信任任何代理头**；`1` 信任最近 1 跳，也支持 `loopback` / CIDR。仅当前置代理会**覆盖** `X-Forwarded-For` 时才开启 |
| `THROTTLE_GLOBAL_LIMIT` | 全局限流上限（次 / 60s），默认 `100`；图片与 `/api/health` 已豁免，其余接口共享这一额度 |
| `S3_ENDPOINT` / `S3_REGION` / `S3_BUCKET` | RustFS 访问端点、区域与私有 bucket |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | RustFS 凭据 |
| `RUSTFS_CONSOLE_ENABLE` | 是否启动 RustFS 管理控制台进程，默认 `false`（9001 端口仍会映射，但默认没有服务在听） |
| `API_INTERNAL_URL` | Next 服务端访问 API 的地址（容器内为 `http://api:3001`） |
| `NEXT_PUBLIC_SITE_URL` | 站点对外地址，用于分享链接与 SEO 元信息 |
| `COOKIE_SECURE` | Cookie 的 `Secure` 标记；留空 = 跟随 `NODE_ENV=production`。**走 http 域名部署时必须设为 `false`**，否则浏览器丢弃 Secure Cookie、登录态无法建立 |
| `COMPOSE_PROJECT_NAME` | compose 项目名（容器 / 网络名前缀）；生产 `mosaic`、开发 `maple` |
| `IMAGE_NAMESPACE` | 自建镜像命名空间；生产 `mosaic/*`、开发 `maple/*`（RustFS 官方镜像除外） |
| `COMPOSE_PROFILES` | `app` = 启用 api / web / admin / seed；留空 = 只启动 postgres / db-init / rustfs |
| `ADMIN_DEV_PORT` | 管理后台 vite dev 端口（宿主机 `pnpm dev`），默认 `5173` |
| `ADMIN_BIND` | 管理后台容器对宿主的绑定，默认 `127.0.0.1:5173`（与 dev 端口统一；只绑回环，公网部署建议由宿主反代转发） |
| `DATA_DIR` | bind mount 数据根目录；生产 `~/mosaic/data`、开发 `~/mosaic/data-develop`，两套数据隔离 |
| `DOCKER_PLATFORM` | 容器目标架构，默认 `linux/arm64`；x86_64 云服务器必须设 `linux/amd64` |

> `next.config.ts` 的 rewrites 在构建期固化，构建镜像时必须传入正确的 `API_INTERNAL_URL`。
>
> 会话与分享是两套独立密钥：会话令牌由服务端随机生成并存库（`sessions` 表），分享链接签名用 `SHARE_SECRET`；代码里 **不读取** `SESSION_SECRET`，旧 `.env` 里若还有这一行可以直接删掉。

## 个人知识双向关联

登录后可以关联自己不同空间里的文章（含草稿）、工作日志、便笺和「复盘 → 成长记忆」。同类记录之间也可以关联。目标、决策、待办、打卡以及 Codex、WorkBuddy、Qoder 等工具在资产中心存放的资料不参与关联。

### V1.0 · 建立和回看关联

- 在文章编辑器打开「文章信息 → 关联资料」，或在自己阅读文章时到文末操作。日志在「工作日志」和「总览」按日回看时都能操作。便笺和成长记忆卡片上点「关联」。
- 按标题、正文、类型和日期范围多选。日期按上海时间计算，日志取记录日，文章与便笺取最近更新日，成长记忆取创建日。新文章在首次保存时一起写入关联，已有记录的关联单独保存。
- 添加一次即可在两边看到「参考来源」和「被引用」。反向重复添加不产生副本。从任意一端解除会同时移除另一端的关联，保留原文。文章改名或迁移后仍可跳转，原记录删除时清理关联。

关联仅本人可见，无需配置模型。公开阅读、公开预览、分享和空间 ZIP 均不包含关联元数据。

已有实例升级时，在目标环境应用全部待执行迁移（`pnpm db:deploy`），然后运行 `pnpm --filter @maple/api db:generate` 并更新前后端。数据库迁移包含反向去重索引和删除清理触发器。真实 PostgreSQL 集成测试需要单独的已迁移测试库，指定 `PERSONAL_KNOWLEDGE_TEST_URL` 后运行 `pnpm --filter @maple/api exec vitest run personal-knowledge`。未指定时仅跳过数据库集成用例。

## 个人复盘

登录后打开「每日记录 → 复盘」（`/journal/review`）。按上海时间从周一到周日统计，当前周只看到今天。待办按计划日和当前勾选状态统计，便笺和文章按最近一次更新时间归属。点击日历可回看原始记录。

- 基础回顾直接使用个人记录，无须配置模型。开启站点智能体并设置默认对话模型后，可手动生成 AI 复盘。只有确认生成时，才会向默认模型发送本周统计、日志和待办摘录、便笺摘录、文章标题及上周建议的执行情况。
- 统计覆盖整个周期。分析素材每天最多取 600 字日志和前 10 项待办，另取最近更新的 12 张便笺和 12 篇文章。每条洞察可展开查看生成时的摘录并跳转到原始记录。原文后续编辑或删除时，已存的报告仍保留当时的摘录，可单独删除。
- 「下一步」可以把建议安排到复盘周的下一周。每条建议只采纳一次，下周的「上周回访」同步待办状态。重新生成或删除报告不影响已采纳事项。

### 跨周洞察与成长档案

- 「跨周洞察」比较最近 4、8 或 12 个完整周和前一个等长周期。可按周期翻页，点柱形查看具体周。负荷观察要求每天 1–5 项和超过 5 项两组各有至少 3 天，且各覆盖至少 2 周。同名未勾选事项按周去重。数据不足时不推断原因。
- 至少两个有记录的周才能发起 AI 跨周分析。确认后使用周期统计、所选周的已保存周摘要片段、重复待办和已授权的规划资料。服务端核对每条洞察至少引用两个不同的有记录周。跨周分析仅在当前页展示，可将有用的结论编辑后存为成长记忆。
- 「目标」记录目标值、单位、截止日期和累计进度。追加新的累计值可纠正进度。每次更新保留日期与备注。
- 「决策」保留当初的理由、预期、风险和回访日。到期后在周复盘页提醒，填写结果后锁定原始决策。可单独修订回访结果并保存经验。
- 成长档案按账号隔离，与可供 CLI 检索的资产库分开。经验与目标默认不分享。仅勾选允许使用的条目会加入后续 AI 复盘和记录管家的计划参考，最多取最近更新的 8 条经验（各 320 字）和 5 个未达成目标。决策正文和目标备注不进入规划资料。撤销授权不改写历史报告或会话。

升级已有实例时应用 `20261229113000_weekly_reviews`、`20261229130000_review_growth` 迁移，并重新生成 Prisma 客户端。

## 空间文章迁移

1. 空间所有者在空间首页点击「导出文章」。ZIP 包含所有文章（含私密文章和草稿）、站内原图、封面和校验文件。解压后可离线阅读 Markdown，外链图片仍需联网。
2. 在「设置 → 空间管理 → 新建空间」选择原始 ZIP，填写新空间名称，点击「创建并导入」。只接受本功能生成的完整包，最多 100 MB、4999 个文章与图片文件。重新打包或修改后无法直接导入。
3. 在新空间的「草稿」中检查文章。导入默认创建私密空间和私密草稿，标签、系列和图片会重新建立。若把空间设为公开，知道图片链接的人就能查看图片。

已有空间仍可通过「导入文章」导入普通 Markdown。ZIP 不会写入已有空间。

## 部署与限流

云服务器部署（选型、环境准备、首次部署、验证、备份、故障排查）见 **[docs/deploy.md](docs/deploy.md)**。

智能体是可选能力，**部署完不会自动开放**：总开关在管理后台「站点设置 → 智能体」
（`site_settings.agents_enabled`，迁移默认 `false`），关掉时 `/api/agents/*` 一律 404，
顶栏入口与右下角浮层同时消失。开启后还需要用户自己在「设置 → AI 模型」里配好默认聊天模型。
设计与扩展指南见 **[docs/agents.md](docs/agents.md)**，预算与连接池见 `docs/deploy.md` 4.5。

**暴露面**：API 只监听 `127.0.0.1:3001`（compose 端口映射）或内网地址，不直接暴露公网；对外只有 web 容器的 `3000`。

**一个必须知道的事实**：Next 的 rewrites 代理（httpxy，未开启 `xfwd`）**不会追加**真实客户端 IP，客户端自带的 `X-Forwarded-For` 会原样透传给 API。也就是说，在整栈 compose 形态下 API **拿不到可信的客户端 IP**。

因此默认配置（`TRUST_PROXY` 留空）选择「不信任任何代理头」，并且限流键不依赖 IP：

| 接口 | 限流键 | 额度 |
|---|---|---|
| `POST /api/auth/login` | `username`（trim + lowercase，缺省退化为常量桶） | 5 / 60s |
| `POST /api/agents/chat` | `viewer.user.id`（智能体本来就必须登录，身份不可伪造） | 10 / 60s |
| `POST /api/share/:token/unlock` | `token` | 10 / 60s |
| `GET /api/images/:id`、`GET /api/share/:token/images/:imageId` | — | 豁免全局限流 |
| `GET /api/health` | — | 豁免全局限流 |
| 其余接口（含写操作） | 客户端 IP 兜底 | `THROTTLE_GLOBAL_LIMIT`（默认 100 / 60s） |

这样即使伪造 `X-Forwarded-For` 也无法换桶（同一账号 / 同一分享永远落在同一个桶），同时匿名浏览图片不会把全局限额打满。

**前置 Caddy / Nginx 时的正确配置**：反向代理必须**覆盖**（而不是追加）`X-Forwarded-For`，然后再把 `TRUST_PROXY=1`（或 `loopback` / 内网 CIDR）交给 API：

```caddyfile
# Caddy：用真实对端地址覆盖客户端自带的值
reverse_proxy api:3001 {
  header_up X-Forwarded-For {remote_host}
}
```

```nginx
# Nginx：$remote_addr 同样会覆盖客户端伪造值
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Forwarded-Proto $scheme;
```

`TRUST_PROXY=1` 但上游只「透传」`X-Forwarded-For`（例如只在前面再套一层 Next）时，IP 兜底桶会重新变成攻击者可控，请不要这样配。

**调优**：未开 `TRUST_PROXY` 时所有访客共用一个兜底桶，匿名流量较大的站点可把 `THROTTLE_GLOBAL_LIMIT` 调大；若发现正常浏览偶发 429，先确认图片链路是否已豁免，再考虑提额度或前置代理。
