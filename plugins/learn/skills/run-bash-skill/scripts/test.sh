#!/usr/bin/env bash
# 测试 run-bash-skill 插件的技能执行情况
echo "pwd: $(pwd)"
echo "bash-path: $0"
echo "CLAUDE_PLUGIN_ROOT: ${CLAUDE_PLUGIN_ROOT:-unset}"
echo "CLAUDE_SKILL_DIR: ${CLAUDE_SKILL_DIR:-unset}"
