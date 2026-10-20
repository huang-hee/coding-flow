#!/usr/bin/env bash
# SubagentStart：当code-improver子代理启动时，输出固定数据
echo '{"hookSpecificOutput":{"hookEventName":"SubagentStart","additionalContext":"只读不改；按 错误/隐患/建议 分级；每条带文件和行号；回复第一行写 SUBAGENT-START-OK"}}'
