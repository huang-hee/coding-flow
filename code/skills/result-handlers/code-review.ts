/** @module code-review 返回的处理：通过、不通过、中断；返回里列的调整由 handleReturnAdjustments 展示并记进决策 */

import { TRunFlowInfo } from '../../types/common'
import { ECodeReviewStatus, ICodeReviewResult, IReviewOpinion } from '../../types/code-review'
import { EImplementScene } from '../../types/implement'
import { ISkillResult } from '../../types/skill'
import { EFlowRecordKind, IHandleInterruptResult, IHandleWriteResult, IOpinionDecideResult, IRoundResultItem, TFlowWriteItem } from '../../types/start-flow'
import { buildRecordWrites, buildTaskDoneWrite, clearFailure, countFailure, showToUser } from './common'
import { addNextRounds } from './next-step'
import { appendImplementRound, isFlowFileInfo } from './simple-rounds'

/** 跳过 CR 的中断原因里一定带的几个字：确定不了审查范围、没有可执行的审查项 */
const SKIP_REVIEW_MARKS = ['确定不了审查范围', '没有可执行的审查项']

/**
 * 模型执行：非必改意见改不改，主会话自己定，定不了的问用户，等到实际答复；要改的写进 fix，不改的和原因写进 keep，返回时 open 为空数组
 * @param flow 流程信息
 * @param opinions 非必改意见，一条一项，写法见 formatOpinion
 * @returns 定下来的
 */
declare function decideOptionalOpinions(flow: TRunFlowInfo, opinions: string[]): Promise<IOpinionDecideResult>

/**
 * 模型执行：CR 连着没通过到了上限，问用户两个选项，等到实际答复：跳过 CR 往下走（简单档是提交，一般、复杂档是写总结）、继续修改并再审
 * @param opinions 没解决的意见，一条一项
 * @returns 用户选跳过为 true
 */
declare function askSkipReview(opinions: string[]): Promise<boolean>

/**
 * 意见写成给实现的一条：「意见 O1：」开头，再写位置、问题、依据、建议
 * @param opinion 意见
 * @returns 一条
 */
function formatOpinion({ id, location, problem, evidence, suggestion }: IReviewOpinion): string {
  return [`意见 ${id}：`, `位置：${location.path}:${location.line}`, `问题：${problem}`, `依据：${evidence}`, `建议：${suggestion}`].join('\n')
}

/**
 * code-review 返回的处理，三个档位一样；往下简单档是提交，一般、复杂档是写总结
 *  - 中断：确定不了审查范围、没有可执行的审查项的跳过 CR（这一轮记已返回、任务记已完成，展示，记进未按方案执行，往下走）；读取审查内容异常的直接中断，原因告诉用户
 *  - 非必改意见：主会话自己定哪些要改，定不了问用户，决定记进决策，见 decideOptionalOpinions
 *  - 通过：任务记已完成，次数清零；有要改的给实现追加一轮 review-items-handle，没有就往下走，见 addNextRounds；实现还有没做完的轮次（CR 在跑时来了变更）不往下，先派实现，之后回归、再审
 *  - 不通过：任务记已完成，次数加 1，见 countFailure；必改意见和定了要改的非必改意见一起给实现追加一轮 review-items-handle，不等谁，一般、复杂档归哪个项目给哪个项目，简单档清单里没有实现的当场建；实现自己决断改不改，主会话不裁决，判成误判的由二审核对上轮意见
 *    - 没到上限直接返修，到上限问用户：跳过往下走（没解决的意见记进跳过没解决的意见）；继续修改并再审（次数清零，给实现追加一轮）
 *  - 实现返回之后：改了代码的回归、再审；一行没改的直接再审，见 addNextRounds
 * @param flow 流程信息，只读
 * @param item 这一轮的返回
 * @returns 写入，或者要求中断
 */
export async function handleCodeReviewResult(flow: TRunFlowInfo, item: IRoundResultItem): Promise<IHandleWriteResult | IHandleInterruptResult> {
  if (!isFlowFileInfo(flow)) return { interrupted: true, reason: `${item.key} 的第 ${item.id} 轮返回时没有流程文件` }
  const task = flow.tasks.find(({ key }) => key === item.key)
  if (!task) return { interrupted: true, reason: `清单里没有任务 ${item.key}` }
  const result = item.result as ISkillResult<ICodeReviewResult>
  const { status, opinion_list = [] } = result.data ?? {}
  // 过程记录的写入，和这一轮的处理一批写
  const records: TFlowWriteItem[] = []
  const done = buildTaskDoneWrite(flow, item.key, item.id)
  const goOn = (write_list: TFlowWriteItem[]): IHandleWriteResult => ({ write_list: [...records, ...write_list, ...addNextRounds(flow, item, write_list)] })
  // 中断：跳过 CR 的往下走，其余直接中断
  if (status === ECodeReviewStatus.INTERRUPTED || !status) {
    const reason = result.reason ?? 'code-review 返回中断'
    if (!SKIP_REVIEW_MARKS.some((mark) => reason.includes(mark))) return { interrupted: true, reason }
    const skipped = `跳过 CR：${reason}`
    showToUser(`${item.key} 的第 ${item.id} 轮${skipped}`)
    records.push(...buildRecordWrites(EFlowRecordKind.UNEXECUTED, [skipped]))
    return goOn(done)
  }
  // 非必改意见：主会话定，定不了问用户，决定记进决策
  const optional = opinion_list.filter(({ required }) => !required).map(formatOpinion)
  const decided: IOpinionDecideResult = optional.length > 0 ? await decideOptionalOpinions(flow, optional) : { fix: [], keep: [], open: [] }
  const decisions = [...decided.fix.map((line) => `要改：${line}`), ...decided.keep.map((line) => `不改：${line}`)]
  records.push(...buildRecordWrites(EFlowRecordKind.DECISION, decisions))
  // 通过：有要改的给实现追加一轮，没有就往下
  if (status === ECodeReviewStatus.PASSED) {
    const passed: TFlowWriteItem[] = [...done, ...clearFailure(task)]
    if (decided.fix.length === 0) return goOn(passed)
    return { write_list: [...records, ...passed, ...appendImplementRound(flow, EImplementScene.REVIEW_ITEMS_HANDLE, decided.fix)] }
  }
  // 不通过：次数加 1，没到上限直接返修，到上限问用户
  const opinions = [...opinion_list.filter(({ required }) => required).map(formatOpinion), ...decided.fix]
  const { write, ask_user } = countFailure(task, flow.rank)
  const counted: TFlowWriteItem[] = [...done, write]
  if (!ask_user) return { write_list: [...records, ...counted, ...appendImplementRound(flow, EImplementScene.REVIEW_ITEMS_HANDLE, opinions)] }
  if (await askSkipReview(opinions)) {
    records.push(...buildRecordWrites(EFlowRecordKind.SKIPPED_OPINION, opinions))
    return goOn([...counted, ...clearFailure({ ...task, fail_count: 1 })])
  }
  const cleared = [...counted, ...clearFailure({ ...task, fail_count: 1 })]
  return { write_list: [...records, ...cleared, ...appendImplementRound(flow, EImplementScene.REVIEW_ITEMS_HANDLE, opinions)] }
}
