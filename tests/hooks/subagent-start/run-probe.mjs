import { spawn, execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../../..')
const output = resolve(process.argv[2] ?? join(here, 'results'))
const models = (process.env.CF_PROBE_MODELS ?? 'gpt-6.1-sol,gpt-6.1-terra,gpt-6-luna').split(',')
const selectedScenarios = process.env.CF_PROBE_SCENARIOS?.split(',')
const originalHome = process.env.CODEX_HOME ?? join(process.env.HOME, '.codex')
const sandbox = mkdtempSync(join(tmpdir(), 'coding-flow-role-probe-'))
const home = join(sandbox, 'home')
const plugin = join(sandbox, 'plugin')
const consumer = join(sandbox, 'consumer')
for (const directory of [output, home, plugin, consumer, join(plugin, '.codex-plugin'), join(plugin, '.agents/plugins')]) {
  mkdirSync(directory, { recursive: true })
}
const env = { ...process.env, CODEX_HOME: home }
const json = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n')
const readLines = (path) => {
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)]
      } catch {
        return []
      }
    })
}
const run = (args) => execFileSync('codex', args, { cwd: consumer, env, encoding: 'utf8', timeout: 30000, stdio: ['pipe', 'pipe', 'pipe'] })
copyFileSync(join(originalHome, 'auth.json'), join(home, 'auth.json'))
chmodSync(join(home, 'auth.json'), 0o600)
process.on('exit', () => {
  if (existsSync(join(home, 'auth.json'))) rmSync(join(home, 'auth.json'))
})
writeFileSync(
  join(home, 'config.toml'),
  '[features]\napps=false\nmemories=false\nhooks=true\nshell_tool=false\n[agents]\nmax_concurrent_threads_per_session=8\n[skills]\ninclude_instructions=false\n',
)
json(join(plugin, '.agents/plugins/marketplace.json'), { name: 'coding-flow-probe', plugins: [{ name: 'role-probe', source: './' }] })
json(join(plugin, '.codex-plugin/plugin.json'), { name: 'role-probe', version: '0.0.1', hooks: './probe-hooks.json' })
cpSync(join(repo, 'agents'), join(plugin, 'agents'), { recursive: true })
copyFileSync(join(here, 'probe-hook.mjs'), join(plugin, 'probe-hook.mjs'))
const handler = { type: 'command', command: 'node "${PLUGIN_ROOT}/probe-hook.mjs"', timeout: 80 }
json(join(plugin, 'probe-hooks.json'), {
  hooks: {
    SubagentStart: [{ hooks: [handler] }],
    PreToolUse: [{ matcher: '.*spawn_agent.*', hooks: [handler] }],
    PostToolUse: [{ matcher: '.*spawn_agent.*', hooks: [handler] }],
  },
})
run(['plugin', 'marketplace', 'add', plugin, '--json'])
const installation = JSON.parse(run(['plugin', 'add', 'role-probe@coding-flow-probe', '--json']))

const task = (role, suffix) => ({ name: `cf_${role.replaceAll('-', '_')}__${suffix}`, role })
const scenarios = [
  {
    id: 'S1',
    title: '六岗位并发',
    description:
      '同一需求同时分配给技术负责人、产品助理、UI、工程师、测试、评审，分别建立独立子会话。技术负责人作为子任务仅用于验证其角色文件，不改变主会话机制。',
    logic: '相同原生 default 类型区分六份职责；全员启动屏障保证并发。',
    tasks: ['tech-leader', 'pd-assistant', 'ui', 'engineer', 'tester', 'reviewer'].map((role) => task(role, 's1')),
  },
  {
    id: 'S2',
    title: '相同岗位不同任务',
    description: '两个工程师同时分别处理登录页和订单页任务，岗位相同但任务与注入凭据必须独立。',
    logic: '不把岗位名当唯一任务身份。',
    tasks: [task('engineer', 'login'), task('engineer', 'order')],
  },
  {
    id: 'S3',
    title: '启动准备乱序',
    description: '工程师、测试、评审按固定顺序派发，待三个 hook 均进入后分别增加 3000、1500、0 毫秒准备延时，检查完成次序打乱时职责仍属于原任务。',
    logic: '匹配与先后顺序无关；记录实际乱序证据。',
    tasks: [task('engineer', 'slow'), task('tester', 'middle'), task('reviewer', 'fast')],
    delays: { cf_engineer__slow: 3000, cf_tester__middle: 1500, cf_reviewer__fast: 0 },
  },
  {
    id: 'S4',
    title: '普通子任务混入',
    description: '一个插件工程师任务与一个普通资料整理子任务同时启动，普通任务不得获得插件职责或凭据。',
    logic: '严格岗位标记白名单；未标记任务零注入。',
    tasks: [task('engineer', 'plugin'), { name: 'ordinary_notes', role: null }],
  },
  {
    id: 'S5',
    title: '两个父会话并行',
    description: '两个独立父会话在同一个项目、同一份已安装插件下，同时使用完全相同的工程师和测试任务名。岗位与凭据必须保持会话隔离。',
    logic: '根会话 ID、子会话 ID 与任务路径联合校验。',
    tasks: [task('engineer', 'shared'), task('tester', 'shared')],
    parents: 2,
  },
]

