import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const script = join(root, '.scripts/validate-antigravity.mjs')
const manifest = JSON.parse(readFileSync(join(root, '.antigravity-plugin/plugin.json'), 'utf8'))
const expectedSkills = readdirSync(join(root, 'skills'), { withFileTypes: true }).filter(
  (entry) => entry.isDirectory() && existsSync(join(root, 'skills', entry.name, 'SKILL.md')),
).length

const validReport = (overrides = {}) => ({
  dir: '.',
  manifest: '.antigravity-plugin/plugin.json',
  name: manifest.name,
  agentPluginsSpec: false,
  components: {
    agents: 0,
    hooks: 0,
    mcpServers: 0,
    rules: 0,
    sidecars: 0,
    skills: expectedSkills,
    themes: 0,
  },
  findings: [
    {
      severity: 'warning',
      file: 'AGENTS.md',
      message: 'never loaded: plugins load rules only from rules/. Move it to rules/AGENTS.md',
    },
  ],
  ...overrides,
})

const runWithFakeAgy = ({ stdout = '', stderr = '', exitCode = 0, args = [] }) => {
  const fakeBin = mkdtempSync(join(tmpdir(), 'fake-agy-'))
  try {
    const agyPath = join(fakeBin, 'agy')
    const out = JSON.stringify(stdout)
    const err = JSON.stringify(stderr)
    writeFileSync(
      agyPath,
      `#!/usr/bin/env node\nprocess.stdout.write(${out})\nprocess.stderr.write(${err})\nprocess.exit(${exitCode})\n`,
    )
    chmodSync(agyPath, 0o755)
    return spawnSync(process.execPath, [script, ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${fakeBin}:${process.env.PATH}` },
    })
  } finally {
    rmSync(fakeBin, { recursive: true, force: true })
  }
}

test('合法报告且仅含预期根 AGENTS.md warning 时校验通过', () => {
  const result = runWithFakeAgy({ stdout: JSON.stringify(validReport()), exitCode: 0 })
  assert.equal(result.status, 0)
  assert.match(result.stdout, new RegExp(`Antigravity 插件校验通过：${manifest.name}（0 个角色，${expectedSkills} 个技能，0 个 hook）`))
})

test('空对象报告与错误退出码不会误报通过', () => {
  for (const payload of ['{}', '{"error":"boom"}', '[]', 'null']) {
    const result = runWithFakeAgy({ stdout: payload, stderr: 'failed', exitCode: 1 })
    assert.equal(result.status, 1, `payload=${payload} 不应通过`)
    assert.doesNotMatch(result.stdout, /校验通过/)
  }
})

test('合法报告但 agy 退出码非 0 时必须失败', () => {
  const result = runWithFakeAgy({ stdout: JSON.stringify(validReport()), stderr: 'unexpected exit', exitCode: 2 })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /退出码异常（2）/)
  assert.match(result.stderr, /unexpected exit/)
})

test('报告缺少关键结构字段时必须失败', () => {
  const cases = [
    ['缺少 findings', { ...validReport(), findings: undefined }],
    ['findings 含无效条目', validReport({ findings: ['bad'] })],
    ['缺少 name', validReport({ name: '' })],
    ['缺少 manifest', validReport({ manifest: '' })],
    ['缺少 components', validReport({ components: undefined })],
    ['skills 计数非整数', validReport({ components: { agents: 0, hooks: 0, skills: '10' } })],
    ['agents 计数为负数', validReport({ components: { agents: -1, hooks: 0, skills: expectedSkills } })],
  ]
  for (const [label, report] of cases) {
    const result = runWithFakeAgy({ stdout: JSON.stringify(report), exitCode: 0 })
    assert.equal(result.status, 1, `${label} 不应通过`)
    assert.doesNotMatch(result.stdout, /校验通过/)
  }
})

test('清单路径、插件名或发现技能数不匹配时必须失败', () => {
  const wrongManifest = runWithFakeAgy({ stdout: JSON.stringify(validReport({ manifest: 'plugin.json' })), exitCode: 0 })
  assert.equal(wrongManifest.status, 1)
  assert.match(wrongManifest.stderr, /清单路径异常/)

  const wrongName = runWithFakeAgy({ stdout: JSON.stringify(validReport({ name: 'other-plugin' })), exitCode: 0 })
  assert.equal(wrongName.status, 1)
  assert.match(wrongName.stderr, /插件名异常/)

  const zeroSkills = runWithFakeAgy({
    stdout: JSON.stringify(validReport({ components: { agents: 0, hooks: 0, skills: 0 } })),
    exitCode: 0,
  })
  assert.equal(zeroSkills.status, 1)
  assert.match(zeroSkills.stderr, /技能数与目录不一致/)
})

test('存在其他 error 或 warning finding 时直接打印并失败', () => {
  const withWarning = runWithFakeAgy({
    stdout: JSON.stringify(
      validReport({
        findings: [{ severity: 'warning', file: '.antigravity-plugin/plugin.json', message: 'unknown field' }],
      }),
    ),
    exitCode: 0,
  })
  assert.equal(withWarning.status, 1)
  assert.match(withWarning.stderr, /unknown field/)

  const withError = runWithFakeAgy({
    stdout: JSON.stringify(
      validReport({
        findings: [{ severity: 'error', file: 'skills/start-flow/SKILL.md', message: 'invalid frontmatter' }],
      }),
    ),
    exitCode: 1,
  })
  assert.equal(withError.status, 1)
  assert.match(withError.stderr, /invalid frontmatter/)
})

test('空 stdout 或非法 JSON 时必须失败', () => {
  const empty = runWithFakeAgy({ stdout: '', stderr: 'boom', exitCode: 1 })
  assert.equal(empty.status, 1)
  assert.match(empty.stderr, /未返回 JSON 输出/)

  const invalidJson = runWithFakeAgy({ stdout: '{oops', exitCode: 0 })
  assert.equal(invalidJson.status, 1)
  assert.match(invalidJson.stderr, /解析 agy plugin validate 输出失败/)
})

test('非仓库目标下不会放行 AGENTS.md warning', () => {
  const tempPlugin = mkdtempSync(join(tmpdir(), 'agy-other-plugin-'))
  try {
    const result = runWithFakeAgy({
      args: [tempPlugin],
      stdout: JSON.stringify(
        validReport({
          dir: tempPlugin,
          components: { agents: 0, hooks: 0, skills: 0 },
        }),
      ),
      exitCode: 0,
    })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /AGENTS\.md/)
  } finally {
    rmSync(tempPlugin, { recursive: true, force: true })
  }
})
