#!/usr/bin/env bash
# data-redline-lib.sh — PreToolUse guard 与独立扫描器共用的凭证红线模式

DATA_REDLINE_PATTERN_IDS=(
  private_key
  prefixed_api_key
  aws_access_key
  github_token
  credential_quoted_literal
  credential_bare_literal
  credential_url
)

# 凭证关键词后的值分两种形态识别,避免把「变量引用」当成密码(正反例见 tests/data-redline.test.sh):
#   quoted:「关键词 = "值"」——代码里写死的密码基本都带引号;容忍前置反斜杠,
#           因为 guard 拿到的是 JSON,引号已被转义成 \"。
#   bare  :「关键词=值」且值内**至少两个数字」——覆盖 .env 式裸赋值(Str0ngP4ssw0rd);
#           要求两个数字才能把 mockToken1、user1.accessToken、API_KEY_V2 这类
#           带编号的标识符排除在外。裸值类不含 `=`,否则 `token === undefined` 会误命中。
DATA_REDLINE_PATTERNS=(
  '-----BEGIN [A-Z ]*PRIVATE KEY-----'
  '(sk|pk)-[A-Za-z0-9]{20,}'
  'AKIA[0-9A-Z]{16}'
  'gh[pousr]_[A-Za-z0-9]{20,}'
  '(password|passwd|secret|api[_-]?key|token)[[:space:]]*[:=][[:space:]]*\\?["'"'"'][A-Za-z0-9/+_=.-]{8,}'
  '(password|passwd|secret|api[_-]?key|token)[[:space:]]*[:=][[:space:]]*([A-Za-z0-9/+_.-]*[0-9]){2}[A-Za-z0-9/+_.-]*'
  '([A-Za-z][A-Za-z0-9+.-]*://)[^/@[:space:]]+:[^/@[:space:]]+@'
)

data_redline_match_text() {
  local payload="$1" index
  for ((index = 0; index < ${#DATA_REDLINE_PATTERNS[@]}; index += 1)); do
    if printf '%s' "$payload" | LC_ALL=C grep -Eiq -- "${DATA_REDLINE_PATTERNS[$index]}"; then
      printf '%s' "${DATA_REDLINE_PATTERN_IDS[$index]}"
      return 0
    fi
  done
  return 1
}
