import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { analyzeParent } from './analyze.mjs'
import { classifyReport } from './judgment.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const message = (role, text, phase) => ({ type: 'response_item', payload: { type: 'message', role, phase, content: [{ text }] } })

function fixture(t, mode = 'with', ordinary = false) {
  const directory = mkdtempSync(join(tmpdir(), 'formal-role-analysis-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const rootId = 'root-session'
  const agentId = 'child-session'
  const name = ordinary ? 'ordinary_notes' : 'cf_engineer__fixture'
  const token = 'CF_OBSERVER_1234-5678'
  const observerContext = `独立测试观察凭据：${token}`
  const rootPath = join(directory, 'root.jsonl')
  const childPath = join(directory, 'child.jsonl')
  const installed = join(directory, 'installed')
  const dispatch = '旧版 Codex 派发约定测试样本'
  const roleBody = '工程师职责测试样本'
  mkdirSync(join(installed, 'adapters/codex'), { recursive: true })
  mkdirSync(join(installed, 'agents'))
  writeFileSync(join(installed, 'adapters/codex/dispatch.md'), dispatch + '\n')
  for (const role of ['tech-leader', 'pd-assistant', 'ui', 'engineer', 'tester', 'reviewer']) {
    const body = role === 'engineer' ? roleBody : `${role} 的职责测试样本`
    writeFileSync(join(installed, `agents/${role}.md`), `---\nname: ${role}\n---\n\n${body}\n`)
  }
  const loaded = mode === 'with' && !ordinary
  const formal = `coding-flow 角色加载标识：${JSON.stringify({ role: 'engineer', task_name: name, agent_id: agentId })}\n\n${roleBody}\n\n${dispatch}`
  const developers = [observerContext, ...(loaded ? [formal] : [])]
  const receipt = { task_name: name, assigned_role: loaded ? 'engineer' : null, loaded_agent_id: loaded ? agentId : null, observation_token: token }
  writeFileSync(rootPath, JSON.stringify(message('developer', mode === 'with' ? dispatch : '普通主会话')) + '\n')
  const writeChild = () =>
    writeFileSync(
      childPath,
      [...developers.map((text) => message('developer', text)), message('assistant', JSON.stringify(receipt), 'final_answer')]
        .map((entry) => JSON.stringify(entry))
        .join('\n') + '\n',
    )
  writeChild()
  const hooks = [
    { event: 'SessionStart', input: { session_id: rootId, transcript_path: rootPath } },
    {
      event: 'SubagentStart',
      at: 1,
      completedAt: 2,
      taskName: name,
      token,
      observerContext,
      input: { session_id: rootId, agent_id: agentId, model: 'gpt-6.1-sol', transcript_path: childPath },
      meta: {
        sessionId: rootId,
        id: agentId,
        parentThreadId: rootId,
        sourceParentThreadId: rootId,
        agentPath: `/root/${name}`,
        sourceAgentPath: `/root/${name}`,
        forkedFromId: null,
      },
      barrier: { passed: true },
    },
  ]
  const run = () =>
    analyzeParent({
      scenario: { id: 'S1', tasks: [{ name, role: ordinary ? null : 'engineer' }] },
      mode,
      model: 'gpt-6.1-sol',
      rootId,
      hooks,
      installedPath: installed,
      consumer: directory,
      runtime: { completed: true, exitCode: 0, timedOut: false },
    })
  return { run, developers, receipt, writeChild, formal, directory, hooks }
}

test('完整正式职责与自身观察凭据通过独立分析', (t) => {
  const value = fixture(t).run()
  assert.equal(value.success, true, value.reason)
  assert.equal(value.results[0].bodyCounts.engineer, 1)
  assert.equal(value.rootChecks.dispatchPresent, true)
  assert.equal(value.rootChecks.formalMarkerCount, 0)
})

test('对照与普通任务保留观察凭据但零职责', (t) => {
  for (const [mode, ordinary] of [
    ['without', false],
    ['with', true],
  ]) {
    const value = fixture(t, mode, ordinary).run()
    assert.equal(value.success, true, value.reason)
    assert.equal(value.results[0].injected, false)
    assert.equal(value.results[0].observerCanaryMatched, true)
    assert.equal(value.results[0].canaryMatched, null)
  }
})

test('只有正式标识但无完整正文时失败', (t) => {
  const value = fixture(t)
  value.developers[1] = value.developers[1].split('\n')[0]
  value.writeChild()
  assert.equal(value.run().success, false)
  assert.match(value.run().reason, /完整职责正文/)
})

test('观察上下文与模型回执异常独立记录，不改变实际角色结论', (t) => {
  const value = fixture(t)
  value.developers.push('独立测试观察凭据：CF_OBSERVER_ffff-aaaa')
  value.receipt.loaded_agent_id = 'another-child'
  value.writeChild()
  const result = value.run()
  assert.equal(result.success, true)
  assert.equal(result.results[0].observation.contextSuccess, false)
  assert.match(result.results[0].observation.contextErrors.join('；'), /外来凭据/)
  assert.equal(result.results[0].receiptCheck.success, false)
  assert.match(result.results[0].receiptCheck.errors.join('；'), /子会话标识不符/)
})

test('实际注入的子会话标识错误仍判角色匹配失败', (t) => {
  const value = fixture(t)
  value.developers[1] = value.developers[1].replace('"agent_id":"child-session"', '"agent_id":"another-child"')
  value.writeChild()
  assert.equal(value.run().success, false)
  assert.match(value.run().reason, /正式角色加载标识/)
})

test('测试标记抄错只影响独立回执列，历史原始结果保持不变', (t) => {
  const value = fixture(t)
  value.receipt.observation_token = 'CF_OBSERVER_1234-5679'
  value.writeChild()
  const run = value.run()
  assert.equal(run.success, true)
  assert.equal(run.observation.passed, 0)
  assert.equal(run.results[0].observation.contextSuccess, true)
  const legacyRun = {
    ...run,
    success: false,
    reason: '自己的观察凭据未准确回执',
    evidence: value.hooks,
    results: run.results.map((result) => ({ ...result, ...result.legacyCombined })),
  }
  const group = { success: false, reason: legacyRun.reason, runs: [legacyRun] }
  const raw = { methodology: 'fixture', rounds: [{ scenarios: [{ treatment: group, control: structuredClone(group) }] }] }
  const before = JSON.stringify(raw)
  const report = classifyReport(raw)
  assert.equal(JSON.stringify(raw), before)
  assert.equal(report.rounds[0].scenarios[0].treatment.success, true)
  assert.equal(report.rounds[0].scenarios[0].treatment.observation.passed, 0)
  assert.equal(report.rounds[0].scenarios[0].treatment.legacyCombined.success, false)
  // 禁用组实际出现角色正文时，不能因测试标记被独立统计而放过污染。
  assert.equal(report.rounds[0].scenarios[0].control.success, false)
})

test('普通任务受到正式职责污染或生成项目配置时失败', (t) => {
  const value = fixture(t, 'with', true)
  value.developers.push(value.formal)
  value.writeChild()
  mkdirSync(join(value.directory, '.codex'))
  const result = value.run()
  assert.equal(result.success, false)
  assert.match(result.reason, /职责污染/)
  assert.match(result.reason, /生成了 .codex/)
})

test('观察器只输出自己的随机凭据，不输出职责或正式标识', (t) => {
  const value = fixture(t)
  const transcript = join(value.directory, 'observer-session.jsonl')
  const agentPath = '/root/cf_engineer__fixture'
  writeFileSync(
    transcript,
    JSON.stringify({
      type: 'session_meta',
      payload: {
        id: 'child',
        session_id: 'root',
        agent_path: agentPath,
        parent_thread_id: 'root',
        source: { subagent: { thread_spawn: { parent_thread_id: 'root', agent_path: agentPath } } },
      },
    }) + '\n',
  )
  const config = join(value.directory, 'config.json')
  writeFileSync(config, JSON.stringify({ output: value.directory, expectedChildren: 1 }))
  const output = execFileSync(process.execPath, [join(here, 'observer.mjs')], {
    env: { ...process.env, CF_ROLE_OBSERVER_CONFIG: config },
    input: JSON.stringify({ hook_event_name: 'SubagentStart', transcript_path: transcript, agent_id: 'child', session_id: 'root' }),
    encoding: 'utf8',
  })
  const context = JSON.parse(output).hookSpecificOutput.additionalContext
  assert.match(context, /CF_OBSERVER_[a-f0-9-]+/)
  assert.equal(context.includes('coding-flow 角色加载标识：'), false)
  assert.equal(context.includes('# 角色'), false)
})
