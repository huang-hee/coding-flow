#!/usr/bin/env bash
# SessionStart: stdout 的纯文本会作为上下文交给 Claude
# 文档说明 SessionStart 的 stdin 里有一个 source 字段，取值是 startup、resume、clear、compact、fork 之一。
input=$(cat) # 从 stdin 读入 Claude Code 传进来的整段 JSON。
# 取出source参数。// unknown 表示字段不存在时返回unknown，不会输出 null
source=$(jq -r '.source // "unknown"' <<<"$input")

echo "[learn/event_log.sh]"
# $1 是在 hooks.json 的 args 里传的 startup。
# ${X:-none} 的意思是变量没有值时显示 none。它和阶段 4 的 test.sh 写法一样，方便对照
echo "event:SessionStart,source: ${source}, arg1:${1:-none}"
echo "pwd:$(pwd)"
echo "script:$0"
echo "CLAUDE_PLUGIN_ROOT:${CLAUDE_PLUGIN_ROOT:-none}"
echo "CLAUDE_PROJECT_DIR:${CLAUDE_PROJECT_DIR:-none}"
echo "CLAUDE_PLUGIN_OPTION_NICKNAME:${CLAUDE_PLUGIN_OPTION_NICKNAME:-none}"
if [[ -n "${CLAUDE_PLUGIN_OPTION_PHONE:-}" ]]; then
  echo "CLAUDE_PLUGIN_OPTION_PHONE：已设置${#CLAUDE_PLUGIN_OPTION_PHONE}位"
else
  echo "CLAUDE_PLUGIN_OPTION_PHONE：none"
fi
exit 0
