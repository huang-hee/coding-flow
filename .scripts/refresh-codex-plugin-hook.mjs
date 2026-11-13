#!/usr/bin/env node
// 开发用 hook 只刷新已安装缓存，不注册项目角色或改变插件启用范围。
import { readFileSync } from 'node:fs'
import { isReadOnlyBash, refreshInstalledCodexPlugin } from './refresh-codex-plugin.mjs'

const { hook_event_name: event, tool_name: tool, tool_input: input } = JSON.parse(readFileSync(0, 'utf8'))
const roleDispatch =
  event === 'PreToolUse' &&
  /^(Agent|(?:collaboration[._]?)?spawn_agent)$/.test(tool) &&
  typeof input?.task_name === 'string' &&
  input.task_name.startsWith('cf_')
try {
  if (!(event === 'PostToolUse' && tool === 'Bash' && isReadOnlyBash(input?.command))) await refreshInstalledCodexPlugin()
} catch (error) {
  const reason = `Codex 插件缓存刷新失败：${error.message}`
  console.log(
    JSON.stringify({
      systemMessage: reason,
      ...(roleDispatch
        ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `${reason}；完成刷新后重试角色派发。` } }
        : {}),
    }),
  )
}
