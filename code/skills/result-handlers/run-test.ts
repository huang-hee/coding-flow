/** @module run-test 返回的处理：通过、有缺陷、有无法验证的用例、中断；返回里列的调整由 handleReturnAdjustments 展示并记进决策 */

import { IFlowInfo, TRunFlowInfo } from '../../types/common'
import { EImplementScene } from '../../types/implement'
import { ERunTestStatus, IDefectItem, IRunTestResult } from '../../types/run-test'
import { ISkillResult } from '../../types/skill'
import { EFlowRecordKind, IBlockerReplyResult, IHandleInterruptResult, IHandleWriteResult, IRoundResultItem, TFlowWriteItem } from '../../types/start-flow'
import { appendPreviewRound, getContent, replaceContent, updateRoundParams } from './affect-tasks'
import { buildRecordWrites, buildTaskDoneWrite, clearFailure, countFailure, findQueuedRound, showToUser } from './common'
import { askBlockers } from './implement'
import { addNextRounds } from './next-step'
import { appendImplementRound, buildReturnedDraft, isFlowFileInfo } from './simple-rounds'

/** 跳过测试的中断原因里一定带的几个字：没有验收标准、没有可执行的用例 */
const SKIP_TEST_MARKS = ['没有验收标准', '没有可执行的用例']

/**
 * 模型执行：从执行测试的返回里读出要展示的、记进过程记录的
 *  - 展示：无法验证的用例和原因；测试自行拟定的判定依据（补充里列的）；环境临时改动（补充里单独列的，汇总提交的文件范围时排除）
 *  - 决策：测试自行拟定的判定依据
 *  - 返回的原因里「以下规则与默认做法不一致，已按规则执行：…」这一句是固定要求带出来的，不当异常，不展示
 * @param result 执行测试的返回
 * @returns 要展示的，一条一项；记进决策的，一条一项
 */
declare function readTestNotes(result: ISkillResult<IRunTestResult>): { shown: string[]; decisions: string[] }

/**
 * 模型执行：从执行测试返回的用例结果的「原因」里读出按误报处理的问题和依据，一条写清是哪个问题、按误报处理的依据
 *  - 执行测试自己核对实现判为误报的问题：成立的把对应用例的预期改正，在那条用例的原因里写明按误报处理和依据；不成立的照常出现在缺陷清单里，不在这里读
 * @param result 执行测试的返回
 * @returns 按误报处理的问题，一条一项；没有时为空数组
 */
declare function readFalseDefects(result: ISkillResult<IRunTestResult>): string[]

/**
 * 模型执行：无法验证的用例按原因分开，见 IUnfinishedSortResult：卡点主会话能解决的先解决，写进 solved（写卡点怎么解决的、接着测哪几条）；解决不了的写进 blocked；剩下的（缺判定依据、拟定不了的）写进 open
 *  - 没执行到的用例（冒烟中断没执行的、阻塞的）不算，修完回归时再测，见 buildRetestContent
 *  - 没有无法验证的用例时三样都是空数组
 * @param flow 流程信息
 * @param result 执行测试的返回
 * @returns 分好的
 */
declare function sortUnverified(flow: TRunFlowInfo, result: ISkillResult<IRunTestResult>): { solved: string[]; blocked: string[]; open: string[] }

/**
 * 模型执行：执行测试连着没通过到了上限，问用户两个选项，等到实际答复：跳过进入 CR、继续修复并测试
 * @param defects 没修的缺陷，一条一项
 * @returns 用户选跳过为 true
 */
declare function askSkipTest(defects: string[]): Promise<boolean>

