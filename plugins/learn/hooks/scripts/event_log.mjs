// 对比bash sh文件的js写法
import { readFileSync } from 'node:fs'

// 获取输入 readFileSync(0)：0 是 stdin 的文件描述符，作用和 bash 的 $(cat) 一样。
const input = JSON.parse(readFileSync(0, 'utf-8') || '{}')
// 环境变量
const env = (key) => process.env[key] ?? 'unset'

console.log(
  [
    '[learn/event_log.mjs]',
    // process.argv[2] 对应 bash 的 $1，process.argv[1] 对应 $0
    `event:SessionStart,source:${input.source ?? 'unknown'},arg1:${process.argv[2] ?? 'none'}`,
    `pwd: ${process.cwd()}`,
    `script: ${process.argv[1]}`,
    `CLAUDE_PLUGIN_ROOT: ${env('CLAUDE_PLUGIN_ROOT')}`,
    `CLAUDE_PROJECT_DIR: ${env('CLAUDE_PROJECT_DIR')}`,
  ].join('\n'),
)

// 异常信息
// console.error('error')
// console.warn('warning')
// process.stderr.write('err msg')
// process.stdout.write('res msg')

// process.exitCode = 2 // 阻塞
// process.exitCode = 1 //不阻塞
