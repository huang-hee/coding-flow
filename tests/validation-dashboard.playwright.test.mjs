import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { once } from 'node:events'
import { fixture, render, answer, strictFixture } from './validation-dashboard.fixture.mjs'

// Install Playwright locally or point at an existing compatible installation.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const key = (kind, ...parts) => 'v2:' + kind + ':' + encodeURIComponent(JSON.stringify(parts))
const runKey = (r) => key('run', r.scene, r.round, r.model, r.arm)
const roundKey = (r) => key('round', r.scene, r.round, r.model)
const oldRound = (r) => `${r.scene}-R${r.round}-${encodeURIComponent(r.model)}`
const oldRun = (r) => `${oldRound(r)}-${r.arm}`
const rows = (page, id) => page.locator(`#${id} tbody tr`)
const report = fixture()
const [a, b, plain, , reserved, unique] = report.runs
const opts = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}
let browser, generated, single, unverified, server
const inline = process.env.VALIDATION_INLINE_HTML === '1'

test.before(async () => {
  generated = await render(report)
  assert.equal(generated.status, 0, generated.stderr)
  single = await render({ ...report, runs: report.runs.filter(r => r.arm === 'use') })
  assert.equal(single.status, 0, single.stderr)
  const unverifiedReport = strictFixture('claude-code')
  unverifiedReport.runs[0].modelVerified = false
  unverifiedReport.runs[0].evidence = null
  unverified = await render(unverifiedReport, { strict: true })
  assert.equal(unverified.status, 0, unverified.stderr)
  const pages = new Map([['/index.html', await readFile(generated.output)], ['/single.html', await readFile(single.output)], ['/unverified.html', await readFile(unverified.output)]])
  server = createServer((req, res) => {
    const body = pages.get(req.url)
    res.writeHead(body ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(body)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  generated.url = origin + '/index.html'
  single.url = origin + '/single.html'
  unverified.url = origin + '/unverified.html'
  browser = await chromium.launch(opts)
})
test.after(async () => {
  await browser?.close()
  if (server) await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()))
  await generated?.cleanup()
  await single?.cleanup()
  await unverified?.cleanup()
})
async function withPage(t, callback, viewport = { width: 1440, height: 900 }) {
  const page = await browser.newPage({ viewport })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  t.after(async () => { await page.close(); assert.deepEqual(errors, []) })
  await callback(page)
}
const dialog = (p) => p.locator('#detail-dialog')
const hashIs = (p, hash) => p.waitForFunction(h => location.hash === '#' + h, hash)
const waitOpen = (p) => dialog(p).waitFor({ state: 'visible' })
const waitClosed = (p) => dialog(p).waitFor({ state: 'hidden' })
async function load(p, url) {
  if (!inline) return p.goto(url)
  // Exercise the actual generated HTML in environments that permit only about:blank.
  // This mode tests fresh-document restoration, not HTTP navigation or HTTP reload.
  const { hash, pathname } = new URL(url)
  await p.goto('about:blank')
  await p.reload()
  await p.evaluate(h => history.replaceState(null, '', h || '#'), hash)
  await p.setContent(await readFile(pathname === '/single.html' ? single.output : pathname === '/unverified.html' ? unverified.output : generated.output, 'utf8'))
}
async function reload(p) {
  if (!inline) return p.reload()
  return load(p, generated.url + new URL(p.url()).hash)
}
async function openRun(p, r, alias = runKey(r)) {
  await load(p, generated.url + '#' + alias)
  await waitOpen(p)
  await hashIs(p, runKey(r))
  assert.equal(await p.locator('#dialog-label').textContent(), `${r.scene} · 第 ${r.round} 轮 · ${r.model}`)
  assert.equal(await p.locator('#dialog-title').textContent(), `场景 ${r.scene} · ${r.arm === 'use' ? '使用组件' : '不使用组件'}`)
}

test('business/delivery scores, exact control pairing, zero versus missing usage', async t => withPage(t, async p => {
  await load(p, generated.url)
  assert.deepEqual(await p.locator('#metrics .metric b').allTextContents(), ['3/4', '2/4', '2/3'])
  assert.deepEqual(await rows(p, 'scenarios-table').first().locator('td').allTextContents().then(v => v.slice(-3)), ['1/1','0/1','0/1'])
  assert.equal(await rows(p, 'comparison-table').count(), 1)
  const pair = rows(p, 'comparison-table').first()
  assert.match(await pair.textContent(), /S · 第 1 轮 · foo-R2-bar/)
  assert.match(await pair.locator('td').nth(2).textContent(), /使用组件0不使用组件未采集/)
  assert.match(await pair.locator('td').nth(3).textContent(), /使用组件0 秒不使用组件未采集/)
  assert.equal(await pair.locator('button.flag').count(), 3)
  assert.equal(await rows(p, 'detail-table').count(), 7)
}))

test('single arm hides comparison, control filter and comparison summary', async t => withPage(t, async p => {
  await load(p, single.url)
  assert.deepEqual(await p.locator('#metrics .metric b').allTextContents(), ['3/4', '2/4'])
  assert.equal(await p.locator('#comparison').isVisible(), false)
  assert.equal(await p.locator('nav [data-paired]').isVisible(), false)
  assert.equal(await p.locator('.filters [data-control]').isVisible(), false)
  assert.equal(await p.locator('#summary article').count(), 1)
  assert.equal(await p.locator('#scenarios-table th').count(), 5)
  assert.equal(await rows(p, 'detail-table').count(), 4)
}))

test('both colliding run links and rounds restore exactly; close and reload preserve round', async t => withPage(t, async p => {
  for (const r of [a,b,reserved]) {
    await openRun(p,r)
    await reload(p); await waitOpen(p)
    assert.equal(await p.locator('#dialog-label').textContent(), `${r.scene} · 第 ${r.round} 轮 · ${r.model}`)
    await p.locator('#close').click(); await waitClosed(p); await hashIs(p, roundKey(r))
    await reload(p); await waitClosed(p)
    const panel = p.locator('.case-item').filter({ has: p.locator('summary .mono', { hasText: new RegExp('^' + r.scene + '$') }) })
    assert.equal(await panel.evaluate(e => e.open), true)
    assert.equal(await panel.locator('[aria-pressed="true"]').textContent(), `第 ${r.round} 轮 · ${r.model}`)
  }
}))

test('legacy aliases, template ID priority, unique DOM ids, hashchange', async t => withPage(t, async p => {
  await openRun(p, plain, oldRun(plain))
  await p.evaluate(() => { location.hash = 'metrics' }); await waitClosed(p); await hashIs(p, 'metrics')
  assert.equal(await p.locator('#metrics').count(), 1)
  assert.equal(await p.locator('#metrics').evaluate(e => e.className), 'scoreboard')
  assert.equal(await p.evaluate(() => { const ids = [...document.querySelectorAll('[id]')].map(e => e.id); return new Set(ids).size === ids.length }), true)
  const link = rows(p, 'scenarios-table').nth(2).locator('a')
  await link.click(); await hashIs(p,'v2:scene:metrics')
  assert.equal(await p.locator('[id="v2:scene:metrics"]').evaluate(e => e.open), true)
  await p.evaluate(h => { location.hash = h }, oldRun(a)); await hashIs(p,oldRun(a)); await waitClosed(p)
  await p.evaluate(h => { location.hash = h }, oldRound(a)); await hashIs(p,oldRound(a)); await waitClosed(p)
  await p.evaluate(h => { location.hash = h }, oldRound(unique)); await hashIs(p,roundKey(unique))
  await p.evaluate(h => { location.hash = h }, runKey(b)); await waitOpen(p)
  assert.match(await p.locator('#dialog-label').textContent(), /S-R1-foo · 第 2 轮/)
  await p.evaluate(() => { location.hash = 'runs' }); await waitClosed(p); await hashIs(p,'runs')
}))

test('filter dimension, verdict and arm independently; scenario selection does not filter detail table', async t => withPage(t, async p => {
  await load(p, generated.url)
  await p.locator('#dimension').selectOption('delivery')
  assert.equal(await rows(p,'detail-table').count(), 4)
  await p.locator('.filters input[value="pass"]').uncheck()
  assert.equal(await rows(p,'detail-table').count(), 2)
  assert.deepEqual(await rows(p,'detail-table').locator('td:nth-child(2)').allTextContents(), ['S','S3'])
  await p.locator('#dimension').selectOption('business')
  assert.equal(await rows(p,'detail-table').count(), 2)
  await p.locator('.filters input[value="use"]').uncheck()
  assert.equal(await rows(p,'detail-table').count(), 1)
  await rows(p,'scenarios-table').nth(1).locator('a').click()
  assert.equal(await rows(p,'detail-table').count(), 1)
  assert.equal(await p.locator('#count').textContent(), '显示 1 份返回')
}))

test('raw response: structured fields, markdown table, code, literal HTML, missing answer and control', async t => withPage(t, async p => {
  await openRun(p,a)
  assert.equal(await p.locator('.returned-field dt').textContent(), '成功')
  assert.equal(await p.locator('.answer-table tbody td').nth(1).textContent(), 'a|b')
  assert.equal(await p.locator('.answer-prose pre code').textContent(), 'const x = 1')
  assert.equal(await p.locator('.stage-return img, .stage-return script').count(), 0)
  assert.equal(await p.evaluate(() => window.__injected), undefined)
  await p.locator('.stage-return summary').click()
  assert.equal(await p.locator('.stage-return details pre').textContent(), answer)
  assert.equal(await p.locator('.judgment').count(), 2)
  await openRun(p,plain)
  assert.equal(await p.locator('.judgment').count(), 1)
  assert.equal(await p.locator('.returned-field').count(), 0)
  await openRun(p,unique)
  assert.match(await p.locator('.stage-return').textContent(), /本轮未记录最终返回/)
  assert.match(await p.locator('#dialog-body').textContent(), /未采集 · 未采集/)
}))

test('mobile: card rows, column labels, no document overflow, usable dialog', async t => withPage(t, async p => {
  await load(p, generated.url)
  assert.equal(await rows(p,'detail-table').first().evaluate(e => getComputedStyle(e).display), 'grid')
  assert.equal(await p.locator('#detail-table thead').isVisible(), false)
  assert.equal(await rows(p,'detail-table').first().locator('td[data-label]').count(), 7)
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
  await openRun(p,a)
  const box = await dialog(p).boundingBox()
  assert.ok(box.x >= 0 && box.x + box.width <= 391 && box.height <= 844)
  assert.equal(await p.locator('#close').isVisible(), true)
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
  await p.locator('#close').click(); await waitClosed(p)
}, { width: 390, height: 844 }))

// Host label is data, not a different rendering path. Unverified model identity is visible and never paired.
test('strict host provenance and unverified model do not silently create a control pair', async t => withPage(t, async p => {
  await load(p, unverified.url)
  assert.match(await p.locator('#scope').textContent(), /宿主：claude-code · 批次：fixture-batch · 资产版本：fixture-asset/)
  assert.deepEqual(await p.locator('#metrics .metric b').allTextContents(), ['3/4', '2/4', '2/3'])
  assert.equal(await rows(p, 'comparison-table').count(), 0)
  assert.equal(await p.locator('#comparison').isVisible(), false)
  assert.match(await rows(p, 'detail-table').first().textContent(), /模型身份未核实/)
  await load(p, unverified.url + '#' + runKey(a)); await waitOpen(p)
  assert.match(await p.locator('#dialog-label').textContent(), /foo-R2-bar（模型身份未核实）/)
  assert.match(await p.locator('#dialog-body').textContent(), /未记录验收证据/)
}))
