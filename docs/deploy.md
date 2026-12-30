# Mosaic 云服务器部署指南

面向「自建单机部署 Mosaic」的完整流程：采购选型 → 环境准备 → 首次部署 → 验证 → 日常运维。

部署形态与本地 `docker compose up -d --build` 完全同构（同一套 compose 文件、同一套镜像），
差别只在三处：**目标架构**、**构建期的网络加速**、**对外域名与 Cookie 安全标记**。

---

## 一、服务器采购建议

### 1.1 硬性要求

| 项 | 要求 | 原因 |
|---|---|---|
| 架构 | **x86_64（amd64）** | compose 默认 `DOCKER_PLATFORM=linux/arm64`（Apple Silicon 开发机）。x86 机器必须显式改成 `linux/amd64`，否则拉 arm64 镜像只能靠 QEMU 模拟，构建极慢且易失败 |
| 内存 | **≥ 4GB**，推荐 8GB | 见下方内存画像 |
| 磁盘 | **≥ 40GB** 系统盘，推荐 60GB+ | 见下方磁盘画像 |
| 系统 | Ubuntu 22.04 / 24.04 LTS | Docker Compose v2 插件与 apt 源最稳 |
| GPU | 不需要 | 无推理/训练负载 |

### 1.2 内存画像（现场构建的关键约束）

本项目采用「服务器上现场构建」，构建期内存峰值远高于运行期：

| 阶段 | 峰值内存 |
|---|---|
| `pnpm install`（三个包全量依赖） | 1.5 – 2 GB |
| `next build`（Next.js 16 App Router） | 2 – 3 GB |
| postgres 镜像编译（SCWS + zhparser 走 gcc） | 1 – 2 GB |
| 运行期四容器合计 | 0.6 – 1 GB |

**结论：2GB 机器会在 `next build` 阶段被 OOM Killer 杀掉。4GB 勉强能跑，8GB 舒适。**

若买 4GB 机型，可加 2GB swap 兜底（`fallocate -l 2G /swapfile`），但构建会明显变慢。

### 1.3 磁盘画像

| 内容 | 占用 |
|---|---|
| 四个镜像（node slim + api + web standalone + 自建 postgres） | 约 2 – 3 GB |
| 构建中间层（未清理） | 额外 2 – 4 GB |
| `$DATA_DIR/postgres`（随文章增长） | 起步 50MB |
| `$DATA_DIR/rustfs/data`（存图片） | 随图片体积增长 |

**建议：系统盘 60GB 起。** 若图片较多（>5GB），额外挂一块数据盘，把 `.env` 的
`DATA_DIR` 指向那块盘（如 `/mnt/data/mosaic`），重跑 `bash scripts/prepare-data-dir.sh` 建好目录即可。

### 1.4 带宽与地域

- 带宽 3 – 5 Mbps 起步；图片多或追求首屏速度选 10 Mbps。
- 流量包月 100 – 200 GB 对个人博客足够。
- **地域与备案**：域名解析到**中国大陆**节点需要 ICP 备案（1 – 20 工作日）。
  不想备案可选**香港 / 新加坡**节点，免备案但延迟更高。

### 1.5 推荐档位

| 档位 | 配置 | 适用 |
|---|---|---|
| 入门 | 2 核 4GB 60GB | 能跑，构建需加 swap，需耐心等构建完成 |
| **推荐** | **4 核 8GB 60 – 80GB** | 构建快、运行稳，图片空间充足 |
| 舒适 | 4 核 16GB 100GB + 数据盘 | 图片量大、频繁重建 |

---

## 二、前置准备

### 2.1 域名解析

把域名 A 记录指向服务器公网 IP。解析生效需要几分钟到数小时。

### 2.2 安全组与防火墙

云厂商安全组放行：`22`（SSH）、`80`（HTTP）、`443`（HTTPS，若后续启用）。
**不要放行** `5432`（PostgreSQL）、`9000/9001`（RustFS）—— compose 已把它们绑到 `127.0.0.1`。

服务器本地若启用了 ufw：

