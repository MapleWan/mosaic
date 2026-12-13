#!/usr/bin/env bash
# =============================================================================
# Mosaic API 端到端验证脚本（交付验收 / CI 冒烟）
#
# 用法：
#   pnpm verify:api
#   BASE_URL=http://127.0.0.1:3001/api bash scripts/verify-api.sh
#   VERIFY_DB_CHECK=0 bash scripts/verify-api.sh    # 跳过 docker/psql 的库内计数核对
#
# 前置条件：
#   - API 在运行（容器 mosaic-api-1 / maple-api-1 或宿主机 pnpm dev:api），默认 http://localhost:3001/api
#   - 仓库根 .env 提供 ADMIN_USERNAME / ADMIN_PASSWORD（管理后台独立账号；脚本只读键值，绝不打印密码）
#   - 库里只有管理员账号 + 初始站点设置（内容表为空），否则「库已清干净」断言会失败；
#     测试站点用户由脚本以 admin 身份生成邀请链接后注册（verify-u-<ts>）
#
# 五条必须知道的设计约束（改动前请先读）：
#   1. Secure Cookie：容器里 NODE_ENV=production，Set-Cookie 带 Secure，curl 走 http 时
#      **既不保存也不回传** 该 Cookie。所以本脚本不用 --cookie-jar，而是从响应头解析
#      maple_admin_session / maple_csrf / maple_share_<digest>，再自己拼 Cookie 请求头
#      （见 build_cookie / extract_cookie / extract_share_cookie）。
#   2. CSRF：全局守卫要求 X-CSRF-Token 头 == maple_csrf Cookie；带 Origin 时 Origin 必须
#      等于 SITE_URL 或与请求 Host 同源。故每个非 GET 请求同时带 Cookie + 头 + Origin。
#      登录 / 登出 / 分享解锁都不豁免。
#   3. 限流：登录按 username 5 次/分钟、分享解锁按 token 10 次/分钟、其余按 IP
#      100 次/分钟（THROTTLE_GLOBAL_LIMIT）。所以错误密码断言用一次性假用户名
#      verify-nope-<ts>，不占用真实账号桶；命中非预期 429 时脚本读 Retry-After
#      自动重试（最多 2 次），保证「连续跑两次」依然全 PASS。
#   4. 自愈：自建数据全部带 verify-<ts> 前缀，退出时（含失败 / Ctrl-C）由 trap 清理；
#      开头另做一次 preflight，清掉上一次崩溃留下的 verify-* 残留。
#   5. 站点总开关：阶段 9c 会临时关掉 agents_enabled 验证「关掉即 404」，正常路径与
#      trap 都会按原值还原（AGENTS_FLAG_PENDING）。因此该阶段需要管理员会话可用。
#
# 智能体阶段（9c）刻意不调用真实模型：新注册站点用户没有 LLM 配置，
# POST /agents/chat 会在开流之前 503，正好用来锁住「失败不留 run / 不建会话」这条链。
#
# 兼容 bash 3.2（macOS 自带），不使用 mapfile / ${var^^} / 关联数组。
# =============================================================================

set -uo pipefail

# ---------------------------------------------------------------------------
# 路径与配置
# ---------------------------------------------------------------------------
SELF="${BASH_SOURCE[0]}"
SCRIPT_DIR=$(cd "$(dirname "$SELF")" && pwd)
ROOT_DIR=$(cd "$SCRIPT_DIR/.." && pwd)

if [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
  sed -n '2,40p' "$SELF"
  exit 0
fi

# 只读取需要的键，且从不打印值
read_env() {
  local key="$1" fallback="${2:-}" line value
  if [ -f "$ROOT_DIR/.env" ]; then
    line=$(grep -E "^[[:space:]]*${key}[[:space:]]*=" "$ROOT_DIR/.env" | tail -n 1)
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

BASE_URL=${BASE_URL:-$(read_env VERIFY_API_BASE_URL http://localhost:3001/api)}
BASE_URL=${BASE_URL%/}
# CSRF 的 Origin 判定：默认取 .env 的 NEXT_PUBLIC_SITE_URL（= 站点对外地址）
SITE_ORIGIN=${SITE_ORIGIN:-$(read_env NEXT_PUBLIC_SITE_URL http://localhost:3000)}
SITE_ORIGIN=${SITE_ORIGIN%/}
ADMIN_USERNAME=${ADMIN_USERNAME:-$(read_env ADMIN_USERNAME "")}
ADMIN_PASSWORD=${ADMIN_PASSWORD:-$(read_env ADMIN_PASSWORD "")}
PG_USER=${POSTGRES_USER:-$(read_env POSTGRES_USER maple)}
PG_DB=${POSTGRES_DB:-$(read_env POSTGRES_DB maple)}
VERIFY_DB_CHECK=${VERIFY_DB_CHECK:-1}

TS=$(date +%Y%m%d-%H%M%S)
PREFIX="verify-$TS"
KEYWORD="验证"
SHARE_PASSWORD="verify-share-$TS"
# 测试站点用户：由管理员邀请链接注册（用户名 3-32 位小写字母数字连字符）
VERIFY_USER="verify-u-$(printf '%s' "$TS" | tr -cd 'a-z0-9' | tail -c 12)"
VERIFY_USER_PASSWORD="verify-pw-$TS-8chars"

TMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/maple-verify.XXXXXX")
BODY_FILE="$TMP_DIR/body.json"
HEADER_FILE="$TMP_DIR/headers.txt"
PNG_FILE="$TMP_DIR/probe.png"
BIG_FILE="$TMP_DIR/big.json"

HAVE_PY=0
command -v python3 >/dev/null 2>&1 && HAVE_PY=1

# 无 python3 时的退路：1x1 PNG 常量（用 openssl 解码）
PNG_B64_FALLBACK="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="

# ---------------------------------------------------------------------------
# 断言记账
# ---------------------------------------------------------------------------
TOTAL=0
PASSED=0
FAILED=0
FAILURES=""
FINISHED=0
ABORTED=0
DATA_CLEANED=0

log() { printf '\n\033[1m== %s ==\033[0m\n' "$*"; }
note() { printf '   · %s\n' "$*"; }

pass() {
  TOTAL=$((TOTAL + 1))
  PASSED=$((PASSED + 1))
  printf '  \033[32mPASS\033[0m %s\n' "$1"
}

fail() {
  TOTAL=$((TOTAL + 1))
  FAILED=$((FAILED + 1))
  FAILURES="${FAILURES}  - $1
"
  printf '  \033[31mFAIL\033[0m %s\n' "$1"
}

check_eq() { # 名称 期望 实际
  if [ "$2" = "$3" ]; then pass "$1"; else fail "$1（期望 [$2] / 实际 [$3]）"; fi
}

check_ge() { # 名称 下限 实际
  if printf '%s' "${3:-}" | grep -qE '^[0-9]+$' && [ "$3" -ge "$2" ]; then
    pass "$1"
  else
    fail "$1（应 >= $2 / 实际 [${3:-}]）"
  fi
}

check_contains() { # 名称 文本 子串
  if printf '%s' "$2" | grep -qF -- "$3"; then pass "$1"; else fail "$1（未包含 [$3]）"; fi
}

check_excludes() { # 名称 文本 子串
  if printf '%s' "$2" | grep -qF -- "$3"; then
    fail "$1（意外包含 [$3]）"
  else
    pass "$1"
  fi
}

# ---------------------------------------------------------------------------
# HTTP：手工 Cookie + 非预期 429 自动重试
# ---------------------------------------------------------------------------
HTTP_STATUS=000
CSRF_TOKEN=""
SESSION_TOKEN=""
ADMIN_TOKEN=""
SHARE_COOKIE_NAME=""
SHARE_COOKIE_VALUE=""
COOKIE_MODE=auth # auth | admin | csrf | share | none
EXPECT_429=0     # 1 = 这次断言就是冲 429 去的，不自动重试
# 内容表基线（spaces,posts,tags,series,images,share_links 拼接串）与 users 基线：
# 共享开发库里往往有存量站长内容，脚本只应断言「本次 verify-* 净增为 0」，
# 即收尾内容表回到基线，而非硬性要求全库为 0。空串表示未采集到（docker/psql 不可用）。
BASELINE_CONTENT=""
BASELINE_USERS=""

build_cookie() {
  local parts=""
  case "${COOKIE_MODE}" in
    none)
      printf ''
      return 0
      ;;
    csrf)
      [ -n "$CSRF_TOKEN" ] && parts="maple_csrf=$CSRF_TOKEN"
      ;;
    admin)
      [ -n "$CSRF_TOKEN" ] && parts="maple_csrf=$CSRF_TOKEN"
      if [ -n "$ADMIN_TOKEN" ]; then
        parts="${parts:+${parts};}maple_admin_session=$ADMIN_TOKEN"
      fi
      ;;
    share)
      [ -n "$CSRF_TOKEN" ] && parts="maple_csrf=$CSRF_TOKEN"
      if [ -n "$SHARE_COOKIE_NAME" ]; then
        parts="${parts:+${parts};}${SHARE_COOKIE_NAME}=${SHARE_COOKIE_VALUE}"
      fi
      ;;
    *)
      [ -n "$CSRF_TOKEN" ] && parts="maple_csrf=$CSRF_TOKEN"
      if [ -n "$SESSION_TOKEN" ]; then
        parts="${parts:+${parts};}maple_session=$SESSION_TOKEN"
      fi
      if [ -n "$SHARE_COOKIE_NAME" ]; then
        parts="${parts:+${parts};}${SHARE_COOKIE_NAME}=${SHARE_COOKIE_VALUE}"
      fi
      ;;
  esac
  printf '%s' "$parts"
}

retry_after_seconds() {
  local value
  value=$(grep -i '^retry-after:' "$HEADER_FILE" 2>/dev/null | tail -n 1 | tr -d '\r' | awk '{print $2}')
  if printf '%s' "${value:-}" | grep -qE '^[0-9]+$' && [ "$value" -gt 0 ] && [ "$value" -le 70 ]; then
    printf '%s' "$((value + 1))"
  else
    printf '25'
  fi
}

# http METHOD PATH [curl 额外参数...]
http() {
  local method path attempt cookie wait_sec
  method=$(printf '%s' "$1" | tr '[:lower:]' '[:upper:]')
  path="$2"
  shift 2
  attempt=0

  while :; do
    attempt=$((attempt + 1))
    : > "$BODY_FILE"
    : > "$HEADER_FILE"

    local -a args
    args=(-sS --max-time 180 -o "$BODY_FILE" -D "$HEADER_FILE" -w '%{http_code}' -X "$method")
    args+=(-H "Origin: $SITE_ORIGIN")

    case "$method" in
      GET | HEAD | OPTIONS) : ;;
      *)
        if [ -n "$CSRF_TOKEN" ]; then
          args+=(-H "X-CSRF-Token: $CSRF_TOKEN")
        fi
        ;;
    esac

    cookie=$(build_cookie)
    if [ -n "$cookie" ]; then
      args+=(-H "Cookie: $cookie")
    fi

    if [ "$#" -gt 0 ]; then
      args+=("$@")
    fi

    HTTP_STATUS=$(curl "${args[@]}" "${BASE_URL}${path}" 2>"$TMP_DIR/curl.err")
    [ -z "${HTTP_STATUS:-}" ] && HTTP_STATUS=000

    if [ "$HTTP_STATUS" = "000" ]; then
      note "curl 失败：$(tr -d '\n' < "$TMP_DIR/curl.err" | head -c 200)"
      return 1
    fi

    if [ "$HTTP_STATUS" = "429" ] && [ "$EXPECT_429" != "1" ] && [ "$attempt" -le 2 ]; then
      wait_sec=$(retry_after_seconds)
      note "命中非预期 429（全局桶），等待 ${wait_sec}s 后重试 $path"
      sleep "$wait_sec"
      continue
    fi
    return 0
  done
}

