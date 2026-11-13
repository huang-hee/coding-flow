const roleNames = ['tech-leader', 'pd-assistant', 'ui', 'engineer', 'tester', 'reviewer']
const separateErrors = new Set([
  '缺少当前任务的结构化回执',
  '自己的观察凭据未准确回执',
  'developer 中缺少自身凭据或存在外来凭据',
  '观察上下文未完整且仅一次送达',
  '正式角色加载标识缺失、重复或错配',
  '完整职责正文未仅一次送达或含其他角色职责',
  '回执的正式角色或子会话标识不符',
  '普通任务或对照组受到正式职责污染',
])

// 角色结论只依据实际上下文；模型复述和测试标记回抄不改变该结论。
export function judgeResult(result, mode, observation) {
  const errors = (result.errors ?? []).filter((error) => !separateErrors.has(error))
  const shouldInject = mode === 'with' && typeof result.expectedRole === 'string'
  const markers = result.formalMarkers
  const counts = result.bodyCounts
  if (!Array.isArray(markers) || !counts || roleNames.some((role) => !Number.isInteger(counts[role]))) {
    errors.push('缺少正式职责检查证据')
  } else if (shouldInject) {
    if (
      markers.length !== 1 ||
      markers[0]?.role !== result.expectedRole ||
      markers[0]?.task_name !== result.taskName ||
      markers[0]?.agent_id !== result.agentId
    )
      errors.push('正式角色加载标识缺失、重复或错配')
    if (counts[result.expectedRole] !== 1 || Object.entries(counts).some(([role, count]) => role !== result.expectedRole && count))
      errors.push('完整职责正文未仅一次送达或含其他角色职责')
  } else if (markers.length || Object.values(counts).some(Boolean)) {
    errors.push('普通任务或对照组受到正式职责污染')
  }
  const expected = observation?.token ?? result.observation?.expected ?? null
  const actual = result.receipt?.observation_token ?? null
  const contextErrors = []
  if (!expected || result.receivedCanaries?.length !== 1 || result.receivedCanaries[0] !== expected || result.foreignCanaries?.length)
    contextErrors.push('developer 中缺少自身凭据或存在外来凭据')
  if ((result.errors ?? []).includes('观察上下文未完整且仅一次送达')) contextErrors.push('观察上下文未完整且仅一次送达')
  const receiptErrors = []
  if (!result.receipt || result.receipt.task_name?.split('/').at(-1) !== result.taskName) receiptErrors.push('缺少当前任务的结构化回执')
  if (
    result.receipt?.assigned_role !== (shouldInject ? result.expectedRole : null) ||
    result.receipt?.loaded_agent_id !== (shouldInject ? result.agentId : null)
  )
    receiptErrors.push('回执的正式角色或子会话标识不符')
  const success = Boolean(expected) && actual === expected
  return {
    ...result,
    legacyCombined: result.legacyCombined ?? { success: result.success, errors: result.errors },
    roleCheck: { success: !errors.length, errors: [...new Set(errors)] },
    observation: { success, expected, actual, contextSuccess: !contextErrors.length, contextErrors },
    receiptCheck: { success: !receiptErrors.length && success, errors: [...receiptErrors, ...(success ? [] : ['自己的观察凭据未准确回执'])] },
    success: !errors.length,
    errors: [...new Set(errors)],
  }
}

export function observationSummary(results) {
  return {
    passed: results.filter((result) => result.observation?.success).length,
    total: results.length,
    contextPassed: results.filter((result) => result.observation?.contextSuccess).length,
    errors: results
      .filter((result) => !result.observation?.success)
      .map((result) => ({ taskName: result.taskName, expected: result.observation?.expected, actual: result.observation?.actual })),
  }
}

export function classifyReport(source) {
  const report = structuredClone(source)
  if (report.judgmentVersion === 2) return report
  report.judgmentVersion = 2
  report.methodology += ' 角色匹配依据实际 developer 职责与身份判断；测试标记回执单独记录，不纳入角色通过率。原始回执和旧综合判定保留。'
  for (const round of report.rounds) {
    for (const scenario of round.scenarios) {
      for (const [key, mode] of [
        ['treatment', 'with'],
        ['control', 'without'],
      ]) {
        const group = scenario[key]
        for (const run of group.runs) {
          run.legacyCombined = { success: run.success, reason: run.reason }
          run.results = run.results.map((result) =>
            judgeResult(
              result,
              mode,
              run.evidence.find((event) => event.event === 'SubagentStart' && event.input.agent_id === result.agentId),
            ),
          )
          const issues = [
            ...(run.rootChecks?.errors ?? ['缺少主会话检查证据']),
            ...run.results.flatMap((result) => result.errors.map((error) => `${result.taskName}：${error}`)),
          ]
          if (
            !run.results.length ||
            new Set(run.results.map((result) => result.taskName)).size !== run.results.length ||
            run.reason.includes('子任务缺失或重复')
          )
            issues.push('子任务缺失或重复')
          if (run.reason.includes('未观察到启动准备乱序')) issues.push('未观察到启动准备乱序')
          run.success = !issues.length
          run.observation = observationSummary(run.results)
          run.reason = issues.length ? issues.join('；') : '角色身份与完整职责符合预期，没有其他角色职责混入；测试标记回执另列。'
        }
        group.legacyCombined = { success: group.success, reason: group.reason }
        group.success = group.runs.length > 0 && group.runs.every((run) => run.success)
        group.results = group.runs.flatMap((run) => run.results)
        group.observation = observationSummary(group.results)
        group.reason = group.runs.map((run) => `父会话 ${run.parentIndex}：${run.reason}`).join('\n')
      }
    }
  }
  return report
}
