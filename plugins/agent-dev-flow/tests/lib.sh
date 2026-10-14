#!/usr/bin/env bash
# lib.sh — tests/*.test.sh 共享脚手架(计数/断言/临时目录/汇总)
# 用法:测试文件顶部 `set -u` 后 source 本文件;结尾调用 finish。
# 本文件只定义函数与 TMP/trap,不开 set -e,不执行任何测试逻辑。

# shellcheck disable=SC2034 # ROOT 供 source 本文件的测试脚本使用
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

PASS=0; FAIL=0
ok()  { PASS=$((PASS + 1)); echo "  ✅ $1"; }
bad() { FAIL=$((FAIL + 1)); echo "  ❌ $1"; }
check_eq()     { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1(期望 [$3] 实得 [$2])"; fi; }
check_file()   { if [ -f "$2" ]; then ok "$1"; else bad "$1(缺普通文件 $2)"; fi; }
check_nofile() { if [ ! -e "$2" ]; then ok "$1"; else bad "$1(不应存在 $2)"; fi; }

file_mode() {
  if stat -f %Lp "$1" >/dev/null 2>&1; then stat -f %Lp "$1"; else stat -c %a "$1"; fi
}

# kv <key=value 多行文本> <key> → 取值
kv() {
  printf '%s\n' "$1" | awk -F= -v key="$2" '$1==key{sub(/^[^=]*=/,"");print;exit}'
}

finish() {
  echo
  echo "结果:$PASS 通过 / $FAIL 失败"
  [ "$FAIL" -eq 0 ]
}
