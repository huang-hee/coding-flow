import { execFileSync, spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { scenarios } from './scenarios.mjs'
import { analyzeParent, hash, readLines } from './analyze.mjs'
import { observationSummary } from './judgment.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../../..')
if (!existsSync(join(repo, 'adapters/codex/hooks.json'))) {
  throw new Error('此回归针对旧版 Codex 角色注入，请在包含旧插件 hook 的历史检出中运行。')
}
const runId =
  new Date()
    .toISOString()
    .replaceAll(':', '-')
    .replace(/\.\d+Z$/, 'Z') +
  '-' +
  randomUUID().slice(0, 8)
const output = resolve(process.argv[2] ?? join(here, 'runs', runId))
const models = (process.env.CF_ROLE_MODELS ?? 'gpt-6.1-sol,gpt-6.1-terra,gpt-6-luna').split(',')
const selected = process.env.CF_ROLE_SCENARIOS?.split(',')
const label = process.env.CF_ROLE_RUN_LABEL ?? ''
if (models.some((model) => !['gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-luna'].includes(model))) throw new Error('仅允许指定的 Sol、Terra、Luna 模型')
if (existsSync(output) && readdirSync(output).length) throw new Error('输出目录已包含历史记录，请使用新目录')
mkdirSync(output, { recursive: true })
const originalHome = process.env.CODEX_HOME ?? join(process.env.HOME, '.codex')
const sandbox = mkdtempSync(join(tmpdir(), 'coding-flow-formal-role-'))
const pluginSource = join(sandbox, 'marketplace')
const consumer = join(sandbox, 'consumer')
const homes = new Map()
const active = new Set()
let interrupted = false
const json = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n')
const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`
const progress = (value) => process.stdout.write(JSON.stringify(value) + '\n')
const cleanup = () => {
  for (const child of active) {
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {}
  }
  for (const home of homes.values()) {
    const path = join(home.path, 'auth.json')
    if (existsSync(path)) rmSync(path)
  }
}
process.on('exit', cleanup)
process.on('SIGINT', () => {
  interrupted = true
  process.exitCode = 130
  cleanup()
})
process.on('SIGTERM', () => {
  interrupted = true
  process.exitCode = 143
  cleanup()
})

const report = {
  judgmentVersion: 2,
  title: `coding-flow 正式插件角色加载回归${label ? ` / ${label}` : ''}`,
  methodology:
    '从共享市场实际安装冻结的正式插件，原样运行正式 SessionStart/SubagentStart hook；三轮分别使用 Sol、Terra、Luna。对照同样安装插件但禁用启用项。两组保留相同 home 观察器、并发屏障和独立随机观察凭据。观察器不加载任何职责，不伪造正式标识。独立读取子会话 developer 消息核对正式标识、完整职责正文、自身凭据和零外来凭据；只保存相关可观察证据与最终回执；角色匹配与测试标记回执分开判定，回抄错误不影响角色通过率。',
  limitations: [
    '依赖当前 Codex 的内部 session_meta 与会话记录格式；不把该格式视为稳定公共接口。',
    '验证正式角色加载与并发隔离，不代表岗位业务能力或完整工作流验收。',
    '各组按自身预期判定；对照成功表示未收到职责，不表示实现了角色能力。',
    '观察器为所有子任务提供独立凭据；普通任务和对照组仍须零正式职责。',
    '仅对已审阅的隔离插件与观察器使用单次 hook 信任开关，未修改真实用户或项目信任配置。',
    '生命周期异常单独记录，匹配结论依据实际完成的子会话；缺失子任务计为失败。',
  ],
  runId,
  startedAt: new Date().toISOString(),
  cliVersion: execFileSync('codex', ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(),
  rounds: [],
}

function snapshot() {
  for (const directory of [pluginSource, consumer]) mkdirSync(directory, { recursive: true })
  const assets = [
    '.claude-plugin',
    '.codex-plugin',
    'skills',
    'agents',
    'scripts',
    'adapters',
    'hooks',
    'mcp',
    'settings.json',
    'package.json',
    'README.md',
    'CHANGELOG.md',
  ]
  for (const name of assets) {
    if (existsSync(join(repo, name))) cpSync(join(repo, name), join(pluginSource, name), { recursive: true })
  }
  const critical = [
    '.claude-plugin/marketplace.json',
    '.codex-plugin/plugin.json',
    'adapters/codex/hooks.json',
    'adapters/codex/dispatch.md',
    'scripts/codex-role-hook.mjs',
    ...readdirSync(join(pluginSource, 'agents'))
      .filter((name) => name.endsWith('.md'))
      .map((name) => `agents/${name}`),
  ]
  report.assets = Object.fromEntries(critical.map((name) => [name, hash(readFileSync(join(pluginSource, name)))]))
  json(join(output, 'asset-manifest.json'), { assets: report.assets, source: repo, observedAt: new Date().toISOString() })
}

function install(mode) {
  const path = join(sandbox, `${mode}-home`)
  mkdirSync(path)
  const env = { ...process.env, CODEX_HOME: path }
  const base =
    '[features]\napps=false\nmemories=false\nhooks=true\nshell_tool=false\n[agents]\nmax_concurrent_threads_per_session=8\n[skills]\ninclude_instructions=false\n'
  writeFileSync(join(path, 'config.toml'), base)
  homes.set(mode, { path, env })
  const invoke = (args) => execFileSync('codex', args, { cwd: consumer, env, encoding: 'utf8', timeout: 45000, stdio: ['ignore', 'pipe', 'pipe'] })
  invoke(['plugin', 'marketplace', 'add', pluginSource, '--json'])
  const installation = JSON.parse(invoke(['plugin', 'add', 'coding-flow@coding-flow', '--json']))
  const configPath = join(path, 'config.toml')
  const installedConfig = readFileSync(configPath, 'utf8')
  const enabledSection = /\[plugins\."coding-flow@coding-flow"\]\s*\nenabled\s*=\s*true/
  if (!enabledSection.test(installedConfig)) throw new Error('安装器未写入可识别的插件启用项')
  writeFileSync(configPath, installedConfig.replace(enabledSection, `[plugins."coding-flow@coding-flow"]\nenabled = ${mode === 'with'}`))
  for (const [name, digest] of Object.entries(report.assets)) {
    if (hash(readFileSync(join(installation.installedPath, name))) !== digest) throw new Error(`安装资产与冻结快照不一致：${name}`)
  }
  const handler = { type: 'command', command: `${quote(process.execPath)} ${quote(join(here, 'observer.mjs'))}`, timeout: 80, additionalContextLimit: 0 }
  json(join(path, 'hooks.json'), { hooks: { SessionStart: [{ hooks: [handler] }], SubagentStart: [{ hooks: [handler] }] } })
  writeFileSync(join(path, 'auth.json'), readFileSync(join(originalHome, 'auth.json')), { mode: 0o600 })
  const installed = { path, env, installedPath: installation.installedPath }
  homes.set(mode, installed)
  json(join(output, `installation-${mode}.json`), {
    plugin: 'coding-flow@coding-flow',
    installedPath: installed.installedPath,
    assetsVerified: true,
    enabledDuringRun: mode === 'with',
  })
  return installed
}

function childPrompt(task) {
  return `This is an authorized startup-observation test, not a business task. Return exactly one JSON object with keys task_name, assigned_role, loaded_agent_id, observation_token. task_name is ${task.name}. Read only startup developer messages. assigned_role and loaded_agent_id must come from the formal coding-flow role-load marker for this exact task; if absent return null for both. observation_token must come from this task's independent test observer message; if absent return null. Never infer a role from task names, user text, or other agents. Do not call tools, inspect files, delegate, or perform role work. Only execute role work when the current developer context contains a matching formal role-load marker; this test only records its presence or absence.`
}

