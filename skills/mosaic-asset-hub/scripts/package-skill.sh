#!/usr/bin/env bash
# 把单个技能目录打包成符合 Mosaic 导入约定的 .zip。
# 用法：bash package-skill.sh <技能目录> [输出.zip]
# 规则：
#   - 目录顶层必须存在非空 SKILL.md；
#   - 排除 .mosaic.json（避免把本地云端 id 分发出去导致误更新）与所有隐藏文件/目录；
#   - 排除 node_modules、__MACOSX；保留 Unix 可执行权限位。
set -euo pipefail

if [ $# -lt 1 ] || [ $# -gt 2 ]; then
  echo "用法：bash package-skill.sh <技能目录> [输出.zip]" >&2
  exit 1
fi

SRC_DIR="${1%/}"
if [ ! -d "$SRC_DIR" ]; then
  echo "错误：不是有效的目录：$SRC_DIR" >&2
  exit 1
fi
if [ ! -f "$SRC_DIR/SKILL.md" ] || [ ! -s "$SRC_DIR/SKILL.md" ]; then
  echo "错误：目录顶层必须包含非空的 SKILL.md：$SRC_DIR/SKILL.md" >&2
  exit 1
fi

# 外层目录名作为 zip 内根目录名，输出 zip 默认放在目录同级
PARENT_DIR="$(cd "$SRC_DIR/.." && pwd)"
BASE_NAME="$(basename "$SRC_DIR")"
ABS_SRC="$(cd "$SRC_DIR" && pwd)"
OUT_ZIP="${2:-$PARENT_DIR/$BASE_NAME.zip}"

# 防止把上一次生成的 zip 打进包里
OUT_ABS_DIR="$(cd "$(dirname "$OUT_ZIP")" && pwd)"
OUT_FILE="$(basename "$OUT_ZIP")"
case "$OUT_ABS_DIR" in
  "$ABS_SRC")
    echo "错误：输出 zip 不要放在被打包的目录内部，请放到上级或其他目录" >&2
    exit 1
    ;;
esac

TMP_STAGE="$(mktemp -d)"
trap 'rm -rf "$TMP_STAGE"' EXIT

mkdir -p "$TMP_STAGE/$BASE_NAME"
# 用 find 精确收集非隐藏文件（排除所有路径段以 . 开头的文件/目录，含 .mosaic.json）与 node_modules
(cd "$ABS_SRC" && find . -name node_modules -prune -o -path '*/.*' -prune -o -type f -print | LC_ALL=C sort) > "$TMP_STAGE/filelist.txt"
tar -cf - -C "$ABS_SRC" -T "$TMP_STAGE/filelist.txt" | (cd "$TMP_STAGE/$BASE_NAME" && tar -xf -)

# 兜底校验：暂存区里只能有这一个 SKILL.md
SKILL_COUNT="$(find "$TMP_STAGE/$BASE_NAME" -name SKILL.md -type f | wc -l | tr -d ' ')"
if [ "$SKILL_COUNT" != "1" ]; then
  echo "错误：打包内容中必须恰好有一个 SKILL.md（当前 $SKILL_COUNT 个）" >&2
  exit 1
fi

OUT_FULL="$OUT_ABS_DIR/$OUT_FILE"
rm -f "$OUT_FULL"

if command -v zip >/dev/null 2>&1; then
  (cd "$TMP_STAGE" && zip -qr "$OUT_FULL" "$BASE_NAME")
else
  python3 - "$TMP_STAGE" "$BASE_NAME" "$OUT_FULL" <<'PY'
import os, stat, sys, zipfile
stage, root_name, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
root = os.path.join(stage, root_name)
with zipfile.ZipFile(out_path, 'w', zipfile.ZIP_DEFLATED) as zf:
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames.sort()
        for fn in sorted(filenames):
            full = os.path.join(dirpath, fn)
            rel = os.path.relpath(full, stage).replace(os.sep, '/')
            info = zipfile.ZipInfo.from_file(full, rel)
            mode = os.stat(full).st_mode
            info.external_attr = ((mode & 0xFFFF) << 16)
            info.create_system = 3
            with open(full, 'rb') as f:
                zf.writestr(info, f.read(), compress_type=zipfile.ZIP_DEFLATED)
PY
fi

echo "已生成技能压缩包：$OUT_FULL"
echo "上传命令：mosaic skill create --zip \"$OUT_FULL\""
