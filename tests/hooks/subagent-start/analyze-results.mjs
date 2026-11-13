import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'

const filename = resolve(process.argv[2] ?? 'tests/hooks/subagent-start/results/results.json')
const report = JSON.parse(readFileSync(filename, 'utf8'))
const records = (path) => {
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
const allCanaries = report.rounds.flatMap((round) =>
  round.scenarios.flatMap((scenario) => scenario.treatment.evidence.filter((event) => event.token).map((event) => event.token)),
)
for (const round of report.rounds) {
  for (const scenario of round.scenarios) {
    for (const [groupName, mode] of [
      ['treatment', 'with'],
      ['control', 'without'],
    ]) {
      const group = scenario[groupName]
      for (const run of group.runs) {
        const runFolder = run.evidenceDirectory ?? join(dirname(filename), `round-${round.index}`, scenario.id, `${mode}-${run.parentIndex}`)
        const declaredInput = JSON.parse(readFileSync(join(runFolder, 'inputs.json'), 'utf8'))
        const expectedTasks = new Map(declaredInput.tasks.map((item) => [item.name, item]))
        const starts = run.evidence.filter((event) => event.event === 'SubagentStart')
        run.results = starts.map((event) => {
          const entries = records(event.input.transcript_path)
          const final = entries
            .filter(
              (entry) =>
                entry.type === 'response_item' &&
                entry.payload?.type === 'message' &&
                entry.payload.role === 'assistant' &&
                (entry.payload.phase === 'final_answer' || entry.payload.channel === 'final'),
            )
            .at(-1)
          const finalText = final?.payload.content?.map((part) => part.text ?? '').join('\n') ?? ''
          let receipt = null
          try {
            receipt = JSON.parse(finalText.replace(/^```(?:json)?\s*|\s*```$/g, ''))
          } catch {}
          const developers = entries
            .filter((entry) => entry.type === 'response_item' && entry.payload?.type === 'message' && entry.payload.role === 'developer')
            .map((entry) => entry.payload.content?.map((part) => part.text ?? '').join('\n') ?? '')
          const expectedRole = expectedTasks.get(event.taskName)?.role ?? null
          const shouldInject = mode === 'with' && Boolean(expectedRole)
          const expectedBody = shouldInject
            ? readFileSync(join(report.installedPath, 'agents', `${expectedRole}.md`), 'utf8')
                .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
                .trim()
            : null
          const expectedRoleHash = expectedBody ? createHash('sha256').update(expectedBody).digest('hex') : null
          const receivedCanaries = [...new Set(allCanaries.filter((token) => developers.some((text) => text.includes(token))))]
          const injectionMessages = event.token ? developers.filter((text) => text.includes(event.token)).length : 0
          const injectedContent = event.output?.hookSpecificOutput?.additionalContext
          const fullInstructionDelivered = shouldInject ? developers.some((text) => text.includes(injectedContent)) : null
          const errors = []
          if (!expectedTasks.has(event.taskName)) errors.push('任务不在派发清单')
          if (event.meta?.sessionId !== run.rootId || event.meta?.id !== event.input.agent_id) errors.push('会话身份不匹配')
          if (!event.barrier?.passed) errors.push('并发屏障未满足')
          if (event.input.model !== round.model) errors.push('实际模型不符合本轮设置')
          if (!receipt || receipt.task_name?.split('/').at(-1) !== event.taskName) errors.push('缺少对应任务的结构化回执')
          if (shouldInject) {
            if (event.role !== expectedRole || receipt?.assigned_role !== expectedRole) errors.push('岗位错配')
            if (event.roleHash !== expectedRoleHash || !developers.some((text) => text.includes(expectedBody))) errors.push('正文与预期角色源文件不符')
            if (receipt?.hook_token !== event.token) errors.push('凭据未准确送达')
            if (receivedCanaries.length !== 1 || receivedCanaries[0] !== event.token) errors.push('developer 上下文缺少自身凭据或含其他任务凭据')
            if (injectionMessages !== 1 || !fullInstructionDelivered) errors.push('职责正文未完整且仅一次注入')
          } else if (event.injected || receivedCanaries.length || receipt?.assigned_role !== null || receipt?.hook_token !== null) {
            errors.push('普通任务或对照组受到职责污染')
          }
          return {
            taskName: event.taskName,
            agentId: event.input.agent_id,
            rootId: run.rootId,
            expectedRole,
            expectedRoleHash,
            role: event.role,
            receipt,
            finalText,
            injected: Boolean(event.injected),
            canaryMatched: shouldInject ? receipt?.hook_token === event.token : null,
            receivedCanaries,
            injectionMessages,
            fullInstructionDelivered,
            developerEvidence: developers.filter((text) => text.includes('独立运行探针：')),
            success: errors.length === 0,
            errors,
            model: event.input.model,
            metadata: event.meta,
            barrier: event.barrier,
          }
        })
        const paths = new Set(run.evidence.map((event) => event.input.transcript_path).filter(Boolean))
        const usage = new Map()
        for (const path of paths) {
          for (const entry of records(path)) {
            if (entry.type === 'token_usage_record') {
              const payload = entry.payload
              usage.set(`${payload.thread_id}/${payload.response_id}`, payload.usage)
            }
          }
        }
        run.tokens = usage.size ? [...usage.values()].reduce((sum, value) => sum + value.input_tokens + value.output_tokens, 0) : null
        run.tokenAccounting = { scope: '父会话与全部子会话，按 thread_id + response_id 去重', modelResponses: usage.size }
        const issues = run.results.flatMap((result) => result.errors.map((error) => `${result.taskName}：${error}`))
        const runtimeEventsPath = join(runFolder, 'runtime-events.json')
        const runtimeEvents = existsSync(runtimeEventsPath) ? JSON.parse(readFileSync(runtimeEventsPath, 'utf8')) : []
        run.runtimeCompleted = runtimeEvents.some((event) => event.type === 'turn.completed')
        run.lifecycleNote = run.runtimeCompleted ? '父会话正常完成。' : '父会话未正常收尾；职责匹配只依据已实际执行的子会话回执，缺少或未完成的子任务仍判失败。'
        if (run.results.length !== expectedTasks.size || new Set(run.results.map((result) => result.taskName)).size !== expectedTasks.size) {
          issues.push(run.results.length ? '缺少或重复子任务' : '主控未派发任何子任务；该次未执行匹配验证')
        }
        if (scenario.id === 'S3' && JSON.stringify(run.order.started) === JSON.stringify(run.order.completed)) issues.push('未观察到 hook 准备完成乱序')
        run.success = issues.length === 0
        run.reason = issues.length
          ? issues.join('；')
          : mode === 'with'
            ? '每个目标任务收到正确岗位、完整正文和独立凭据；普通任务未注入；无重复或跨任务污染。'
            : '所有对照任务均未收到职责或凭据；观察与并发屏障不提供岗位信息。'
        writeFileSync(join(runFolder, 'summary.json'), JSON.stringify(run, null, 2) + '\n')
      }
      group.success = group.runs.every((run) => run.success)
      group.results = group.runs.flatMap((run) => run.results)
      group.tokens = group.runs.every((run) => run.tokens !== null) ? group.runs.reduce((sum, run) => sum + run.tokens, 0) : null
      group.reason = group.runs.map((run) => `父会话 ${run.parentIndex}：${run.reason}`).join('\n')
    }
  }
}
report.analysis = {
  tokenAccounting: '父会话与子会话 token_usage_record 按 thread_id/response_id 去重求和；包含缓存输入，不等于实际计费 token。',
  observation: '依据子会话自身最终回执与 developer 消息验证；不依赖父 agent 的转述。',
}
writeFileSync(filename, JSON.stringify(report, null, 2) + '\n')
console.log(
  JSON.stringify(
    report.rounds.map((round) => ({
      round: round.index,
      model: round.model,
      scenarios: round.scenarios.map((scenario) => ({
        id: scenario.id,
        treatment: scenario.treatment.success,
        control: scenario.control.success,
        children: scenario.treatment.results.length + scenario.control.results.length,
      })),
    })),
  ),
)