/**
 * 卡点解决了的无法验证用例由执行测试接着测，写卡点怎么解决的、接着测哪几条
 *  - 已经有一轮还没派出的（比如执行测试在跑时用户补的用例，消息没发出去的）：并进那一轮，不另加；没有的追加一轮
 *  - 实现还有没做完的轮次的，这一轮排在实现后面，见 arrangeCheckWaits；做完后回归要测的内容接进这一轮，合成一轮测，见 addNextRounds
 * @param flow 流程信息
 * @param item 这一轮的返回
 * @param write_list 这一批里已有的写入
 * @param solved 卡点怎么解决的、接着测哪几条，一条一项；没有时为空数组
 * @returns 写入
 */
function appendRetestRound(flow: IFlowInfo, item: IRoundResultItem, write_list: TFlowWriteItem[], solved: string[]): TFlowWriteItem[] {
  if (solved.length === 0) return []
  const { tasks } = buildReturnedDraft(flow, item, write_list)
  const task = tasks.find(({ key }) => key === item.key)!
  const queued = findQueuedRound(task)
  // 没有还没派出的：追加一轮，等待由 arrangeCheckWaits 排
  if (!queued) return [appendPreviewRound(tasks, item.key, { params: [solved.length === 1 ? solved[0] : solved] })]
  // 并进还没派出的那一轮
  const skill = queued.skill ?? task.skill
  return updateRoundParams([], item.key, queued, replaceContent(queued.params, skill, [...getContent(queued.params, skill), ...solved]))
}

/**
 * 缺陷写成给实现的一条：「缺陷 D1：」开头，再写复现步骤、期望表现、实际表现、异常信息
 * @param defect 缺陷
 * @returns 一条
 */
function formatDefect({ id, steps, expected, actual, error_info }: IDefectItem): string {
  return [`缺陷 ${id}：`, `复现步骤：${steps}`, `期望表现：${expected}`, `实际表现：${actual}`, ...(error_info ? [`异常信息：${error_info}`] : [])].join('\n')
}

/**
 * run-test 返回的处理，三个档位一样
 *  - 先把执行测试按误报处理的问题和依据记进误报的缺陷，见 readFalseDefects；误报不成立的照常在缺陷清单里，按有缺陷处理、进返修计数
 *  - 中断：冒烟没过、带着缺陷的当缺陷处理；没有验收标准、没有可执行的用例的跳过测试（这一轮记已返回、任务记已完成，展示，记进未按方案执行，往下派 CR，CR 的测试总结写没有测试和原因）；读取测试内容异常、没给测试内容的直接中断，原因告诉用户
 *  - 缺陷和无法验证的用例同一次返回里都有的，都处理完再往下
 *  - 无法验证的用例：展示，不算一次没过，见 sortUnverified
 *    - 原因是卡点的主会话先解决，记进决策；解决不了问用户（见 askBlockers），用户说不处理的保持无法验证，记进未按方案执行；解决了的由执行测试接着测，并进还没派出的那一轮或者追加一轮，见 appendRetestRound，任务等它做完
 *    - 拟定不了判定依据的记进未按方案执行
 *    - 没验证的用例和原因写进给 CR 的测试总结，见 fillRefParams
 *  - 测试自行拟定的判定依据：展示，记进决策
 *  - 没有缺陷：任务记已完成，连着没通过的次数清零；往下见 addNextRounds：实现没有没做完的轮次时派 CR（CR 要派出时汇总），清单里没有 CR 的按要不要当场建
 *  - 有缺陷：这一轮记已返回，任务记已完成，连着没通过的次数加 1，CR 的代指不换，见 countFailure
 *    - 没到上限：缺陷给实现追加一轮，场景类型 bug-fix，不等谁，不并进排队的那一轮；一般、复杂档归哪个项目给哪个项目，简单档清单里没有实现的当场建，见 appendImplementRound
 *    - 到上限问用户：跳过进入 CR（没修的缺陷记进跳过没修的缺陷，测试按做完往下）；继续修复并测试（次数清零，给实现追加一轮 bug-fix）
 * @param flow 流程信息，只读
 * @param item 这一轮的返回
 * @returns 写入，或者要求中断
 */
