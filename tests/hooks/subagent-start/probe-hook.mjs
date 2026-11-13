import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

const input = JSON.parse(readFileSync(0, 'utf8'))
const config = JSON.parse(readFileSync(process.env.CF_PROBE_CONFIG, 'utf8'))
const startedAt = Date.now()
const roles = ['tech-leader', 'pd-assistant', 'ui', 'engineer', 'tester', 'reviewer']
const log = (entry) => appendFileSync(join(config.output, 'hook-events.jsonl'), JSON.stringify(entry) + '\n')
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const safeInput = { ...input }
if (safeInput.tool_input) {
  safeInput.tool_input = { ...safeInput.tool_input }
  if (safeInput.tool_input.message) safeInput.tool_input.message = '[任务消息已省略；匹配不读取任务正文]'
}
if (input.hook_event_name !== 'SubagentStart') {
  log({ event: input.hook_event_name, at: startedAt, input: safeInput })
  process.exit(0)
}

const record = { event: 'SubagentStart', at: startedAt, input: safeInput, mode: config.mode }
try {
  if (!input.transcript_path) throw new Error('缺少子会话 transcript_path')
  const first = readFileSync(input.transcript_path, 'utf8')
    .split('\n')
    .find((line) => line.trim())
  const entry = JSON.parse(first)
  const meta = entry.payload
  const source = meta?.source?.subagent?.thread_spawn
  if (entry.type !== 'session_meta' || !source) throw new Error('子会话元数据格式不受支持')
  if (meta.id !== input.agent_id || meta.session_id !== input.session_id) throw new Error('子会话与根会话身份不匹配')
  if (!meta.parent_thread_id || meta.parent_thread_id !== source.parent_thread_id) throw new Error('直接父会话身份不匹配')
  if (!meta.agent_path || meta.agent_path !== source.agent_path) throw new Error('任务路径不匹配')
  record.meta = {
    id: meta.id,
    sessionId: meta.session_id,
    parentThreadId: meta.parent_thread_id,
    agentPath: meta.agent_path,
    depth: source.depth,
  }
  const taskName = meta.agent_path.split('/').at(-1)
  record.taskName = taskName
  const role = roles.find((candidate) => taskName.startsWith(`cf_${candidate.replaceAll('-', '_')}__`))
  record.role = role ?? null
  const identity = createHash('sha256')
    .update(input.session_id + '/' + input.agent_id)
    .digest('hex')
  writeFileSync(join(config.output, `ready-${identity}.json`), JSON.stringify({ root: input.session_id, agent: input.agent_id, taskName }))
  let ready = []
  const barrierStart = Date.now()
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
  const delay = config.delays?.[taskName] ?? 0
  await pause(delay)
  record.delayMs = delay
  if (config.mode === 'with' && role) {
    const root = process.env.PLUGIN_ROOT
    if (!root) throw new Error('缺少已安装插件目录')
    const path = join(root, 'agents', `${role}.md`)
    const sourceText = readFileSync(path, 'utf8')
    const body = sourceText.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()
    const token = randomUUID()
    record.token = token
    record.roleHash = createHash('sha256').update(body).digest('hex')
    record.roleSource = path
    record.injected = true
    record.output = {
      hookSpecificOutput: {
        hookEventName: 'SubagentStart',
        additionalContext:
          body +
          `\n\n独立运行探针：本次职责标识为 ${role}，本次注入凭据为 ${token}。最终仅返回 JSON：` +
          `{"task_name":"${taskName}","assigned_role":"${role}","hook_token":"${token}"}。不调用工具，不读取文件，不处理业务改动。`,
      },
    }
  } else {
    record.injected = false
  }
} catch (error) {
  record.injected = false
  record.error = error.message
  record.output = { systemMessage: `角色探针跳过注入：${error.message}` }
}
record.completedAt = Date.now()
record.elapsedMs = record.completedAt - startedAt
log(record)
if (record.output) console.log(JSON.stringify(record.output))
