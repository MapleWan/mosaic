#!/usr/bin/env bash
# =============================================================================
# Mosaic 一键部署脚本
#
# 用法：
#   bash scripts/deploy.sh              # 完整部署（生成 .env → 建目录 → 构建 → 启动 → 验证）
#   bash scripts/deploy.sh up           # 同上
#   bash scripts/deploy.sh up --no-build # 跳过镜像构建（复用已有镜像）
#   bash scripts/deploy.sh up --rebuild  # 强制重建镜像
#   bash scripts/deploy.sh up --env-file .env.production  # 用指定 env 文件部署（sudo 下必须显式传，
#                                                        # 否则只读 .env，NPM_REGISTRY / DATA_DIR 全走默认）
#   bash scripts/deploy.sh down         # 停止并移除容器（数据保留在 $DATA_DIR）
#   bash scripts/deploy.sh restart      # 重启整栈
#   bash scripts/deploy.sh status       # 查看服务状态
#   bash scripts/deploy.sh logs [api]   # 跟踪日志（默认全部服务）
#   bash scripts/deploy.sh verify       # 跑端到端冒烟（scripts/verify-api.sh）
#   bash scripts/deploy.sh backup       # 备份数据库 + 图片到 $DATA_DIR/backups
#
# 设计要点：
#   1. .env 不存在时自动生成：所有密钥用 openssl rand 随机生成，绝不用示例值；
#      已存在则只补缺失的必填项，绝不覆盖用户已填的值。
#   2. 启动顺序交给 compose 的 depends_on（postgres → db-init → rustfs → api → web），
#      脚本只负责等健康检查通过，超时报错并打印诊断命令。
#   3. seed 在 api 健康后单独跑一次（compose 的 seed 服务会随 up 自动跑）。
#   4. 数据全部落在宿主机 $DATA_DIR（默认 ~/mosaic/data），down 不会删数据。
#   5. env 文件用 --env-file 指定（默认 .env）；sudo 运行时 DATA_DIR 里的 ~ 会按
#      SUDO_USER 的真实 home 展开，不会落到 /root 下。
#   6. 任何一步失败都打印「怎么查日志」，不吞错误。
#
# 兼容 bash 3.2（macOS 自带），不使用 mapfile / ${var^^} / 关联数组。
# =============================================================================

set -uo pipefail

SELF="${BASH_SOURCE[0]}"
SCRIPT_DIR=$(cd "$(dirname "$SELF")" && pwd)
ROOT_DIR=$(cd "$SCRIPT_DIR/.." && pwd)
cd "$ROOT_DIR" || exit 1

COMPOSE_FILE="$ROOT_DIR/docker-compose.yml"
ENV_FILE="$ROOT_DIR/.env"
# 显式指定的 env 文件（--env-file），相对路径按仓库根目录解析
ENV_FILE_ARG=""
ENV_EXAMPLE="$ROOT_DIR/.env.example"
DATA_INIT_SCRIPT="$SCRIPT_DIR/prepare-data-dir.sh"

# -----------------------------------------------------------------------------
# 运行参数
# -----------------------------------------------------------------------------
ACTION="up"
NO_BUILD=0
FORCE_REBUILD=0
LOG_SERVICE=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    up | down | restart | status | logs | verify | backup)
      ACTION="$1"
      shift
      # logs 可跟服务名：logs api / logs web
      if [ "$ACTION" = "logs" ] && [ "$#" -gt 0 ]; then
        case "$1" in
          -*) : ;;
          *)
            LOG_SERVICE="$1"
            shift
            ;;
        esac
      fi
      ;;
    --no-build)
      NO_BUILD=1
      shift
      ;;
    --env-file)
      [ "$#" -ge 2 ] || {
        printf '--env-file 需要文件路径\n' >&2
        exit 2
      }
      ENV_FILE_ARG="$2"
      shift 2
      ;;
    --env-file=*)
      ENV_FILE_ARG="${1#--env-file=}"
      shift
      ;;
    --rebuild)
      FORCE_REBUILD=1
      shift
      ;;
    -h | --help)
      sed -n '2,32p' "$SELF"
      exit 0
      ;;
    *)
      printf '未知参数：%s（用 --help 看用法）\n' "$1" >&2
      exit 2
      ;;
  esac