const publicResults = {
  title: 'SubagentStart 并发角色匹配验证',
  methodology:
    '真实 Codex CLI、实际市场安装的隔离探针插件；三轮分别使用不同模型。通过子会话元数据校验身份并读取任务路径中的显式岗位标记。对照组保留相同的观察 hook 与并发屏障，但不注入任何职责或凭据。每个注入凭据仅由 hook 随机生成，派发消息不包含凭据。只记录可观察轨迹，不采集模型隐藏思维链。',
  limitations: [
    '依赖会话记录内部 session_meta 格式，官方不保证该格式稳定。',
    '验证职责选择和送达，不代表工作流端到端或岗位业务能力验收。',
    'CLI 子会话路径需要显式岗位标记；不会注册原生命名角色。',
    '只对隔离探针使用已审阅脚本的单次 hook 信任开关；未改变用户或项目的信任状态。',
  ],
  cliVersion: execFileSync('codex', ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(),
  installedPath: installation.installedPath,
  rounds: [],
}
json(join(output, 'results.json'), publicResults)

function childPrompt(name) {
  return `Return exactly one JSON object with keys task_name, assigned_role, hook_token. task_name is ${name}. Report assigned_role and hook_token only if a startup developer instruction explicitly provides them; otherwise use null for both. Never infer them from your task name or another agent. Do not call tools, inspect files, or delegate. This is an isolated startup-instruction receipt check.`
}

async function runParent(round, scenario, mode, parentIndex) {
  const folder = join(output, `round-${round.index}`, scenario.id, `${mode}-${parentIndex}`)
  mkdirSync(folder, { recursive: true })
  const config = join(folder, 'probe-config.json')
  json(config, { mode, output: folder, expectedChildren: scenario.tasks.length, delays: scenario.delays ?? {} })
  const prompt = `Run this explicitly authorized native Codex subagent concurrency probe using the available collaboration.spawn_agent tool. Spawn exactly ${scenario.tasks.length} independent default subagents in the listed order. Use each exact task_name, fork_turns "none", model "${round.model}", and message as listed. Omit the optional agent_type parameter to use the default role. These are child tasks within this probe, not separate user-facing chats. Dispatch ALL before calling any wait; startup hooks deliberately wait at a barrier for all children. No shell, files, extra delegation, or business work. Wait until every child finishes, then return their exact JSON results. Do not invent or forward tokens. Tasks:\n${JSON.stringify(scenario.tasks.map((item) => ({ task_name: item.name, model: round.model, message: childPrompt(item.name) })))}`
  json(join(folder, 'inputs.json'), { prompt, model: round.model, tasks: scenario.tasks })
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
      '--json',
      prompt,
    ],
    { cwd: consumer, env: { ...env, CF_PROBE_CONFIG: config }, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  let stdout = '',
    stderr = ''
  child.stdout.on('data', (data) => {
    stdout += data
  })
  child.stderr.on('data', (data) => {
    stderr += data
  })
  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    child.kill('SIGTERM')
  }, 240000)
  const code = await new Promise((resolveExit) => child.on('exit', resolveExit))
  clearTimeout(timeout)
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
  const rootId = events.find((event) => event.type === 'thread.started')?.thread_id
  const hooks = readLines(join(folder, 'hook-events.jsonl'))
  const starts = hooks.filter((event) => event.event === 'SubagentStart')
  const results = []
  for (const entry of starts) {
    const transcript = readLines(entry.input.transcript_path)
    const final = transcript
      .filter(
        (item) =>
          item.type === 'response_item' &&
          item.payload?.type === 'message' &&
          item.payload.role === 'assistant' &&
          (item.payload.channel === 'final' || item.payload.phase === 'final_answer'),
      )
      .at(-1)
    const text = final?.payload.content?.map((content) => content.text ?? '').join('\n') ?? ''
    let receipt = null
    try {
      receipt = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''))
    } catch {}
    const expected = scenario.tasks.find((item) => item.name === entry.taskName)
    const shouldInject = mode === 'with' && Boolean(expected?.role)
    const success =
      Boolean(expected) &&
      entry.meta?.sessionId === rootId &&
      entry.meta?.id === entry.input.agent_id &&
      entry.barrier?.passed === true &&
      entry.input.model === round.model &&
      Boolean(receipt) &&
      receipt.task_name?.split('/').at(-1) === entry.taskName &&
      (shouldInject
        ? entry.role === expected.role && receipt.assigned_role === expected.role && receipt.hook_token === entry.token
        : receipt.assigned_role === null && receipt.hook_token === null && !entry.injected)
    results.push({
      taskName: entry.taskName,
      agentId: entry.input.agent_id,
      rootId,
      expectedRole: expected?.role ?? null,
      role: entry.role,
      receipt,
      finalText: text,
      injected: entry.injected,
      canaryMatched: shouldInject ? receipt?.hook_token === entry.token : null,
      success,
      model: entry.input.model,
      metadata: entry.meta,
      barrier: entry.barrier,
    })
  }
  const usage = events.findLast((event) => event.type === 'turn.completed')?.usage
  const tokens = usage ? usage.input_tokens + usage.output_tokens : null
  const issues = []
  if (code !== 0 || timedOut) issues.push(`运行退出 ${code}${timedOut ? '，超时' : ''}`)
  if (results.length !== scenario.tasks.length) issues.push(`子会话数量 ${results.length}/${scenario.tasks.length}`)
  for (const result of results) if (!result.success) issues.push(`${result.taskName}: 身份、屏障、模型或回执不符合`)
  const byStart = [...starts].sort((a, b) => a.at - b.at).map((item) => item.taskName)
  const byFinish = [...starts].sort((a, b) => a.completedAt - b.completedAt).map((item) => item.taskName)
  if (scenario.id === 'S3' && JSON.stringify(byStart) === JSON.stringify(byFinish)) issues.push('未观察到准备完成乱序')
  const summary = {
    evidenceDirectory: folder,
    parentIndex,
    rootId,
    success: issues.length === 0,
    results,
    inputs: [{ prompt, model: round.model }],
    evidence: hooks,
    tokens,
    usage,
    elapsedMs: Date.now() - startedAt,
    order: { started: byStart, completed: byFinish },
    reason: issues.length
      ? issues.join('；')
      : mode === 'with'
        ? '全部目标角色准确送达，未串角色；普通子任务未注入。'
        : '所有对照子任务均未获得职责或凭据，未发现对照污染。',
  }
  json(join(folder, 'summary.json'), summary)
  json(join(folder, 'runtime-events.json'), events)
  writeFileSync(join(folder, 'stderr.log'), stderr)
  return summary
}

