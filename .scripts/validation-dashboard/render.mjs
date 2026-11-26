import { readFile, writeFile } from 'node:fs/promises'
import { readReport, reportArgs } from './validate.mjs'

const { strict, positionals: [input, output] } = reportArgs('node .scripts/validation-dashboard/render.mjs [--strict] report.json index.html', 2)
const report = await readReport(input, { strict })
const asset = (name) => readFile(new URL(name, import.meta.url), 'utf8')
const [html, css, answer, links, board] = await Promise.all(['template.html', 'board.css', 'answer.js', 'links.js', 'board.js'].map(asset))
const parts = { STYLE: css, DATA: JSON.stringify(report).replaceAll('<', '\\u003c'), ANSWER: answer, BOARD: links + '\n' + board }
await writeFile(output, html.replace(/<!-- (STYLE|DATA|ANSWER|BOARD) -->/g, (_, key) => parts[key]))