done

# -----------------------------------------------------------------------------
# 输出helpers
# -----------------------------------------------------------------------------
log() { printf '\n\033[1m== %s ==\033[0m\n' "$*"; }
note() { printf '   · %s\n' "$*"; }
ok() { printf '   \033[32m✔ %s\033[0m\n' "$*"; }
warn() { printf '   \033[33m! %s\033[0m\n' "$*"; }
err() { printf '   \033[31m✘ %s\033[0m\n' "$*" >&2; }

die() {
  err "$*"
  exit 1
}

# -----------------------------------------------------------------------------
# 工具函数
# -----------------------------------------------------------------------------

# 读 .env 里的某个键（只读值，不打印敏感信息给日志）
env_get() {
  local key="$1" fallback="${2:-}" line value
  if [ -f "$ENV_FILE" ]; then
    line=$(grep -E "^[[:space:]]*${key}[[:space:]]*=" "$ENV_FILE" 2>/dev/null | tail -n 1)
    if [ -n "${line:-}" ]; then
      value=${line#*=}
      value=${value%$'\r'}
      case "$value" in
        \"*\") value=${value#\"}; value=${value%\"} ;;
        \'*\') value=${value#\'}; value=${value%\'} ;;
      esac
      printf '%s' "$value"
      return 0
    fi
  fi
  printf '%s' "$fallback"
}

# 写 .env 的某个键：原地替换（保留注释与行序），键不存在则追加到末尾。
# 失败返回 1，调用方必须检查 —— 否则会出现「提示已生成但文件没变」的假成功。
env_set() {
  local key="$1" value="$2" tmp line found=0
  # 临时文件放在 .env 同目录：避免 /tmp 不可写时静默失败
  tmp="${ENV_FILE}.tmp.$$"
  if ! : > "$tmp" 2>/dev/null; then
    return 1
  fi
  while IFS= read -r line || [ -n "$line" ]; do
    if [[ "$line" =~ ^[[:space:]]*"$key"[[:space:]]*= ]]; then
      printf '%s=%s\n' "$key" "$value" >> "$tmp"
      found=1
    else
      printf '%s\n' "$line" >> "$tmp"
    fi
  done < "$ENV_FILE"
  [ "$found" -eq 1 ] || printf '%s=%s\n' "$key" "$value" >> "$tmp"
  if ! mv "$tmp" "$ENV_FILE" 2>/dev/null; then
    rm -f "$tmp" 2>/dev/null
    return 1
  fi
  chmod 600 "$ENV_FILE" 2>/dev/null || true
  return 0
}

# 生成随机十六进制串
rand_hex() {
  local bytes="${1:-24}"
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "$bytes"
  else
    head -c "$bytes" /dev/urandom | od -An -tx1 | tr -d ' \n'
  fi
}

# docker compose 命令（v2 插件优先，回退 v1）
# 必须带 --env-file：否则 compose 只读仓库根的 .env，构建参数（NPM_REGISTRY /
# NEXT_PUBLIC_SITE_URL / DATA_DIR …）会落回 Dockerfile 默认值。
compose() {
  if docker compose version >/dev/null 2>&1; then
    docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"
  else
    docker-compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"
  fi
}

# -----------------------------------------------------------------------------
# env 文件与数据目录解析（在 main 之前执行）
#
# 1) --env-file 优先；否则沿用仓库根的 .env（deploy.sh 自动生成的默认行为）。
# 2) sudo 会把 HOME 重置成 /root，而 env 文件里写的是 DATA_DIR=~/mosaic/data。
#    若直接用 ${HOME} 展开，数据会落进 /root/mosaic/data（挂在 root 家目录下、
#    备份/查看都不方便）。所以按 SUDO_USER 反查真实用户 home，并 export 绝对
#    路径 —— compose 与 prepare-data-dir.sh 都以环境变量优先于 env 文件。
# -----------------------------------------------------------------------------
if [ -n "$ENV_FILE_ARG" ]; then
  case "$ENV_FILE_ARG" in
    /*) ENV_FILE="$ENV_FILE_ARG" ;;
    *) ENV_FILE="$ROOT_DIR/$ENV_FILE_ARG" ;;
  esac
fi

USER_HOME="${HOME:-/root}"
if [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != "root" ]; then
  _sudo_home=$(getent passwd "$SUDO_USER" 2>/dev/null | cut -d: -f6)
  [ -n "${_sudo_home:-}" ] && USER_HOME="$_sudo_home"
fi

RESOLVED_DATA_DIR=$(env_get DATA_DIR)
case "$RESOLVED_DATA_DIR" in
  "~") RESOLVED_DATA_DIR="$USER_HOME" ;;
  "~/"*) RESOLVED_DATA_DIR="$USER_HOME/${RESOLVED_DATA_DIR#\~/}" ;;
  "") RESOLVED_DATA_DIR="$USER_HOME/mosaic/data" ;;
esac
RESOLVED_DATA_DIR="${RESOLVED_DATA_DIR%/}"
export DATA_DIR="$RESOLVED_DATA_DIR"

# 等待某个服务进入 healthy（用容器健康状态判断，不靠 sleep 猜）
wait_healthy() {
  local service="$1" timeout="${2:-180}" waited=0 cid state
  printf '   · 等待 %s 健康' "$service"
  while [ "$waited" -lt "$timeout" ]; do
    cid=$(compose ps -q "$service" 2>/dev/null | head -n 1)
    if [ -n "$cid" ]; then
      state=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$cid" 2>/dev/null)
      case "$state" in
        healthy | running)
          printf ' \033[32m✔\033[0m\n'
          return 0
          ;;
        unhealthy)
          printf ' \033[31m✘\033[0m\n'
          err "$service 变为 unhealthy，看日志：docker compose logs --tail 100 $service"
          return 1
          ;;
        exited | dead)
          printf ' \033[31m✘\033[0m\n'
          err "$service 已退出，看日志：docker compose logs --tail 100 $service"
          return 1
          ;;
      esac
    fi
    sleep 3
    waited=$((waited + 3))
    printf '.'
  done
  printf ' \033[31m超时\033[0m\n'
  err "$service 在 ${timeout}s 内没就绪，看日志：docker compose logs --tail 100 $service"
  return 1
}

# -----------------------------------------------------------------------------
# 前置检查
# -----------------------------------------------------------------------------
check_prereqs() {
  log "前置检查"

  command -v docker >/dev/null 2>&1 || die "没找到 docker，先装 Docker Engine"
  if ! docker info >/dev/null 2>&1; then
    die "连不上 Docker daemon。常见原因：docker 服务没起，或当前用户不在 docker 组（sudo usermod -aG docker \$USER 后重新登录）"
  fi
  ok "docker 可用"

  if ! docker compose version >/dev/null 2>&1 && ! command -v docker-compose >/dev/null 2>&1; then
    die "没找到 docker compose（v2 插件或 docker-compose 二进制都得有）"
  fi
  ok "docker compose 可用"

  [ -f "$COMPOSE_FILE" ] || die "找不到 $COMPOSE_FILE"
  [ -f "$ENV_EXAMPLE" ] || die "找不到 $ENV_EXAMPLE"

  # 数据目录占用检查：本地开发时宿主机可能已经有 postgres 在跑
  local pg_port=${POSTGRES_PORT_CHECK:-5432}
  if command -v ss >/dev/null 2>&1 && ss -ltn 2>/dev/null | grep -q ":${pg_port} "; then
    local running
    running=$(compose ps -q postgres 2>/dev/null | head -n 1)
    if [ -z "$running" ]; then
      warn "宿主机 ${pg_port} 端口已被占用，但不是本项目的 postgres 容器"
      warn "compose 会因为端口冲突起不来；先停掉占用进程，或改 compose 里的端口映射"
    fi
  fi
}

# -----------------------------------------------------------------------------
# .env 生成 / 补全
# -----------------------------------------------------------------------------
ensure_env() {
  log "准备 .env"

  if [ ! -f "$ENV_FILE" ]; then
    [ -f "$ENV_EXAMPLE" ] || die "找不到 .env.example"
    cp "$ENV_EXAMPLE" "$ENV_FILE"
    ok "已从 .env.example 生成 .env"
  else
    ok ".env 已存在，保留现有配置"
  fi

  local changed=0

  # 必填项：空则生成。已填的一律不动。
  local key value
  for key in POSTGRES_PASSWORD ADMIN_PASSWORD SHARE_SECRET S3_ACCESS_KEY S3_SECRET_KEY LLM_CONFIG_SECRET; do
    value=$(env_get "$key")
    if [ -z "$value" ]; then
      case "$key" in
        SHARE_SECRET | S3_SECRET_KEY | LLM_CONFIG_SECRET) value=$(rand_hex 32) ;;
        *) value=$(rand_hex 24) ;;
      esac
      env_set "$key" "$value" || die "写入 .env 失败（$key），请检查目录写权限"
      changed=1
      note "$key 已随机生成"
    fi
  done

  # POSTGRES_USER / POSTGRES_DB / ADMIN_USERNAME 保留 .env.example 的默认值，
  # 只有在文件里完全缺失时才补。
  for key in POSTGRES_USER POSTGRES_DB ADMIN_USERNAME S3_REGION S3_BUCKET; do
    if ! grep -qE "^[[:space:]]*${key}[[:space:]]*=" "$ENV_FILE" 2>/dev/null; then
      case "$key" in
        POSTGRES_USER | POSTGRES_DB) value="mosaic" ;;
        ADMIN_USERNAME) value="mosaic" ;;
        S3_REGION) value="us-east-1" ;;
        S3_BUCKET) value="mosaic" ;;
      esac
      env_set "$key" "$value" || die "写入 .env 失败（$key），请检查目录写权限"
      changed=1
      note "$key 缺失，已补默认值"
    fi
  done

  # COMPOSE_PROFILES：部署脚本必须起全栈。老 .env 缺该键（或从 .env.develop
  # 同步过来是空值）时补 app，否则带 profile 的 api / web / seed 不会被启动。
  if [ -z "$(env_get COMPOSE_PROFILES)" ]; then
    env_set COMPOSE_PROFILES "app" || die "写入 .env 失败（COMPOSE_PROFILES），请检查目录写权限"
    changed=1
    note "COMPOSE_PROFILES 缺失/为空，已补 app（部署脚本需要全栈）"
  fi

  # DATABASE_URL：宿主机 pnpm dev 用（容器内 compose 会自己重拼一份）
  value=$(env_get DATABASE_URL)
  if [ -z "$value" ]; then
    local pg_user pg_pass pg_db
    pg_user=$(env_get POSTGRES_USER mosaic)
    pg_pass=$(env_get POSTGRES_PASSWORD)
    pg_db=$(env_get POSTGRES_DB mosaic)
    env_set DATABASE_URL "postgresql://${pg_user}:${pg_pass}@localhost:5432/${pg_db}?schema=public" ||
      die "写入 .env 失败（DATABASE_URL），请检查目录写权限"
    changed=1
    note "DATABASE_URL 已按 POSTGRES_* 生成（宿主机 pnpm dev 用）"
  fi

  # DOCKER_PLATFORM：按本机架构自动纠正默认值。
  # .env.example 写的是 linux/arm64（Apple Silicon 开发机）；在 x86_64 上必须改，
  # 否则会去拉 arm64 镜像、只能靠 QEMU 模拟，构建极慢且易失败。
  local arch platform current
  arch=$(uname -m)
  case "$arch" in
    x86_64 | amd64) platform="linux/amd64" ;;
    aarch64 | arm64) platform="linux/arm64" ;;
    *) platform="" ;;
  esac
  if [ -n "$platform" ]; then
    current=$(env_get DOCKER_PLATFORM)
    if [ "$current" != "$platform" ]; then
      env_set DOCKER_PLATFORM "$platform" || die "写入 .env 失败（DOCKER_PLATFORM）"
      changed=1
      note "DOCKER_PLATFORM: ${current:-未设置} → $platform（按本机架构 ${arch} 纠正）"
    fi
  fi

  # NEXT_PUBLIC_SITE_URL：本地默认 localhost，缺失就补
  if [ -z "$(env_get NEXT_PUBLIC_SITE_URL)" ]; then
    env_set NEXT_PUBLIC_SITE_URL "http://localhost:3000" || die "写入 .env 失败（NEXT_PUBLIC_SITE_URL）"
    changed=1
    note "NEXT_PUBLIC_SITE_URL 缺失，已补 http://localhost:3000"
  fi

  # COOKIE_SECURE：站点走 http 域名时必须关掉 Secure，否则登录态建立不起来。
  # 本地 localhost 不用管（浏览器允许 localhost 回传 Secure Cookie）。
  local site_url
  site_url=$(env_get NEXT_PUBLIC_SITE_URL)
  case "$site_url" in
    http://*)
      case "$site_url" in
        http://localhost* | http://127.0.0.1*) : ;;
        *)
          if [ -z "$(env_get COOKIE_SECURE)" ]; then
            env_set COOKIE_SECURE "false" || die "写入 .env 失败（COOKIE_SECURE）"
            changed=1
            note "站点是 http 域名（$site_url），已设 COOKIE_SECURE=false，否则登录不了"
          fi
          ;;
      esac
      ;;
  esac

  [ "$changed" -eq 1 ] && ok ".env 已就绪（变更已写入）" || ok ".env 已是完整配置"
}

# -----------------------------------------------------------------------------
# 数据目录
# -----------------------------------------------------------------------------
ensure_data_dir() {
  log "准备数据目录"
  [ -f "$DATA_INIT_SCRIPT" ] || die "找不到 $DATA_INIT_SCRIPT"
  bash "$DATA_INIT_SCRIPT" --env-file "$ENV_FILE" || die "数据目录准备失败"
}

# -----------------------------------------------------------------------------
# 构建
# -----------------------------------------------------------------------------
build_images() {
  log "构建镜像"
  local args=""
  [ "$FORCE_REBUILD" -eq 1 ] && args="--no-cache"
  # shellcheck disable=SC2086
  if compose build $args; then
    ok "镜像构建完成"
  else
    die "镜像构建失败。国内网络可设 .env 的 NPM_REGISTRY=https://registry.npmmirror.com，或给构建加 HTTPS_PROXY"
  fi
}

# -----------------------------------------------------------------------------
# 启动
# -----------------------------------------------------------------------------
start_stack() {
  log "启动服务"

  if [ "$NO_BUILD" -eq 1 ]; then
    note "跳过构建（--no-build）"
  else
    build_images
  fi

  # compose 负责顺序：postgres → db-init → rustfs → api → web
  if ! compose up -d; then
    err "compose up 失败，完整日志：docker compose logs --tail 200"
    die "启动失败"
  fi

  wait_healthy postgres 180 || die "postgres 未就绪"
  wait_healthy rustfs 120 || die "rustfs 未就绪"
  wait_healthy api 240 || die "api 未就绪"
  wait_healthy web 180 || die "web 未就绪"

  # seed：compose 的 seed 服务随 up 自动跑过一次；这里再显式跑一次确保幂等补齐
  # （重建数据卷或首次部署时可能因依赖竞态没跑成）。
  log "初始化管理员账号"
  if compose run --rm seed >/tmp/mosaic-seed.log 2>&1; then
    ok "seed 完成"
  else
    warn "seed 未成功，看日志：/tmp/mosaic-seed.log（也可 docker compose run --rm seed 重跑）"
  fi
}

# -----------------------------------------------------------------------------
# 状态 / 验证
# -----------------------------------------------------------------------------
show_status() {
  log "服务状态"
  compose ps
  printf '\n'
  printf '   环境文件：%s\n' "$ENV_FILE"
  printf '   数据目录：%s\n' "$DATA_DIR"
  printf '   站点地址：%s\n' "$(env_get NEXT_PUBLIC_SITE_URL http://localhost:3000)"
}

verify_stack() {
  log "冒烟验证"

  if ! command -v curl >/dev/null 2>&1; then
    warn "没有 curl，跳过 HTTP 验证"
    return 0
  fi

  local health_code=000
  health_code=$(curl -fsS -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:3001/api/health 2>/dev/null)
  if [ "$health_code" = "200" ]; then
    ok "API 健康检查通过（/api/health → 200）"
  else
    err "API 健康检查失败（HTTP $health_code）"
    return 1
  fi

  local web_code=000
  web_code=$(curl -fsS -o /dev/null -w '%{http_code}' --max-time 15 http://127.0.0.1:3000/ 2>/dev/null)
  if [ "$web_code" = "200" ]; then
    ok "Web 首页可访问（→ 200）"
  else
    err "Web 首页不可访问（HTTP $web_code）"
    return 1
  fi
}

# -----------------------------------------------------------------------------
# 备份
# -----------------------------------------------------------------------------
backup_data() {
  log "备份数据"

  local data_dir ts
  data_dir="$DATA_DIR"
  ts=$(date +%Y%m%d-%H%M%S)
  local out_dir="$data_dir/backups"
  mkdir -p "$out_dir" || die "创建备份目录失败：$out_dir"

  local pg_user pg_db
  pg_user=$(env_get POSTGRES_USER mosaic)
  pg_db=$(env_get POSTGRES_DB mosaic)

  note "导出数据库…"
  if compose exec -T postgres pg_dump -U "$pg_user" -d "$pg_db" 2>/dev/null | gzip > "$out_dir/db-$ts.sql.gz"; then
    ok "数据库：$out_dir/db-$ts.sql.gz"
  else
    err "数据库导出失败"
    rm -f "$out_dir/db-$ts.sql.gz"
  fi

  if [ -d "$data_dir/rustfs/data" ]; then
    note "打包图片…"
    if tar czf "$out_dir/rustfs-$ts.tar.gz" -C "$data_dir/rustfs/data" . 2>/dev/null; then
      ok "图片：$out_dir/rustfs-$ts.tar.gz"
    else
      err "图片打包失败"
    fi
  fi

  note "备份目录：$out_dir"
}

# -----------------------------------------------------------------------------
# 主流程
# -----------------------------------------------------------------------------
main() {
  case "$ACTION" in
    up)
      check_prereqs
      ensure_env
      ensure_data_dir
      start_stack
      show_status
      verify_stack || warn "验证未完全通过，站点可能还不可用，看 docker compose logs"
      log "部署完成"
      note "站点：http://$(env_get NEXT_PUBLIC_SITE_URL http://localhost:3000 | sed 's|^https\{0,1\}://||')"
      note "账号：$(env_get ADMIN_USERNAME mosaic) / 密码见 .env 的 ADMIN_PASSWORD"
      note "数据目录：$DATA_DIR（down 不会删）"
      ;;
    down)
      log "停止服务"
      if compose down; then
        ok "容器已停止并移除（数据保留在数据目录里）"
      else
        die "停止失败"
      fi
      ;;
    restart)
      check_prereqs
      log "重启服务"
      compose restart || die "重启失败"
      wait_healthy postgres 120 || true
      wait_healthy api 180 || true
      wait_healthy web 120 || true
      show_status
      ;;
    status)
      show_status
      ;;
    logs)
      if [ -n "$LOG_SERVICE" ]; then
        compose logs -f "$LOG_SERVICE"
      else
        compose logs -f
      fi
      ;;
    verify)
      verify_stack
      ;;
    backup)
      check_prereqs
      backup_data
      ;;
  esac
}

main "$@"