json_get() { # 路径 items.0.title；缺失 / null → 空串
  if [ "$HAVE_PY" = 1 ]; then
    python3 - "$BODY_FILE" "$1" <<'PY'
import json, sys
try:
    cur = json.load(open(sys.argv[1], encoding="utf-8"))
except Exception:
    print("")
    raise SystemExit(0)
for key in [k for k in sys.argv[2].split(".") if k != ""]:
    try:
        cur = cur[int(key)] if isinstance(cur, list) else cur[key]
    except Exception:
        print("")
        raise SystemExit(0)
if isinstance(cur, bool):
    print("true" if cur else "false")
elif cur is None:
    print("")
elif isinstance(cur, (dict, list)):
    print(json.dumps(cur, ensure_ascii=False))
else:
    print(cur)
PY
  else
    sed -n "s/.*\"$1\"\([.]*\)[[:space:]]*:\{0,1\}[[:space:]]*\"\{0,1\}\([^\",}]*\)\"\{0,1\}.*/\2/p" "$BODY_FILE" | head -n 1
  fi
}

json_len() { # 数组长度
  if [ "$HAVE_PY" = 1 ]; then
    python3 - "$BODY_FILE" "$1" <<'PY'
import json, sys
try:
    cur = json.load(open(sys.argv[1], encoding="utf-8"))
except Exception:
    print(0)
    raise SystemExit(0)
for key in [k for k in sys.argv[2].split(".") if k != ""]:
    try:
        cur = cur[int(key)] if isinstance(cur, list) else cur[key]
    except Exception:
        print(0)
        raise SystemExit(0)
print(len(cur) if isinstance(cur, (list, dict)) else 0)
PY
  else
    grep -o '"id":' "$BODY_FILE" 2>/dev/null | wc -l | tr -d ' '
  fi
}

json_list() { # 数组元素（对象取字段），换行分隔
  if [ "$HAVE_PY" = 1 ]; then
    python3 - "$BODY_FILE" "$1" "${2:-}" <<'PY'
import json, sys
try:
    cur = json.load(open(sys.argv[1], encoding="utf-8"))
except Exception:
    raise SystemExit(0)
for key in [k for k in sys.argv[2].split(".") if k != ""]:
    try:
        cur = cur[int(key)] if isinstance(cur, list) else cur[key]
    except Exception:
        raise SystemExit(0)
if not isinstance(cur, list):
    raise SystemExit(0)
field = sys.argv[3]
for item in cur:
    if field:
        if isinstance(item, dict) and item.get(field) is not None:
            print(item[field])
    else:
        print(item)
PY
  else
    grep -o "\"${2:-id}\":\"[^\"]*\"" "$BODY_FILE" 2>/dev/null | sed 's/.*:"//; s/"$//'
  fi
}

jstr() { # 值 → JSON 字符串字面量（密码可能含引号 / 反斜杠）
  if [ "$HAVE_PY" = 1 ]; then
    printf '%s' "$1" | python3 -c 'import json,sys; sys.stdout.write(json.dumps(sys.stdin.read()))'
  else
    printf '"%s"' "$(printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')"
  fi
}

extract_cookie() { # 精确 Cookie 名 → 值
  local line
  line=$(grep -i "^set-cookie:[[:space:]]*$1=" "$HEADER_FILE" 2>/dev/null | tail -n 1 | tr -d '\r')
  [ -z "${line:-}" ] && return 1
  line=${line#*:}
  line=${line# }
  line=${line#"$1="}
  printf '%s' "${line%%;*}"
}

extract_share_cookie() { # 名字由 shareId 摘要派生，只能按前缀匹配
  local line
  line=$(grep -i '^set-cookie:[[:space:]]*maple_share_' "$HEADER_FILE" 2>/dev/null | tail -n 1 | tr -d '\r')
  [ -z "${line:-}" ] && return 1
  line=${line#*:}
  line=${line# }
  SHARE_COOKIE_NAME=${line%%=*}
  line=${line#*=}
  SHARE_COOKIE_VALUE=${line%%;*}
  [ -n "$SHARE_COOKIE_NAME" ] && [ -n "$SHARE_COOKIE_VALUE" ]
}

urlencode() {
  if [ "$HAVE_PY" = 1 ]; then
    printf '%s' "$1" | python3 -c 'import sys,urllib.parse; sys.stdout.write(urllib.parse.quote(sys.stdin.read()))'
  else
    printf '%s' "$1" | od -An -tx1 | tr -d ' \n' | sed 's/../%&/g'
  fi
}

# ---------------------------------------------------------------------------
# 测试素材
# ---------------------------------------------------------------------------
make_png() {
  if [ "$HAVE_PY" = 1 ]; then
    python3 - "$PNG_FILE" <<'PY'
import struct, sys, zlib
width = height = 8
raw = b"".join(b"\x00" + bytes([220, 40, 40, 255]) * width for _ in range(height))

def chunk(tag, data):
    body = tag + data
    return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

png = b"\x89PNG\r\n\x1a\n"
png += chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
png += chunk(b"IDAT", zlib.compress(raw, 9))
png += chunk(b"IEND", b"")
open(sys.argv[1], "wb").write(png)
PY
  else
    printf '%s' "$PNG_B64_FALLBACK" | openssl base64 -d -A > "$PNG_FILE"
  fi
}

# 13MB 请求体（> body-parser 的 12mb 上限），流式生成不吃内存
make_big_payload() {
  printf '{"title":"%s-big","contentMd":"' "$PREFIX" > "$BIG_FILE"
  head -c 13000000 /dev/zero | tr '\0' 'a' >> "$BIG_FILE"
  printf '"}' >> "$BIG_FILE"
}

# ---------------------------------------------------------------------------
# 资源登记与清理
# ---------------------------------------------------------------------------
CREATED_POST_IDS=""
CREATED_IMAGE_IDS=""
CREATED_SPACE_IDS=""
CREATED_SERIES_IDS=""
# 注册时自动创建的个人空间（slug 含 verify-），需一并清理
PERSONAL_SPACE_ID=""

remember() { # 类型 id
  case "$1" in
    post) CREATED_POST_IDS="${CREATED_POST_IDS:+$CREATED_POST_IDS }$2" ;;
    image) CREATED_IMAGE_IDS="${CREATED_IMAGE_IDS:+$CREATED_IMAGE_IDS }$2" ;;
    space) CREATED_SPACE_IDS="${CREATED_SPACE_IDS:+$CREATED_SPACE_IDS }$2" ;;
    series) CREATED_SERIES_IDS="${CREATED_SERIES_IDS:+$CREATED_SERIES_IDS }$2" ;;
  esac
}

best_effort_delete() { # 类型 id（不产生断言：正常路径与 trap 共用）
  local saved_mode=$COOKIE_MODE
  [ -z "${2:-}" ] && return 0
  COOKIE_MODE=auth
  case "$1" in
    post) http DELETE "/posts/$2" ;;
    image) http DELETE "/images/$2" ;;
    space) http DELETE "/spaces/$2" ;;
    series) http DELETE "/series/$2" ;;
  esac
  printf '   · 清理 %s %s -> HTTP %s\n' "$1" "$2" "$HTTP_STATUS"
  COOKIE_MODE=$saved_mode
}

