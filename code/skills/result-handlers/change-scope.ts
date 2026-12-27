/** @module 一般、复杂档排了实现任务之后，项目和页面的加减，一般档排清单时没排出稿、后来调用者提到要出稿的也在这里补：看范围变没变；加的照排清单补上，减的没派出的取消、写过代码的追加一轮去掉；没派出的轮次的等待按新清单重算；变更、调整和流程里的讨论聊完返回共用 */

import { EFlowRank, ERoundStatus, ESkillName, IFlowInfo, IRoundItem, ITaskItem, TParamValue } from '../../types/common'
import { EDiscussScene } from '../../types/deep-discuss'
import { EImplementScene } from '../../types/implement'
import {
  EChangeType,
  EFlowLayer,
  EFlowWriteAction,
  IChangeNoticeItem,
  IHandleWriteResult,
  INewRoundItem,
  IProjectItem,
  IScopeChangeResult,
  ISchemeItem,
  TFlowWriteItem,
} from '../../types/start-flow'
import { addMissingTasks, arrangeTasks, DISCUSS_KEYS, getImplementStage, isDesignNeeded } from './arrange-tasks'
import {
  appendPreviewRound,
  buildPreview,
  buildFallback,
  cancelRound,
  changeRunningRound,
  collectFlowSchemes,
  formatChanges,
  getContent,
  mergeRunningContent,
  recomputeWaits,
  toTaskItem,
} from './affect-tasks'
import { isCheckDeclined, isUnusedTask } from './common'

/** 每个项目的实现任务名的开头，后面接项目名 */
const IMPLEMENT_PREFIX = 'implement_'

/** 只有页面才有的任务：聊 UI、复杂档的写 UI 方案、出稿 */
const PAGE_TASK_KEYS = [DISCUSS_KEYS[EDiscussScene.UI], 'write_ui_spec', 'design_discuss']

/** 没有项目有页面了，给只有页面才有的任务正在跑的那一轮的内容 */
const NO_PAGE_LINE = `${EChangeType.MODIFY}：页面，要做 → 本次不做，这次需求没有页面了`

/**
 * 模型执行：按变更之后的内容，给出这次需求涉及哪些项目、每个有没有页面；没变的照原样给
 *  - 只是提到页面或者别的项目、并不是要加进这次范围的，不算变
 *  - 项目名照清单现在的写；至少给一个，技术方案里认不出是哪个项目的，就是当前仓库，用仓库目录名
 *  - 整个需求都不做了不归这里，用户说不做了按停下处理
 * @param flow 流程信息，看方案和清单用
 * @param current 清单现在的项目，见 readScope
 * @param content 这次的内容：变更里说清楚的和还没定的，或者这一场聊完的方案
 * @returns 变更之后涉及的项目
 */
declare function judgeScope(flow: IFlowInfo, current: IProjectItem[], content: string[]): IProjectItem[]

/**
 * 去掉项目、页面写过的改动那一轮里那一条的写法：删除功能，功能名是「项目 <项目名>」或者「项目 <项目名> 的页面」
 * @param name 项目名
 * @param page 去掉的是页面为 true
 * @returns 开头到功能名后面的逗号为止
 */
function buildRemovePrefix(name: string, page: boolean): string {
  return `${EChangeType.REMOVE}：项目 ${name}${page ? ' 的页面' : ''}，`
}

/**
 * 找实现任务里最后一次去掉写过的改动的那一轮，已取消的不算
 * @param task 实现任务
 * @param pages 为 true 时去掉项目、去掉页面都算；为 false 时只算去掉项目
 * @returns 那一轮的序号；没有时为 0
 */
function findRemovedAt(task: ITaskItem, pages: boolean): number {
  const name = task.key.slice(IMPLEMENT_PREFIX.length)
  const prefixes = [buildRemovePrefix(name, false), ...(pages ? [buildRemovePrefix(name, true)] : [])]
  const removed = task.items.filter(
    (round) =>
      round.status !== ERoundStatus.CANCELED &&
      getContent(round.params, ESkillName.IMPLEMENT).some((value) => typeof value === 'string' && prefixes.some((prefix) => value.startsWith(prefix))),
  )
  return removed.at(-1)?.id ?? 0
}

/**
 * 找实现里还在的某一种轮次：排清单时的写法、没取消、排在最后一次去掉之后的，有几轮取最后一轮
 *  - 逻辑那一轮看去掉项目；交互、样式和布局看去掉项目和去掉页面
 * @param task 实现任务
 * @param stage 哪一种，见 getImplementStage
 * @returns 还在的那一轮；没有时返回 undefined
 */
