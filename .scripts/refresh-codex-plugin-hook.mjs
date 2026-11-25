#!/usr/bin/env node
// 开发用 hook 刷新已安装缓存，并在派发岗位任务前检查职责加载 hook。
import { readFileSync } from 'node:fs'
import { refreshTimeoutMs, remainingTime } from './plugin-refresh-lock.mjs'
import { readCodexProjectHooks } from './read-codex-project-hooks.mjs'
import { isReadOnlyBash, pluginId, refreshInstalledCodexPlugin } from './refresh-codex-plugin.mjs'

const { hook_event_name: event, tool_name: tool, tool_input: input, cwd = process.cwd() } = JSON.parse(readFileSync(0, 'utf8'))
const roleDispatch =
  event === 'PreToolUse' &&
  /^(Agent|(?:collaboration[._]?)?spawn_agent)$/.test(tool) &&
  typeof input?.task_name === 'string' &&
  input.task_name.startsWith('cf_')

async function checkDevelopmentHook() {
  if (event === 'PostToolUse' && tool === 'Bash' && isReadOnlyBash(input?.command)) return
  const deadline = performance.now() + refreshTimeoutMs
  try {
    await refreshInstalledCodexPlugin()
  } catch (error) {
    const reason = `Codex 插件缓存刷新失败：${error.message}`
    return roleDispatch ? `${reason}。完成刷新后重试岗位派发。` : reason
  }
  if (!roleDispatch) return

  // 缓存可能在上一次编辑时已更新，即使本次没有变化，仍须读取宿主的信任状态。
  let hooks
  try {
    hooks = await readCodexProjectHooks(cwd, remainingTime(deadline))
  } catch (error) {
    return `无法确认 coding-flow 的 SubagentStart 状态：${error.message}`
  }
  const roleHook = hooks.find((hook) => hook?.pluginId === pluginId && hook.eventName === 'subagentStart')
  if (!roleHook?.enabled) return '当前项目未启用 coding-flow 的 SubagentStart，请检查插件和 hook 的启用设置。'
  if (roleHook.trustStatus !== 'trusted' && roleHook.trustStatus !== 'managed') {
    return `coding-flow 的 SubagentStart 待审核（${roleHook.trustStatus}），请在 /hooks 或 Settings → Hooks 中审核。`
  }
}

const reason = await checkDevelopmentHook()
if (reason) {
  console.log(
    JSON.stringify({
      systemMessage: reason,
      ...(roleDispatch ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } } : {}),
    }),
  )
}
