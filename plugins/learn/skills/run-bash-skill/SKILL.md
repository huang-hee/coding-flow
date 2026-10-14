---
name: run-bash-skill
description: 运行捆绑脚本 test.sh，把输出写进插件数据目录。
disable-model-invocation: true
allowed-tools: Bash(bash ${CLAUDE_SKILL_DIR}/scripts/test.sh)
---

# 执行捆绑脚本

脚本输出：

!`bash ${CLAUDE_SKILL_DIR}/scripts/test.sh`

把上面的脚本输出原样写入 `${CLAUDE_PLUGIN_DATA}/test-result.txt`，然后把输出返回给用户。
