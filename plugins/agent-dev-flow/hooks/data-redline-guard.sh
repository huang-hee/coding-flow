#!/usr/bin/env bash
# data-redline-guard.sh — 数据红线 PreToolUse 兜底闸门(D11)
#
# 作用:在工具调用前扫描输入,命中疑似密钥/凭证模式时**阻断**并提示脱敏。
# 定位:启发式 tripwire,不是保证;真正的红线靠人的自觉(.claude/rules/global/data-redline.md)。
# 契约:从 stdin 读 Claude Code 传入的 PreToolUse JSON;命中则退出码 2 + stderr 说明(阻断)。
#       退出码 0 = 放行。JSON 字段与阻断语义已按官方文档核对,并经试点真实会话重放校准(拦截生效)。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=claude/scripts/data-redline-lib.sh
source "$SCRIPT_DIR/../scripts/data-redline-lib.sh"

input="$(cat)"

# 提取工具输入文本(优先 jq;无 jq 则退化为整包 JSON 文本扫描)
if command -v jq >/dev/null 2>&1; then
  payload="$(printf '%s' "$input" | jq -r '.tool_input // empty | tostring' 2>/dev/null || true)"
  [ -z "$payload" ] && payload="$input"
else
  payload="$input"
fi

if MATCH_ID="$(data_redline_match_text "$payload")"; then
  echo "🚫 数据红线拦截:检测到疑似密钥/凭证。请脱敏后再操作(见 data-redline.md)。命中模式:$MATCH_ID" >&2
  exit 2
fi

exit 0
