import { readFile, writeFile } from 'node:fs/promises'
import { readReport, reportArgs } from './validate.mjs'

const { strict, positionals: [input, output] } = reportArgs('node .scripts/validation-dashboard/render.mjs [--strict] report.json index.html', 2)
const report = await readReport(input, { strict })
const asset = (name) => readFile(new URL(name, import.meta.url), 'utf8')
const [html, css, answer, links, board] = await Promise.all(['template.html', 'board.css', 'answer.js', 'links.js', 'board.js'].map(asset))
const escape = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
// 只用组件名、宿主名和数量：范围说明这类自由文本可能带本机路径或人名。名称截短，整段不超过 600 字符。
function searchText({ asset, host, scenarios, runs }) {
  const short = (name) => (name.length > 80 ? name.slice(0, 79) + '…' : name).replace(/\s+/g, ' ').trim()
  const where = host ? `在 ${short(host)} 上` : ''
  const control = runs.some((r) => r.arm === 'plain') ? '，并和不使用组件的结果对照' : ''
  return (
    `${short(asset)} ${where}的验证结果，共 ${scenarios.length} 个场景、${runs.length} 次运行${control}。` +
    '看的人在这里核对每个场景和每轮运行符不符合预期，点开单次运行看原始答复、判定依据和执行过程。' +
    '页面顶部是符合数，往下依次是按场景查判定、场景覆盖表、逐轮明细、用量和总结。' +
    '也可以叫技能验证报告、组件验证看板、评测看板。'
  )
}
const title = report.title?.trim() || '组件验证看板'
const parts = { TITLE: escape(title), SEARCH: escape(searchText(report)), STYLE: css, DATA: JSON.stringify(report).replaceAll('<', '\\u003c'), ANSWER: answer, BOARD: links + '\n' + board }
await writeFile(output, html.replace(/<!-- (TITLE|SEARCH|STYLE|DATA|ANSWER|BOARD) -->/g, (_, key) => parts[key]))