cleanup_data() {
  [ "$DATA_CLEANED" = 1 ] && return 0
  DATA_CLEANED=1
  if [ -z "${CREATED_POST_IDS}${CREATED_IMAGE_IDS}${CREATED_SPACE_IDS}${CREATED_SERIES_IDS}" ]; then
    return 0
  fi
  printf '\n-- 清理自建数据 --\n'
  local id
  for id in $CREATED_POST_IDS; do best_effort_delete post "$id"; done
  for id in $CREATED_IMAGE_IDS; do best_effort_delete image "$id"; done
  for id in $CREATED_SERIES_IDS; do best_effort_delete series "$id"; done
  for id in $CREATED_SPACE_IDS; do best_effort_delete space "$id"; done
  CREATED_POST_IDS=""
  CREATED_IMAGE_IDS=""
  CREATED_SPACE_IDS=""
  CREATED_SERIES_IDS=""
}

print_summary() {
  printf '\n\033[1m== 汇总 ==\033[0m\n'
  printf '  断言 %s 项：PASS %s / FAIL %s\n' "$TOTAL" "$PASSED" "$FAILED"
  if [ "$FAILED" -gt 0 ]; then
    printf '\n失败明细：\n%s' "$FAILURES"
  fi
  printf '  本次数据前缀：%s\n' "$PREFIX"
}

on_exit() {
  local code=$?
  if [ "$FINISHED" != 1 ]; then
    printf '\n[!] 脚本未正常结束（exit=%s），执行兜底清理\n' "$code" >&2
    ABORTED=1
    restore_agents_flag
    cleanup_data
  fi
  print_summary
  rm -rf "$TMP_DIR"
  if [ "$ABORTED" = 1 ]; then
    printf '\033[31mVERIFY FAIL\033[0m（流程中途中断，不能算通过）\n'
    exit 1
  fi
  if [ "$TOTAL" -eq 0 ]; then
    printf '\033[31mVERIFY FAIL\033[0m（一条断言都没跑成：确认 API 是否在运行）\n'
    exit 1
  fi
  if [ "$FAILED" -gt 0 ]; then
    printf '\033[31mVERIFY FAIL\033[0m\n'
    exit 1
  fi
  printf '\033[32mVERIFY PASS\033[0m\n'
  exit 0
}

trap on_exit EXIT
trap 'exit 130' INT TERM

# ---------------------------------------------------------------------------
# 阶段 0 · 前置检查
# ---------------------------------------------------------------------------
phase_preflight_config() {
  log "阶段 0 · 前置检查"
  if [ -z "$ADMIN_USERNAME" ] || [ -z "$ADMIN_PASSWORD" ]; then
    fail "[G00] .env 里缺少 ADMIN_USERNAME / ADMIN_PASSWORD"
    FINISHED=1
    exit 1
  fi
  note "BASE_URL=$BASE_URL / Origin=$SITE_ORIGIN / 前缀=$PREFIX / python3=$HAVE_PY"

  COOKIE_MODE=none
  if ! http GET "/health"; then
    fail "[01] API 不可达：$BASE_URL/health"
    FINISHED=1
    exit 1
  fi
  check_eq "[01] GET /health -> 200" "200" "$HTTP_STATUS"
  check_eq "[02] health.status = ok" "ok" "$(json_get status)"

  make_png
  if [ -s "$PNG_FILE" ]; then
    pass "[03] 临时 PNG 素材已生成（$(wc -c < "$PNG_FILE" | tr -d ' ') 字节）"
  else
    fail "[03] 临时 PNG 素材生成失败"
    FINISHED=1
    exit 1
  fi
}

# ---------------------------------------------------------------------------
# 阶段 1 · 先取 CSRF（登录接口不豁免 CSRF）
# ---------------------------------------------------------------------------
phase_csrf() {
  log "阶段 1 · CSRF token"
  COOKIE_MODE=none
  http GET "/auth/csrf"
  check_eq "[04] GET /auth/csrf -> 200" "200" "$HTTP_STATUS"
  CSRF_TOKEN=$(json_get token)
  if [ -n "$CSRF_TOKEN" ]; then
    pass "[05] 拿到 CSRF token（后续以 Cookie+头双提交回传）"
    COOKIE_MODE=csrf
  else
    fail "[05] CSRF token 为空（响应体：$(head -c 120 "$BODY_FILE")）"
    FINISHED=1
    exit 1
  fi
}

# ---------------------------------------------------------------------------
# 阶段 2 · 登录限流：5 次 401 + 第 6 次 429
# ---------------------------------------------------------------------------
phase_login_throttle() {
  log "阶段 2 · 登录限流（假用户名 verify-nope-${TS}，不污染真实账号桶）"
  local fake_user="verify-nope-$TS" i
  COOKIE_MODE=auth
  for i in 1 2 3 4 5; do
    http POST "/auth/login" -H 'Content-Type: application/json' \
      --data-binary "$(printf '{"username":%s,"password":%s}' "$(jstr "$fake_user")" "$(jstr "wrong-password-$i")")"
    check_eq "[$(printf '%02d' $((5 + i)))] 错误密码第 $i 次 -> 401" "401" "$HTTP_STATUS"
  done

  EXPECT_429=1
  http POST "/auth/login" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"username":%s,"password":%s}' "$(jstr "$fake_user")" "$(jstr "wrong-password-6")")"
  EXPECT_429=0
  check_eq "[11] 第 6 次 -> 429" "429" "$HTTP_STATUS"
  check_eq "[12] code = RATE_LIMITED" "RATE_LIMITED" "$(json_get code)"
}

# ---------------------------------------------------------------------------
# 阶段 3 · 管理员登录 + 邀请注册测试站点用户
# ---------------------------------------------------------------------------
phase_login() {
  log "阶段 3 · 管理员登录（/admin/auth）"
  # /admin/auth/csrf 在豁免名单里，不带 Cookie 也能下发 maple_csrf
  COOKIE_MODE=none
  http GET "/admin/auth/csrf"
  check_eq "[G13] GET /admin/auth/csrf -> 200" "200" "$HTTP_STATUS"
  CSRF_TOKEN=$(json_get token)
  [ -z "$CSRF_TOKEN" ] && CSRF_TOKEN=$(extract_cookie maple_csrf)
  if [ -z "$CSRF_TOKEN" ]; then
    fail "[G13] admin csrf token 为空"
    FINISHED=1
    exit 1
  fi

  COOKIE_MODE=csrf
  http POST "/admin/auth/login" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"username":%s,"password":%s}' "$(jstr "$ADMIN_USERNAME")" "$(jstr "$ADMIN_PASSWORD")")"
  if [ "$HTTP_STATUS" = "429" ]; then
    fail "[G13] 管理员登录桶已满（5 次/分钟）：等 60s 后重跑"
    FINISHED=1
    exit 1
  fi
  check_eq "[13] POST /admin/auth/login -> 200" "200" "$HTTP_STATUS"
  check_eq "[14] 响应 authenticated = true" "true" "$(json_get authenticated)"

  ADMIN_TOKEN=$(extract_cookie maple_admin_session)
  if [ -n "$ADMIN_TOKEN" ]; then
    pass "[15] 从响应头解析 maple_admin_session（Secure Cookie 手工回传）"
  else
    fail "[15] 响应头里没有 maple_admin_session"
    FINISHED=1
    exit 1
  fi

  COOKIE_MODE=admin
  http GET "/admin/auth/me"
  check_eq "[16] GET /admin/auth/me -> 200" "200" "$HTTP_STATUS"
  check_eq "[17] me.authenticated = true" "true" "$(json_get authenticated)"
  check_eq "[18] me.admin.username = ${ADMIN_USERNAME}" "$ADMIN_USERNAME" "$(json_get admin.username)"
}

