#!/usr/bin/env bash
# =============================================================================
# Mosaic 数据目录准备脚本（bind mount 前置）
#
# 用法：
#   bash scripts/prepare-data-dir.sh                         # 用 .env 的 DATA_DIR 或默认 ~/mosaic/data
#   bash scripts/prepare-data-dir.sh --env-file .env.develop # 用开发配置（~/mosaic/data-develop）
#   bash scripts/prepare-data-dir.sh --env-file .env.production
#   bash scripts/prepare-data-dir.sh /opt/mosaic/data        # 显式指定目录（优先级最高）
#   DATA_DIR=/srv/mosaic bash scripts/prepare-data-dir.sh
#
# 作用：
#   1. 建好 compose 需要 bind mount 的三个宿主机目录
#        $DATA_DIR/postgres          → 容器 /var/lib/postgresql/data
#        $DATA_DIR/rustfs/data       → 容器 /data
#        $DATA_DIR/rustfs/logs       → 容器 /logs
#   2. 修好属主 / 权限，避免容器里非 root 进程写不进去：
#        postgres 目录属主给 uid 999（官方镜像里的 postgres 用户），权限保持 0700
#        （initdb 拒绝 group/world 可访问的数据目录），
#        RustFS 两个目录给 0777（该镜像不同版本运行用户不一致，宽松一点省事）。
#   3. 目录已存在时只修权限，绝不动里面的数据。
#
# 兼容 bash 3.2（macOS 自带），不使用 mapfile / ${var^^} / 关联数组。
# =============================================================================

set -uo pipefail

SELF="${BASH_SOURCE[0]}"
SCRIPT_DIR=$(cd "$(dirname "$SELF")" && pwd)
ROOT_DIR=$(cd "$SCRIPT_DIR/.." && pwd)

if [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
  sed -n '2,23p' "$SELF"
  exit 0
fi

log() { printf '\033[1m== %s ==\033[0m\n' "$*"; }
note() { printf '   · %s\n' "$*"; }
warn() { printf '\033[33m[!] %s\033[0m\n' "$*" >&2; }
fail() {
  printf '\033[31m[X] %s\033[0m\n' "$*" >&2
  exit 1
}

# ---------------------------------------------------------------------------
# 参数：--env-file 指定读取哪个环境配置；位置参数直接指定 DATA_DIR
# ---------------------------------------------------------------------------
ENV_FILE="$ROOT_DIR/.env"
DATA_DIR_ARG=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --env-file)
      [ "$#" -ge 2 ] || fail "--env-file 需要文件路径"
      ENV_FILE="$2"
      shift 2
      ;;
    --env-file=*)
      ENV_FILE="${1#--env-file=}"
      shift
      ;;
    -*)
      fail "未知参数：$1（用 --help 看用法）"
      ;;
    *)
      [ -z "$DATA_DIR_ARG" ] || fail "只能指定一个数据目录：$1"
      DATA_DIR_ARG="$1"
      shift
      ;;
  esac
done

