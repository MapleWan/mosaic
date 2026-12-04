#!/usr/bin/env bash
# =============================================================================
# Mosaic 生产环境重建（破坏性操作，必须 root / sudo）
#
# 作用：删掉 mosaic 项目的全部容器 → 清空宿主机数据目录 → 重建目录 → 重新构建并启动
#
# 用法：
#   sudo bash scripts/reset-prod.sh                    # 交互确认，走完整流程
#   sudo bash scripts/reset-prod.sh --yes              # 跳过确认
#   sudo bash scripts/reset-prod.sh --yes --wipe-only  # 只删容器 + 清数据，不重建
#   sudo bash scripts/reset-prod.sh --yes --rmi        # 同时删除 mosaic/* 镜像（强制全量重建）
#   sudo bash scripts/reset-prod.sh --yes --no-build   # 复用现有镜像直接启动
#
# 为什么需要 sudo：
#   1. 当前用户不在 docker 组，unix:///var/run/docker.sock 需要 root 权限；
#   2. postgres 数据目录属主是容器内的 uid 999（本机映射成 dnsmasq），0700 权限只有 root 能删。
#
# 注意：docker compose down / down -v 都不会删数据（数据是 bind mount），
#       所以清数据必须显式删宿主机目录，本脚本就是干这个的。
# =============================================================================

set -uo pipefail

SELF="${BASH_SOURCE[0]}"
SCRIPT_DIR=$(cd "$(dirname "$SELF")" && pwd)
ROOT_DIR=$(cd "$SCRIPT_DIR/.." && pwd)

COMPOSE_FILE="$ROOT_DIR/docker-compose.yml"
ENV_FILE="$ROOT_DIR/.env.production"
DATA_INIT_SCRIPT="$SCRIPT_DIR/prepare-data-dir.sh"

ASSUME_YES=0
WIPE_ONLY=0
REMOVE_IMAGES=0
NO_BUILD=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --yes | -y) ASSUME_YES=1 ;;
    --wipe-only) WIPE_ONLY=1 ;;
    --rmi) REMOVE_IMAGES=1 ;;
    --no-build) NO_BUILD=1 ;;
    -h | --help)
      sed -n '2,22p' "$SELF"
      exit 0
      ;;
    *)
      printf '未知参数：%s（用 --help 看用法）\n' "$1" >&2
      exit 2
      ;;
  esac
  shift
done

log() { printf '\n\033[1m== %s ==\033[0m\n' "$*"; }
note() { printf '   · %s\n' "$*"; }
ok() { printf '   \033[32m✔ %s\033[0m\n' "$*"; }
warn() { printf '   \033[33m! %s\033[0m\n' "$*"; }
die() {
  printf '   \033[31m✘ %s\033[0m\n' "$*" >&2
  exit 1
}

# ---------------------------------------------------------------------------
# 前置：root、文件、env 解析
# ---------------------------------------------------------------------------
[ "$(id -u)" -eq 0 ] || die "必须用 sudo 运行：sudo bash scripts/reset-prod.sh"
[ -f "$COMPOSE_FILE" ] || die "找不到 $COMPOSE_FILE"
[ -f "$ENV_FILE" ] || die "找不到 $ENV_FILE"
command -v docker >/dev/null 2>&1 || die "没找到 docker"
docker info >/dev/null 2>&1 || die "连不上 Docker daemon"

# sudo 会把 HOME 改成 /root，而 .env.production 的 DATA_DIR=~/mosaic/data 是相对
# 「真实用户」的 home 的，所以这里按 SUDO_USER 反查，避免误删/误建 /root/mosaic/data。
USER_HOME="${HOME:-/root}"
if [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != "root" ]; then
  real_home=$(getent passwd "$SUDO_USER" 2>/dev/null | cut -d: -f6)
  [ -n "${real_home:-}" ] && USER_HOME="$real_home"
fi

read_env() {
  local key="$1" line value
  line=$(grep -E "^[[:space:]]*${key}[[:space:]]*=" "$ENV_FILE" 2>/dev/null | tail -n 1)
  [ -n "${line:-}" ] || return 0
  value=${line#*=}
  value=${value%$'\r'}
  case "$value" in
    \"*\") value=${value#\"}; value=${value%\"} ;;
    \'*\') value=${value#\'}; value=${value%\'} ;;
  esac
  printf '%s' "$value"
}

PROJECT_NAME=$(read_env COMPOSE_PROJECT_NAME)
PROJECT_NAME="${PROJECT_NAME:-mosaic}"
DATA_DIR=$(read_env DATA_DIR)
DATA_DIR="${DATA_DIR:-$USER_HOME/mosaic/data}"
case "$DATA_DIR" in
  "~") DATA_DIR="$USER_HOME" ;;
  "~/"*) DATA_DIR="$USER_HOME/${DATA_DIR#\~/}" ;;
