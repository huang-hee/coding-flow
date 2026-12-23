/** @module 实现、执行测试、CR、提交推送、写文档的返回处理共用的：给实现追加一轮、在这一轮了结之后的样子上算、在这个样子上走变更 */

import { ERoundStatus, IFlowInfo, TParamValue, TRunFlowInfo } from '../../types/common'
import { EImplementScene } from '../../types/implement'
import {
  EFlowLayer,
  EFlowWriteAction,
  IHandleInterruptResult,
  IHandleWriteResult,
  IProjectContentItem,
  IRoundResultItem,
  TFlowWriteItem,
} from '../../types/start-flow'
import { applyFlowWrites } from '../start-flow'
import { appendPreviewRound, buildPreview, fillImplementTasks } from './affect-tasks'
import { isImplementKey } from './arrange-tasks'
import { processChange } from './change-flow'
import { buildTaskDoneWrite, isUnusedTask } from './common'
import { addNextRounds } from './next-step'

/**
 * 看流程信息有没有流程文件：实现、执行测试、CR、提交推送、写文档都在排清单之后，一定有；没有的按中断处理
 * @param flow 流程信息
 * @returns 有流程文件为 true
 */
export function isFlowFileInfo(flow: TRunFlowInfo): flow is IFlowInfo {
  return flow.branch !== undefined && flow.name !== undefined && flow.rank !== undefined
}

/**
 * 模型执行：多个项目时，把给实现的内容按归哪个项目分开：缺陷、CR 意见、对接时发现的对方项目的问题、没提交上的原因；归不清的主会话自己定，决定记进决策
 * @param flow 流程信息
 * @param keys 各项目的实现任务
 * @param content 给实现的内容，一条一项
 * @returns 每个项目的内容，没有内容的项目不返回；每一条都要给到，一条涉及几个项目的都给
 */
declare function splitByProject(flow: IFlowInfo, keys: string[], content: string[]): IProjectContentItem[]

/**
 * 给实现追加一轮：不等谁，不并进排队的那一轮，入参按 implement 的先后：场景类型、内容、工作分支
 *  - 给了任务名的给那个任务：实现自己返回之后接着做的
 *  - 没给的：只有一个实现任务的给它，清单里没有的当场建，见 fillImplementTasks；几个项目的归哪个给哪个，见 splitByProject
 *  - 修缺陷、改 CR 意见、卡点解决了接着做、继续自测修复、提交没成要改的都用它
 * @param flow 流程信息
 * @param scene 场景类型：缺陷、对方项目的问题是 bug-fix，CR 意见是 review-items-handle，其余是 requirement
 * @param content 给实现的内容，一条一项
 * @param own_key 给哪个实现任务；看内容归哪个项目的不传
 * @returns 写入
 */
export function appendImplementRound(flow: IFlowInfo, scene: EImplementScene, content: string[], own_key?: string): TFlowWriteItem[] {
  const { branch } = flow
  const preview = buildPreview(flow.tasks, [])
  const listed = preview.filter(({ key }) => isImplementKey(key))
  if (listed.length === 0) return fillImplementTasks(preview, branch, scene, content)
  // 给哪几个实现任务：给了任务名的、只有一个的直接给，几个项目的分开
  const keys = (listed.length === 1 ? listed : listed.filter((task) => !isUnusedTask(task))).map(({ key }) => key)
  const key = own_key ?? (keys.length === 1 ? keys[0] : undefined)
  const targets = key !== undefined ? [{ key, content }] : splitByProject(flow, keys, content)
  return targets.map((item) => {
    const value: TParamValue = item.content.length === 1 ? item.content[0] : item.content
    return appendPreviewRound(preview, item.key, { params: [scene, value, branch] })
  })
}

/**
 * 在副本上写上这一轮记已返回和这一批已有的写入，后面要加的在这个样子上算；这一轮已经记了已返回的（提交推送确认提交时先写的）不再记
 * @param flow 流程信息，只读
 * @param item 这一轮的返回
 * @param write_list 这一批里已有的写入
 * @returns 写完之后的流程信息
 */
export function buildReturnedDraft(flow: IFlowInfo, item: Pick<IRoundResultItem, 'key' | 'id'>, write_list: TFlowWriteItem[]): IFlowInfo {
  const { key, id } = item
  const draft = structuredClone(flow)
  const done = draft.tasks.find((task) => task.key === key)?.items.find((round) => round.id === id)?.status === ERoundStatus.DONE
  applyFlowWrites(draft, [
    ...(done ? [] : [{ layer: EFlowLayer.ROUND, action: EFlowWriteAction.UPDATE, key, id, data: { status: ERoundStatus.DONE } } as const]),
    ...write_list,
  ])
  return draft
}

/**
 * 返回处理里用户选了改方案、给了具体的实现任务时走变更，见 processChange；在这一轮了结、前面的写入都写上的样子上走
 *  - 变更不在这一轮上执行，这一轮先了结：记已返回，任务里没有没了结的轮次时记已完成；变更给它追加了轮次，任务再回到执行中
 *  - 变更没有给实现追加轮次的，照这一轮做完加下一步，见 addNextRounds，不停在这里
 * @param flow 流程信息，只读
 * @param item 这一轮的返回
 * @param write_list 这一批里已有的写入
 * @param change 用户要改的内容
 * @returns 已有的写入、任务记已完成、变更的写入、下一步的写入；或者要求中断
 */
export async function changeAfterReturn(
  flow: IFlowInfo,
  item: Pick<IRoundResultItem, 'key' | 'id'>,
  write_list: TFlowWriteItem[],
  change: string,
): Promise<IHandleWriteResult | IHandleInterruptResult> {
  const { key, id } = item
  // 这一轮先了结：前面的写入给这个任务追加了轮次的，任务不记完成
  const closed = [...write_list, ...buildTaskDoneWrite(buildReturnedDraft(flow, item, write_list), key, id)]
  const changed = await processChange(buildReturnedDraft(flow, item, closed), `${key} 的第 ${id} 轮`, change)
  if ('interrupted' in changed) return changed
  // 变更写完之后加下一步
  const list = [...closed, ...changed.write_list]
  return { ...changed, write_list: [...list, ...addNextRounds(flow, item, list)] }
}