# 相对路径按仓库根目录解析，和 docker compose 的工作目录保持一致
case "$ENV_FILE" in
  /*) : ;;
  *) ENV_FILE="$ROOT_DIR/$ENV_FILE" ;;
esac

# ---------------------------------------------------------------------------
# 目录位置：命令行参数 > 环境变量 > env 文件的 DATA_DIR > ~/mosaic/data
# ---------------------------------------------------------------------------
read_env() {
  local key="$1" line value
  if [ -f "$ENV_FILE" ]; then
    line=$(grep -E "^[[:space:]]*${key}[[:space:]]*=" "$ENV_FILE" | tail -n 1)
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
  printf ''
}

DATA_DIR="${DATA_DIR_ARG:-${DATA_DIR:-$(read_env DATA_DIR)}}"
if [ -z "$DATA_DIR" ]; then
  DATA_DIR="${HOME:-/root}/mosaic/data"
fi
# 展开 ~ / ~/（shell 直接传字面量时不会展开，但 compose 会）
case "$DATA_DIR" in
  "~") DATA_DIR="${HOME:-/root}" ;;
  "~/"*) DATA_DIR="${HOME:-/root}/${DATA_DIR#\~/}" ;;
esac
# 去掉结尾斜杠，避免拼出 "data//postgres"
DATA_DIR="${DATA_DIR%/}"

PG_DIR="$DATA_DIR/postgres"
RS_DATA_DIR="$DATA_DIR/rustfs/data"
RS_LOG_DIR="$DATA_DIR/rustfs/logs"

PG_UID=999   # postgres 官方镜像里的 postgres 用户
PG_GID=999

# ---------------------------------------------------------------------------
# 提权执行：已经是 root 就直接跑，否则试 sudo -n（不弹密码，避免脚本卡住）
# ---------------------------------------------------------------------------
SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  if command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
    SUDO="sudo -n"
  else
    SUDO=""
  fi
fi

run_privileged() {
  if [ -n "$SUDO" ]; then
    $SUDO "$@"
  elif [ "$(id -u)" -eq 0 ]; then
    "$@"
  else
    return 1
  fi
}

# ---------------------------------------------------------------------------
# 建目录
# ---------------------------------------------------------------------------
log "准备数据目录：$DATA_DIR"

mkdir -p "$PG_DIR" "$RS_DATA_DIR" "$RS_LOG_DIR" || fail "创建目录失败：$DATA_DIR"
note "postgres    → $PG_DIR"
note "rustfs/data → $RS_DATA_DIR"
note "rustfs/logs → $RS_LOG_DIR"

# ---------------------------------------------------------------------------
# 权限：postgres 目录需要 uid 999 可写；RustFS 目录给 0777 兜底
# ---------------------------------------------------------------------------
if [ -f "$PG_DIR/PG_VERSION" ]; then
  note "检测到已有数据库数据（PG_VERSION 存在），只修权限，不动数据"
fi

if run_privileged chown -R "${PG_UID}:${PG_GID}" "$PG_DIR"; then
  note "postgres 目录属主设为 ${PG_UID}:${PG_GID}"
  chmod 0700 "$PG_DIR" 2>/dev/null || true
else
  # 没有提权能力时的退路：保持 0700 而不是 0777。
  #   · initdb 拒绝 group/world 可访问的数据目录（报 “data directory has group or world access”），
  #     所以绝不能开 0777；
  #   · 官方 entrypoint 以 root 启动时会自动把 PGDATA chown 给 postgres 用户，
  #     所以目录属主暂时是当前用户也没关系，容器启动后会修正。
  chmod 0700 "$PG_DIR" 2>/dev/null || true
  warn "无法 chown postgres 目录（需要 root），已退化为 chmod 0700 + 容器启动时自动 chown"
  note "若仍报 Permission denied，手动执行：sudo chown -R ${PG_UID}:${PG_GID} \"$PG_DIR\""
  note "若用 rootless docker，uid 999 无法映射，需改回命名卷或调整 subuid 范围"
fi

# RustFS 目录给 0777：该镜像不同版本 / 发行版的运行用户不一致，
# 开 0777 是最省事的兜底（里面只是图片对象，没有敏感数据）。
chmod 0777 "$RS_DATA_DIR" "$RS_LOG_DIR" 2>/dev/null || true
note "RustFS 目录权限设为 0777"

# ---------------------------------------------------------------------------
# SELinux（Fedora / RHEL / CentOS）：bind mount 需要额外标签
# ---------------------------------------------------------------------------
if [ -e /sys/fs/selinux/enforce ]; then
  warn "检测到 SELinux：bind mount 可能被拒绝访问"
  note "处理方式二选一："
  note "  1) 给目录打标签：sudo chcon -Rt svirt_sandbox_file_t \"$DATA_DIR\""
  note "  2) 或在 compose 的 volumes 里给 bind mount 追加 :z 后缀后重建容器"
fi

# ---------------------------------------------------------------------------
# 收尾提示
# ---------------------------------------------------------------------------
log "完成"
note "数据目录：$DATA_DIR"
note "启动（开发中间件）：pnpm infra:up:dev"
note "或（生产整栈）：docker compose --env-file .env.production up -d --build"
note "提示：docker compose down / down -v 都不会删掉这里的任何数据"
