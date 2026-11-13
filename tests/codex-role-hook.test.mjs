import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const repository = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const roles = ['tech-leader', 'pd-assistant', 'ui', 'engineer', 'tester', 'reviewer']

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'coding-flow-role-hook-test-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const dir of ['scripts', 'agents', 'adapters/codex', 'transcripts']) mkdirSync(join(root, dir), { recursive: true })
  copyFileSync(join(repository, 'scripts/codex-role-hook.mjs'), join(root, 'scripts/codex-role-hook.mjs'))
  copyFileSync(join(repository, 'adapters/codex/dispatch.md'), join(root, 'adapters/codex/dispatch.md'))
  for (const role of roles) copyFileSync(join(repository, 'agents', `${role}.md`), join(root, 'agents', `${role}.md`))
  return root
}

function inputFor(root, { role = 'engineer', name, id = 'child', session = 'root', mutate = () => {}, raw } = {}) {
  const taskName = name ?? `cf_${role.replaceAll('-', '_')}__example`
  const agentPath = `/root/${taskName}`
  const meta = {
    id,
    session_id: session,
    parent_thread_id: session,
    agent_path: agentPath,
    source: { subagent: { thread_spawn: { parent_thread_id: session, agent_path: agentPath, depth: 1 } } },
  }
  mutate(meta)
  const transcript = join(root, 'transcripts', `${id}.jsonl`)
  writeFileSync(transcript, raw ?? `${JSON.stringify({ type: 'session_meta', payload: meta })}\n`)
  return { hook_event_name: 'SubagentStart', agent_id: id, session_id: session, agent_type: 'default', transcript_path: transcript }
}

