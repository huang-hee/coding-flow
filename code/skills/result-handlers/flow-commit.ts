/** @module flow-commit 返回的处理；确认提交在派出前做，确认后这一轮、任务、流程先写成最终的样子再调技能，见 dispatchRunnableRounds */

import { EFlowStatus, ERoundStatus, TRunFlowInfo } from '../../types/common'
import { EImplementScene } from '../../types/implement'
import { EFlowCommitStatus, IFlowCommitResult } from '../../types/operate-git'
import { ISkillResult } from '../../types/skill'
import {
  EFlowLayer,
  EFlowRecordKind,
  EFlowWriteAction,
  IHandleInterruptResult,
  IHandleWriteResult,
  IRoundResultItem,
  TFlowWriteItem,
} from '../../types/start-flow'
import { applyFlowWrites } from '../start-flow'
import { buildRecordWrites } from './common'
import { hasProjectFileChanged } from './next-step'
import { appendImplementRound, isFlowFileInfo } from './simple-rounds'

/**
 * 模型执行：看没提交上是不是因为没有可提交的改动，比如流程目录被项目的 .gitignore 忽略；别的原因没提交上的不算
 * @param result flow-commit 的返回
 * @returns 没有可提交的改动为 true
 */
declare function isNothingToCommit(result: ISkillResult<IFlowCommitResult>): boolean

/**
 * 模型执行：看没提交上的原因是不是流程的改动引起的，比如提交前检查报的是这次改的代码、改动和别处冲突；网络、权限这类不算
 * @param result flow-commit 的返回
 * @returns 流程的改动引起的为 true
 */
declare function isFlowCausedCommitFailure(result: ISkillResult<IFlowCommitResult>): boolean

/**
 * 模型执行：原因不是流程的改动引起的，主会话对着原因决定怎么办，定不了问用户，等到实际答复
 * @param result flow-commit 的返回
 * @returns 怎么处理的（记进决策，问过用户的写明是用户定的）；要再提交的 retry 为 true
 */
declare function decideCommitFailure(result: ISkillResult<IFlowCommitResult>): Promise<{ decided: string; retry: boolean }>

/**
 * flow-commit 返回的处理，三个档位一样；这一轮、任务、流程在调技能之前已经写成已返回、已完成、完成
 *  - 提交上了：保持完成状态，提交信息由入口带进返回，推送失败的原因跟着异常列表返回
 *  - 流程没有改动任何项目文件，返回没有可提交的改动：什么都不写，流程结束
 *  - 其余没提交上的：回退，这一轮改回待派发，入参保持上次汇总的内容、不改回代指，任务跟着改回未完成，流程改回进行中，这次给过程记录打上的完成标记一起撤掉，不新增轮次
 *    - 原因是流程的改动引起的：给实现追加一轮 bug-fix，写清原因；之后照规则回归、再审，走到提交用回退的这一轮，派出前补上回退之后的改动，再问一次确认，见 fillRefParams
 *    - 不是流程的改动引起的：主会话对着原因决定怎么办，定不了问用户，决定记进决策；要再提交的用回退的这一轮再走确认提交；不再提交的流程保持进行中，往下执行停下，下次继续时走到这一轮再问一次
 *  - 环境临时改动提交后留在工作区，不还原
 * @param flow 流程信息，只读
 * @param item 这一轮的返回
 * @returns 写入，不再提交的带上停下的原因；或者要求中断
 */
export async function handleFlowCommitResult(flow: TRunFlowInfo, item: IRoundResultItem): Promise<IHandleWriteResult | IHandleInterruptResult> {
  if (!isFlowFileInfo(flow)) return { interrupted: true, reason: `${item.key} 的第 ${item.id} 轮返回时没有流程文件` }
  const { key, id } = item
  const result = item.result as ISkillResult<IFlowCommitResult>
  const status = result.data?.status
  if (status === EFlowCommitStatus.PUSHED || status === EFlowCommitStatus.COMMITTED) {
    return { write_list: [], ...(result.reason ? { errors: [result.reason] } : {}) }
  }
  // 流程没有改动任何项目文件，也没有可提交的：流程结束
  if (!hasProjectFileChanged(flow) && isNothingToCommit(result)) return { write_list: [] }
  const reason = result.reason ?? '没有给出原因'
  // 没提交上：流程改回进行中，这次打上的完成标记撤掉，这一轮回退，入参不动
  const reopen: TFlowWriteItem[] = [
    { layer: EFlowLayer.FLOW, action: EFlowWriteAction.UPDATE, data: { status: EFlowStatus.ACTIVE } },
    { layer: EFlowLayer.RECORD, action: EFlowWriteAction.UPDATE, data: { flow_finished: false } },
    { layer: EFlowLayer.ROUND, action: EFlowWriteAction.UPDATE, key, id, data: { status: ERoundStatus.TODO } },
  ]
  // 流程的改动引起的：在改回之后的清单上给实现追加一轮
  if (isFlowCausedCommitFailure(result)) {
    const draft = structuredClone(flow)
    applyFlowWrites(draft, reopen)
    return { write_list: [...reopen, ...appendImplementRound(draft, EImplementScene.BUG_FIX, [`没有提交上，原因是这次的改动：${reason}`])] }
  }
  // 不是流程的改动引起的：主会话定，定不了问用户；不再提交的停下
  const { decided, retry } = await decideCommitFailure(result)
  const write_list = [...reopen, ...buildRecordWrites(EFlowRecordKind.DECISION, [`没有提交上（${reason}）：${decided}`])]
  return retry ? { write_list } : { write_list, stop: `没有提交上，先不提交：${reason}` }
}