esac
DATA_DIR="${DATA_DIR%/}"

# 路径护栏：只允许删层级足够深的目录，拒绝 /、$HOME、/opt 之类的误操作
case "$DATA_DIR" in
  "" | "/" | "/home" | "/root" | "/opt" | "/srv" | "/var" | "/usr" | "$USER_HOME" | "$USER_HOME/")
    die "拒绝操作危险目录：'$DATA_DIR'（检查 .env.production 的 DATA_DIR）"
    ;;
esac
slash_count=$(printf '%s' "$DATA_DIR" | tr -cd '/' | wc -c | tr -d ' ')
[ "${slash_count:-0}" -ge 3 ] || die "数据目录层级过浅，拒绝删除：$DATA_DIR"

# compose 的环境变量优先级：shell 环境 > --env-file，这里导出绝对路径，避免 sudo 下
# 的 HOME=/root 把 ~ 展开错。
export DATA_DIR

compose() {
  docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"
}

# ---------------------------------------------------------------------------
# 计划确认
# ---------------------------------------------------------------------------
log "即将执行（破坏性）"
note "项目名：    $PROJECT_NAME"
note "环境文件：  $ENV_FILE"
note "数据目录：  $DATA_DIR   ← 内容会被清空"
note "动作：      删容器$( [ "$REMOVE_IMAGES" -eq 1 ] && printf ' + 删 %s/* 镜像' "$PROJECT_NAME" ) + 清数据 + 重建目录"
if [ "$WIPE_ONLY" -eq 1 ]; then
  note "（--wipe-only：清完就停，不重新构建启动）"
elif [ "$NO_BUILD" -eq 1 ]; then
  note "（--no-build：复用现有镜像启动）"
else
  note "（完整流程：--build 重新构建后启动）"
fi

if [ "$ASSUME_YES" -ne 1 ]; then
  printf '\n   输入 yes 继续，其它任意输入中止：'
  answer=""
  read -r answer || true
  [ "${answer:-}" = "yes" ] || die "已中止，未做任何改动"
fi

# ---------------------------------------------------------------------------
# 1. 删除项目容器
# ---------------------------------------------------------------------------
log "删除 $PROJECT_NAME 项目的容器"
note "数据目录是 bind mount，down 不会删数据（数据由下一步显式清理）"
if [ "$REMOVE_IMAGES" -eq 1 ]; then
  compose down --remove-orphans --rmi local || warn "compose down 返回非 0，继续做残留清理"
else
  compose down --remove-orphans || warn "compose down 返回非 0，继续做残留清理"
fi

# 兜底：按 compose project 标签清理残留（切过 env 文件 / 项目名的情况）
leftovers=$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT_NAME" 2>/dev/null)
if [ -n "${leftovers:-}" ]; then
  note "清理残留容器：$(printf '%s' "$leftovers" | tr '\n' ' ')"
  # shellcheck disable=SC2086
  docker rm -f $leftovers >/dev/null 2>&1 || true
fi
remaining=$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT_NAME" 2>/dev/null | wc -l | tr -d ' ')
[ "${remaining:-0}" = "0" ] && ok "项目容器已清空" || warn "仍有 $remaining 个容器未移除，稍后确认端口占用"

# 旧镜像清理（可选）
if [ "$REMOVE_IMAGES" -eq 1 ]; then
  images=$(docker images -q "${PROJECT_NAME}/*" 2>/dev/null)
  if [ -n "${images:-}" ]; then
    # shellcheck disable=SC2086
    docker rmi -f $images >/dev/null 2>&1 || true
    ok "已删除 ${PROJECT_NAME}/* 镜像"
  else
    note "没有需要删除的 ${PROJECT_NAME}/* 镜像"
  fi
fi