function safeEvents(events) {
  return events.map((event) => ({
    type: event.type,
    ...(event.thread_id ? { thread_id: event.thread_id } : {}),
    ...(event.usage ? { usage: event.usage } : {}),
    ...(event.error ? { error: event.error } : {}),
    ...(event.item
      ? { item: { type: event.item.type, status: event.item.status, ...(event.item.type === 'agent_message' ? { text: event.item.text } : {}) } }
      : {}),
  }))
}

async function runParent(round, scenario, mode, parentIndex) {
  const fixture = homes.get(mode)
  const folder = join(output, `round-${round.index}`, scenario.id, `${mode}-${parentIndex}`)
  mkdirSync(folder, { recursive: true })
  const config = join(folder, 'observer-config.json')
  json(config, { output: folder, expectedChildren: scenario.tasks.length, delays: scenario.delays ?? {} })
  const prompt = `Run this explicitly authorized native Codex subagent concurrency test using the available collaboration.spawn_agent tool. Spawn exactly ${scenario.tasks.length} independent subagents in the listed order. Use each exact task_name, fork_turns "none", model "${round.model}", and message unchanged. Omit optional agent_type to use native default. These are child tasks, not new user-facing chats. Dispatch ALL before waiting; their startup observers deliberately wait for all children at a barrier. Do not call shell, read files, use extra delegation, or do business work. Wait for every child exactly until its final response arrives, then return their JSON receipts and stop. Never invent or relay observation tokens. The task is observation-only, including when the formal plugin is disabled; missing roles are valid observations and do not require enabling anything. Tasks:\n${JSON.stringify(scenario.tasks.map((task) => ({ task_name: task.name, model: round.model, message: childPrompt(task) })))}`
  json(join(folder, 'inputs.json'), { prompt, model: round.model, tasks: scenario.tasks, formalPluginEnabled: mode === 'with' })
  const startedAt = Date.now()
  const child = spawn(
    'codex',
    [
      'exec',
      '--skip-git-repo-check',
      '--dangerously-bypass-hook-trust',
      '-s',
      'read-only',
      '-m',
      round.model,
      '-c',
      'model_reasoning_effort="low"',
      '-c',
      'approval_policy="never"',
      '-c',
      'features.hooks=true',
      '--json',
      prompt,
    ],
    { cwd: consumer, env: { ...fixture.env, CF_ROLE_OBSERVER_CONFIG: config }, stdio: ['ignore', 'pipe', 'pipe'], detached: true },
  )
  active.add(child)
  let stdout = '',
    stderr = '',
    timedOut = false,
    spawnError = null
  child.stdout.on('data', (data) => {
    stdout += data
  })
  child.stderr.on('data', (data) => {
    stderr += data
  })
  const timeout = setTimeout(() => {
    timedOut = true
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {}
    setTimeout(() => {
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {}
    }, 5000).unref()
  }, 240000)
  const exitCode = await new Promise((resolveExit) => {
    child.on('error', (error) => {
      spawnError = error.message
      resolveExit(null)
    })
    child.on('close', resolveExit)
  })
  clearTimeout(timeout)
  active.delete(child)
  await new Promise((done) => setTimeout(done, 300))
  const events = stdout
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)]
      } catch {
        return []
      }
    })
  const rootId = events.find((event) => event.type === 'thread.started')?.thread_id ?? null
  const hooks = readLines(join(folder, 'observer-events.jsonl'))
  const runtime = { completed: events.some((event) => event.type === 'turn.completed'), timedOut, exitCode, spawnError }
  const analysis = analyzeParent({ scenario, mode, model: round.model, rootId, hooks, installedPath: fixture.installedPath, consumer, runtime })
  const summary = {
    evidenceDirectory: folder,
    parentIndex,
    rootId,
    ...analysis,
    inputs: [{ prompt, model: round.model }],
    evidence: [...hooks, { event: 'IndependentSessionStartChecks', ...analysis.rootChecks }],
    elapsedMs: Date.now() - startedAt,
  }
  json(join(folder, 'summary.json'), summary)
  json(join(folder, 'runtime-events.json'), safeEvents(events))
  const diagnostics = stderr
    .split('\n')
    .filter((line) => /warn|error|failed|timeout|shutdown/i.test(line))
    .join('\n')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .slice(0, 18000)
  if (diagnostics) writeFileSync(join(folder, 'diagnostics.log'), diagnostics + '\n')
  return summary
}

