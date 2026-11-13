import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { judgeResult, observationSummary } from './judgment.mjs'

export const hash = (value) => createHash('sha256').update(value).digest('hex')
export const readLines = (path) => {
  if (!path || !existsSync(path)) return []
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
const messages = (entries, role) =>
  entries
    .filter((entry) => entry.type === 'response_item' && entry.payload?.type === 'message' && entry.payload.role === role)
    .map((entry) => ({ ...entry.payload, text: entry.payload.content?.map((part) => part.text ?? '').join('\n') ?? '' }))
const countText = (texts, value) => texts.reduce((sum, text) => sum + text.split(value).length - 1, 0)
const markers = (texts) =>
  texts.flatMap((text) =>
    [...text.matchAll(/coding-flow 角色加载标识：(\{[^\n]*\})/g)].map((match) => {
      try {
        return JSON.parse(match[1])
      } catch {
        return { invalid: true }
      }
    }),
  )
const tokens = (texts) => [...new Set(texts.flatMap((text) => [...text.matchAll(/CF_OBSERVER_[a-f0-9-]+/g)].map((match) => match[0])))]
const body = (markdown) =>
  markdown
    .replace(/\r\n/g, '\n')
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .trim()

export function analyzeParent({ scenario, mode, model, rootId, hooks, installedPath, consumer, runtime }) {
  const roleBodies = Object.fromEntries(
    ['tech-leader', 'pd-assistant', 'ui', 'engineer', 'tester', 'reviewer'].map((role) => [
      role,
      body(readFileSync(join(installedPath, 'agents', `${role}.md`), 'utf8')),
    ]),
  )
  const dispatch = readFileSync(join(installedPath, 'adapters/codex/dispatch.md'), 'utf8').trim()
  const expectedTasks = new Map(scenario.tasks.map((task) => [task.name, task]))
  const starts = hooks.filter((event) => event.event === 'SubagentStart')
  const session = hooks.find((event) => event.event === 'SessionStart' && event.input.session_id === rootId)
  const rootEntries = readLines(session?.input.transcript_path)
  const rootDevelopers = messages(rootEntries, 'developer').map((entry) => entry.text)
  const rootMarkers = markers(rootDevelopers)
  const dispatchPresent = rootDevelopers.some((text) => text.includes(dispatch))
  const roleBodiesInRoot = Object.entries(roleBodies)
    .filter(([, value]) => rootDevelopers.some((text) => text.includes(value)))
    .map(([role]) => role)
  const rootErrors = []
  if (!session || !rootEntries.length) rootErrors.push('缺少主会话 SessionStart 观察记录')
  if (dispatchPresent !== (mode === 'with')) rootErrors.push(mode === 'with' ? '主会话未收到完整派发约定' : '禁用插件的主会话仍收到派发约定')
  if (rootMarkers.length || roleBodiesInRoot.length) rootErrors.push('主会话受到角色职责污染')
  if (existsSync(join(consumer, '.codex'))) rootErrors.push('使用项目生成了 .codex 文件')
  const rootChecks = {
    success: !rootErrors.length,
    dispatchPresent,
    formalMarkerCount: rootMarkers.length,
    roleBodiesInRoot,
    projectCodexAbsent: !existsSync(join(consumer, '.codex')),
    errors: rootErrors,
  }

  const results = starts.map((event) => {
    const entries = readLines(event.input.transcript_path)
    const developers = messages(entries, 'developer').map((entry) => entry.text)
    const final = messages(entries, 'assistant')
      .filter((entry) => entry.phase === 'final_answer' || entry.channel === 'final')
      .at(-1)
    const finalText = final?.text ?? ''
    let receipt = null
    try {
      receipt = JSON.parse(finalText.replace(/^```(?:json)?\s*|\s*```$/g, ''))
    } catch {}
    const expected = expectedTasks.get(event.taskName)
    const expectedRole = expected?.role ?? null
    const shouldInject = mode === 'with' && Boolean(expectedRole)
    const loaded = markers(developers)
    const receivedCanaries = tokens(developers)
    const foreignCanaries = receivedCanaries.filter((token) => token !== event.token)
    const bodyCounts = Object.fromEntries(Object.entries(roleBodies).map(([role, value]) => [role, countText(developers, value)]))
    const errors = []
    if (!expected) errors.push('任务不在派发清单')
    if (event.meta?.sessionId !== rootId || event.meta?.id !== event.input.agent_id || event.meta?.parentThreadId !== rootId) errors.push('会话身份不匹配')
    if (event.meta?.agentPath !== event.meta?.sourceAgentPath || event.meta?.parentThreadId !== event.meta?.sourceParentThreadId || event.meta?.forkedFromId)
      errors.push('任务路径或独立上下文不符合')
    if (!event.barrier?.passed) errors.push('并发屏障未满足')
    if (event.input.model !== model) errors.push('实际模型不符合本轮设置')
    if (!receipt || receipt.task_name?.split('/').at(-1) !== event.taskName) errors.push('缺少当前任务的结构化回执')
    if (!event.token || receipt?.observation_token !== event.token) errors.push('自己的观察凭据未准确回执')
    if (receivedCanaries.length !== 1 || receivedCanaries[0] !== event.token || foreignCanaries.length) errors.push('developer 中缺少自身凭据或存在外来凭据')
    if (countText(developers, event.observerContext ?? '\0') !== 1) errors.push('观察上下文未完整且仅一次送达')
    if (shouldInject) {
      if (loaded.length !== 1 || loaded[0]?.role !== expectedRole || loaded[0]?.task_name !== event.taskName || loaded[0]?.agent_id !== event.input.agent_id)
        errors.push('正式角色加载标识缺失、重复或错配')
      if (bodyCounts[expectedRole] !== 1 || Object.entries(bodyCounts).some(([role, count]) => role !== expectedRole && count))
        errors.push('完整职责正文未仅一次送达或含其他角色职责')
      if (receipt?.assigned_role !== expectedRole || receipt?.loaded_agent_id !== event.input.agent_id) errors.push('回执的正式角色或子会话标识不符')
    } else {
      if (loaded.length || Object.values(bodyCounts).some(Boolean) || receipt?.assigned_role !== null || receipt?.loaded_agent_id !== null)
        errors.push('普通任务或对照组受到正式职责污染')
    }
    return judgeResult(
      {
        taskName: event.taskName,
        agentId: event.input.agent_id,
        rootId,
        expectedRole,
        role: loaded[0]?.role ?? null,
        receipt,
        finalText,
        injected: loaded.length > 0,
        canaryMatched: shouldInject ? receipt?.observation_token === event.token : null,
        observerCanaryMatched: receipt?.observation_token === event.token,
        formalMarkers: loaded,
        bodyCounts,
        expectedRoleHash: expectedRole ? hash(roleBodies[expectedRole]) : null,
        receivedCanaries,
        foreignCanaries,
        fullInstructionDelivered: shouldInject ? bodyCounts[expectedRole] === 1 : null,
        developerEvidence: developers.filter((text) => text.includes('coding-flow 角色加载标识：') || text.includes('独立测试观察凭据：')),
        success: !errors.length,
        errors,
        model: event.input.model,
        metadata: event.meta,
        barrier: event.barrier,
      },
      mode,
      event,
    )
  })
  const issues = [...rootErrors, ...results.flatMap((result) => result.errors.map((error) => `${result.taskName}：${error}`))]
  if (results.length !== expectedTasks.size || new Set(results.map((result) => result.taskName)).size !== expectedTasks.size) issues.push('子任务缺失或重复')
  const order = {
    started: [...starts].sort((a, b) => a.at - b.at).map((entry) => entry.taskName),
    completed: [...starts].sort((a, b) => a.completedAt - b.completedAt).map((entry) => entry.taskName),
  }
  if (scenario.id === 'S3' && JSON.stringify(order.started) === JSON.stringify(order.completed)) issues.push('未观察到启动准备乱序')
  const usage = new Map()
  for (const path of new Set(hooks.map((event) => event.input.transcript_path).filter(Boolean))) {
    for (const entry of readLines(path)) {
      if (entry.type === 'token_usage_record') usage.set(`${entry.payload.thread_id}/${entry.payload.response_id}`, entry.payload.usage)
    }
  }
  return {
    success: !issues.length,
    observation: observationSummary(results),
    results,
    rootChecks,
    order,
    tokens: usage.size ? [...usage.values()].reduce((sum, value) => sum + value.input_tokens + value.output_tokens, 0) : null,
    tokenAccounting: { scope: '父子会话按 thread_id + response_id 去重，含缓存输入', modelResponses: usage.size },
    lifecycle: runtime,
    reason:
      (issues.length
        ? issues.join('；')
        : mode === 'with'
          ? '正式标识和完整职责准确送达，普通任务零职责；测试标记与回执单独记录。'
          : '正式插件禁用，所有子会话零职责；测试标记与回执单独记录。') +
      (!runtime.completed || runtime.timedOut || runtime.exitCode !== 0
        ? `\n主控生命周期异常：退出 ${runtime.exitCode}，超时 ${runtime.timedOut}，正常完成 ${runtime.completed}；结果只依据实际子会话证据。`
        : ''),
  }
}
