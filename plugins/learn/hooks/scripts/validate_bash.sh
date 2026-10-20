#!/usr/bin/env bash

input=$(cat)
file_path=$(jq -r ".tool_input.file_path // empty" <<<"$input")
# 不是 .sh 就放行
[[ "$file_path" == *.sh ]] || exit 0
# bash -n 只解析不执行；报错在 stderr，用 2>&1 一起收进变量
if ! err=$(bash -n "$file_path" 2>&1); then # 失败（退出码非 0）才进分支
  echo "$file_path 有语法错误" >&2
  echo "$err" >&2
  exit 2
fi
exit 0
