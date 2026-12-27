/** @module write-file、update-file 返回的处理，一般档的写文档、复杂档的写需求、技术、UI、测试文档和写总结共用；只有一般、复杂档有写文档：写成了、有几条没改上、没写成、停派；返回里列的调整由 handleReturnAdjustments 处理 */

import { ERoundStatus, IFlowInfo, TRunFlowInfo } from '../../types/common'
import { EUpdateFileStatus, EWriteFileStatus, IUpdateFileResult, IWriteFileResult } from '../../types/operate-file'
import { ISkillResult } from '../../types/skill'
import {
  EDocFailureKind,
  EFlowLayer,
  EFlowRecordKind,
  EFlowWriteAction,
  IDocFailureJudgeResult,
  IHandleInterruptResult,
  IHandleWriteResult,
  IRoundResultItem,
  TFlowWriteItem,
} from '../../types/start-flow'
import { appendAffectedRound, getDocPath, replaceContent } from './affect-tasks'
import { buildRecordWrites, buildTaskDoneWrite, showToUser } from './common'
import { addNextRounds } from './next-step'
import { buildReturnedDraft, isFlowFileInfo } from './simple-rounds'

/** 写文档、更新文档的返回 */
type TWriteDocResult = ISkillResult<IWriteFileResult | IUpdateFileResult>

/**
 * 模型执行：更新文档返回里没改上的几条（没找到位置的、判不准没改的、没改带原因的、没能构成改动条目的），主会话对着文档看该不该改
 *  - 该改的：把位置写清楚，写成再改一次的内容；不用改的放过
 *  - 决定记进决策
 * @param flow 流程信息，看方案用
 * @param result 更新文档的返回
 * @returns 要再改的内容，一条一项；没有没改上的、都不用改的为空数组
 */
declare function pickMissedChanges(flow: IFlowInfo, result: TWriteDocResult): string[]

/**
 * 模型执行：没写成时主会话对着原因、这一轮给的内容和文档核对问题在哪，见 IDocFailureJudgeResult
 *  - 分不清是不是环境问题的按环境问题；内容给错了又改不出来的问用户，等到实际答复
 * @param flow 流程信息，看方案和这一轮的入参用
 * @param item 这一轮的返回
 * @returns 问题在哪；内容给错了的带上改好的内容
 */
declare function judgeDocFailure(flow: IFlowInfo, item: IRoundResultItem): Promise<IDocFailureJudgeResult>

/**
 * write-file、update-file 返回的处理
 *  - 写成了、更新了：任务里没有没了结的轮次记已完成，接着派下一轮写文档；写总结做完往下是提交推送，见 addNextRounds
 *    - 有几条没改上的：该改的给这个任务追加一轮 update-file，见 pickMissedChanges
 *  - 写到一半被打断：停派
 *  - 没写成：主会话核对问题在哪，见 judgeDocFailure
 *    - 内容给错了：这一轮改回待派发，换成改好的内容重派
 *    - 文档本来就是最新的：按写成了处理
 *    - 问题在环境上：停派
 *  - 停派：这一轮改回待派发、不重派，原因记在任务上，写同一份文档的轮次都不派出，见 getHoldReason；之后给它的更新照常写进没派出的轮次、照常追加；流程照常往下，写总结停派的照样加提交推送，见 addNextRounds。异常展示、记进停派的文档，跟着返回；用户处理好了解除，见 releaseHeldDocs
 * @param flow 流程信息，只读
 * @param item 这一轮的返回
 * @returns 写入和异常信息，或者要求中断
 */
export async function handleWriteDocResult(flow: TRunFlowInfo, item: IRoundResultItem): Promise<IHandleWriteResult | IHandleInterruptResult> {
  const { key, id, skill } = item
  if (!isFlowFileInfo(flow)) return { interrupted: true, reason: `${key} 的第 ${id} 轮返回时没有流程文件` }
  // 这一轮记已返回之后的样子
  const { tasks } = buildReturnedDraft(flow, item, [])
  const task = tasks.find((target) => target.key === key)
  const round = task?.items.find((target) => target.id === id)
  if (!task || !round) return { interrupted: true, reason: `清单里没有 ${key} 的第 ${id} 轮` }
  const result = item.result as TWriteDocResult
  const status = result.data?.status
  const written = result.success && (status === EWriteFileStatus.WRITTEN || status === EUpdateFileStatus.UPDATED)
  const interrupted = status === EWriteFileStatus.INTERRUPTED || status === EUpdateFileStatus.INTERRUPTED
  // 改回待派发：它等的派出时都做完了，去掉等待，免得和它在跑时追加的轮次互相等
  const reopen: TFlowWriteItem[] = [
    { layer: EFlowLayer.ROUND, action: EFlowWriteAction.UPDATE, key, id, data: { status: ERoundStatus.TODO } },
    { layer: EFlowLayer.ROUND, action: EFlowWriteAction.UPDATE, key, id, data: { wait: [] } },
  ]
  // 没写成的核对问题在哪；写到一半被打断的直接停派
  const judged = written || interrupted ? undefined : await judgeDocFailure(flow, item)
  // 内容给错了：换成改好的内容重派
  if (judged?.kind === EDocFailureKind.CONTENT)
    return {
      write_list: [
        ...reopen,
        { layer: EFlowLayer.ROUND, action: EFlowWriteAction.UPDATE, key, id, data: { params: replaceContent(round.params, skill, judged.content ?? []) } },
      ],
    }
  // 停派
  if (interrupted || judged?.kind === EDocFailureKind.ENVIRONMENT) {
    const reason = result.reason ?? (interrupted ? '写到一半被打断' : '没写成，没有给出原因')
    const line = `文档 ${getDocPath(task)} 停派，${key} 的第 ${id} 轮没写成：${reason}`
    showToUser(line)
    const held: TFlowWriteItem[] = [
      ...reopen,
      { layer: EFlowLayer.TASK, action: EFlowWriteAction.UPDATE, key, data: { hold_reason: reason } },
      ...buildRecordWrites(EFlowRecordKind.HELD_DOC, [line]),
    ]
    return { write_list: [...held, ...addNextRounds(flow, item, held)], errors: [line] }
  }
  // 写成了：有该改没改上的追加一轮
  const missed = written ? pickMissedChanges(flow, result) : []
  if (missed.length > 0) return { write_list: [appendAffectedRound(tasks, task, missed, flow.rank)] }
  const done = buildTaskDoneWrite(flow, key, id)
  return { write_list: [...done, ...addNextRounds(flow, item, done)] }
}

/**
 * 用户说停派的文档处理好了：去掉停派的原因，积压的轮次照原来的先后接着派；记进停派的文档
 * @param flow 流程信息，只读
 * @returns 写入；没有停派的为空数组
 */
export function releaseHeldDocs(flow: IFlowInfo): TFlowWriteItem[] {
  const held = flow.tasks.filter(({ hold_reason }) => hold_reason)
  return [
    ...held.map(({ key }) => ({ layer: EFlowLayer.TASK, action: EFlowWriteAction.UPDATE, key, data: { hold_reason: '' } }) as const),
    ...buildRecordWrites(
      EFlowRecordKind.HELD_DOC,
      held.map((task) => `文档 ${getDocPath(task)} 处理好了，接着写`),
    ),
  ]
}