```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

### 2.3 HTTP 还是 HTTPS

本项目默认按 **HTTPS** 设计。若最终只走 HTTP，必须在 `.env` 里设：

```bash
COOKIE_SECURE=false
```

原因：带 `Secure` 标记的 Cookie 只在 `https`（或 `localhost`）下才允许浏览器回传，
公网 http 域名下浏览器会直接丢弃 —— 表现为「密码正确却一直弹回登录页」。

> HTTP 下会话 token 与分享口令是明文传输，可被同网段嗅探。自用场景可接受，
> 但建议后续在前面套一层 Caddy/Nginx 终止 TLS，再把 `COOKIE_SECURE` 改回 `true`。
> 详见本文第九节。

---

## 三、服务器环境准备

### 3.1 安装 Docker

```bash
# Docker 官方 apt 源
sudo apt-get update && sudo apt-get install -y ca-certificates curl
curl -fsSL https://get.docker.com | sudo sh
sudo systemctl enable --now docker
docker --version && docker compose version
```

### 3.2 配置镜像加速（可选但强烈建议）

国内拉 `node:22-bookworm-slim`、`pgvector/pgvector:pg16`、`rustfs/rustfs` 较慢，
配置 registry mirror：

```bash
sudo mkdir -p /etc/docker
sudo tee /etc/docker/daemon.json >/dev/null <<'JSON'
{
  "registry-mirrors": ["https://docker.m.daocloud.io"],
  "log-driver": "json-file",
  "log-opts": { "max-size": "20m", "max-file": "3" }
}
JSON
sudo systemctl daemon-reload && sudo systemctl restart docker
```

> `log-opts` 限制单容器日志体积，避免长跑后撑爆磁盘。

### 3.3 拉取代码

国内直连 GitHub 经常超时，三选一：

```bash
# 方案 A：服务器常驻代理（最省事）
export https_proxy=http://127.0.0.1:7890 http_proxy=http://127.0.0.1:7890
git clone git@github.com:MapleWan/mosaic.git

# 方案 B：走镜像加速（无需常驻代理）
git clone https://ghproxy.net/https://github.com/MapleWan/mosaic.git

