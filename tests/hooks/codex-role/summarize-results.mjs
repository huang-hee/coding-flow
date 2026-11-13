import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { classifyReport } from './judgment.mjs'

const path = resolve(process.argv[2] ?? '')
if (!process.argv[2]) throw new Error('用法：node summarize-results.mjs <results.json>')
const report = classifyReport(JSON.parse(readFileSync(path, 'utf8')))
const isFormalDelivery = (result) => {
  const marker = result.formalMarkers?.[0]
  return (
    result.formalMarkers?.length === 1 &&
    marker.role === result.expectedRole &&
    marker.task_name === result.taskName &&
    marker.agent_id === result.agentId &&
    result.bodyCounts?.[result.expectedRole] === 1 &&
    Object.entries(result.bodyCounts ?? {}).every(([role, count]) => role === result.expectedRole || count === 0)
  )
}
const hasNoFormalRole = (result) => result.formalMarkers?.length === 0 && Object.values(result.bodyCounts ?? {}).every((count) => count === 0)
const ratio = (entries, predicate) => ({ passed: entries.filter(predicate).length, total: entries.length })
const format = (value) => `${value.passed}/${value.total}`
const summarize = (rounds) => {
  const scenarios = rounds.flatMap((round) => round.scenarios)
  const treatment = scenarios.flatMap((scenario) => scenario.treatment.results)
  const control = scenarios.flatMap((scenario) => scenario.control.results)
  const all = [...treatment, ...control]
  const roles = treatment.filter((result) => typeof result.expectedRole === 'string')
  const ordinary = treatment.filter((result) => result.expectedRole === null)
  const runs = scenarios.flatMap((scenario) => [...scenario.treatment.runs, ...scenario.control.runs])
  return {
    scenarios: scenarios.length,
    treatmentRoleMatching: ratio(scenarios, (scenario) => scenario.treatment.success),
    controlRoleMatching: ratio(scenarios, (scenario) => scenario.control.success),
    formalDeveloperDelivery: ratio(roles, isFormalDelivery),
    ordinaryDeveloperZeroRole: ratio(ordinary, hasNoFormalRole),
    controlDeveloperZeroRole: ratio(control, hasNoFormalRole),
    observerDeveloperIsolation: ratio(all, (result) => result.receivedCanaries?.length === 1 && result.foreignCanaries?.length === 0),
    observerReceiptAccuracy: ratio(all, (result) => result.observerCanaryMatched === true),
    sessionStartChecks: ratio(runs, (run) => run.rootChecks.success),
    lifecycleAnomalies: runs
      .filter((run) => !run.lifecycle.completed || run.lifecycle.timedOut || run.lifecycle.exitCode !== 0)
      .map((run) => ({ rootId: run.rootId, ...run.lifecycle })),
  }
}
const allObservedTokens = new Set(
  report.rounds.flatMap((round) =>
    round.scenarios.flatMap((scenario) =>
      ['treatment', 'control'].flatMap((group) => scenario[group].evidence.filter((event) => event.token).map((event) => event.token)),
    ),
  ),
)
const failures = report.rounds.flatMap((round) =>
  round.scenarios.flatMap((scenario) =>
    ['treatment', 'control'].flatMap((group) => {
      const value = scenario[group]
      return value.results
        .filter((result) => !result.success || !result.receiptCheck?.success || !result.observation?.contextSuccess)
        .map((result) => {
          const observation = value.evidence.find((event) => event.event === 'SubagentStart' && event.input.agent_id === result.agentId)
          const expected = observation?.token ?? ''
          const actual = result.receipt?.observation_token ?? ''
          return {
            round: round.index,
            model: round.model,
            scenario: scenario.id,
            group,
            taskName: result.taskName,
            roleErrors: result.errors,
            errors: [...result.errors, ...result.receiptCheck.errors, ...result.observation.contextErrors],
            formalDeveloperCorrect: result.expectedRole && group === 'treatment' ? isFormalDelivery(result) : hasNoFormalRole(result),
            foreignCanaryCount: result.foreignCanaries?.length,
            observerReceiptDifferences: [...expected].flatMap((character, index) =>
              character !== actual[index] ? [{ index, expected: character, actual: actual[index] ?? null }] : [],
            ),
            expectedTokenLength: expected.length,
            actualTokenLength: actual.length,
            receiptMatchesOtherObservedToken: actual !== expected && allObservedTokens.has(actual),
            receiptLast20CharactersMatchOwnAgentId:
              actual.length >= 20 && typeof result.agentId === 'string' && actual.slice(-20) === result.agentId.slice(-20),
          }
        })
    }),
  ),
)
const assessment = {
  title: report.title,
  source: path,
  interpretation:
    '角色匹配仅依据实际上下文中的身份、完整职责与零外来职责，并保留场景有效性检查。测试标记回执单独统计，不影响角色通过率；原始回执与旧综合判定未覆盖。',
  total: summarize(report.rounds),
  rounds: report.rounds.map((round) => ({ index: round.index, model: round.model, ...summarize([round]) })),
  failures,
}
writeFileSync(join(dirname(path), 'assessment.json'), JSON.stringify(assessment, null, 2) + '\n')
const rows = assessment.rounds.map(
  (round) =>
    `| ${round.index} | ${round.model} | ${format(round.treatmentRoleMatching)} | ${format(round.controlRoleMatching)} | ${format(round.formalDeveloperDelivery)} | ${format(round.ordinaryDeveloperZeroRole)} | ${format(round.controlDeveloperZeroRole)} | ${format(round.observerReceiptAccuracy)} |`,
)
const total = assessment.total
const text = `# 角色匹配与测试标记回执

${assessment.interpretation}

| 轮次 | 模型 | 角色匹配：注入组 | 角色匹配：对照组 | developer 正式职责准确送达 | 普通任务零职责 | 对照任务零职责 | 测试标记准确回执 |
| --- | --- | --- | --- | --- | --- | --- | --- |
${rows.join('\n')}
| 合计 | — | ${format(total.treatmentRoleMatching)} | ${format(total.controlRoleMatching)} | ${format(total.formalDeveloperDelivery)} | ${format(total.ordinaryDeveloperZeroRole)} | ${format(total.controlDeveloperZeroRole)} | ${format(total.observerReceiptAccuracy)} |

正式职责准确送达只依据当前子会话 developer 消息：正式标识中的角色、任务名和子会话 ID 正确，完整对应职责正文恰好出现一次，其他角色正文为零；不以模型复述或父会话转述替代。

观察凭据 developer 隔离 ${format(total.observerDeveloperIsolation)}；主会话 SessionStart 与无项目 .codex 检查 ${format(total.sessionStartChecks)}；生命周期异常 ${total.lifecycleAnomalies.length} 次。

## 独立异常记录

${failures.length ? failures.map((failure) => `- 第 ${failure.round} 轮 ${failure.model} / ${failure.scenario} / ${failure.group === 'treatment' ? '注入组' : '对照组'} / ${failure.taskName}：${failure.errors.join('；')}。developer 正式职责检查${failure.formalDeveloperCorrect ? '正确' : '不符合'}，外来观察凭据 ${failure.foreignCanaryCount ?? '未采集'}。错误回执${failure.receiptMatchesOtherObservedToken ? '等于' : '不等于'}本次记录中其他任务的观察凭据。${failure.receiptLast20CharactersMatchOwnAgentId ? '错误凭据末 20 个字符与自身 agent ID 末 20 个字符相同；仅记录可见的字段混写特征，不推测内部原因。' : ''}`).join('\n') : '未发现子任务判定失败。'}

[完整三表看板](report/index.html) · [结构化汇总](assessment.json) · [原始结果](results.json)
`
writeFileSync(join(dirname(path), 'assessment.md'), text)
process.stdout.write(JSON.stringify({ total, failures }, null, 2) + '\n')
