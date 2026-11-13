import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const [mainPath, retryPath, outputPath] = process.argv.slice(2).map((path) => resolve(path))
if (!mainPath || !retryPath || !outputPath) throw new Error('用法：node assemble-report.mjs <主结果> <补测结果> <报告数据>')
const report = JSON.parse(readFileSync(mainPath, 'utf8'))
const retry = JSON.parse(readFileSync(retryPath, 'utf8'))
report.methodology += ' 第三轮六岗位场景的初次对照主控未执行派发，原记录保留；澄清可用工具参数后，对相同模型、岗位和子任务输入追加双组补测，独立列为 S1-R。'
report.limitations.push('补测对照的全部子任务均已完成，但主控继续等待，最终由探针超时收尾；角色结果依据子会话回执，耗时包含这次调度异常。')
report.extraChecks = { title: '合成记录的身份校验与异常跳过注入', passed: 9, total: 9, command: 'node --test tests/hooks/subagent-start/probe-hook.test.mjs' }
for (const retryRound of retry.rounds) {
  const round = report.rounds.find((item) => item.model === retryRound.model)
  if (!round) throw new Error(`主报告缺少补测模型 ${retryRound.model}`)
  for (const scenario of retryRound.scenarios) {
    const original = round.scenarios.find((item) => item.id === scenario.id)
    if (!original) throw new Error(`主报告缺少场景 ${scenario.id}`)
    original.description += ' 初次对照主控没有调用派发工具，此组标记未执行；补测单独见 S1-R，原始记录不替换。'
    original.control.reason = '主控声称无法调用派发工具，实际 0 个子任务；未执行角色匹配验证，不能计为无注入通过。原始模型输出保留在 runtime-events.json。'
    round.scenarios.push({
      ...scenario,
      id: `${scenario.id}-R`,
      title: `${scenario.title}（双组补测）`,
      description:
        scenario.description + ' 澄清主控应调用 collaboration.spawn_agent 并省略可选 agent_type；岗位、子任务输入、模型、hook 与判据不变。保留初次未执行记录。',
      control: {
        ...scenario.control,
        reason: scenario.control.reason + '\n全部子任务完成后，主控继续等待并由探针超时收尾；角色判定采用子会话自身回执，不采用主控是否收尾。',
      },
    })
  }
}
writeFileSync(outputPath, JSON.stringify(report, null, 2) + '\n')
console.log(outputPath)