# 方案 C：本地克隆后传上去（最稳，绕开 GitHub 网络问题）
# 本地执行：rsync -avz --exclude node_modules --exclude .next --exclude .git ./ user@host:/opt/mosaic/
```

> 注意：仓库的 `.gitignore` 需确认未误提交 `.env`（含密钥）。首次推送前执行 `git status` 检查。

---

## 四、配置环境变量

### 4.1 推荐：使用预置的 `.env.production`

仓库根目录已备好 `.env.production`（**含随机生成的真实密钥**，已被 `.gitignore` 忽略，
因此不会随 `git clone` 到达服务器，需单独传输）。它同时用于本地生产形态构建和服务器部署：
项目名 `mosaic`、镜像组 `mosaic/*`、`COMPOSE_PROFILES=app`（全栈）、数据目录 `~/mosaic/data`。

```bash
# 本地：直接在仓库根目录构建并启动完整容器栈
pnpm data:init:prod
pnpm stack:up:prod   # = docker compose --env-file .env.production up -d --build

# 或：传到服务器（在本地执行）
scp .env.production user@server:/opt/mosaic/.env

# 服务器上确认一遍
cd /opt/mosaic
```

> 日常宿主机开发用 `.env.develop`：项目名 / 镜像组为 `maple`，只启动 postgres / db-init / rustfs，
> 数据目录 `~/mosaic/data-develop`，与生产隔离。用法见 `README.md`「启动顺序」。

传完后按实际情况核对两处：

| 变量 | 核对点 |
|---|---|
| `NEXT_PUBLIC_SITE_URL` | 必须是浏览器实际访问的地址（如 `http://mwan.com.cn:3000`）；带 `:3000` 是直连 compose 端口的形态，接了 Caddy/Nginx 接管 80 端口则去掉端口 |
| `DOCKER_PLATFORM` | 确认与服务器架构一致，x86_64 机器为 `linux/amd64` |

其余项（密码、S3 凭据、`SHARE_SECRET`）已随机生成并填好，可直接用。
管理员登录密码在 `.env` 的 `ADMIN_PASSWORD`（管理后台默认只绑 `127.0.0.1:5173`，可用 `ADMIN_BIND` 覆盖）。

### 4.2 备选：手工填写

```bash
cp .env.example .env
```

编辑 `.env`，**必填项**用 `openssl rand -hex 24`（密码）/ `openssl rand -hex 32`（密钥）生成：

```bash
# 生成各随机值
openssl rand -hex 24   # POSTGRES_PASSWORD
openssl rand -hex 24   # ADMIN_PASSWORD
openssl rand -hex 32   # S3_SECRET_KEY
openssl rand -hex 24   # S3_ACCESS_KEY
openssl rand -hex 32   # SHARE_SECRET
```

`.env` 关键项（部署态与本地不同的部分）：

```bash
# 目标架构 —— x86_64 服务器必改
DOCKER_PLATFORM=linux/amd64

# 对外地址：必须是真实域名，且与浏览器访问的地址完全一致
# （该值会作为 API 的 CSRF Origin 校验依据，且在 next build 时烘焙进前端产物）
NEXT_PUBLIC_SITE_URL=http://blog.example.com

# http 域名必须关掉 Secure 标记，否则登录不了
COOKIE_SECURE=false

# 国内构建加速
NPM_REGISTRY=https://registry.npmmirror.com
GITHUB_CODELOAD_BASE=https://ghproxy.net/https://codeload.github.com
DEBIAN_MIRROR=https://mirrors.aliyun.com

# DATABASE_URL 保持 localhost 即可：compose 会为容器重新拼装 postgres 主机名的连接串
DATABASE_URL=postgresql://maple:<password>@localhost:5432/maple?schema=public
```

> **不要**把 `.env` 提交到 Git。

### 4.3 AI 模型配置（可选）

用户可以在「设置 / AI 模型」里配置自己的 LLM 供应商与 API Key。API Key 用
`LLM_CONFIG_SECRET` 派生数据密钥后以 AES-256-GCM 加密入库，**永不回显**。

```bash
# 加密密钥：至少 32 个字符
openssl rand -hex 32   # LLM_CONFIG_SECRET
```

- **留空的后果**：用户仍能新建配置，但保存 API Key 的接口返回 `503 LLM_SECRET_UNAVAILABLE`。
- **轮换的后果**：旧密钥加密的 API Key 全部无法解密，需让用户重新填写；
  轮换前不要直接改 `.env` 里的值。
- `scripts/deploy.sh` 会像 `SHARE_SECRET` 一样自动生成该键（已存在则不动）。
- `LLM_ALLOW_PRIVATE_BASE_URL` 默认关闭，即拒绝把服务地址指向 `127.0.0.1` /
  `10.x` / `192.168.x` / `169.254.x` 等内网地址（防 SSRF）；
  只有自建本地模型（如 Ollama）时才设为 `true`。

### 4.4 智能体（可选，部署完默认不开放）

智能体（`/agents` 工作台 + 全站右下角浮层）随镜像一起构建，但**不会因为你部署了就出现在站点上**——
它由一个数据库开关控制，部署后想开就去后台点一下，不想开什么都不用配：

- **总开关**：管理后台 → 站点设置 → 智能体（字段 `site_settings.agents_enabled`，迁移默认 `false`）。
  关闭时 `/api/agents/*` 9 个端点一律 `404`，主站顶栏入口与右下角浮层同时消失。
  入口还额外要求「已登录」，匿名访客本来就看不到入口，也不会去打一个必然 401 的接口。
- **前置条件**：开关打开只解决「让不让你用」，能不能跑起来还取决于模型。
  用户要在自己的「设置 → AI 模型」里配好一个聊天模型并设为默认（见 4.3），
  否则发一句话会拿到 `503 AGENT_MODEL_UNAVAILABLE`。智能体**不另建**一套模型配置。
- **数据库无需手工操作**：5 张 `agent_*` 表与 4 张 LangGraph `checkpoint*` 表都由启动时的
  `prisma migrate deploy` 建好；运行期代码里不会执行任何 DDL（`PostgresSaver.setup()` 被明确禁用）。
- 设计与端点细节见 `docs/agents.md`。这一期只交付了骨架 + 主智能体（只读工具），
  写操作需要用户点「确认」的链路已铺好但没有工具接入。

### 4.5 智能体预算、连接池与反向代理

全部可选，留空即用默认值；`docker-compose.yml` 已把 8 个变量透传给 api 容器。

**语义升级**：除 `AGENT_CHECKPOINT_POOL_MAX` 外，这 7 个变量现在只是「引导默认值」——
管理后台「站点设置 → 智能体」可以把同名的站点级配置写进 `site_settings.agent_*` 列覆盖它们，
每次 run 开始时读库，改完即生效、无需重启。优先级：**用户值 → 站点值（DB）→ env → `AGENT_LIMITS` 默认**。

| 变量 | 默认 | 说明 |
|---|---|---|
| `AGENT_MAX_STEPS` | 12 | 单次 run 的图步数上限（硬下限 2） |
| `AGENT_TOKEN_BUDGET` | 32000 | 单次 run 的 token 总预算“站点默认”（用户未自定义时生效），输入 + 输出（env 引导值硬下限 1000） |
| `AGENT_WALL_CLOCK_MS` | 60000 | 单次 run 的墙钟上限（硬下限 5000） |
| `AGENT_DAILY_TOKEN_LIMIT` | 200000 | 每用户每自然日（Asia/Shanghai）的 token“站点默认”（env 引导值硬下限 1000） |
| `AGENT_USER_CONCURRENCY` | 2 | 同一用户可同时跑的 run 数 |
| `AGENT_GLOBAL_CONCURRENCY` | 8 | 全进程可同时跑的 run 数 |
| `AGENT_BUSY_RETRY_AFTER_SECONDS` | 5 | 撞并发闸门时 `Retry-After` 的秒数 |
| `AGENT_CHECKPOINT_POOL_MAX` | 5 | checkpoint 专用 pg 池上限，合法区间 1–20；进程内容量不可热改，保持纯 env |

- **用户级 token 额度**：智能体走 BYO Key，费用由用户自担，所以 `tokenBudget` / `dailyTokenLimit`
  允许用户在「设置 → AI → 智能体额度」自定义（`users.agent_token_budget` /
  `agent_daily_token_limit`）：**任意正整数即可，不设上限、不设区间**，生效值 = 用户值 ?? 站点默认；
  站点默认由管理后台或 env 引导（语义上仅作为“默认”，不再抦截用户值）。
- **配置写错不会把功能关掉**：非整数、空串、低于硬下限或超出防呆区间（`AGENT_SETTING_BOUNDS`）的 env 值
  一律被忽略并回落，不存在「调成 0 结果谁都进不来」这种事故；token 两项（`AGENT_TOKEN_BUDGET` /
  `AGENT_DAILY_TOKEN_LIMIT`）只保留硬下限，不设上限。默认值的技术口径见
  `packages/shared/src/agents.ts` 的 `AGENT_LIMITS`。
- 每用户每分钟 chat 次数（10）与单条消息长度（8000 字）目前写死在 `AGENT_LIMITS`，
  刻意不开放为环境变量。

**连接数总账**：一次 chat 会同时用到两个池 —— Prisma 主池（默认 `CPU 核数 × 2 + 1`）与
`AGENT_CHECKPOINT_POOL_MAX` 这条独立的 pg 池。2 核机型约 `5 + 5 = 10`，加上 web / admin / seed
与手工 `psql` 会话，仍远在 PostgreSQL 默认 `max_connections=100` 之内。
要放大并发时请**同时**评估这两个数与 `max_connections`，只调 `AGENT_GLOBAL_CONCURRENCY`
会得到「排队等连接」而不是「跑得更慢」的诡异现象。

**反向代理不能缓冲 SSE**：`/api/agents/chat` 是逐帧流式响应，被中间层攒齐再发就等于功能坏了。
站点主链路是「宿主代理 → web:3000 → Next rewrites → api:3001」，
Next 这一跳**已实测逐帧透传**（`next dev` 与 `next start` 都是），所以只需要管好宿主这一层：

```nginx
# 宿主 nginx 直接反代 web 的形态
location /api/agents/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Connection '';
    proxy_buffering off;          # 应用也发了 X-Accel-Buffering: no，显式写更稳
    proxy_read_timeout 180s;      # 大于 AGENT_WALL_CLOCK_MS（默认 60s）即可
}
```

Caddy 站在前面时对 `Content-Type: text/event-stream` 默认就是即时 flush，一般无需改动；
只有你显式配过 `flush_interval` 时才需要给这条路径回 `-1`。另外别对 SSE 开 `encode`
（gzip 会攒块，破坏逐帧到达）。

---

## 五、首次部署

### 5.0 一键部署（推荐）

```bash
cd /opt/mosaic
pnpm install        # 只需一次：装依赖 + 启用 workspace 脚本
pnpm deploy
```

`scripts/deploy.sh` 会把下面所有步骤一次做完：

1. **前置检查** —— docker / docker compose / daemon 可用性，端口占用提醒；
2. **准备 .env** —— 不存在就从 `.env.example` 生成，所有密钥用 `openssl rand` 随机生成；
   已存在则**只补缺失项，绝不覆盖已填的值**；自动按本机架构纠正 `DOCKER_PLATFORM`；
3. **准备数据目录** —— 建 `$DATA_DIR/{postgres,rustfs/data,rustfs/logs}` 并修属主权限；
4. **构建镜像** —— `docker compose build`；
5. **按序启动** —— 交给 compose 的 `depends_on`：`postgres → db-init → rustfs → api → web / admin`；
   脚本逐个等健康检查通过（看容器 health 状态，不是 `sleep` 猜）；
6. **写管理员账号** —— 幂等 seed；
7. **冒烟验证** —— 拉 `/api/health` 与首页，失败会打印日志查看命令。

常用子命令：

```bash
pnpm deploy:status              # 服务状态
pnpm deploy:logs                # 跟踪全部日志
pnpm deploy:backup              # 备份数据库 + 图片到 $DATA_DIR/backups
pnpm deploy:down                # 停止（数据保留）

bash scripts/deploy.sh up --no-build   # 跳过构建，复用已有镜像
bash scripts/deploy.sh up --rebuild    # 强制重建（不用缓存）
bash scripts/deploy.sh logs api        # 只看某个服务
bash scripts/deploy.sh restart         # 重启整栈
bash scripts/deploy.sh verify          # 只跑冒烟验证
```

> 服务器上部署前建议先在 `.env` 里写好 `DATA_DIR`（如 `/opt/mosaic/data`）与
> `NEXT_PUBLIC_SITE_URL`（真实域名），脚本会沿用这些值。
> 脚本对 `COOKIE_SECURE` 的处理：站点是 http 域名且不是 localhost 时自动置 `false`，
> 否则浏览器会丢弃 Secure Cookie，表现为「密码正确却一直弹回登录页」。

### 5.0.1 手动部署（等价步骤）

若不想用脚本，按下面的顺序手动做：

#### 5.0.1.1 数据目录（先做这一步）

数据库、对象存储、日志都 bind mount 到宿主机目录（不是 docker 命名卷），默认 `~/mosaic/data`。
服务器上建议显式指定一个固定的绝对路径：

```bash
# 在 .env 里加一行（示例：数据放系统盘 /opt/mosaic/data）
DATA_DIR=/opt/mosaic/data

# 建目录 + 修属主（postgres 需要 uid 999 可写）
bash scripts/prepare-data-dir.sh
```

脚本会创建三个子目录并设置权限：

| 宿主机路径 | 容器内路径 | 内容 |
|---|---|---|
| `$DATA_DIR/postgres` | `/var/lib/postgresql/data` | PostgreSQL 全部数据 |
| `$DATA_DIR/rustfs/data` | `/data` | 图片对象 |
| `$DATA_DIR/rustfs/logs` | `/logs` | RustFS 日志 |

> **属主**：postgres 官方镜像里的 postgres 用户是 uid 999。脚本会用 `sudo chown` 把
> `$DATA_DIR/postgres` 交给它，权限保持 `0700`（initdb 拒绝 group/world 可访问的数据目录，
> 开 0777 会直接报 `data directory has group or world access`）。没有提权权限时脚本会退化为
> `chmod 0700` —— 官方 entrypoint 以 root 启动时会自动 chown，通常照样能跑通。
>
> **SELinux**（CentOS / RHEL / Fedora）：bind mount 可能被拒绝访问，执行
> `sudo chcon -Rt svirt_sandbox_file_t "$DATA_DIR"`。

#### 5.0.1.2 构建与启动

```bash
cd /opt/mosaic
docker compose build
docker compose up -d
```

启动顺序由 compose 的 `depends_on` 保证：`postgres`（healthy）→ `db-init`（一次性，装扩展）
→ `rustfs`（healthy）→ `seed`（写入管理员账号与站点设置）→ `api`（自动执行 `prisma migrate deploy`）→ `web` / `admin`。

构建耗时参考（4 核 8GB + 镜像加速）：postgres 镜像约 5 – 10 分钟（要编译 SCWS + zhparser），
api / web 各 3 – 8 分钟。**首次构建慢是正常的，之后有缓存会快很多。**

若构建因网络失败，优先按顺序排查：

1. `zhparser` / `SCWS` 下载超时 → 检查 `GITHUB_CODELOAD_BASE`，或给构建加代理：
   ```bash
   export HTTPS_PROXY=http://127.0.0.1:7890 HTTP_PROXY=http://127.0.0.1:7890
   docker compose build
   ```
   （BuildKit 会自动把 `HTTP_PROXY/HTTPS_PROXY/NO_PROXY` 预定义 ARG 注入构建容器。）
2. `pnpm install` 慢或超时 → 检查 `NPM_REGISTRY`。
3. `apt-get` 慢 → 检查 `DEBIAN_MIRROR`。

### 5.1 单独执行 seed（管理员账号）

`seed` 服务幂等，正常情况下 `docker compose up -d` 已自动执行过一次。若需补跑：

```bash
docker compose run --rm seed
```

---

## 六、验证

```bash
# 1. 容器状态：web/api/rustfs 应为 running，seed 应为 Exited(0)
docker compose ps

# 2. API 健康检查
curl -fsS http://127.0.0.1:3001/api/health
#   期望：{"status":"ok", ...}

# 3. 首页（经 Next 反代）
curl -fsS http://127.0.0.1:3000/ | grep -o '<title>[^<]*</title>'
#   期望：标题里是站点名（默认 Mosaic）

# 4. 浏览器访问 http://blog.example.com，可经「登录」入口；管理后台在 127.0.0.1:5173（ADMIN_BIND）
#    站点用户由管理员在后台生成邀请链接注册；管理员登录后台后应能进入 /users
```

### 6.1 端到端冒烟

仓库自带 140+ 项断言的冒烟脚本（含智能体阶段 9c），可直接对部署实例跑：

```bash
cd /opt/mosaic
BASE_URL=http://127.0.0.1:3001/api pnpm verify:api
```

> 脚本会创建带 `verify-<时间戳>` 前缀的临时数据并在退出时清理。
> 它读 `.env` 的 `ADMIN_USERNAME` / `ADMIN_PASSWORD`（**不会打印密码**），
> 并以 `.env` 的 `NEXT_PUBLIC_SITE_URL` 作为 CSRF 的 Origin —— 所以这个值必须填对。
>
> 智能体阶段不依赖真实模型：它只断言端点语义（未登录 401、catalog 内容、越权与
> 不存在同为 404、无可用模型时 503 且**不留 run / 不建会话**、总开关关掉后一律 404），
> 并在收尾把 `agents_enabled` 还原为原值。跑完不会改变你的开关状态。

### 6.2 流式输出冒烟（只在看得到智能体入口时有意义）

接口返不返 200 只能证明链路通，**证明不了「逐帧到达」**——被代理攒齐再发也是 200。
所以开一次浏览器实测：

1. 后台打开站点开关，登录一个配好默认模型的站点用户；
2. 访问 `/agents` 发一句话，打开 DevTools → Network → 选中 `chat` 请求；
3. 看 Response 是否随时间增长（或 EventStream 标签里的帧逐条出现）。
   若是等全部内容完成后一次性出现，就是宿主代理在缓冲，回到 4.5 的代理配置。

命令行形态（需要自己带站点用户的 Cookie 与 CSRF 头，适合调试代理）：

```bash
curl -N -X POST http://127.0.0.1:3001/api/agents/chat \
  -H 'Content-Type: application/json' -H "X-CSRF-Token: <csrf>" \
  -H "Cookie: maple_session=<session>; maple_csrf=<csrf>" \
  --data '{"message":"今天记了什么"}'
```

> `-N` 关闭 curl 自身缓冲，否则你看到的「一次性吐完」可能是 curl 而不是代理。

---

## 七、日常运维

### 7.1 更新代码

```bash
cd /opt/mosaic
git pull
docker compose build          # 只重建有变化的镜像
docker compose up -d
```

`api` 容器启动时会自动执行 `prisma migrate deploy`（迁移失败即非 0 退出，不带病启动）。
**生产环境永远不要用 `prisma migrate dev`**（会生成新迁移文件）。

### 7.2 数据备份

```bash
cd /opt/mosaic

# 数据库
docker compose exec -T postgres pg_dump -U maple -d maple --clean --if-exists | gzip > backup_$(date +%F).sql.gz

# 图片（RustFS 数据目录）：直接从宿主机目录打包即可
tar czf rustfs_$(date +%F).tar.gz -C "$DATA_DIR/rustfs/data" .
```

建议挂 cron 每日执行，并把备份同步到异地（对象存储 / 另一台机器）。

### 7.3 常用运维命令

```bash
docker compose logs -f api          # 看 API 日志
docker compose logs -f web          # 看前端日志
docker compose restart api          # 重启单个服务
docker compose up -d --force-recreate web
docker system df                    # 看镜像/卷占用
docker system prune -f              # 清理悬空镜像（慎用，会删掉构建缓存）
```

### 7.4 数据目录说明

数据全部落在宿主机 `$DATA_DIR`（默认 `~/mosaic/data`）下，用的是 bind mount：

| 宿主机路径 | 内容 | 删掉的后果 |
|---|---|---|
| `$DATA_DIR/postgres` | PostgreSQL 全部数据 | 文章、账号、设置全丢 |
| `$DATA_DIR/rustfs/data` | 图片对象 | 所有上传的图片失效 |
| `$DATA_DIR/rustfs/logs` | RustFS 日志 | 无影响 |

`docker compose down` 与 `down -v` **都不会删掉这些数据**（它们是宿主机目录，不是 docker 卷）。
真要清空就手动删目录本身 —— 这是不可逆操作，慎用。

> 老版本（具名卷 `maple_pgdata` / `maple_rustfs-data`）升级过来时，旧数据仍在 docker 卷里。
> 需要接着用就把卷内容拷进新目录：
> ```bash
> docker run --rm -v maple_pgdata:/from -v "$DATA_DIR/postgres":/to alpine \
>   sh -c 'cd /from && tar cf - . | (cd /to && tar xf -)'
> sudo chown -R 999:999 "$DATA_DIR/postgres"
> ```
> 同理处理 `maple_rustfs-data` → `$DATA_DIR/rustfs/data`。拷贝前先 `docker compose down`。

---

## 八、管理后台对外访问（frp + 独立域名）

后台容器默认只绑回环（`ADMIN_BIND=127.0.0.1:5173`），设计上就不打算直接暴露公网。
若站点跑在另一台机器（例如整套容器在本地开发机、经 frp 回穿到云服务器），
给后台一个**走 80/443 的独立域名**是唯一正确的对外形态。

### 8.1 为什么不能直接用 `http://域名:6002`

`apps/api` 的全局 `CsrfGuard` 放行条件是「Origin == `SITE_URL`」或「Origin == 请求 Host」。
而 `apps/admin/nginx.conf` 转发到 api 时用的是 `proxy_set_header Host $host` —— **`$host` 不带端口**，
浏览器的 Origin 却带端口，于是两个分支都比不中：

```
POST http://域名:6002/api/admin/auth/login   Origin: http://域名:6002
  SITE_URL = http://域名（无端口）        → 不等
  Host     = 域名（$host 已丢端口）       → 不等
  ⇒ 403 {"message":"请求来源不受信任"}
```

页面能打开、GET 列表能看，但登录及所有写操作一律 403。同理 `:6001` 访问主站也登不进去。
换到 80/443 的独立域名后 Origin 不再带端口，与 `$host` 一致，**容器镜像和 `.env` 都不用改**。

### 8.2 配置步骤

1. **DNS**：加一条 A 记录 `admin.mwan.com.cn → 服务器公网 IP`（与主站同 IP 即可，不占新端口）。
2. **上传站点配置**（文件在仓库 `deploy/nginx/admin.mwan.com.cn.conf`，含 https 的备选块）：
   ```bash
   scp deploy/nginx/admin.mwan.com.cn.conf user@server:/tmp/
   ssh user@server
   sudo install -m 0644 /tmp/admin.mwan.com.cn.conf /etc/nginx/conf.d/admin.mwan.com.cn.conf
   # Debian/Ubuntu 若用 sites-available 布局则改为：
   #   sudo mv /tmp/admin.mwan.com.cn.conf /etc/nginx/sites-available/ \
   #   && sudo ln -s /etc/nginx/sites-available/admin.mwan.com.cn.conf /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   ```
3. **上游地址**：配置里 `proxy_pass http://127.0.0.1:6002` 指向 frps 的 `remotePort`（对应 frpc 的
   `web-5173`）。若后台与 nginx 同机直连，就写容器实际监听的 `127.0.0.1:5173`。

### 8.3 验证

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://admin.mwan.com.cn/   # 期望 200

TOK=$(curl -s http://admin.mwan.com.cn/api/admin/auth/csrf | sed 's/.*"token":"\([^"]*\)".*/\1/')
curl -s -X POST http://admin.mwan.com.cn/api/admin/auth/login \
  -H 'Content-Type: application/json' -H "Cookie: maple_csrf=$TOK" -H "X-CSRF-Token: $TOK" \
  -d '{"username":"__probe__","password":"__probe__"}'