# ---------------------------------------------------------------------------
# 阶段 3b · 管理员生成邀请 → 测试站点用户注册并自动登录
# ---------------------------------------------------------------------------
phase_invite_and_register() {
  log "阶段 3b · 邀请注册站点用户（${VERIFY_USER}）"
  COOKIE_MODE=admin
  http POST "/admin/invitations" -H 'Content-Type: application/json' \
    --data-binary '{"expiresInDays":1}'
  check_eq "[G30] POST /admin/invitations -> 201" "201" "$HTTP_STATUS"
  local invite_token
  invite_token=$(json_get token)
  if [ -n "$invite_token" ]; then
    pass "[G31] 邀请响应包含明文 token（仅此一次）"
  else
    fail "[G31] 邀请响应里没有 token"
    FINISHED=1
    exit 1
  fi

  # 接受邀请是公开写接口：只要 CSRF Cookie，不要站点 / 管理员会话
  COOKIE_MODE=csrf
  http POST "/invite/$invite_token/accept" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"username":%s,"password":%s}' "$(jstr "$VERIFY_USER")" "$(jstr "$VERIFY_USER_PASSWORD")")"
  check_eq "[G32] POST /invite/:token/accept -> 200" "200" "$HTTP_STATUS"
  check_eq "[G33] 注册即登录（viewer.authenticated = true）" "true" "$(json_get viewer.authenticated)"

  SESSION_TOKEN=$(extract_cookie maple_session)
  if [ -n "$SESSION_TOKEN" ]; then
    pass "[G34] 解析站点会话 maple_session"
  else
    fail "[G34] 接受邀请响应头里没有 maple_session"
    FINISHED=1
    exit 1
  fi

  # 邀请已用过：再接受应 400（一次性）
  http POST "/invite/$invite_token/accept" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"username":%s,"password":%s}' "$(jstr "verify-2nd-$TS")" "$(jstr "$VERIFY_USER_PASSWORD")")"
  check_eq "[G35] 邀请重复使用 -> 409" "409" "$HTTP_STATUS"

  # 管理员与站点用户是两套完全独立的会话 / Cookie。
  # 真正的安全边界是「会话隔离」：只带 maple_admin_session 去访问站点 /auth/me，
  # 站点必须视为匿名（authenticated=false），证明管理员会话无法在主站通行。
  # （不用「admin 凭据登站点必须 401」做断言：存量站长迁移后可能与管理员同名同密码，
  #   那是两个独立账号恰好凭据相同，属数据巧合，不代表会话能跨界。）
  COOKIE_MODE=admin
  http GET "/auth/me"
  check_eq "[G36] 管理员会话在主站不通（站点 me.authenticated=false）" "false" "$(json_get authenticated)"

  COOKIE_MODE=auth
  http GET "/auth/me"
  check_eq "[G37] 站点 me.authenticated = true" "true" "$(json_get authenticated)"
  check_eq "[G38] 站点 me.canEdit = true" "true" "$(json_get canEdit)"

  # 记下自动创建的个人空间 id（稍后清理，否则 verify-* 空间会残留）
  http GET "/spaces?mine=true"
  PERSONAL_SPACE_ID=$(json_get items.0.id)
  if [ -n "$PERSONAL_SPACE_ID" ]; then
    pass "[G41] 个人空间已创建（id=${PERSONAL_SPACE_ID}）"
  else
    note "未取到个人空间 id（若后续 [94] 残留断言失败即此因）"
  fi
}

# ---------------------------------------------------------------------------
# 阶段 4 · preflight：清掉历史崩溃残留的 verify-* 空间
# ---------------------------------------------------------------------------
phase_preflight_stale() {
  log "阶段 4 · 清理历史 verify-* 残留"
  COOKIE_MODE=auth
  http GET "/spaces"
  check_eq "[19] GET /spaces（测试用户）-> 200" "200" "$HTTP_STATUS"

  if [ "$HAVE_PY" != 1 ]; then
    note "无 python3，跳过残留扫描"
    return 0
  fi

  local pairs slug space_id post_id stale=0
  pairs=$(python3 - "$BODY_FILE" <<'PY'
import json, sys
try:
    rows = json.load(open(sys.argv[1], encoding="utf-8"))
except Exception:
    raise SystemExit(0)
for row in rows if isinstance(rows, list) else []:
    slug = row.get("slug", "")
    if slug.startswith("verify-"):
        print(slug, row.get("id", ""))
PY
)
  while [ -n "${pairs:-}" ]; do
    slug=$(printf '%s' "$pairs" | head -n 1 | awk '{print $1}')
    space_id=$(printf '%s' "$pairs" | head -n 1 | awk '{print $2}')
    pairs=$(printf '%s\n' "$pairs" | tail -n +2)
    [ -z "${space_id:-}" ] && continue
    stale=$((stale + 1))
    [ "$stale" -gt 5 ] && continue
    http GET "/spaces/$slug/posts?pageSize=50"
    for post_id in $(json_list items id); do
      best_effort_delete post "$post_id"
    done
    best_effort_delete space "$space_id"
  done
  note "历史残留 verify-* 空间：$stale 个"
}

# ---------------------------------------------------------------------------
# 阶段 5 · 建数据
# ---------------------------------------------------------------------------
PUB_SLUG="$PREFIX-pub-space"
PRIV_SLUG="$PREFIX-priv-space"
PUB_POST_SLUG="$PREFIX-pub-post"
PRIV_POST_SLUG="$PREFIX-priv-post"
DRAFT_POST_SLUG="$PREFIX-draft-post"
PUB_SPACE_ID=""
PRIV_SPACE_ID=""
PUB_POST_ID=""
PRIV_POST_ID=""
DRAFT_POST_ID=""
PUB_IMAGE_ID=""
PRIV_IMAGE_ID=""

create_space() { # 名称 slug 可见性 → 打印 HTTP 状态；id/slug 写全局
  local name="$1" slug="$2" visibility="$3"
  COOKIE_MODE=auth
  http POST "/spaces" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"name":%s,"slug":%s,"description":%s,"visibility":%s}' \
      "$(jstr "$name")" "$(jstr "$slug")" \
      "$(jstr "verify-api.sh 自动创建，运行结束即删除")" "$(jstr "$visibility")")"
  printf '%s' "$HTTP_STATUS"
}

phase_create_content() {
  log "阶段 5 · 创建验证数据（空间 / 图片 / 三篇文章）"

  local status
  status=$(create_space "验证公开空间" "$PUB_SLUG" "public")
  check_eq "[20] 创建公开空间 -> 201" "201" "$status"
  PUB_SPACE_ID=$(json_get id)
  remember space "$PUB_SPACE_ID"

  status=$(create_space "验证私密空间" "$PRIV_SLUG" "private")
  check_eq "[21] 创建私密空间 -> 201" "201" "$status"
  PRIV_SPACE_ID=$(json_get id)
  remember space "$PRIV_SPACE_ID"

  if [ -z "$PUB_SPACE_ID" ] || [ -z "$PRIV_SPACE_ID" ]; then
    fail "[G22] 空间创建失败，跳过后续阶段"
    FINISHED=1
    exit 1
  fi
  note "公开空间 $PUB_SLUG / 私密空间 $PRIV_SLUG"

  # 私密空间里的图片：匿名必须 404（visibility 默认 private）
  COOKIE_MODE=auth
  http POST "/images" -F "files=@$PNG_FILE;type=image/png" -F "spaceId=$PRIV_SPACE_ID" -F "visibility=private"
  check_eq "[22] 上传私密图片 -> 201" "201" "$HTTP_STATUS"
  PRIV_IMAGE_ID=$(json_get "0.id")
  remember image "$PRIV_IMAGE_ID"
  check_contains "[23] 图片 url 走服务端代理" "$(json_get "0.url")" "/api/images/"

  # 公开空间里的图片：显式 public
  http POST "/images" -F "files=@$PNG_FILE;type=image/png" -F "spaceId=$PUB_SPACE_ID" -F "visibility=public"
  check_eq "[24] 上传公开图片 -> 201" "201" "$HTTP_STATUS"
  PUB_IMAGE_ID=$(json_get "0.id")
  remember image "$PUB_IMAGE_ID"
  check_ge "[25] 返回宽度 > 0" 1 "$(json_get "0.width")"
  check_ge "[26] 返回高度 > 0" 1 "$(json_get "0.height")"
  check_eq "[27] 批量接口返回 1 条" "1" "$(json_len "")"

  if [ -z "$PUB_IMAGE_ID" ] || [ -z "$PRIV_IMAGE_ID" ]; then
    fail "[G28] 图片上传失败，跳过后续阶段"
    FINISHED=1
    exit 1
  fi

  # 正文必须整体过 jstr：多行 Markdown 里的裸换行不是合法 JSON，直接拼会冒 400
  local priv_body pub_body
  priv_body=$(printf '这是私密正文，含中文关键词 %s。\n\n![私密图](/api/images/%s)\n' "$KEYWORD" "$PRIV_IMAGE_ID")
  pub_body=$(printf '正文里多次出现 %s：%s 的分词密度决定 ts_headline 能否给出高亮片段。\n\n第二段继续%s，并引用公开图片 /api/images/%s。\n' "$KEYWORD" "$KEYWORD" "$KEYWORD" "$PUB_IMAGE_ID")

  # 私密已发布文章（放在公开空间里，验证「文章级」可见性过滤；正文引用私密图片）
  COOKIE_MODE=auth
  http POST "/spaces/$PUB_SLUG/posts" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"title":%s,"slug":%s,"contentMd":%s,"visibility":"private","status":"published"}' \
      "$(jstr "验证探针私密文章 $TS")" "$(jstr "$PRIV_POST_SLUG")" "$(jstr "$priv_body")")"
  check_eq "[28] 创建私密已发布文章 -> 201" "201" "$HTTP_STATUS"
  PRIV_POST_ID=$(json_get id)
  remember post "$PRIV_POST_ID"
  check_eq "[29] 私密文章 status = published" "published" "$(json_get status)"

  # 公开已发布文章
  http POST "/spaces/$PUB_SLUG/posts" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"title":%s,"slug":%s,"summary":%s,"contentMd":%s,"visibility":"public","status":"published","tagNames":["verify-tag-%s"]}' \
      "$(jstr "验证探针公开文章 $TS")" "$(jstr "$PUB_POST_SLUG")" \
      "$(jstr "用于校验中文搜索高亮与匿名可见性过滤。")" "$(jstr "$pub_body")" "$TS")"
  check_eq "[30] 创建公开文章 -> 201" "201" "$HTTP_STATUS"
  PUB_POST_ID=$(json_get id)
  remember post "$PUB_POST_ID"
  check_eq "[31] 公开文章 visibility = public" "public" "$(json_get visibility)"

  # 草稿（draft + private）
  http POST "/spaces/$PUB_SLUG/posts" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"title":%s,"slug":%s,"contentMd":%s,"visibility":"private","status":"draft"}' \
      "$(jstr "验证探针草稿 $TS")" "$(jstr "$DRAFT_POST_SLUG")" \
      "$(jstr "草稿正文，同样包含${KEYWORD}，匿名绝不能看到。")")"
  check_eq "[32] 创建草稿 -> 201" "201" "$HTTP_STATUS"
  DRAFT_POST_ID=$(json_get id)
  remember post "$DRAFT_POST_ID"

  if [ -z "$PUB_POST_ID" ] || [ -z "$PRIV_POST_ID" ] || [ -z "$DRAFT_POST_ID" ]; then
    fail "[G33] 文章创建不完整，跳过后续阶段"
    FINISHED=1
    exit 1
  fi
}

