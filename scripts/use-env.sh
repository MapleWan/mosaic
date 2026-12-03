#!/usr/bin/env bash
# =============================================================================
# 切换宿主机侧环境配置
#
# 用法：
#   bash scripts/use-env.sh develop     # .env.develop → .env（宿主机 pnpm dev / prisma 读取）
#   bash scripts/use-env.sh production  # .env.production → .env（宿主机 prisma db:deploy 读取）
#
# compose 不需要经过此脚本：直接传 --env-file .env.develop / .env.production 即可。
# 已有 .env 且内容不同时，先备份为 .env.bak，绝不静默覆盖。
# =============================================================================

set -uo pipefail

SELF="${BASH_SOURCE[0]}"
SCRIPT_DIR=$(cd "$(dirname "$SELF")" && pwd)
ROOT_DIR=$(cd "$SCRIPT_DIR/.." && pwd)

MODE="${1:-}"
case "$MODE" in
  develop | production) : ;;
  *)
    printf '用法：bash scripts/use-env.sh <develop|production>\n' >&2
    exit 2
    ;;
esac

SOURCE="$ROOT_DIR/.env.$MODE"
TARGET="$ROOT_DIR/.env"

if [ ! -f "$SOURCE" ]; then
  printf '找不到 %s，请先创建对应环境配置。\n' "$SOURCE" >&2
  exit 1
fi

if [ -f "$TARGET" ] && ! cmp -s "$SOURCE" "$TARGET"; then
  cp -p "$TARGET" "$TARGET.bak" || {
    printf '备份现有 .env 失败，未覆盖。\n' >&2
    exit 1
  }
  printf '   · 原 .env 已备份到 .env.bak\n'
fi

cp "$SOURCE" "$TARGET" || {
  printf '写入 .env 失败。\n' >&2
  exit 1
}
chmod 600 "$TARGET" 2>/dev/null || true

printf '   [OK] 已切换到 %s 环境：%s → .env\n' "$MODE" ".env.$MODE"
printf '   · 宿主机 pnpm dev / prisma 现在读取 .env；compose 仍用 --env-file 选择环境。\n'