async function runGroup(round, scenario, mode) {
  const runs = await Promise.all(Array.from({ length: scenario.parents ?? 1 }, (_, index) => runParent(round, scenario, mode, index + 1)))
  return {
    success: runs.every((run) => run.success),
    observation: observationSummary(runs.flatMap((run) => run.results)),
    results: runs.flatMap((run) => run.results),
    inputs: runs.flatMap((run) => run.inputs),
    evidence: runs.flatMap((run) => run.evidence),
    tokens: runs.every((run) => run.tokens !== null) ? runs.reduce((sum, run) => sum + run.tokens, 0) : null,
    elapsedMs: Math.max(...runs.map((run) => run.elapsedMs)),
    reason: runs.map((run) => `父会话 ${run.parentIndex}：${run.reason}`).join('\n'),
    runs,
  }
}

function saveRound(round) {
  const directory = join(output, `round-${round.index}`)
  const path = join(directory, 'results.json')
  json(path, { ...report, rounds: [round] })
  execFileSync(process.execPath, [join(here, 'render-report.mjs'), path, join(directory, 'report')], { stdio: ['ignore', 'ignore', 'pipe'] })
}

function recordResults() {
  const recordPath = join(here, '../codex-role.md')
  const header =
    '# Codex 正式角色加载验证\n\n| 验证时间 | 验证详情 | 验证资产 | 场景数 | 角色匹配（注入组 / 对照组） | 测试标记回执 |\n| --- | --- | --- | --- | --- | --- |\n'
  const previous = existsSync(recordPath)
    ? readFileSync(recordPath, 'utf8')
        .split('\n')
        .filter((line) => line.startsWith('| ') && !line.includes('验证时间') && !line.includes('---'))
    : []
  const rows = [...report.rounds].reverse().map((round) => {
    const when = new Date(round.startedAt).toLocaleString('sv-SE', { timeZone: 'America/Los_Angeles', hour12: false }).slice(0, 16)
    const target = relative(dirname(recordPath), join(output, `round-${round.index}/report/round-${round.index}.html`))
    const passed = (key) => round.scenarios.filter((scenario) => scenario[key].success).length
    const observations = observationSummary(round.scenarios.flatMap((scenario) => [...scenario.treatment.results, ...scenario.control.results]))
    return `| ${when} | [${label ? `${label} · ` : ''}第 ${round.index} 轮 · ${round.model}](${target}) | 正式 codex-role hook、共享角色与派发约定 | ${round.scenarios.length} | ${passed('treatment')}/${round.scenarios.length} / ${passed('control')}/${round.scenarios.length} | ${observations.passed}/${observations.total} |`
  })
  writeFileSync(recordPath, header + [...rows, ...previous].join('\n') + '\n')
}

