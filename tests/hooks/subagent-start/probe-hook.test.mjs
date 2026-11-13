import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const hook = join(dirname(fileURLToPath(import.meta.url)), 'probe-hook.mjs')
const roleBody = '你是一位工程师，负责实现功能。'

function runHook(t, { mutateMeta = () => {}, mutateInput = () => {}, transcript = true } = {}) {
  const fixture = mkdtempSync(join(tmpdir(), 'coding-flow-probe-test-'))
  t.after(() => rmSync(fixture, { recursive: true, force: true }))
  const output = join(fixture, 'output')
  const plugin = join(fixture, 'plugin')
  mkdirSync(output)
  mkdirSync(join(plugin, 'agents'), { recursive: true })
  writeFileSync(join(plugin, 'agents', 'engineer.md'), `---\nname: engineer\n---\n${roleBody}\n`)
  const config = join(fixture, 'config.json')
  writeFileSync(config, JSON.stringify({ mode: 'with', output, expectedChildren: 1, delays: {} }))

  const path = join(fixture, 'transcript.jsonl')
  const meta = {
    id: 'child-id',
    session_id: 'root-id',
    parent_thread_id: 'root-id',
    agent_path: '/cf_engineer__example',
    source: { subagent: { thread_spawn: { parent_thread_id: 'root-id', agent_path: '/cf_engineer__example', depth: 1 } } },
  }
  mutateMeta(meta)
  if (transcript) writeFileSync(path, JSON.stringify({ type: 'session_meta', payload: meta }) + '\n')
  const input = { hook_event_name: 'SubagentStart', agent_id: 'child-id', session_id: 'root-id', transcript_path: path }
  mutateInput(input)
  const result = spawnSync(process.execPath, [hook], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    env: { ...process.env, CF_PROBE_CONFIG: config, PLUGIN_ROOT: plugin },
    timeout: 5000,
  })
  assert.equal(result.error, undefined)
  assert.equal(result.status, 0, result.stderr)
  const entries = readFileSync(join(output, 'hook-events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
  assert.equal(entries.length, 1)
  return { entry: entries[0], stdout: result.stdout.trim(), plugin }
}

for (const [name, options] of [
  [
    '子会话 ID 不一致',
    {
      mutateMeta: (meta) => {
        meta.id = 'other-child'
      },
    },
  ],
  [
    '根会话 ID 不一致',
    {
      mutateMeta: (meta) => {
        meta.session_id = 'other-root'
      },
    },
  ],
  [
    '直接父会话 ID 不一致',
    {
      mutateMeta: (meta) => {
        meta.source.subagent.thread_spawn.parent_thread_id = 'other-parent'
      },
    },
  ],
  [
    '任务路径不一致',
    {
      mutateMeta: (meta) => {
        meta.source.subagent.thread_spawn.agent_path = '/cf_engineer__other'
      },
    },
  ],
  [
    '缺少 transcript 路径',
    {
      mutateInput: (input) => {
        delete input.transcript_path
      },
    },
  ],
  ['transcript 文件不存在', { transcript: false }],
]) {
  test(name, (t) => {
    const { entry, stdout } = runHook(t, options)
    assert.equal(entry.injected, false)
    assert.ok(entry.error)
    assert.equal(JSON.parse(stdout).hookSpecificOutput, undefined)
    assert.equal(entry.token, undefined)
  })
}

for (const taskName of ['cf_unknown__example', 'ordinary_notes']) {
  test(`未识别的任务 ${taskName} 不注入`, (t) => {
    const { entry, stdout } = runHook(t, {
      mutateMeta: (meta) => {
        meta.agent_path = `/${taskName}`
        meta.source.subagent.thread_spawn.agent_path = meta.agent_path
      },
    })
    assert.equal(entry.taskName, taskName)
    assert.equal(entry.role, null)
    assert.equal(entry.injected, false)
    assert.equal(entry.token, undefined)
    assert.equal(stdout, '')
  })
}

test('合法的深层子会话按任务身份注入源文件正文和随机凭据', (t) => {
  const { entry, stdout, plugin } = runHook(t, {
    mutateMeta: (meta) => {
      meta.parent_thread_id = 'direct-parent-id'
      meta.source.subagent.thread_spawn.parent_thread_id = 'direct-parent-id'
      meta.agent_path = '/parent/cf_engineer__example'
      meta.source.subagent.thread_spawn.agent_path = meta.agent_path
      meta.source.subagent.thread_spawn.depth = 2
    },
  })
  const output = JSON.parse(stdout).hookSpecificOutput
  assert.equal(output.hookEventName, 'SubagentStart')
  assert.equal(entry.meta.sessionId, 'root-id')
  assert.equal(entry.meta.parentThreadId, 'direct-parent-id')
  assert.equal(entry.taskName, 'cf_engineer__example')
  assert.equal(entry.role, 'engineer')
  assert.equal(entry.injected, true)
  assert.equal(entry.roleSource, join(plugin, 'agents', 'engineer.md'))
  assert.ok(output.additionalContext.startsWith(roleBody))
  assert.ok(typeof entry.token === 'string' && entry.token.length > 0)
  assert.ok(output.additionalContext.includes(entry.token))
  assert.equal(output.additionalContext.includes('name: engineer'), false)
})