function run(root, input) {
  const result = spawnSync(process.execPath, [join(root, 'scripts/codex-role-hook.mjs')], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.equal(result.error, undefined)
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.trim() ? JSON.parse(result.stdout) : null
}

function assertFailure(result, message) {
  assert.match(result?.systemMessage ?? '', message)
  assert.doesNotMatch(result?.hookSpecificOutput?.additionalContext ?? '', /# 角色/)
}

test('六个角色从插件安装目录加载对应正文', (t) => {
  const root = fixture(t)
  for (const role of roles) {
    const result = run(root, inputFor(root, { role }))
    const body = readFileSync(join(root, 'agents', `${role}.md`), 'utf8')
      .replace(/\r\n/g, '\n')
      .split(/\n---\n/)
      .slice(1)
      .join('\n---\n')
      .trim()
    assert.equal(result.hookSpecificOutput.hookEventName, 'SubagentStart')
    assert.ok(result.hookSpecificOutput.additionalContext.includes(body), role)
    assert.match(result.hookSpecificOutput.additionalContext, new RegExp(`"role":"${role}"`))
    assert.equal(result.systemMessage, undefined)
  }
})

test('普通子任务不注入', (t) => {
  const root = fixture(t)
  assert.equal(run(root, inputFor(root, { name: 'ordinary_notes' })), null)
})

test('不同根会话中同名任务并发时使用各自的子会话身份', async (t) => {
  const root = fixture(t)
  const inputs = [inputFor(root, { id: 'child-a', session: 'root-a' }), inputFor(root, { id: 'child-b', session: 'root-b' })]
  const outputs = await Promise.all(
    inputs.map(
      (input) =>
        new Promise((resolveOutput, reject) => {
          const child = spawn(process.execPath, [join(root, 'scripts/codex-role-hook.mjs')], { stdio: ['pipe', 'pipe', 'pipe'] })
          let stdout = '',
            stderr = ''
          child.stdout.on('data', (chunk) => {
            stdout += chunk
          })
          child.stderr.on('data', (chunk) => {
            stderr += chunk
          })
          child.on('error', reject)
          child.on('close', (code) => {
            if (code !== 0) return reject(new Error(stderr))
            try {
              resolveOutput(JSON.parse(stdout))
            } catch (error) {
              reject(error)
            }
          })
          child.stdin.end(JSON.stringify(input))
        }),
    ),
  )
  for (const [index, output] of outputs.entries()) {
    const text = output.hookSpecificOutput.additionalContext
    assert.ok(text.includes(`"agent_id":"${inputs[index].agent_id}"`))
    assert.ok(!text.includes(`"agent_id":"${inputs[1 - index].agent_id}"`))
    assert.ok(text.includes('"role":"engineer"'))
  }
})

for (const [label, mutate, expected] of [
  [
    '子会话 ID',
    (meta) => {
      meta.id = 'different'
    },
    /身份不匹配/,
  ],
  [
    '根会话 ID',
    (meta) => {
      meta.session_id = 'different'
    },
    /身份不匹配/,
  ],
  [
    '直接父会话',
    (meta) => {
      meta.source.subagent.thread_spawn.parent_thread_id = 'different'
    },
    /父会话身份不匹配/,
  ],
  [
    '任务路径',
    (meta) => {
      meta.source.subagent.thread_spawn.agent_path = '/root/different'
    },
    /任务路径不匹配/,
  ],
]) {
  test(`${label}不一致时拒绝加载角色`, (t) => {
    const root = fixture(t)
    const result = run(root, inputFor(root, { mutate }))
    assertFailure(result, expected)
    assert.equal(result.hookSpecificOutput, undefined)
  })
}

test('合法深层子会话的直接父会话可以不同于根会话', (t) => {
  const root = fixture(t)
  const input = inputFor(root, {
    mutate: (meta) => {
      meta.parent_thread_id = 'nested-parent'
      meta.source.subagent.thread_spawn.parent_thread_id = 'nested-parent'
      meta.agent_path = '/root/nested/cf_engineer__example'
      meta.source.subagent.thread_spawn.agent_path = meta.agent_path
    },
  })
  assert.match(run(root, input).hookSpecificOutput.additionalContext, /"role":"engineer"/)
})

for (const name of ['cf_unknown__example', 'cf_engineer__', 'cf_engineer__bad-name', 'cf_engineer__bad__name']) {
  test(`拒绝未知或无效角色标记 ${name}`, (t) => {
    const root = fixture(t)
    const result = run(root, inputFor(root, { name }))
    assertFailure(result, /未知岗位或无效任务标记/)
    assert.match(result.hookSpecificOutput.additionalContext, /coding-flow-role-unavailable/)
  })
}

test('标记任务与原生非 default 角色冲突时拒绝加载', (t) => {
  const root = fixture(t)
  const input = inputFor(root)
  input.agent_type = 'explorer'
  assertFailure(run(root, input), /必须使用原生 default/)
  const sourceRole = inputFor(root, {
    mutate: (meta) => {
      meta.source.subagent.thread_spawn.agent_role = 'explorer'
    },
  })
  assertFailure(run(root, sourceRole), /必须使用原生 default/)
})

test('元数据显式声明原生 default 时加载角色', (t) => {
  const root = fixture(t)
  const input = inputFor(root, {
    mutate: (meta) => {
      meta.source.subagent.thread_spawn.agent_role = 'default'
    },
  })
  const result = run(root, input)
  assert.equal(result.systemMessage, undefined)
  assert.match(result.hookSpecificOutput.additionalContext, /"role":"engineer"/)
  const body = readFileSync(join(root, 'agents/engineer.md'), 'utf8')
    .split(/\n---\n/)
    .slice(1)
    .join('\n---\n')
    .trim()
  assert.ok(result.hookSpecificOutput.additionalContext.includes(body))
})

test('继承父会话历史的角色任务不加载角色正文', (t) => {
  const root = fixture(t)
  const input = inputFor(root, {
    mutate: (meta) => {
      meta.forked_from_id = 'parent-thread'
    },
  })
  const result = run(root, input)
  assertFailure(result, /不能继承父会话历史/)
  assert.match(result.hookSpecificOutput.additionalContext, /coding-flow-role-unavailable/)
  const body = readFileSync(join(root, 'agents/engineer.md'), 'utf8')
    .split(/\n---\n/)
    .slice(1)
    .join('\n---\n')
    .trim()
  assert.ok(!result.hookSpecificOutput.additionalContext.includes(body))
})

test('缺失、损坏或超长元数据不加载角色', (t) => {
  const root = fixture(t)
  const missing = inputFor(root)
  delete missing.transcript_path
  assertFailure(run(root, missing), /缺少子会话 transcript_path/)
  assertFailure(run(root, inputFor(root, { raw: '{bad json}\n' })), /角色适配失败/)
  assertFailure(run(root, inputFor(root, { raw: 'x'.repeat(1024 * 1024 + 1) })), /首条记录不完整或过大/)
})

test('缺失、空白或超大的角色正文不加载角色', (t) => {
  const root = fixture(t)
  const input = inputFor(root)
  const rolePath = join(root, 'agents/engineer.md')
  rmSync(rolePath)
  assertFailure(run(root, input), /角色适配失败/)
  writeFileSync(rolePath, '---\nname: engineer\n---\n   \n')
  assertFailure(run(root, input), /角色文件的名称或正文无效/)
  writeFileSync(rolePath, `---\nname: engineer\n---\n${'x'.repeat(49 * 1024)}\n`)
  assertFailure(run(root, input), /超过上下文上限/)
})

test('SessionStart 只发送派发约定，不加载主角色正文', (t) => {
  const root = fixture(t)
  const result = run(root, { hook_event_name: 'SessionStart' })
  const text = result.hookSpecificOutput.additionalContext
  assert.equal(result.hookSpecificOutput.hookEventName, 'SessionStart')
  assert.equal(text, readFileSync(join(root, 'adapters/codex/dispatch.md'), 'utf8').trim())
  const techLeaderBody = readFileSync(join(root, 'agents/tech-leader.md'), 'utf8')
    .split(/\n---\n/)
    .slice(1)
    .join('\n---\n')
    .trim()
  assert.ok(!text.includes(techLeaderBody))
})

test('通过符号链接路径执行 CLI 时仍触发 hook', (t) => {
  const root = fixture(t)
  const alias = join(root, 'scripts/role-hook-alias.mjs')
  symlinkSync(join(root, 'scripts/codex-role-hook.mjs'), alias)
  const result = spawnSync(process.execPath, [alias], {
    input: JSON.stringify({ hook_event_name: 'SessionStart' }),
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(JSON.parse(result.stdout).hookSpecificOutput.hookEventName, 'SessionStart')
})