# ---------------------------------------------------------------------------
# 阶段 6 · 匿名视角
# ---------------------------------------------------------------------------
phase_anonymous() {
  log "阶段 6 · 匿名可见性过滤"
  local all encoded

  COOKIE_MODE=none
  http GET "/spaces/$PUB_SLUG/posts/$PUB_POST_SLUG"
  check_eq "[34] 匿名读公开文章 -> 200" "200" "$HTTP_STATUS"

  http GET "/spaces/$PUB_SLUG/posts/$DRAFT_POST_SLUG"
  check_eq "[35] 匿名读草稿 -> 404" "404" "$HTTP_STATUS"
  check_eq "[36] 草稿 code = NOT_FOUND" "NOT_FOUND" "$(json_get code)"

  http GET "/spaces/$PUB_SLUG/posts/$PRIV_POST_SLUG"
  check_eq "[37] 匿名读公开空间内的私密文章 -> 404" "404" "$HTTP_STATUS"

  http GET "/spaces/$PRIV_SLUG"
  check_eq "[38] 匿名读私密空间详情 -> 404" "404" "$HTTP_STATUS"

  http GET "/spaces"
  check_eq "[39] 匿名 GET /spaces -> 200" "200" "$HTTP_STATUS"
  all=$(json_list "" slug)
  check_contains "[40] 空间列表含公开空间" "$all" "$PUB_SLUG"
  check_excludes "[41] 空间列表不含私密空间" "$all" "$PRIV_SLUG"

  http GET "/spaces/$PUB_SLUG/posts?pageSize=50"
  check_eq "[42] 匿名文章列表 -> 200" "200" "$HTTP_STATUS"
  all=$(json_list items slug)
  check_contains "[43] 列表含公开文章" "$all" "$PUB_POST_SLUG"
  check_excludes "[44] 列表不含草稿" "$all" "$DRAFT_POST_SLUG"
  check_excludes "[45] 列表不含私密文章" "$all" "$PRIV_POST_SLUG"
  check_eq "[46] 匿名可见总数 = 1" "1" "$(json_get total)"

  encoded=$(urlencode "$KEYWORD")
  http GET "/search?q=$encoded"
  check_eq "[47] 中文搜索 -> 200" "200" "$HTTP_STATUS"
  check_ge "[48] 命中数 >= 1" 1 "$(json_get total)"
  check_contains "[49] 命中标题属于本次数据" "$(json_list items title | head -n 3)" "$TS"
  check_contains "[50] highlight 含 <mark>" "$(json_list items highlight | head -n 1)" "<mark>"
  check_excludes "[51] 搜索结果不含草稿" "$(json_list items url)" "$DRAFT_POST_SLUG"
  check_excludes "[52] 搜索结果不含私密文章" "$(json_list items url)" "$PRIV_POST_SLUG"

  http GET "/sitemap"
  check_eq "[53] GET /sitemap -> 200" "200" "$HTTP_STATUS"
  all=$(json_list "" url)
  check_contains "[54] sitemap 含公开文章" "$all" "/$PUB_SLUG/posts/$PUB_POST_SLUG"
  check_excludes "[55] sitemap 不含草稿" "$all" "$DRAFT_POST_SLUG"
  check_excludes "[56] sitemap 不含私密文章" "$all" "$PRIV_POST_SLUG"
}

# ---------------------------------------------------------------------------
# 阶段 7 · 入参校验与体积上限
# ---------------------------------------------------------------------------
phase_validation() {
  log "阶段 7 · 分页上限与 413"
  COOKIE_MODE=auth
  http GET "/spaces/$PUB_SLUG/posts?page=1001"
  check_eq "[57] page=1001 -> 400" "400" "$HTTP_STATUS"
  check_eq "[58] code = VALIDATION_ERROR" "VALIDATION_ERROR" "$(json_get code)"

  make_big_payload
  note "构造 $(wc -c < "$BIG_FILE" | tr -d ' ') 字节请求体（超过 12MB 上限）"
  http POST "/spaces/$PUB_SLUG/posts" -H 'Content-Type: application/json' --data-binary "@$BIG_FILE"
  check_eq "[59] 超长 body -> 413" "413" "$HTTP_STATUS"
  check_eq "[60] code = PAYLOAD_TOO_LARGE" "PAYLOAD_TOO_LARGE" "$(json_get code)"
}

# ---------------------------------------------------------------------------
# 阶段 8 · 分享链接全生命周期
# ---------------------------------------------------------------------------
phase_share() {
  log "阶段 8 · 分享链接（创建 / 错密 / 解锁 / 图片重写 / 撤销）"
  local token=""

  COOKIE_MODE=auth
  http POST "/posts/$PRIV_POST_ID/share" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"password":%s,"expiresInDays":7}' "$(jstr "$SHARE_PASSWORD")")"
  check_eq "[61] 私密已发布文章生成分享 -> 201" "201" "$HTTP_STATUS"
  token=$(json_get token)
  if [ -z "$token" ]; then
    fail "[62] 分享 token 为空（跳过分享断言）"
    return 1
  fi
  pass "[62] 拿到分享 token"
  check_eq "[63] hasPassword = true" "true" "$(json_get hasPassword)"

  # 匿名元信息：不得泄露标题
  COOKIE_MODE=none
  http GET "/share/$token"
  check_eq "[64] 匿名 GET /share/:token -> 200" "200" "$HTTP_STATUS"
  check_eq "[65] requiresPassword = true" "true" "$(json_get requiresPassword)"
  check_eq "[66] unlocked = false" "false" "$(json_get unlocked)"
  check_eq "[67] 未解锁不返回 title" "" "$(json_get title)"

  # 错密码
  COOKIE_MODE=csrf
  http POST "/share/$token/unlock" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"password":%s}' "$(jstr "definitely-wrong")")"
  check_eq "[68] 错误分享密码 -> 401" "401" "$HTTP_STATUS"
  check_eq "[69] code = SHARE_LOCKED" "SHARE_LOCKED" "$(json_get code)"

  # 正确密码
  http POST "/share/$token/unlock" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"password":%s}' "$(jstr "$SHARE_PASSWORD")")"
  check_eq "[70] 正确分享密码 -> 200" "200" "$HTTP_STATUS"
  if extract_share_cookie; then
    pass "[71] 解析出解锁 Cookie（${SHARE_COOKIE_NAME}）"
  else
    fail "[71] 响应里没有 maple_share_* Cookie"
    return 1
  fi

  # 未解锁读正文（只带 CSRF）
  COOKIE_MODE=csrf
  http GET "/share/$token/post"
  check_eq "[72] 未解锁读正文 -> 401" "401" "$HTTP_STATUS"

  # 已解锁读正文 + 图片地址重写
  COOKIE_MODE=share
  http GET "/share/$token/post"
  check_eq "[73] 解锁后读正文 -> 200" "200" "$HTTP_STATUS"
  check_contains "[74] 图片 URL 重写为分享通道" "$(json_get contentMd)" "/api/share/$token/images/$PRIV_IMAGE_ID"
  check_excludes "[75] 不再残留 /api/images/ 直链" "$(json_get contentMd)" "/api/images/$PRIV_IMAGE_ID"

  # 分享通道取图：被引用的可取，未被引用的 404
  http GET "/share/$token/images/$PRIV_IMAGE_ID"
  check_eq "[76] 分享通道读图 -> 200" "200" "$HTTP_STATUS"
  http GET "/share/$token/images/$PUB_IMAGE_ID"
  check_eq "[77] 未被本文引用的图 -> 404" "404" "$HTTP_STATUS"

  # 公开文章也能建分享（支持私密空间内的公开文章）；无 body 即无密码
  COOKIE_MODE=auth
  http POST "/posts/$PUB_POST_ID/share" -H 'Content-Type: application/json' --data-binary '{}'
  check_eq "[78] 公开文章建分享 -> 201" "201" "$HTTP_STATUS"
  check_eq "[79] hasPassword = false" "false" "$(json_get hasPassword)"
  http DELETE "/posts/$PUB_POST_ID/share"
  check_eq "[79a] 清理公开文章分享 -> 204" "204" "$HTTP_STATUS"

  # 撤销
  http DELETE "/posts/$PRIV_POST_ID/share"
  check_eq "[80] 撤销分享 -> 204" "204" "$HTTP_STATUS"
  SHARE_COOKIE_NAME=""
  SHARE_COOKIE_VALUE=""
  COOKIE_MODE=none
  http GET "/share/$token"
  check_eq "[81] 撤销后 GET /share/:token -> 404" "404" "$HTTP_STATUS"
}