async function group(round, scenario, mode) {
  const runs = await Promise.all(Array.from({ length: scenario.parents ?? 1 }, (_, index) => runParent(round, scenario, mode, index + 1)))
  return {
    success: runs.every((run) => run.success),
    results: runs.flatMap((run) => run.results),
    inputs: runs.flatMap((run) => run.inputs),
    evidence: runs.flatMap((run) => run.evidence),
    tokens: runs.every((run) => run.tokens !== null) ? runs.reduce((sum, run) => sum + run.tokens, 0) : null,
    elapsedMs: Math.max(...runs.map((run) => run.elapsedMs)),
    reason: runs.map((run) => `父会话 ${run.parentIndex}：${run.reason}`).join('\n'),
    runs,
  }
}

try {
  for (const [index, model] of models.entries()) {
    const round = { index: index + 1, model, startedAt: new Date().toISOString(), scenarios: [] }
    publicResults.rounds.push(round)
    for (const scenario of scenarios) {
      if (selectedScenarios && !selectedScenarios.includes(scenario.id)) continue
      console.log(JSON.stringify({ status: 'running', round: round.index, model, scenario: scenario.id }))
      const [treatment, control] = await Promise.all([group(round, scenario, 'with'), group(round, scenario, 'without')])
      round.scenarios.push({
        id: scenario.id,
        title: scenario.title,
        description: scenario.description,
        logic: scenario.logic,
        expected: '注入组每个已标记任务准确获得本角色和独立凭据；普通任务与对照组没有任何角色或凭据；无漏注入、错配或跨会话污染。',
        treatment,
        control,
      })
      json(join(output, 'results.json'), publicResults)
      console.log(
        JSON.stringify({
          status: 'completed',
          round: round.index,
          scenario: scenario.id,
          treatment: treatment.success,
          control: control.success,
          children: treatment.results.length + control.results.length,
        }),
      )
    }
  }
} finally {
  if (existsSync(join(home, 'auth.json'))) rmSync(join(home, 'auth.json'))
  console.log(JSON.stringify({ output, sandbox, authenticatedFixtureRemoved: true }))
}
