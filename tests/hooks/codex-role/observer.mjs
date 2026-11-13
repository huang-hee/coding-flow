import { appendFileSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

const input = JSON.parse(readFileSync(0, 'utf8'))
const config = JSON.parse(readFileSync(process.env.CF_ROLE_OBSERVER_CONFIG, 'utf8'))
const startedAt = Date.now()
const safeInput = Object.fromEntries(
  ['hook_event_name', 'session_id', 'agent_id', 'agent_type', 'model', 'transcript_path', 'cwd'].filter((key) => key in input).map((key) => [key, input[key]]),
)
const log = (entry) => appendFileSync(join(config.output, 'observer-events.jsonl'), JSON.stringify(entry) + '\n')
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const record = { event: input.hook_event_name, at: startedAt, input: safeInput }

if (input.hook_event_name === 'SubagentStart') {
  try {
    const first = readFileSync(input.transcript_path, 'utf8').split('\n').find(Boolean)
    const entry = JSON.parse(first)
    const meta = entry.payload
    const source = meta?.source?.subagent?.thread_spawn
    if (entry.type !== 'session_meta' || !source || meta.id !== input.agent_id || meta.session_id !== input.session_id) {
      throw new Error('观察器无法核对子会话身份')
    }
    const taskName = meta.agent_path.split('/').at(-1)
    record.taskName = taskName
    record.meta = {
      id: meta.id,
      sessionId: meta.session_id,
      parentThreadId: meta.parent_thread_id,
      agentPath: meta.agent_path,
      forkedFromId: meta.forked_from_id ?? null,
      sourceParentThreadId: source.parent_thread_id,
      sourceAgentPath: source.agent_path,
    }
    const token = `CF_OBSERVER_${randomUUID()}`
    record.token = token
    const identity = createHash('sha256').update(`${input.session_id}/${input.agent_id}`).digest('hex')
    writeFileSync(join(config.output, `ready-${identity}.json`), JSON.stringify({ root: input.session_id, agent: input.agent_id, taskName }))
    const barrierStart = Date.now()
    let ready = []
    do {
      ready = readdirSync(config.output)
        .filter((name) => name.startsWith('ready-') && name.endsWith('.json'))
        .flatMap((name) => {
          try {
            return [JSON.parse(readFileSync(join(config.output, name), 'utf8'))]
          } catch {
            return []
          }
        })
        .filter((item) => item.root === input.session_id)
      if (ready.length >= config.expectedChildren) break
      await pause(100)
    } while (Date.now() - barrierStart < 65000)
    record.barrier = { expected: config.expectedChildren, observed: ready.length, passed: ready.length >= config.expectedChildren }
    record.delayMs = config.delays?.[taskName] ?? 0
    await pause(record.delayMs)
    record.observerContext =
      `独立测试观察凭据：${JSON.stringify({ task_name: taskName, agent_id: input.agent_id, observation_token: token })}。` +
      '该凭据只用于证明当前子会话的观察消息送达，不提供岗位职责，不是 coding-flow 角色加载标识。'
  } catch (error) {
    record.error = error.message
  }
}
record.completedAt = Date.now()
record.elapsedMs = record.completedAt - startedAt
log(record)
if (record.observerContext) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: record.observerContext } }) + '\n')
}
