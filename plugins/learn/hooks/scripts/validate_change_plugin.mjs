import { readFileSync } from 'node:fs'
// PreToolUse(Edit|Write)：拒绝修改 .claude-plugin/ 下的清单
const input = JSON.parse(readFileSync(0, 'utf-8') || '{}')
const file_path = input?.tool_input?.file_path ?? ''
if (file_path.includes('/.claude-plugin/')) {
  process.stdout.write(
    JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: '插件清单只能手改' } }),
  )
}