export function findLiveStageRound(task: ITaskItem, stage: `$${string}`): IRoundItem | undefined {
  const removed_at = findRemovedAt(task, stage !== '$tech_discuss')
  return task.items.filter((round) => round.id > removed_at && round.status !== ERoundStatus.CANCELED && getImplementStage(round.wait) === stage).at(-1)
}

/**
 * 看项目现在有没有页面：实现里有还在的交互那一轮（等 $ui_discuss），见 findLiveStageRound
 * @param task 实现任务
 * @returns 有页面为 true
 */
export function hasPage(task: ITaskItem): boolean {
  return findLiveStageRound(task, '$ui_discuss') !== undefined
}

/**
 * 清单现在有哪些项目、哪个有页面：项目看流程的项目名单，加减时跟着更新；页面看它的实现任务，见 hasPage
 * @param flow 流程信息
 * @returns 清单现在的项目
 */
function readScope(flow: IFlowInfo): IProjectItem[] {
  return flow.projects.map((name) => {
    const task = flow.tasks.find(({ key }) => key === `${IMPLEMENT_PREFIX}${name}`)
    return { name, has_page: task ? hasPage(task) : false }
  })
}

/**
 * 范围没变、或者不看范围时的结果：只有找影响用的清单
 * @param tasks 清单里已有的任务
 * @returns 范围没变的结果
 */
export function buildScopeBase(tasks: ITaskItem[]): IScopeChangeResult {
  return { preview: buildPreview(tasks, []), add_list: [], write_list: [] }
}

/**
 * 把范围变了的写入放在后续写入前面：补的任务在最前，再是项目名单、追加的轮次、取消的轮次、重算的等待；要发的消息合在一起
 * @param scope 看范围的结果
 * @param written 后续的写入和异常信息
 * @returns 合在一起的写入和异常信息
 */
export function withScopeWrites(scope: IScopeChangeResult, written: IHandleWriteResult): IHandleWriteResult {
  const notices = [...(scope.notices ?? []), ...(written.notices ?? [])]
  return { ...written, write_list: [...scope.add_list, ...scope.write_list, ...written.write_list], ...(notices.length > 0 ? { notices } : {}) }
}

/**
 * 看范围变没变，变了给出清单要补的、要取消的；一般、复杂档排了实现任务之后才看，简单档和只排到聊技术为止的不看
 *  - 清单现在的项目见 readScope；按这次的内容给出变更之后的项目，见 judgeScope，两边比出加了、减了哪些项目和页面
 *  - 一般档的出稿默认不排：清单里已经有出稿的照有算；没有的，有项目有页面、调用者这次提到要出稿才补，见 isDesignNeeded；项目和页面没变、只是补出稿的也照下面「加」的做法补
 *  - 加：按加减之后的项目用 arrangeTasks 排一份完整清单，方案用最新的，见 collectFlowSchemes；这一批要接着聊的场景按没做完算，用到它的轮次写代指
 *    - 清单里没有的任务补进去，位置见 addMissingTasks，第 1 轮按排清单时的写法；加项目补实现，加页面补聊 UI，复杂档再补写 UI 方案、出稿；一般档要出稿的补出稿，实现跟着补样式和布局那一轮
 *    - 清单里有的任务：轮次都取消了的，按排清单时的写法补第 1 轮，执行测试、CR 是用户说整个不用测、不用审而取消、现在还管着的不补，见 isCheckDeclined；每个项目的实现，排清单时的哪一种轮次没有还在的（见 findLiveStageRound），按排清单时的写法补上，加页面就是补交互、样式和布局两轮
 *    - 派出过的执行测试、CR、写总结、提交推送不在这里加轮次，前面的任务做完时由 addNextRounds 加
 *  - 减：和变更同一条规则，看用到这块内容的轮次做到哪了；找受影响任务的模型函数不给这几处，免得处理两遍；任务的轮次都了结的记完成，等它的任务就放行了，见 cancelRound
 *    - 没派出的取消：砍项目是它的实现里没派出的轮次；砍页面是那个项目实现里没派出的交互、样式和布局轮次；没有项目有页面了，聊 UI、写 UI 方案、出稿没派出的轮次也取消
 *    - 实现正在跑、那一轮用到这块（砍项目的哪一轮都算，砍页面的是交互、样式和布局那一轮）或者前面写过代码的：改那一轮的入参，写入之后给那个实例发消息，同一个实例前面几轮写过的由它一起撤，不追加，见 changeRunningRound；入参是一条删除功能，那一轮还有别的内容的（追加的轮次）把这条换进去，见 mergeRunningContent；消息发不出去的见 buildFallback
 *    - 实现没有在跑的、写过代码的（排在上一次去掉之后、派出过的轮次）：追加一轮，一条删除功能，功能名写项目或者项目的页面；一轮都没派出过的不追加
 *    - 没有项目有页面了，聊 UI、写 UI 方案、出稿正在跑的：把一条方案变动（页面改成本次不做）换进入参，原来的内容保留，见 mergeRunningContent；写入之后发消息，不追加
 *    - 实现任务因此做完的，补上该做的下一步，见 addAfterCancel
 *  - 项目名单有加减的，跟着更新
 *  - 等待：补的任务、补的轮次、已经在清单里没派出的轮次，都按加减之后的清单重算，见 recomputeWaits
 * @param flow 流程信息
 * @param content 这次的内容，交给 judgeScope
 * @param schemes 这次的方案，没有时给空数组；补任务时并进流程里的方案
 * @param reopen 这一批要接着聊的场景；没有时不传
 * @returns 看范围的结果；范围没变时只有找影响用的清单
 */