# 期望 401「用户名 或 密码错误」→ 说明已通过 CsrfGuard，只差真实凭据
# 若仍是 403「请求来源不受信任」→ 下游拿到的 Host 不对，检查 proxy_set_header Host
```

登录凭据取 `.env` 的 `ADMIN_USERNAME` / `ADMIN_PASSWORD`。

### 8.4 收尾（建议）

- **收掉直连端口**：在云厂商安全组关掉 `6002`（以及不再需要的 `6001`）的公网入方向。
  nginx 与 frps 同机、走回环访问 `127.0.0.1:6002`，不受安全组影响 —— 关掉后后台只剩域名这一条路。
- 主站 Nginx 的 `/api/spaces/from-zip` 需要 `client_max_body_size 101m` 和
  `proxy_read_timeout 125s`，以容纳 100 MB 的空间 ZIP 和表单字段。沿用主站的反代目标和请求头。
  普通图片上传可保持 `20m`。如果请求在到达应用前返回 413，逐个检查代理的上传限制。
  ```bash
  sudo nginx -T | grep -n 'server_name\|client_max_body_size'
  ```

---

## 九、后续接入 HTTPS（推荐）

在 compose 前面加一层 Caddy，自动签发证书：

```bash
# 宿主机安装 Caddy
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update && sudo apt-get install -y caddy
```

`/etc/caddy/Caddyfile`：

```caddyfile
blog.example.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:3000
}
```

启用后需要做两件事：

1. `.env` 里把 `NEXT_PUBLIC_SITE_URL` 改成 `https://blog.example.com`，
   `COOKIE_SECURE` 改回 `true`（或直接留空跟随生产），**然后重新构建 web 镜像**
   （该值在 `next build` 时烘焙，改运行期环境变量无效）。