export async function handleRunTestResult(flow: TRunFlowInfo, item: IRoundResultItem): Promise<IHandleWriteResult | IHandleInterruptResult> {
  if (!isFlowFileInfo(flow)) return { interrupted: true, reason: `${item.key} 的第 ${item.id} 轮返回时没有流程文件` }
  const task = flow.tasks.find(({ key }) => key === item.key)
  if (!task) return { interrupted: true, reason: `清单里没有任务 ${item.key}` }
  const result = item.result as ISkillResult<IRunTestResult>
  const { status, defect_list = [] } = result.data ?? {}
  // 过程记录的写入，和这一轮的处理一批写；按误报处理的问题记进误报的缺陷
  const records = buildRecordWrites(EFlowRecordKind.FALSE_DEFECT, readFalseDefects(result))
  const done = buildTaskDoneWrite(flow, item.key, item.id)
  const goOn = (write_list: TFlowWriteItem[]): IHandleWriteResult => ({ write_list: [...records, ...write_list, ...addNextRounds(flow, item, write_list)] })
  // 中断：冒烟带着缺陷的当缺陷处理，跳过测试的往下，其余直接中断
  if ((status === ERunTestStatus.INTERRUPTED || !status) && defect_list.length === 0) {
    const reason = result.reason ?? 'run-test 返回中断'
    if (!SKIP_TEST_MARKS.some((mark) => reason.includes(mark))) return { interrupted: true, reason }
    const skipped = `跳过测试：${reason}`
    showToUser(`${item.key} 的第 ${item.id} 轮${skipped}`)
    records.push(...buildRecordWrites(EFlowRecordKind.UNEXECUTED, [skipped]))
    return goOn(done)
  }
  // 展示返回里带的，拟定的判定依据记进决策
  const notes = readTestNotes(result)
  if (notes.shown.length > 0) showToUser(`${item.key} 的第 ${item.id} 轮测试：\n${notes.shown.join('\n')}`)
  records.push(...buildRecordWrites(EFlowRecordKind.DECISION, notes.decisions))
  // 无法验证的用例：卡点主会话先解决，解决不了问用户；没验证的记进未按方案执行
  const sorted = sortUnverified(flow, result)
  const replied: IBlockerReplyResult = sorted.blocked.length > 0 ? await askBlockers(sorted.blocked) : { solved: [], declined: [] }
  records.push(
    ...buildRecordWrites(EFlowRecordKind.DECISION, sorted.solved),
    ...buildRecordWrites(EFlowRecordKind.UNEXECUTED, [...sorted.open, ...replied.declined]),
  )
  const solved = [...sorted.solved, ...replied.solved]
  // 执行测试还要接着测的，任务等它做完，不记完成
  const closed = solved.length > 0 ? [] : done
  const withRetest = (write_list: TFlowWriteItem[]): TFlowWriteItem[] => [...write_list, ...appendRetestRound(flow, item, write_list, solved)]
  // 没有缺陷：次数清零
  if (defect_list.length === 0) return goOn(withRetest([...closed, ...clearFailure(task)]))
  // 有缺陷：次数加 1，没到上限直接返修，到上限问用户
  const defects = defect_list.map(formatDefect)
  const { write, ask_user } = countFailure(task, flow.rank)
  const counted: TFlowWriteItem[] = [...closed, write]
  if (!ask_user) return { write_list: withRetest([...records, ...counted, ...appendImplementRound(flow, EImplementScene.BUG_FIX, defects)]) }
  const cleared = [...counted, ...clearFailure({ ...task, fail_count: 1 })]
  if (await askSkipTest(defects)) {
    records.push(...buildRecordWrites(EFlowRecordKind.SKIPPED_DEFECT, defects))
    return goOn(withRetest(cleared))
  }
  return { write_list: withRetest([...records, ...cleared, ...appendImplementRound(flow, EImplementScene.BUG_FIX, defects)]) }
}