# ---------------------------------------------------------------------------
# 2. 清空数据目录
# ---------------------------------------------------------------------------
log "清空数据目录"
note "目标：$DATA_DIR"
if [ -d "$DATA_DIR" ]; then
  du -sh "$DATA_DIR" 2>/dev/null || true
  find "$DATA_DIR" -mindepth 1 -maxdepth 1 -exec rm -rf {} + ||
    die "清理失败（可能有容器仍在写该目录，先确认 docker ps 为空）"
  ok "已清空（postgres / rustfs 数据全部删除）"
else
  note "目录不存在，跳过"
fi

# ---------------------------------------------------------------------------
# 3. 重建目录 + 修权限
# ---------------------------------------------------------------------------
log "重建数据目录"
[ -f "$DATA_INIT_SCRIPT" ] || die "找不到 $DATA_INIT_SCRIPT"
DATA_DIR="$DATA_DIR" bash "$DATA_INIT_SCRIPT" --env-file "$ENV_FILE" || die "数据目录准备失败"
# 属主交回真实用户，方便日常备份/查看（postgres 子目录仍由脚本改成 999）
if [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != "root" ]; then
  chown "$SUDO_USER": "$DATA_DIR" 2>/dev/null || true
fi
ok "数据目录已就绪"

if [ "$WIPE_ONLY" -eq 1 ]; then
  log "完成（--wipe-only）"
  note "容器已删除、数据已清空、目录已重建，未启动服务"
  note "需要时手动启动：docker compose --env-file .env.production up -d --build"
  exit 0
fi

# ---------------------------------------------------------------------------
# 4. 构建 + 启动
# ---------------------------------------------------------------------------
log "构建并启动全栈"
if [ "$NO_BUILD" -eq 1 ]; then
  note "跳过构建（--no-build）"
  compose up -d --remove-orphans || die "compose up 失败：docker compose logs --tail 200"
else
  note "首次构建较慢（postgres 编译扩展 + pnpm install + 三个前端产物），耐心等"
  compose up -d --build --remove-orphans || die "compose up --build 失败：docker compose logs --tail 200"
fi

# ---------------------------------------------------------------------------
# 5. 等健康
# ---------------------------------------------------------------------------
wait_healthy() {
  local service="$1" timeout="${2:-300}" waited=0 cid state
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
        unhealthy | exited | dead)
          printf ' \033[31m✘ (%s)\033[0m\n' "$state"
          return 1
          ;;
      esac
    fi
    sleep 3
    waited=$((waited + 3))
    printf '.'
  done
  printf ' \033[31m超时\033[0m\n'
  return 1
}

log "等待服务就绪"
wait_healthy postgres 300 || die "postgres 未就绪：docker compose logs --tail 100 postgres"
wait_healthy rustfs 180 || die "rustfs 未就绪：docker compose logs --tail 100 rustfs"
wait_healthy api 300 || die "api 未就绪：docker compose logs --tail 100 api"
wait_healthy web 240 || warn "web 未就绪：docker compose logs --tail 100 web"

# seed 随 up 自动跑过一次；这里幂等补跑，确保管理员账号一定写进去
log "补齐管理员账号（seed）"
if compose run --rm seed >/tmp/mosaic-seed.log 2>&1; then
  ok "seed 完成"
else
  warn "seed 未成功，看日志：/tmp/mosaic-seed.log"
fi

# ---------------------------------------------------------------------------
# 6. 展示结果
# ---------------------------------------------------------------------------
log "服务状态"
compose ps
printf '\n'
note "站点：     $(read_env NEXT_PUBLIC_SITE_URL)（容器内 3000）"
# ADMIN_BIND 是 compose ports 的宿主侧整段 "HOST:PORT"，不能再拼一次 127.0.0.1；
# 只给了端口号时才补回环主机名。
case "$(read_env ADMIN_BIND)" in
  "")    note "管理后台： http://127.0.0.1:5173（回环，需宿主反代，见 docs/deploy.md 第八节）" ;;
  *:*)   note "管理后台： http://$(read_env ADMIN_BIND)（回环，需宿主反代，见 docs/deploy.md 第八节）" ;;
  *)     note "管理后台： http://127.0.0.1:$(read_env ADMIN_BIND)（回环，需宿主反代，见 docs/deploy.md 第八节）" ;;
esac
note "管理员：   $(read_env ADMIN_USERNAME) / $(read_env ADMIN_PASSWORD)"
note "数据目录： $DATA_DIR"
note "冒烟：     bash scripts/verify-api.sh 或 pnpm verify:api"