2. 因为 Caddy 站在 web 之前，而 web 的 Next rewrites **只透传**客户端自带的
   `X-Forwarded-For`（不追加真实 IP），此时 API 仍拿不到可信 IP。
   若要按 IP 限流，需要让 Caddy **覆盖**该头并在 `.env` 设 `TRUST_PROXY=1`：

   ```caddyfile
   blog.example.com {
       encode zstd gzip
       reverse_proxy 127.0.0.1:3000 {
           header_up X-Forwarded-For {remote_host}
       }
   }
   ```

   不做这步的话保持 `TRUST_PROXY` 留空也安全 —— 限流键不依赖 IP 时，
   伪造 `X-Forwarded-For` 无法换桶。

---

## 十、故障排查速查

| 现象 | 原因 | 处理 |
|---|---|---|
| 密码正确却一直弹回登录页 | http 域名下 Secure Cookie 被浏览器丢弃 | `.env` 设 `COOKIE_SECURE=false` 并重启 api |
| 后台页面能打开但登录 403「请求来源不受信任」 | 经 `:端口` 访问时 Origin 带端口、`$host` 不带端口，CsrfGuard 两个分支都比不中 | 改用 80/443 的独立域名（见第八节），或把 admin 的 `Host $host` 改成 `$http_host` |
| 页面标题/链接仍是旧域名 | `NEXT_PUBLIC_SITE_URL` 在 build 期烘焙 | 改 `.env` 后 `docker compose build web && up -d web` |
| 构建卡在下载 zhparser | GitHub 直连超时 | 设 `GITHUB_CODELOAD_BASE` 或给构建加 `HTTPS_PROXY` |
| 构建卡在 `pnpm install` | npm registry 慢 | 设 `NPM_REGISTRY=https://registry.npmmirror.com` |
| 容器起不来，exit 137 | 内存不足被 OOM | 升配或加 swap；`docker inspect` 看 `OOMKilled` |
| 容器起不来，exit 1 且日志有 migrate | 迁移失败 | 看 `docker compose logs api` 的 `prisma migrate deploy` 输出 |
| 中文搜索无结果 | 扩展未装 | `docker compose run --rm db-init` 幂等补装 |
| 页面图片 404 | RustFS 桶为空或凭据不符 | 检查 `.env` 的 `S3_*` 与 `docker compose logs rustfs` |
| 触发 429 限流 | 未开 `TRUST_PROXY` 时所有访客共用一个桶 | 调大 `THROTTLE_GLOBAL_LIMIT` |
| 站点上看不到智能体入口 | `site_settings.agents_enabled` 仍为默认 `false`，或未登录 | 后台 → 站点设置 → 智能体 打开（见 4.4） |
| 发一句话返 `503 AGENT_MODEL_UNAVAILABLE` | 当前用户没有可用的聊天模型 | 去「设置 → AI 模型」配好并设为默认（见 4.3） |
| 智能体回复不流式、等全部完成才出现 | 宿主代理缓冲了 SSE | 按 4.5 关掉该路径的 `proxy_buffering` / 排除 `encode` |
| 日志里频繁 `too many connections` | Prisma 主池 + checkpoint 池超出 `max_connections` | 按 4.5 的连接数总账重新分配 |
