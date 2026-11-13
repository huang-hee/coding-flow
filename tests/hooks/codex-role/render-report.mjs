import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { classifyReport } from './judgment.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const [source, destination] = process.argv.slice(2)
if (!source || !destination) throw new Error('用法：node render-report.mjs <results.json> <output-dir>')
const input = resolve(source)
const output = resolve(destination)
const derived = join(dirname(input), 'classified-results.json')
if (derived === input) throw new Error('传入原始 results.json，不能覆盖派生结果自身')
const report = classifyReport(JSON.parse(readFileSync(input, 'utf8')))
writeFileSync(derived, JSON.stringify(report, null, 2) + '\n')
const execute = (script, args) => execFileSync(process.execPath, [join(here, script), ...args], { stdio: ['ignore', 'ignore', 'pipe'] })
execute('summarize-results.mjs', [input])
execute('../subagent-start/render-report.mjs', [derived, output])
process.stdout.write(JSON.stringify({ index: join(output, 'index.html'), rounds: report.rounds.length }) + '\n')