# ---------------------------------------------------------------------------
# 阶段 9 · 图片链路
# ---------------------------------------------------------------------------
phase_images() {
  log "阶段 9 · 图片可读性"
  local cache_control
  COOKIE_MODE=none
  http GET "/images/$PUB_IMAGE_ID"
  check_eq "[82] 匿名读公开图片 -> 200" "200" "$HTTP_STATUS"
  cache_control=$(grep -i '^cache-control:' "$HEADER_FILE" | tail -n 1 | tr -d '\r' | sed 's/^[^:]*:[[:space:]]*//')
  check_eq "[83] 公开图 Cache-Control 可长缓存" "public, max-age=31536000, immutable" "$cache_control"

  http GET "/images/$PRIV_IMAGE_ID"
  check_eq "[84] 匿名读私密空间图片 -> 404" "404" "$HTTP_STATUS"

  COOKIE_MODE=auth
  http GET "/images/$PRIV_IMAGE_ID"
  check_eq "[85] 作者读私密图片 -> 200" "200" "$HTTP_STATUS"

  http DELETE "/images/$PUB_IMAGE_ID"
  check_eq "[86] 删除公开图片 -> 204" "204" "$HTTP_STATUS"
  COOKIE_MODE=none
  http GET "/images/$PUB_IMAGE_ID"
  check_eq "[87] 删除后读图 -> 404" "404" "$HTTP_STATUS"
}

# ---------------------------------------------------------------------------
# 阶段 9b · 系列 CRUD（/settings/series 页面依赖的三个写接口）
# 编号用 S 前缀，避免与既有 [01]-[101] 冲突
# ---------------------------------------------------------------------------
SERIES_ID=""
SERIES_SLUG=""

phase_series() {
  log "阶段 9b · 系列 CRUD + 批量归集"
  if [ -z "$PUB_SPACE_ID" ] || [ -z "$PUB_POST_ID" ] || [ -z "$PRIV_POST_ID" ]; then
    fail "[G-S0] 缺少空间 / 文章，跳过系列断言"
    return 0
  fi

  COOKIE_MODE=auth
  http POST "/series" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"spaceId":%s,"name":%s,"description":%s}' \
      "$(jstr "$PUB_SPACE_ID")" "$(jstr "验证系列 $TS")" "$(jstr "端到端验证用")")"
  check_eq "[S01] POST /series -> 201" "201" "$HTTP_STATUS"
  SERIES_ID=$(json_get id)
  SERIES_SLUG=$(json_get slug)
  remember series "$SERIES_ID"
  check_contains "[S02] 中文名称转写为拼音 slug" "$SERIES_SLUG" "yan-zheng-xi-lie"
  check_eq "[S03] 新建系列 postCount = 0" "0" "$(json_get postCount)"

  http POST "/series" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"spaceId":%s,"name":%s,"slug":%s}' \
      "$(jstr "$PUB_SPACE_ID")" "$(jstr "冲突系列")" "$(jstr "$SERIES_SLUG")")"
  check_eq "[S04] 同空间 slug 冲突 -> 409" "409" "$HTTP_STATUS"
  check_eq "[S05] code = CONFLICT" "CONFLICT" "$(json_get code)"

  http PATCH "/series/$SERIES_ID" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"name":%s}' "$(jstr "验证系列改名 $TS")")"
  check_eq "[S06] PATCH /series/:id -> 200" "200" "$HTTP_STATUS"
  check_eq "[S07] 未提交 slug 保持不变" "$SERIES_SLUG" "$(json_get slug)"

  http PATCH "/posts/$PUB_POST_ID" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"seriesId":%s,"seriesOrder":1}' "$(jstr "$SERIES_ID")")"
  check_eq "[S08] 文章挂到系列 -> 200" "200" "$HTTP_STATUS"
  check_eq "[S09] 详情里的 series.order = 1" "1" "$(json_get series.order)"

  http GET "/spaces/$PUB_SLUG/series"
  check_eq "[S10] 空间系列列表 -> 200" "200" "$HTTP_STATUS"
  check_eq "[S11] 列表里的 postCount = 1" "1" "$(json_get 0.postCount)"

  http GET "/spaces/$PUB_SLUG/series/$SERIES_SLUG"
  check_eq "[S12] 系列详情文章数 = 1" "1" "$(json_len posts)"

  # --- 批量加入 / 移出系列（PATCH /posts/series/assign） ---
  local bulk_a_slug="$PREFIX-bulk-a"
  local bulk_b_slug="$PREFIX-bulk-b"
  local bulk_c_slug="$PREFIX-bulk-c"
  local bulk_a_id=""
  local bulk_b_id=""
  local bulk_c_id=""

  http POST "/spaces/$PUB_SLUG/posts" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"title":%s,"slug":%s,"contentMd":%s,"visibility":"public","status":"published"}' \
      "$(jstr "批量验证文章 A $TS")" "$(jstr "$bulk_a_slug")" "$(jstr "批量加入系列用。")")"
  check_eq "[S13] 创建批量文章 A -> 201" "201" "$HTTP_STATUS"
  bulk_a_id=$(json_get id)
  remember post "$bulk_a_id"

  http POST "/spaces/$PUB_SLUG/posts" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"title":%s,"slug":%s,"contentMd":%s,"visibility":"public","status":"published"}' \
      "$(jstr "批量验证文章 B $TS")" "$(jstr "$bulk_b_slug")" "$(jstr "批量加入系列用。")")"
  check_eq "[S14] 创建批量文章 B -> 201" "201" "$HTTP_STATUS"
  bulk_b_id=$(json_get id)
  remember post "$bulk_b_id"

  # 放在私密空间的文章：用于跳空间校验
  http POST "/spaces/$PRIV_SLUG/posts" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"title":%s,"slug":%s,"contentMd":%s,"visibility":"private","status":"published"}' \
      "$(jstr "批量验证文章 C $TS")" "$(jstr "$bulk_c_slug")" "$(jstr "属于另一个空间。")")"
  check_eq "[S15] 创建跳空间文章 C -> 201" "201" "$HTTP_STATUS"
  bulk_c_id=$(json_get id)
  remember post "$bulk_c_id"

  # noSeries=true：挑选弹层默认只看尚未归集系列的文章
  http GET "/spaces/$PUB_SLUG/posts?noSeries=true&pageSize=50"
  check_eq "[S16] noSeries=true 列表 -> 200" "200" "$HTTP_STATUS"
  check_contains "[S17] 未归系列列表含 A" "$(json_list items slug | tr '\n' ' ')" "$bulk_a_slug"
  check_excludes "[S18] 已归系列的 PUB 文章被过滤" "$(json_list items slug | tr '\n' ' ')" "$PUB_POST_SLUG"

  http PATCH "/posts/series/assign" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"ids":[],"seriesId":%s}' "$(jstr "$SERIES_ID")")"
  check_eq "[S19] 空 ids -> 400" "400" "$HTTP_STATUS"

  # 跳空间：文章 A 属公开空间、C 属私密空间，与系列不同空间时整批失败
  http PATCH "/posts/series/assign" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"ids":[%s,%s],"seriesId":%s}' \
      "$(jstr "$bulk_a_id")" "$(jstr "$bulk_c_id")" "$(jstr "$SERIES_ID")")"
  check_eq "[S20] 跳空间批量 -> 400" "400" "$HTTP_STATUS"
  http GET "/spaces/$PUB_SLUG/posts/$bulk_a_slug"
  check_eq "[S21] 整批失败后 A 仍未归系列" "" "$(json_get series)"

  # 正常批量：按 ids 顺序从 startOrder 递增编号
  http PATCH "/posts/series/assign" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"ids":[%s,%s],"seriesId":%s,"startOrder":5}' \
      "$(jstr "$bulk_a_id")" "$(jstr "$bulk_b_id")" "$(jstr "$SERIES_ID")")"
  check_eq "[S22] 批量加入 -> 200" "200" "$HTTP_STATUS"
  check_eq "[S23] updated = 2" "2" "$(json_get updated)"

  http GET "/spaces/$PUB_SLUG/posts/$bulk_a_slug"
  check_eq "[S24] A 的 series.order = 5" "5" "$(json_get series.order)"
  http GET "/spaces/$PUB_SLUG/posts/$bulk_b_slug"
  check_eq "[S25] B 的 series.order = 6" "6" "$(json_get series.order)"

  http GET "/spaces/$PUB_SLUG/series"
  check_eq "[S26] 系列 postCount = 3" "3" "$(json_get 0.postCount)"

  # 批量移出：seriesId = null 同时清空序号
  http PATCH "/posts/series/assign" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"ids":[%s],"seriesId":null}' "$(jstr "$bulk_b_id")")"
  check_eq "[S27] 批量移出 -> 200" "200" "$HTTP_STATUS"
  http GET "/spaces/$PUB_SLUG/posts/$bulk_b_slug"
  check_eq "[S28] 移出后 series 为空" "" "$(json_get series)"

  http DELETE "/posts/$bulk_a_id"
  check_eq "[S29] 清理批量文章 A -> 204" "204" "$HTTP_STATUS"
  http DELETE "/posts/$bulk_b_id"
  check_eq "[S30] 清理批量文章 B -> 204" "204" "$HTTP_STATUS"
  http DELETE "/posts/$bulk_c_id"
  check_eq "[S31] 清理批量文章 C -> 204" "204" "$HTTP_STATUS"

  # 删除系列：文章必须保留，只是不再属于任何系列（外键 SetNull）
  http DELETE "/series/$SERIES_ID"
  check_eq "[S32] DELETE /series/:id -> 204" "204" "$HTTP_STATUS"
  http GET "/spaces/$PUB_SLUG/posts/$PUB_POST_SLUG"
  check_eq "[S33] 删除系列后文章仍可访问 -> 200" "200" "$HTTP_STATUS"
  check_eq "[S34] 文章的 series 被置空" "" "$(json_get series)"
  CREATED_SERIES_IDS=""
}

