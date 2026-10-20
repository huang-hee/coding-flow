#!/usr/bin/env bash
# PreToolUse(Bash)：拦截 git push
# {"tool_name":"Bash","tool_input":{"command":"git push --dry-run nowhere main"}}
input=$(cat) # 从 stdin 读入 Claude Code 传进来的整段 JSON。
# 取出要执行的命令。// empty 表示字段不存在时返回空串，不会输出 null
cmd=$(jq -r '.tool_input.command // empty' <<<"$input")
# bash 的通配匹配，相当于 JS 的 cmd.includes('git push')。
if [[ "$cmd" == *"git push"* ]]; then
  # 写到 >&2 的内容就是拦截原因，配合 exit 2 一起交给 Claude。
  echo "learn 插件禁止 Claude 执行 git push，请让用户自己推送。" >&2

  exit 2 # 阻塞执行
  # exit 1 # 不阻塞执行
fi
exit 0
