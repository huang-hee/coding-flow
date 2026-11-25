import { readFile, writeFile } from 'node:fs/promises'

const [input, output] = process.argv.slice(2)
if (!input || !output) throw new Error('用法：node .scripts/validation-dashboard/render.mjs report.json index.html')

const report = JSON.parse(await readFile(input, 'utf8'))
const ids = new Set()
const keys = new Set()
if (!report.asset || !report.scenarios?.length || !report.runs?.length) throw new Error('需要组件名称、验证场景和实际运行记录')
for (const { id } of report.scenarios) {
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(id) || ids.has(id)) throw new Error('场景标识无效或重复：' + id)
  ids.add(id)
}
for (const r of report.runs) {
  const key = JSON.stringify([r.scene, r.round, r.model, r.arm])
  if (!ids.has(r.scene) || !Number.isInteger(r.round) || r.round < 1 || !r.model || !['use', 'plain'].includes(r.arm) || keys.has(key)) {
    throw new Error('运行记录无效或重复：' + key)
  }
  keys.add(key)
  for (const verdict of r.arm === 'use' ? [r.business, r.delivery] : [r.business]) {
    if (typeof verdict?.pass !== 'boolean' || !verdict.reason) throw new Error('缺少判定或依据：' + key)
  }
}
const asset = (name) => readFile(new URL(name, import.meta.url), 'utf8')
const [html, css, answer, board] = await Promise.all(['template.html', 'board.css', 'answer.js', 'board.js'].map(asset))
const parts = { STYLE: css, DATA: JSON.stringify(report).replaceAll('<', '\\u003c'), ANSWER: answer, BOARD: board }
await writeFile(output, html.replace(/<!-- (STYLE|DATA|ANSWER|BOARD) -->/g, (_, key) => parts[key]))
