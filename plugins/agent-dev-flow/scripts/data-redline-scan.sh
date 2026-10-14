#!/usr/bin/env bash
# data-redline-scan.sh — 在内容进入 Git 对象或 artifact 前扫描真实文件
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=claude/scripts/data-redline-lib.sh
source "$SCRIPT_DIR/data-redline-lib.sh"

STDIN0=0
EXCLUDE_PREFIX=""
REJECT_BINARY=0

usage() {
  echo "用法:data-redline-scan.sh [--stdin0] [--exclude-prefix REL/] [--reject-binary] [FILE ...]" >&2
}

scan_file() {
  local file="$1" index
  [ -f "$file" ] || return 0
  [ ! -L "$file" ] || return 0
  case "$file" in
    "$EXCLUDE_PREFIX"*) [ -n "$EXCLUDE_PREFIX" ] && return 0 ;;
  esac
  if ! LC_ALL=C grep -Iq . "$file" 2>/dev/null; then
    if [ "$REJECT_BINARY" -eq 1 ] && [ -s "$file" ]; then
      printf '数据红线拦截:path=%s pattern=binary_content\n' "$file" >&2
      return 2
    fi
    return 0
  fi
  for ((index = 0; index < ${#DATA_REDLINE_PATTERNS[@]}; index += 1)); do
    if LC_ALL=C grep -Eiq -- "${DATA_REDLINE_PATTERNS[$index]}" "$file"; then
      printf '数据红线拦截:path=%s pattern=%s\n' "$file" "${DATA_REDLINE_PATTERN_IDS[$index]}" >&2
      return 2
    fi
  done
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --stdin0) STDIN0=1; shift ;;
    --exclude-prefix)
      [ "$#" -ge 2 ] || { usage; exit 64; }
      EXCLUDE_PREFIX="$2"; shift 2 ;;
    --reject-binary) REJECT_BINARY=1; shift ;;
    -h|--help) usage; exit 0 ;;
    --) shift; break ;;
    -*) usage; exit 64 ;;
    *) break ;;
  esac
done

RESULT=0
if [ "$STDIN0" -eq 1 ]; then
  while IFS= read -r -d '' FILE_PATH; do
    scan_file "$FILE_PATH" || RESULT=$?
  done
else
  [ "$#" -gt 0 ] || { usage; exit 64; }
  for FILE_PATH in "$@"; do
    scan_file "$FILE_PATH" || RESULT=$?
  done
fi

[ "$RESULT" -eq 0 ] || exit 2
printf 'result=clean\n'