# ---------------------------------------------------------------------------
# 阶段 9c · 智能体骨架（不依赖真实模型）
# 编号用 A 前缀，避免与既有 [01]-[101] 冲突
# ---------------------------------------------------------------------------
AGENTS_FLAG_ORIGINAL=""
AGENTS_FLAG_PENDING=0

# 只要被改过开关就尝试还原（正常路径、失败路径、Ctrl-C 都要回到管理员原本的偏好）
restore_agents_flag() {
  [ "$AGENTS_FLAG_PENDING" = 1 ] || return 0
  AGENTS_FLAG_PENDING=0
  case "$AGENTS_FLAG_ORIGINAL" in
    true | false) : ;;
    *) return 0 ;;
  esac
  [ -z "$ADMIN_TOKEN" ] && return 0
  local saved_mode=$COOKIE_MODE
  COOKIE_MODE=admin
  http PATCH "/admin/settings" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"agentsEnabled":%s}' "$AGENTS_FLAG_ORIGINAL")"
  printf '   · 还原站点智能体开关 %s -> HTTP %s\n' "$AGENTS_FLAG_ORIGINAL" "$HTTP_STATUS"
  COOKIE_MODE=$saved_mode
}

phase_agents() {
  log "阶段 9c · 智能体骨架（鉴权 / 目录 / 越权 / 开关）"

  # --- 站点总开关：先记下原值，保证后续断言跑在「开」的状态 ---
  COOKIE_MODE=admin
  http GET "/admin/settings"
  check_eq "[A01] GET /admin/settings -> 200" "200" "$HTTP_STATUS"
  AGENTS_FLAG_ORIGINAL=$(json_get agentsEnabled)
  case "$AGENTS_FLAG_ORIGINAL" in
    true | false) pass "[A02] 站点开关当前为 ${AGENTS_FLAG_ORIGINAL}（收尾会还原）" ;;
    *)
      fail "[A02] 读不到 agentsEnabled（响应体：$(head -c 120 "$BODY_FILE")）"
      return 0
      ;;
  esac
  if [ "$AGENTS_FLAG_ORIGINAL" != "true" ]; then
    http PATCH "/admin/settings" -H 'Content-Type: application/json' --data-binary '{"agentsEnabled":true}'
    check_eq "[A03] 管理员打开智能体开关 -> 200" "200" "$HTTP_STATUS"
  fi

  # --- 鉴权：智能体没有任何匿名路径 ---
  COOKIE_MODE=none
  http GET "/agents/catalog"
  check_eq "[A04] 匿名 GET /agents/catalog -> 401" "401" "$HTTP_STATUS"

  # --- 能力清单：主智能体 + 只读工具 + 生效预算 ---
  COOKIE_MODE=auth
  http GET "/agents/catalog"
  check_eq "[A05] 登录后 GET /agents/catalog -> 200" "200" "$HTTP_STATUS"
  check_eq "[A06] catalog.enabled = true" "true" "$(json_get enabled)"
  check_contains "[A07] 目录含主智能体 assistant" "$(json_list items key | tr '\n' ' ')" "assistant"
  check_contains "[A08] 目录含只读工具 journal.getToday" "$(json_list tools key | tr '\n' ' ')" "journal.getToday"
  check_ge "[A09] 返回生效的 maxSteps（服务端口径，不只前端默认值）" 1 "$(json_get limits.maxSteps)"
  # 没配模型时必须给出不可用原因，前端据此把发送按钮说清楚
  check_eq "[A10] 新用户 assistant.available = false" "false" "$(json_get items.0.available)"

  # --- 历史 / 用量 / 提案：新用户一律空 ---
  http GET "/agents/conversations"
  check_eq "[A11] GET /agents/conversations -> 200" "200" "$HTTP_STATUS"
  check_eq "[A12] 新用户的会话数 = 0" "0" "$(json_get total)"

  http GET "/agents/usage"
  check_eq "[A13] GET /agents/usage -> 200" "200" "$HTTP_STATUS"
  check_eq "[A14] 今日 runs = 0" "0" "$(json_get runs)"

  http GET "/agents/proposals"
  check_eq "[A15] GET /agents/proposals -> 200" "200" "$HTTP_STATUS"
  check_eq "[A16] 一期没有写工具，待确认提案 = 0" "0" "$(json_len "")"

  # --- 越权与不存在同形：不给探测他人资源的旁路 ---
  local fake_conv
  fake_conv="c$(printf '%s' "$PREFIX$TS" | tr -cd 'a-z0-9' | head -c 24)"
  http GET "/agents/conversations/not-a-cuid"
  check_eq "[A17] 形态非法的会话 id -> 404（不查库）" "404" "$HTTP_STATUS"
  http GET "/agents/conversations/$fake_conv"
  check_eq "[A18] 不存在的会话 -> 404" "404" "$HTTP_STATUS"
  check_eq "[A19] code = NOT_FOUND" "NOT_FOUND" "$(json_get code)"

  http POST "/agents/proposals/$fake_conv/approve" -H 'Content-Type: application/json' --data-binary '{}'
  check_eq "[A20] 批准一条不存在的提案 -> 404" "404" "$HTTP_STATUS"
  http POST "/agents/runs/$fake_conv/cancel" -H 'Content-Type: application/json' --data-binary '{}'
  check_eq "[A21] 取消一条不存在的 run -> 404" "404" "$HTTP_STATUS"

  # --- 入参校验（ZodValidationPipe）---
  http POST "/agents/chat" -H 'Content-Type: application/json' --data-binary '{"message":"   "}'
  check_eq "[A22] 空白 message -> 400" "400" "$HTTP_STATUS"
  check_eq "[A23] code = VALIDATION_ERROR" "VALIDATION_ERROR" "$(json_get code)"

  # --- 没有模型配置：必须在开流之前就失败，且不留下任何审计痕迹 ---
  http POST "/agents/chat" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"message":%s}' "$(jstr "验证探针：你好")")"
  check_eq "[A24] 没有模型配置 -> 503（而不是 200 空流）" "503" "$HTTP_STATUS"
  check_eq "[A25] code = AGENT_MODEL_UNAVAILABLE" "AGENT_MODEL_UNAVAILABLE" "$(json_get code)"
  check_excludes "[A26] 错误体里不透传内部堆栈" "$(head -c 2000 "$BODY_FILE")" "at AgentRunner"
  http GET "/agents/conversations"
  check_eq "[A27] 失败早于建会话：会话仍为 0" "0" "$(json_get total)"
  http GET "/agents/usage"
  check_eq "[A28] 失败的 chat 不落 run 记录" "0" "$(json_get runs)"

  # --- 关掉总开关：整条路径 404，守卫排在限流与模型解析之前 ---
  AGENTS_FLAG_PENDING=1
  COOKIE_MODE=admin
  http PATCH "/admin/settings" -H 'Content-Type: application/json' --data-binary '{"agentsEnabled":false}'
  check_eq "[A29] 管理员关闭智能体开关 -> 200" "200" "$HTTP_STATUS"
  COOKIE_MODE=auth
  http GET "/agents/catalog"
  check_eq "[A30] 开关关闭后 catalog -> 404" "404" "$HTTP_STATUS"
  http POST "/agents/chat" -H 'Content-Type: application/json' \
    --data-binary "$(printf '{"message":%s}' "$(jstr "验证探针：关闭后不该进模型")")"
  check_eq "[A31] 开关关闭后 chat -> 404（不是 503）" "404" "$HTTP_STATUS"
  restore_agents_flag
  COOKIE_MODE=auth
  http GET "/agents/catalog"
  check_eq "[A32] 还原开关后 catalog -> 200" "200" "$HTTP_STATUS"
}

