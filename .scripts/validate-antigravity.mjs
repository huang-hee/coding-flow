#!/usr/bin/env node
// 用 Antigravity 自带的校验器检查插件清单与共享组件，需要本机装了 agy。
// 仓库根的 AGENTS.md 是本仓库自己的开发规则，不应挪进 rules/ 注入业务项目，
// 因此仅显式放行这一条预期的 warning，其余任何 error 或 warning 都会导致校验失败。
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
const target = process.argv[2] ?? '.'

const result = spawnSync('agy', ['plugin', 'validate', '--json', target], {
  cwd: repo,
  encoding: 'utf8',
})

if (result.error) {
  console.error(`✘ 无法执行 agy plugin validate：${result.error.message}`)
  process.exit(1)
}

const raw = (result.stdout || '').trim()
if (!raw) {
  console.error(`✘ agy plugin validate 未返回 JSON 输出：${(result.stderr || '').trim()}`)
  process.exit(1)
}

let report
try {
  report = JSON.parse(raw)
} catch (error) {
  console.error(`✘ 解析 agy plugin validate 输出失败：${error.message}\n${raw}`)
  process.exit(1)
}

const isExpectedRepoAgentsWarning = (finding) =>
  finding.severity === 'warning' && finding.file === 'AGENTS.md' && /rules\/AGENTS\.md/.test(finding.message ?? '')

const findings = Array.isArray(report.findings) ? report.findings : []
const blocking = findings.filter((finding) => (finding.severity === 'error' || finding.severity === 'warning') && !isExpectedRepoAgentsWarning(finding))

if (blocking.length > 0) {
  for (const finding of blocking) {
    console.error(`✘ [${finding.severity}] ${finding.file}：${finding.message}`)
  }
  process.exitCode = 1
} else {
  const c = report.components ?? {}
  console.log(`✔ Antigravity 插件校验通过：${report.name ?? target}（${c.agents ?? 0} 个角色，${c.skills ?? 0} 个技能，${c.hooks ?? 0} 个 hook）`)
}
