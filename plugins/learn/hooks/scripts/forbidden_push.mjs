import { readFileSync } from 'node:fs'

// 解析失败 会出现 exit 1 不阻塞
const input = JSON.parse(readFileSync(0, 'utf-8') || '{}')

const cmd = input?.tool_input?.command ?? ''

if (cmd.includes('git push')) {
  process.stderr.write('learn 插件禁止 Claude 执行 git push，请让用户自己推送。')
  process.exitCode = 2
}
