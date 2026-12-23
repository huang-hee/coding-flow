import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { fixture, noDeliveryFixture, render, strictFixture } from './validation-dashboard.fixture.mjs'
import { validateReport } from '../.scripts/validation-dashboard/validate.mjs'

const context = { window: {} }
runInNewContext(await readFile(new URL('../.scripts/validation-dashboard/links.js', import.meta.url), 'utf8'), context)
const { runKey, roundKey, sceneKey, resolveLink } = context.window.validationLinks
const { scenarios, runs } = fixture()
const resolve = (hash, reserved) => resolveLink(hash, scenarios, runs, reserved)
const oldRound = (r) => `${r.scene}-R${r.round}-${encodeURIComponent(r.model)}`
const oldRun = (r) => `${oldRound(r)}-${r.arm}`

test('tuple keys separate historical collisions and preserve exact run/round identity', () => {
  assert.equal(oldRun(runs[0]), oldRun(runs[1]))
  assert.equal(oldRound(runs[0]), oldRound(runs[1]))
  assert.notEqual(runKey(runs[0]), runKey(runs[1]))
  assert.notEqual(roundKey(runs[0]), roundKey(runs[1]))
  assert.equal(roundKey(runs[0]), roundKey(runs[2]))
  assert.equal(new Set(runs.map(runKey)).size, runs.length)
  for (const r of runs) {
    assert.equal(resolve(runKey(r)).run, r)
    const t = resolve(roundKey(r))
    assert.equal(t.kind, 'round')
    assert.equal(roundKey(t.run), roundKey(r))
  }
})
test('legacy links: unique aliases migrate; ambiguous aliases never choose a record', () => {
  assert.equal(resolve(oldRun(runs[0])), null)
  assert.equal(resolve(oldRound(runs[0])), null)
  assert.equal(resolve(oldRun(runs[2])).run, runs[2])
  assert.equal(resolve(oldRun(runs[4])).run, runs[4])
  assert.equal(resolve(oldRound(runs[5])).kind, 'round')
  assert.equal(resolve('S3').scene, 'S3')
  assert.equal(resolve('metrics', new Set(['metrics'])), null)
  assert.equal(resolve(sceneKey('metrics'), new Set(['metrics'])).scene, 'metrics')
  for (const h of ['', 'v2:run:%', 'missing']) assert.equal(resolve(h), null)
  // A scene ID can also look exactly like a legacy round or run.
  const alias = oldRun(runs[5])
  assert.equal(resolveLink(alias, [...scenarios, { id: alias }], runs), null)
})
test('renderer accepts distinct colliding tuples and safely embeds report', async (t) => {
  const result = await render(fixture()); t.after(result.cleanup)
  assert.equal(result.status, 0, result.stderr)
  const html = await readFile(result.output, 'utf8')
  const json = html.match(/<script type="application\/json" id="report">(.*?)<\/script>/s)[1]
  assert.deepEqual(JSON.parse(json), fixture())
  assert.ok(!json.includes('<'))
  assert.match(html, /window\.validationLinks/)
})
test('renderer writes the report title and an escaped page description into the head', async (t) => {
  const head = async (report) => {
    const result = await render(report); t.after(result.cleanup)
    assert.equal(result.status, 0, result.stderr)
    const html = await readFile(result.output, 'utf8')
    const match = html.match(/<title>([^<]*)<\/title>\s*<meta name="claude:search" content="([^"<>]*)" \/>/)
    assert.ok(match)
    return { title: match[1], search: match[2] }
  }
  const { title: _, ...untitled } = fixture()
  const fallback = await head(untitled)
  assert.equal(fallback.title, '组件验证看板')
  assert.ok(fallback.search.includes(`${scenarios.length} 个场景、${runs.length} 次运行`))

  const report = { ...fixture(), title: 'A & <b>"B"</b> 看板', asset: 'x"><script>', host: 'h'.repeat(1000), scope: '/Users/someone/private' }
  const { title, search } = await head(report)
  assert.equal(title, 'A &#38; &#60;b&#62;&#34;B&#34;&#60;/b&#62; 看板')
  assert.ok(search.startsWith('x&#34;&#62;&#60;script&#62; '))
  assert.ok(search.length <= 600)
  assert.ok(!search.includes('/Users/'))
})
test('renderer rejects exact duplicate, invalid model, non-string ID and unsafe round', async (t) => {
  for (const mutate of [
    (r) => r.runs.push({ ...r.runs[0] }),
    (r) => { r.runs[0].model = 42 },
    (r) => { r.scenarios[0].id = ['S'] },
    (r) => { r.runs[0].round = Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    const report = fixture(); mutate(report)
    const result = await render(report); t.after(result.cleanup)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /无效或重复/)
  }
})

// New and historical reports use the same validator and deterministic renderer.

test('strict reports from three host labels share one contract and renderer', async t => {
  for (const host of ['claude-code', 'codex', 'antigravity']) {
    const report = strictFixture(host)
    assert.equal(validateReport(report, { strict: true }), report)
    const result = await render(report, { strict: true }); t.after(result.cleanup)
    assert.equal(result.status, 0, result.stderr)
    const html = await readFile(result.output, 'utf8')
    const data = html.match(/<script type="application\/json" id="report">(.*?)<\/script>/s)[1]
    assert.deepEqual(JSON.parse(data), report)
    assert.match(html, /window\.validationLinks/)
  }
  assert.equal(validateReport(fixture()).asset, 'fixture')
  assert.throws(() => validateReport(fixture(), { strict: true }), /\$\.host/)
})

test('strict validation rejects conflicting run provenance in either arm', () => {
  const report = strictFixture()
  for (const index of [0, 2]) {
    const run = report.runs[index]
    for (const field of ['host', 'batch', 'assetVersion']) {
      run[field] = 'different'
      assert.throws(() => validateReport(report, { strict: true }), error =>
        error.message.includes(`$.runs[${index}].${field}`))
      run[field] = report[field]
    }
  }
  assert.equal(validateReport(report, { strict: true }), report)
})

test('schema rejects malformed structures, labels, answers and usage with precise paths', () => {
  for (const [mutate, path] of [
    [r => { r.scenarios = 'S' }, /\$\.scenarios/],
    [r => { r.scenarios[0] = null }, /\$\.scenarios\[0\]/],
    [r => { delete r.scenarios[0].expect }, /\.expect/],
    [r => { r.runs = [] }, /\$\.runs/],
    [r => { r.runs[0].business.pass = 'false' }, /\.business\.pass/],
    [r => { r.runs[0].business.reason = '  ' }, /\.business\.reason/],
    [r => { r.returnFields = ['成功', 3] }, /\.returnFields\[1\]/],
    [r => { r.runs[0].answer = {} }, /\.answer/],
    [r => { r.runs[0].tokens = -1 }, /\.tokens/],
    [r => { r.runs[0].tokens = 1.5 }, /\.tokens/],
    [r => { r.runs[0].seconds = '2' }, /\.seconds/],
    [r => { r.runs[0].seconds = Infinity }, /\.seconds/],
  ]) {
    const report = strictFixture(); mutate(report)
    assert.throws(() => validateReport(report, { strict: true }), path)
  }
})

test('semantic validation enforces source metadata, references, arms and failure details', () => {
  for (const [mutate, path] of [
    [r => { delete r.batch }, /\.batch/],
    [r => { delete r.assetVersion }, /\.assetVersion/],
    [r => { delete r.findings }, /\.findings/],
    [r => { r.scenarios.push(r.scenarios[0]) }, /场景重复/],
    [r => { r.runs[0].scene = 'missing' }, /\.scene/],
    [r => { delete r.runs[0].delivery }, /\.delivery/],
    [r => { r.runs[2].delivery = r.runs[0].delivery }, /对照组只判业务/],
    [r => { delete r.runs[0].modelVerified }, /\.modelVerified/],
    [r => { delete r.runs[0].delivery.expect }, /\.delivery\.expect/],
    [r => { delete r.runs[0].delivery.actual }, /\.delivery\.actual/],
    [r => { r.runs = r.runs.filter(v => v.arm === 'plain') }, /至少有一条实际组件组记录/],
  ]) {
    const report = strictFixture(); mutate(report)
    assert.throws(() => validateReport(report, { strict: true }), path)
  }
  const report = strictFixture()
  Object.assign(report.runs[0], { modelVerified: false, tokens: null, seconds: null, answer: null, evidence: null, process: null })
  assert.equal(validateReport(report, { strict: true }), report)
})

test('delivery is either recorded for every use run or omitted for the whole report', async t => {
  const report = noDeliveryFixture()
  assert.equal(validateReport(report, { strict: true }), report)
  assert.equal(validateReport(noDeliveryFixture()).asset, 'fixture')
  const result = await render(report, { strict: true }); t.after(result.cleanup)
  assert.equal(result.status, 0, result.stderr)
  const mixed = noDeliveryFixture()
  mixed.runs[1].delivery = strictFixture().runs[1].delivery
  assert.throws(() => validateReport(mixed, { strict: true }), error =>
    error.message.includes('$.runs[0].delivery') && error.message.includes('全部包含交付判定或全部省略'))
  const control = noDeliveryFixture()
  control.runs[2].delivery = strictFixture().runs[0].delivery
  assert.throws(() => validateReport(control, { strict: true }), /对照组只判业务/)
})

test('strict CLI validation and rendering reject invalid input before overwriting output', async t => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const { spawnSync } = await import('node:child_process')
  const dir = await mkdtemp(join(tmpdir(), 'validation-contract-')); t.after(() => rm(dir, { recursive: true, force: true }))
  const input = join(dir, 'report.json'), output = join(dir, 'index.html')
  const cli = (script, ...args) => spawnSync(process.execPath, [fileURLToPath(new URL(`../.scripts/validation-dashboard/${script}`, import.meta.url)), ...args], { encoding: 'utf8' })
  await writeFile(input, JSON.stringify(strictFixture()))
  assert.equal(cli('validate.mjs', '--strict', input).status, 0)
  assert.equal(cli('render.mjs', '--strict', input, output).status, 0)
  await writeFile(output, 'existing HTML')
  const bad = strictFixture(); delete bad.runs[0].delivery
  await writeFile(input, JSON.stringify(bad))
  assert.notEqual(cli('validate.mjs', '--strict', input).status, 0)
  assert.notEqual(cli('render.mjs', '--strict', input, output).status, 0)
  assert.equal(await readFile(output, 'utf8'), 'existing HTML')
})

test('documented JSON example meets the strict contract', async () => {
  const readme = await readFile(new URL('../.scripts/validation-dashboard/README.md', import.meta.url), 'utf8')
  const report = JSON.parse(readme.match(/```json\n([\s\S]*?)\n```/)[1])
  assert.equal(validateReport(report, { strict: true }), report)
})
