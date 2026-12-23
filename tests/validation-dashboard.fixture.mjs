import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'

export const answer = '**成功**：是\n\n| 字段 | 值 |\n| --- | --- |\n| path | `a|b` |\n\n```js\nconst x = 1\n```\n\n<img src=x onerror="window.__injected=1">\n</script><script>window.__injected=1</script>'
const verdict = (pass) => ({ pass, reason: pass ? '通过依据' : '失败依据', expect: '期望', actual: '实际' })
const run = (scene, round, model, arm, business, delivery, extra = {}) => ({
  scene, round, model, arm, business: verdict(business), ...(arm === 'use' ? { delivery: verdict(delivery) } : {}),
  input: '输入', actual: `${scene}/${round}/${model}/${arm}`, answer, evidence: '证据', ...extra,
})
export function fixture() {
  const scenarios = ['S', 'S-R1-foo', 'metrics', 'S3'].map((id) => ({ id, title: `场景 ${id}`, setup: '环境', expect: '业务预期' }))
  const runs = [
    run('S', 1, 'foo-R2-bar', 'use', true, false, { tokens: 0, seconds: 0 }),
    run('S-R1-foo', 2, 'bar', 'use', false, true),
    run('S', 1, 'foo-R2-bar', 'plain', false),
    run('S-R1-foo', 1, 'bar', 'plain', true), // wrong round, must not pair
    run('metrics', 1, '中文 / #%💡', 'use', true, true),
    run('S3', 1, 'unique', 'use', true, false, { answer: '' }),
    run('S3', 1, 'other', 'plain', true), // wrong model, must not pair
  ]
  return { asset: 'fixture', scenarios, runs, returnFields: ['成功'], findings: '总结', comparison: '配对总结' }
}
export function strictFixture(host = 'codex') {
  const report = fixture()
  return { ...report, host, batch: 'fixture-batch', assetVersion: 'fixture-asset', runs: report.runs.map(r => ({ ...r, modelVerified: true })) }
}
// A component without an agreed final return omits delivery from every use run.
export function noDeliveryFixture(host = 'claude-code') {
  const report = strictFixture(host)
  return { ...report, runs: report.runs.map(({ delivery, ...r }) => r) }
}
export async function render(report, { strict = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'validation-board-'))
  const input = join(dir, 'report.json'), output = join(dir, 'index.html')
  await writeFile(input, JSON.stringify(report))
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../.scripts/validation-dashboard/render.mjs', import.meta.url)), ...(strict ? ['--strict'] : []), input, output], { encoding: 'utf8' })
  return { ...result, output, url: pathToFileURL(output).href, cleanup: () => rm(dir, { recursive: true, force: true }) }
}