# ---------------------------------------------------------------------------
# 阶段 10 · 清理 + 核对 + 登出
# ---------------------------------------------------------------------------
phase_cleanup_and_verify() {
  log "阶段 10 · 清理自建数据并核对"
  COOKIE_MODE=auth
  http DELETE "/posts/$DRAFT_POST_ID"
  check_eq "[88] 删除草稿 -> 204" "204" "$HTTP_STATUS"
  http DELETE "/posts/$PUB_POST_ID"
  check_eq "[89] 删除公开文章 -> 204" "204" "$HTTP_STATUS"
  http DELETE "/posts/$PRIV_POST_ID"
  check_eq "[90] 删除私密文章（分享级联）-> 204" "204" "$HTTP_STATUS"
  http DELETE "/images/$PRIV_IMAGE_ID"
  check_eq "[91] 删除私密图片 -> 204" "204" "$HTTP_STATUS"
  http DELETE "/spaces/$PUB_SPACE_ID"
  check_eq "[92] 删除公开空间 -> 204" "204" "$HTTP_STATUS"
  http DELETE "/spaces/$PRIV_SPACE_ID"
  check_eq "[93] 删除私密空间 -> 204" "204" "$HTTP_STATUS"
  # 删除注册时自动创建的个人空间（空），避免 verify-* slug 残留在空间表
  if [ -n "$PERSONAL_SPACE_ID" ]; then
    http DELETE "/spaces/$PERSONAL_SPACE_ID"
    check_eq "[93b] 删除个人空间 -> 204" "204" "$HTTP_STATUS"
  fi
  CREATED_POST_IDS=""
  CREATED_IMAGE_IDS=""
  CREATED_SPACE_IDS=""
  DATA_CLEANED=1

  # 测试用户视角必须看不到任何 verify-* 痕迹
  http GET "/spaces"
  check_excludes "[94] 空间表已无 verify-* 残留" "$(json_list "" slug | tr '\n' ' ')" "verify-"

  http GET "/sitemap"
  check_excludes "[95] sitemap 已无本次内容" "$(json_list "" url | tr '\n' ' ')" "$PREFIX"

  local encoded
  encoded=$(urlencode "$KEYWORD")
  http GET "/search?q=$encoded"
  check_eq "[96] 搜索已无本次命中" "0" "$(json_get total)"

  # 登出（放在数据清理之后，否则 trap 里没会话可删）；邀请链接已耗尽，测试用户保留
  COOKIE_MODE=auth
  http POST "/auth/logout" -H 'Content-Type: application/json' --data-binary '{}'
  check_eq "[97] POST /auth/logout -> 200" "200" "$HTTP_STATUS"
  SESSION_TOKEN=""
  COOKIE_MODE=none
  http GET "/auth/me"
  check_eq "[98] 登出后 me.authenticated = false" "false" "$(json_get authenticated)"

  # 管理员登出 + 登出后 admin 接口回到未登录
  COOKIE_MODE=csrf
  http POST "/admin/auth/logout" -H 'Content-Type: application/json' --data-binary '{}'
  check_eq "[G39] POST /admin/auth/logout -> 200" "200" "$HTTP_STATUS"
  ADMIN_TOKEN=""
  COOKIE_MODE=none
  http GET "/admin/auth/me"
  check_eq "[G40] 登出后 admin me.authenticated = false" "false" "$(json_get authenticated)"
}

# ---------------------------------------------------------------------------
# 阶段 11 · 库内最终计数（docker 可用时）
# ---------------------------------------------------------------------------
# 解析 postgres 容器（compose 优先，退回名字含 postgres 的运行中容器）
db_container_id() {
  local cid
  cid=$(docker compose -f "$ROOT_DIR/docker-compose.yml" ps -q postgres 2>/dev/null | head -n 1)
  if [ -z "$cid" ]; then
    cid=$(docker ps --format '{{.Names}}' 2>/dev/null | grep -m 1 'postgres' || true)
  fi
  printf '%s' "$cid"
}

# 返回：users,site_settings,spaces,posts,tags,series,images,share_links 的逗号串
db_counts_raw() {
  local cid
  cid=$(db_container_id)
  [ -z "$cid" ] && return 1
  docker exec "$cid" psql -U "$PG_USER" -d "$PG_DB" -t -A -F ',' -c \
    "SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM site_settings), (SELECT count(*) FROM spaces), (SELECT count(*) FROM posts), (SELECT count(*) FROM tags), (SELECT count(*) FROM series), (SELECT count(*) FROM images), (SELECT count(*) FROM share_links);" 2>/dev/null
}

# 在任何 verify-* 数据创建前，先拍内容表基线
capture_baseline() {
  [ "$VERIFY_DB_CHECK" = "1" ] || return 0
  command -v docker >/dev/null 2>&1 || return 0
  local counts
  counts=$(db_counts_raw) || return 0
  [ -n "${counts:-}" ] || return 0
  BASELINE_USERS=$(printf '%s' "$counts" | cut -d',' -f1)
  BASELINE_CONTENT=$(printf '%s' "$counts" | cut -d',' -f3- | tr -d ',')
  note "基线已采集：users=${BASELINE_USERS} 内容表(spaces/posts/tags/series/images/share_links)=${BASELINE_CONTENT}"
}

phase_db_check() {
  log "阶段 11 · 数据库最终计数"
  if [ "$VERIFY_DB_CHECK" != "1" ]; then
    note "VERIFY_DB_CHECK=${VERIFY_DB_CHECK}，跳过库内核对"
    return 0
  fi
  if ! command -v docker >/dev/null 2>&1; then
    note "docker 不可用，跳过库内核对"
    return 0
  fi

  local counts users settings content
  counts=$(db_counts_raw)
  if [ -z "${counts:-}" ]; then
    note "psql 查询失败（库名 / 账号不匹配？），跳过库内核对"
    return 0
  fi
  note "users,site_settings,spaces,posts,tags,series,images,share_links = $counts"

  users=$(printf '%s' "$counts" | cut -d',' -f1)
  settings=$(printf '%s' "$counts" | cut -d',' -f2)
  content=$(printf '%s' "$counts" | cut -d',' -f3- | tr -d ',')
  # 脚本每跑一次会留下一个邀请注册的真实站点用户（内容表回到基线）
  check_ge "[99] users >= 1（含本次注册的测试用户）" "1" "$users"
  check_eq "[100] site_settings = 1" "1" "$settings"
  # [101]：本次 verify-* 数据净增应为 0。基线为全 0（干净库）时等价于旧断言；
  #        共享开发库有存量内容时，则只要求收尾回到基线，不误伤存量数据。
  if [ -n "$BASELINE_CONTENT" ]; then
    check_eq "[101] 内容表回到基线（本次 verify-* 净增 0）" "$BASELINE_CONTENT" "$content"
  else
    check_eq "[101] 内容表全 0（spaces/posts/tags/series/images/share_links）" "000000" "$content"
  fi
}

# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------
main() {
  phase_preflight_config
  capture_baseline
  phase_csrf
  phase_login_throttle
  phase_login
  phase_invite_and_register
  phase_preflight_stale
  phase_create_content
  phase_anonymous
  phase_validation
  phase_share
  phase_images
  phase_series
  phase_agents
  phase_cleanup_and_verify
  phase_db_check
  FINISHED=1
}

main "$@"
