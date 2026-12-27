/** @module implement 返回的处理：完成、部分完成、中断三种；返回里列的调整由 handleReturnAdjustments 展示并记进决策 */

import { IFlowInfo, TRunFlowInfo } from '../../types/common'
import { EImplementScene, EImplementStatus, IImplementResult } from '../../types/implement'
import { ISkillResult } from '../../types/skill'
import {
  EFlowRecordKind,
  EUndoneOption,
  IBlockerReplyResult,
  IHandleInterruptResult,
  IHandleWriteResult,
  IRoundResultItem,
  IUndoneOptionReplyResult,
  IUnfinishedSortResult,
  TFlowWriteItem,
} from '../../types/start-flow'
import { buildRecordWrites, buildTaskDoneWrite, showToUser } from './common'
import { addNextRounds } from './next-step'
import { appendImplementRound, buildReturnedDraft, changeAfterReturn, isFlowFileInfo } from './simple-rounds'

/** implement 没有可执行的任务时，返回的原因里一定带这几个字 */
const NO_TASK_MARK = '没有解析出可执行的任务项'

/**
 * 模型执行：从实现的返回里读出要展示的，以及没按方案执行的
 *  - 展示：原有问题；环境临时改动（补充里单独列的，汇总提交的文件范围时排除）；处置是非本项目、跳过、不做的任务
 *  - 原有问题只展示，不带进后面派出的任务说明
 *  - 没按方案执行：处置是非本项目、跳过、不做的任务，一条写清是哪条任务、处置和原因
 *  - 返回的原因里「以下规则与默认做法不一致，已按规则执行：…」这一句是固定要求带出来的，不当异常，不展示
 * @param result 实现的返回
 * @returns 要展示的，一条一项；没按方案执行的，一条一项
 */
declare function readImplementNotes(result: ISkillResult<IImplementResult>): { shown: string[]; unexecuted: string[] }

/**
 * 模型执行：实现部分完成时，没完成的任务按原因分开，见 IUnfinishedSortResult
 *  - 卡点主会话能解决的先解决，写进 solved
 *  - 多个项目时，原因是对方项目的问题的写进 other_project，不写进 open
 *  - 不算的：用户确认过不处理的卡点；实现判为误报的缺陷、判为误判的 CR 意见（记的是没做，交给测试回归、CR 二审自己核对）
 * @param flow 流程信息
 * @param result 实现的返回
 * @returns 分好的
 */
declare function sortUnfinished(flow: TRunFlowInfo, result: ISkillResult<unknown>): IUnfinishedSortResult

/**
 * 模型执行：卡点主会话解决不了的问用户，等到实际答复；用户给了办法的写进 solved，说不处理的写进 declined
 * @param blocked 解决不了的卡点，一条一项
 * @returns 用户的答复
 */
export declare function askBlockers(blocked: string[]): Promise<IBlockerReplyResult>

/**
 * 模型执行：对卡点之外、还没定过的没完成项一起问用户三个选项，等到实际答复：继续自测修复、先不管、改方案（带上要改的内容）
 * @param open 还没定过的没完成项，一条一项
 * @returns 用户选的
 */
declare function askUndoneOption(open: string[]): Promise<IUndoneOptionReplyResult>

/**
 * 模型执行：实现没有可执行的任务，把原因告诉用户，问两个选项，等到实际答复：提供具体的实现任务（走变更）、中断
 * @param reason implement 返回的原因
 * @returns 用户给的实现任务；选中断时返回 undefined
 */
declare function askTaskSupply(reason: string): Promise<string | undefined>

/**
 * 实现做完往下走：别的轮次都了结了任务记已完成（见 buildTaskDoneWrite），再加下一步，见 addNextRounds
 * @param flow 流程信息
 * @param item 这一轮的返回
 * @param write_list 这一批里已有的写入
 * @returns 写入
 */
function goOn(flow: IFlowInfo, item: IRoundResultItem, write_list: TFlowWriteItem[] = []): IHandleWriteResult {
  const list = [...write_list, ...buildTaskDoneWrite(buildReturnedDraft(flow, item, write_list), item.key, item.id)]
  return { write_list: [...list, ...addNextRounds(flow, item, list)] }
}