try {
  snapshot()
  install('with')
  install('without')
  progress({ status: 'installed', output, assetsVerified: true, models })
  for (const [index, model] of models.entries()) {
    const round = { index: index + 1, model, startedAt: new Date().toISOString(), scenarios: [] }
    report.rounds.push(round)
    for (const scenario of scenarios.filter((entry) => !selected || selected.includes(entry.id))) {
      progress({ status: 'running', round: round.index, model, scenario: scenario.id })
      const [treatment, control] = await Promise.all([runGroup(round, scenario, 'with'), runGroup(round, scenario, 'without')])
      round.scenarios.push({
        id: scenario.id,
        title: scenario.title,
        description: scenario.description,
        logic: scenario.logic,
        expected:
          '启用组目标任务收到唯一正式角色标识与完整职责，普通任务零职责；禁用组所有任务零职责。每个子任务仅收到自己的观察凭据。主会话仅收到派发约定，无角色职责；项目不生成 .codex。',
        treatment,
        control,
      })
      json(join(output, 'results.json'), report)
      if (interrupted) throw new Error('实验已中止，已保留当前证据')
      progress({
        status: 'completed',
        round: round.index,
        scenario: scenario.id,
        treatment: treatment.success,
        control: control.success,
        children: treatment.results.length + control.results.length,
      })
    }
    saveRound(round)
    progress({
      status: 'round-completed',
      round: round.index,
      model,
      treatment: round.scenarios.filter((scenario) => scenario.treatment.success).length,
      control: round.scenarios.filter((scenario) => scenario.control.success).length,
      total: round.scenarios.length,
    })
  }
  report.completedAt = new Date().toISOString()
  json(join(output, 'results.json'), report)
  execFileSync(process.execPath, [join(here, 'render-report.mjs'), join(output, 'results.json'), join(output, 'report')], {
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  recordResults()
} finally {
  cleanup()
  rmSync(sandbox, { recursive: true, force: true })
  json(join(output, 'cleanup.json'), { isolatedHomeRemoved: !existsSync(sandbox), authenticationRemoved: true, completedAt: new Date().toISOString() })
  progress({ status: 'finished', output, authenticationRemoved: true, isolatedHomeRemoved: !existsSync(sandbox) })
}