export function checkScope(flow: IFlowInfo, content: string[], schemes: ISchemeItem[], reopen?: EDiscussScene[]): IScopeChangeResult {
  const base = buildScopeBase(flow.tasks)
  // 简单档、还没排实现任务的不看
  if (flow.rank === EFlowRank.SIMPLE || !flow.tasks.some(({ key }) => key.startsWith(IMPLEMENT_PREFIX))) return base
  // 按这次的内容给出变更之后的项目，和清单现在的比
  const current = readScope(flow)
  const projects = judgeScope(flow, current, content)
  const currentOf = (name: string) => current.find((item) => item.name === name)
  const { rank, branch } = flow
  // 一般档的出稿：清单里已经有的照有算，没有的看调用者这次提没提
  const all = collectFlowSchemes(flow, schemes)
  const had_design = !isUnusedTask(flow.tasks.find(({ key }) => key === 'design_discuss'))
  const has_page = projects.some((item) => item.has_page)
  const needs_design = rank === EFlowRank.NORMAL && has_page && (had_design || isDesignNeeded(all, content)) ? true : undefined
  const scope_same = projects.length === current.length && projects.every((item) => currentOf(item.name)?.has_page === item.has_page)
  if (scope_same && (!needs_design || had_design)) return base
  const arranged = arrangeTasks({ rank, branch, schemes: all, projects, reopen, needs_design })
  const { preview } = base
  const write_list: TFlowWriteItem[] = []
  // 追加一轮：写入，并放进找影响用的清单，等待最后重算；记下清单里的那一轮对应哪条写入
  const appended = new Map<IRoundItem, INewRoundItem>()
  const appendRound = (task: ITaskItem, data: INewRoundItem) => {
    write_list.push(appendPreviewRound(preview, task.key, data))
    appended.set(task.items.at(-1)!, data)
  }
  // 没派出的轮次取消
  const cancelRounds = (task: ITaskItem, rounds: IRoundItem[], reason: string) =>
    write_list.push(...rounds.filter(({ status }) => status === ERoundStatus.TODO).flatMap((round) => cancelRound(task, round, reason)))
  // 正在跑的：入参改成给的内容，写入之后发消息
  const notices: IChangeNoticeItem[] = []
  const runningOf = (task: ITaskItem) => (task.background ? task.items.find(({ status }) => status === ERoundStatus.DOING) : undefined)
  const changeRunning = (task: ITaskItem, round: IRoundItem, line: string, merged: TParamValue[]) => {
    const { write, notice } = changeRunningRound(task, round, [line], merged)
    write_list.push(write)
    notices.push(notice)
    return notice
  }
  // 去掉的那一条：删除功能，功能名写项目或者项目的页面
  const buildRemoveLine = (name: string, page: boolean, detail: string) =>
    formatChanges([{ type: EChangeType.REMOVE, content: `${buildRemovePrefix(name, page).slice(`${EChangeType.REMOVE}：`.length)}${detail}` }])[0]
  // 实现在跑、用到这块或者写过的发消息，没在跑、写过的追加一轮去掉
  const removeWritten = (task: ITaskItem, line: string, written: boolean, page: boolean) => {
    const round = runningOf(task)
    const holds = round !== undefined && (!page || ['$ui_discuss', '$design_discuss'].includes(getImplementStage(round.wait) ?? ''))
    if (round && (holds || written)) {
      const notice = changeRunning(task, round, line, holds ? [line] : mergeRunningContent(preview, task, round, [line], written))
      notice.fallback = buildFallback(preview, notice, rank)
    } else if (written) appendRound(task, { params: [EImplementScene.REQ, line, branch] })
  }
  // 项目名单有加减的，跟着更新
  if (projects.length !== current.length || projects.some(({ name }) => !currentOf(name)))
    write_list.push({ layer: EFlowLayer.FLOW, action: EFlowWriteAction.UPDATE, data: { projects: projects.map(({ name }) => name) } })
  // 加：清单里没有的任务补进去
  const add_list = addMissingTasks(flow, arranged)
  for (const { data, before } of add_list) {
    const index = before ? preview.findIndex(({ key }) => key === before) : preview.length
    preview.splice(index, 0, toTaskItem(data))
  }
  const added_keys = add_list.map(({ data }) => data.key)
  // 加：清单里有的任务，按排清单时的写法补回不在的轮次
  for (const data of arranged.filter(({ key }) => !added_keys.includes(key))) {
    const task = preview.find(({ key }) => key === data.key)
    if (!task) continue
    // 每个项目的实现：哪一种轮次没有还在的就补上
    if (task.key.startsWith(IMPLEMENT_PREFIX)) {
      for (const { wait, params } of data.items) {
        const stage = getImplementStage(wait)
        if (stage && !findLiveStageRound(task, stage)) appendRound(task, { wait, params })
      }
      continue
    }
    // 其余：轮次都取消了的，补第 1 轮；用户说过整个不用测、不用审还管着的执行测试、CR 不补
    if (!isUnusedTask(task)) continue
    if ((task.key === 'run_test' || task.key === 'code_review') && isCheckDeclined(flow, task.key, task)) continue
    const [{ skill, wait, params }] = data.items
    appendRound(task, { skill, wait, params })
  }
  // 减：砍掉的项目，没派出的都取消；写过代码的追加一轮去掉
  for (const { name } of current.filter((item) => !projects.some((project) => project.name === item.name))) {
    const task = preview.find(({ key }) => key === `${IMPLEMENT_PREFIX}${name}`)
    if (!task) continue
    cancelRounds(task, task.items, `项目 ${name} 不在这次需求的范围里了`)
    const removed_at = findRemovedAt(task, false)
    const written = task.items.some((round) => round.id > removed_at && round.status === ERoundStatus.DONE)
    removeWritten(task, buildRemoveLine(name, false, `去掉这次需求在 ${name} 里写过的改动`), written, false)
  }
  // 减：砍掉的页面，交互、样式和布局没派出的取消；写过代码的追加一轮去掉
  for (const { name } of current.filter((item) => item.has_page && projects.some((project) => project.name === item.name && !project.has_page))) {
    const task = preview.find(({ key }) => key === `${IMPLEMENT_PREFIX}${name}`)
    if (!task) continue
    const removed_at = findRemovedAt(task, true)
    const page_rounds = task.items.filter(
      (round) =>
        round.id > removed_at && round.status !== ERoundStatus.CANCELED && ['$ui_discuss', '$design_discuss'].includes(getImplementStage(round.wait) ?? ''),
    )
    cancelRounds(task, page_rounds, `项目 ${name} 的页面不做了`)
    const written = page_rounds.some(({ status }) => status === ERoundStatus.DONE)
    removeWritten(task, buildRemoveLine(name, true, '去掉这次需求写过的页面改动（交互、样式和布局），逻辑保留'), written, true)
  }
  // 减：没有项目有页面了，聊 UI、写 UI 方案、出稿没派出的也取消
  if (current.some(({ has_page }) => has_page) && !projects.some(({ has_page }) => has_page)) {
    for (const task of preview.filter(({ key }) => PAGE_TASK_KEYS.includes(key))) {
      cancelRounds(task, task.items, '这次需求没有页面了')
      const round = runningOf(task)
      if (round) changeRunning(task, round, NO_PAGE_LINE, mergeRunningContent(preview, task, round, [NO_PAGE_LINE], false))
    }
  }
  // 等待：没派出的轮次按加减之后的清单重算；补的任务写在它的数据上，追加的轮次写在追加的那条写入上，其余写更新
  for (const { key, round } of recomputeWaits(preview, rank)) {
    const added = add_list.find(({ data }) => data.key === key)?.data
    const append_data = appended.get(round)
    if (added) Object.assign(added.items[round.id - 1], { wait: round.wait, params: round.params })
    else if (append_data) Object.assign(append_data, { wait: round.wait, params: round.params })
    else
      write_list.push({ layer: EFlowLayer.ROUND, action: EFlowWriteAction.UPDATE, key, id: round.id, data: { wait: round.wait ?? [], params: round.params } })
  }
  return notices.length > 0 ? { preview, add_list, write_list, notices } : { preview, add_list, write_list }
}