/**
 * implement 返回的处理，三个档位一样；一般、复杂档每个项目一个实现任务，接着做的给返回的这个任务
 *  - 中断：没有可执行的任务的，问用户两个选项（见 askTaskSupply）：提供具体的实现任务（走变更）、中断；其余原因（场景类型不认识、内容为空、分支检查不通过、读取内容异常）直接中断，原因告诉用户。中断时什么都不写，这一轮保持已派发
 *  - 先展示返回里带的：原有问题、环境临时改动、非本项目跳过不做的任务，后者记进未按方案执行，见 readImplementNotes
 *  - 完成：实现没有能接着做的轮次了任务记已完成；下一步见 addNextRounds：实现结果（各轮合起来）换进执行测试那一轮，CR 的代指这时不动；一般、复杂档还有排着的轮次就接着做，全部项目都做完才换，先看要不要对接
 *  - 部分完成：卡点和其余没定过的没完成项在这一次里都处理完再往下，见 sortUnfinished
 *    - 卡点：主会话先解决，解决不了的问用户，见 askBlockers；用户说不处理的保持没做，记进未按方案执行；主会话怎么处理的记进决策
 *    - 原因是对方项目的问题：不问用户，给对方项目的实现追加一轮 bug-fix，归哪个项目见 splitByProject；对方改完再看要不要重新对接，见 addNextRounds
 *    - 其余没定过的：问三个选项，见 askUndoneOption；没有要问的不问
 *    - 有要接着做的（卡点解决了的、选了继续自测修复的）合成一轮给实现，场景类型 requirement，不等谁，只写卡点怎么解决的、接着做哪几条，和没通过的那部分；执行测试接着等，代指不换
 *    - 都不接着做的（卡点不处理或者没有卡点，其余选了先不管或者没有）：按完成处理
 *    - 选了改方案：走变更，卡点解决了的那部分照样给实现追加一轮，变更的内容按规则放进还没派出的这一轮，见 changeAfterReturn
 * @param flow 流程信息，只读
 * @param item 这一轮的返回
 * @returns 写入，或者要求中断
 */
export async function handleImplementResult(flow: TRunFlowInfo, item: IRoundResultItem): Promise<IHandleWriteResult | IHandleInterruptResult> {
  if (!isFlowFileInfo(flow)) return { interrupted: true, reason: `${item.key} 的第 ${item.id} 轮返回时没有流程文件` }
  const result = item.result as ISkillResult<IImplementResult>
  const { status } = result.data ?? {}
  // 中断
  if (status === EImplementStatus.INTERRUPTED || !status) {
    const reason = result.reason ?? 'implement 返回中断'
    if (!reason.includes(NO_TASK_MARK)) return { interrupted: true, reason }
    const supplied = await askTaskSupply(reason)
    return supplied ? changeAfterReturn(flow, item, [], supplied) : { interrupted: true, reason }
  }
  // 展示返回里带的，非本项目、跳过、不做的记进未按方案执行
  const notes = readImplementNotes(result)
  if (notes.shown.length > 0) showToUser(`${item.key} 的第 ${item.id} 轮实现：\n${notes.shown.join('\n')}`)
  const records = buildRecordWrites(EFlowRecordKind.UNEXECUTED, notes.unexecuted)
  // 完成
  if (status === EImplementStatus.COMPLETED) return goOn(flow, item, records)
  // 部分完成，卡点：主会话解决了的，加上用户给了办法的
  const sorted = sortUnfinished(flow, result)
  const replied: IBlockerReplyResult = sorted.blocked.length > 0 ? await askBlockers(sorted.blocked) : { solved: [], declined: [] }
  records.push(...buildRecordWrites(EFlowRecordKind.DECISION, sorted.solved), ...buildRecordWrites(EFlowRecordKind.UNEXECUTED, replied.declined))
  const solved = [...sorted.solved, ...replied.solved]
  // 对方项目的问题：给对方的实现；和过程记录一起放在前面写
  const others = [...records, ...(sorted.other_project?.length ? appendImplementRound(flow, EImplementScene.BUG_FIX, sorted.other_project) : [])]
  // 其余没定过的：问三个选项
  const reply = sorted.open.length > 0 ? await askUndoneOption(sorted.open) : undefined
  // 改方案：走变更，卡点解决了的那部分照样给实现
  if (reply?.option === EUndoneOption.CHANGE && reply.change)
    return changeAfterReturn(
      flow,
      item,
      [...others, ...(solved.length > 0 ? appendImplementRound(flow, EImplementScene.REQ, solved, item.key) : [])],
      reply.change,
    )
  // 要接着做的合成一轮；都不接着做的按完成处理
  const content = [...solved, ...(reply?.option === EUndoneOption.RETRY ? sorted.open : [])]
  return content.length > 0 ? { write_list: [...others, ...appendImplementRound(flow, EImplementScene.REQ, content, item.key)] } : goOn(flow, item, others)
}
