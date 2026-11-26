#!/usr/bin/env node
// 开发用 hook 在插件文件变化时刷新已安装的本地缓存。
import { readFileSync } from 'node:fs'
import { isReadOnlyBash, refreshInstalledCodexPlugin } from './refresh-codex-plugin.mjs'

const { hook_event_name: event, tool_name: tool, tool_input: input } = JSON.parse(readFileSync(0, 'utf8'))

if (!(event === 'PostToolUse' && tool === 'Bash' && isReadOnlyBash(input?.command))) {
  try {
    await refreshInstalledCodexPlugin()
  } catch (error) {
    console.log(JSON.stringify({ systemMessage: `Codex 插件缓存刷新失败：${error.message}` }))
  }
}
