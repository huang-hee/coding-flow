#!/usr/bin/env node
// 用 Antigravity 自带的校验器检查插件清单与共享组件，需要本机装了 agy。
// 仓库根的 AGENTS.md 是本仓库自己的开发规则，不应挪进 rules/ 注入业务项目，
// 因此仅显式放行这一条预期的 warning，其余任何 error 或 warning 都会导致校验失败。
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const target = process.argv[2] ?? '.'
const isUrl = /^https?:\/\//i.test(target)
const resolvedTarget = isUrl ? null : resolve(repo, target)
const isRepoTarget = resolvedTarget === repo

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const fail = (message) => {
  console.error(`✘ ${message}`)
  process.exit(1)
}

const countSkills = (dir) => {
  const skillsDir = join(dir, 'skills')
  if (!existsSync(skillsDir) || !statSync(skillsDir).isDirectory()) return 0
  return readdirSync(skillsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && existsSync(join(skillsDir, entry.name, 'SKILL.md'))).length
}

const result = spawnSync('agy', ['plugin', 'validate', '--json', target], {
  cwd: repo,
  encoding: 'utf8',
})

if (result.error) {
  fail(`无法执行 agy plugin validate：${result.error.message}`)
}

const raw = (result.stdout || '').trim()
const stderr = (result.stderr || '').trim()
if (!raw) {
  fail(`agy plugin validate 未返回 JSON 输出（退出码 ${result.status ?? result.signal ?? '未知'}）：${stderr}`)
}

let report
try {
  report = JSON.parse(raw)
} catch (error) {
  fail(`解析 agy plugin validate 输出失败：${error.message}\n${raw}`)
}

if (!isObject(report)) {
  fail(`agy plugin validate 报告结构无效：期望 JSON 对象，实际收到 ${Array.isArray(report) ? '数组' : typeof report}`)
}

const isExpectedRepoAgentsWarning = (finding) =>
  isRepoTarget && finding.severity === 'warning' && finding.file === 'AGENTS.md' && /rules\/AGENTS\.md/.test(finding.message ?? '')

// 先输出明确的结构化 finding，避免真实校验失败时只看到笼统的退出码
if (Array.isArray(report.findings)) {
  const invalidFinding = report.findings.find((finding) => !isObject(finding) || typeof finding.severity !== 'string')
  if (invalidFinding !== undefined) {
    fail(`agy plugin validate 报告包含无效 finding：${JSON.stringify(invalidFinding)}`)
  }
  const blocking = report.findings.filter((finding) => (finding.severity === 'error' || finding.severity === 'warning') && !isExpectedRepoAgentsWarning(finding))
  if (blocking.length > 0) {
    for (const finding of blocking) {
      console.error(`✘ [${finding.severity}] ${finding.file}：${finding.message}`)
    }
    process.exit(1)
  }
}

if (result.signal) {
  fail(`agy plugin validate 被信号终止：${result.signal}${stderr ? `\n${stderr}` : ''}`)
}

if (result.status !== 0) {
  fail(`agy plugin validate 退出码异常（${result.status}）${stderr ? `：${stderr}` : ''}`)
}

if (!Array.isArray(report.findings)) {
  fail('agy plugin validate 报告缺少有效的 findings 数组')
}

if (typeof report.name !== 'string' || !report.name.trim()) {
  fail(`agy plugin validate 报告缺少有效的 name 字段：${JSON.stringify(report.name)}`)
}

if (typeof report.manifest !== 'string' || !report.manifest.trim()) {
  fail(`agy plugin validate 报告缺少有效的 manifest 字段：${JSON.stringify(report.manifest)}`)
}

if (!isObject(report.components)) {
  fail('agy plugin validate 报告缺少有效的 components 对象')
}

const c = report.components
for (const key of ['agents', 'skills', 'hooks']) {
  if (!Number.isInteger(c[key]) || c[key] < 0) {
    fail(`agy plugin validate 报告缺少有效的 components.${key} 计数：${JSON.stringify(c[key])}`)
  }
}

if (isRepoTarget) {
  const expectedManifest = '.antigravity-plugin/plugin.json'
  if (report.manifest !== expectedManifest) {
    fail(`agy plugin validate 加载的清单路径异常：期望 ${expectedManifest}，实际 ${report.manifest}`)
  }
  const manifest = JSON.parse(readFileSync(join(repo, expectedManifest), 'utf8'))
  if (report.name !== manifest.name) {
    fail(`agy plugin validate 报告的插件名异常：期望 ${manifest.name}，实际 ${report.name}`)
  }
}

if (resolvedTarget && existsSync(resolvedTarget) && statSync(resolvedTarget).isDirectory()) {
  const expectedSkills = countSkills(resolvedTarget)
  if (isRepoTarget && expectedSkills === 0) {
    fail('本仓库 skills/ 下未找到任何包含 SKILL.md 的技能目录')
  }
  if (c.skills !== expectedSkills) {
    fail(`agy plugin validate 发现的技能数与目录不一致：期望 ${expectedSkills}，实际 ${c.skills}`)
  }
}

console.log(`✔ Antigravity 插件校验通过：${report.name}（${c.agents} 个角色，${c.skills} 个技能，${c.hooks} 个 hook）`)
