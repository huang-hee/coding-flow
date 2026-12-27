/** @module 调整轮次，三个档位共用一条规则，先找到用到这块内容的那一轮，再看它的状态：待派发的换进它的内容，撤光了记已取消；正在跑的改它的入参，给那个实例发消息；已返回的并进这个任务待派发的那一轮，没有的追加一轮、只写这次变的；已返回、任务另有一轮在跑的，现在就改还是等它做完再改由主会话二选一。执行测试、CR 正在跑时要改代码的不动它，实现做完再加轮次，见 addNextRounds；写文档派出过之后才定的 CR 方案、稿子追加给它，见 appendDocResults；要补聊的放进对应的讨论，见 routeChange；清单里没有实现任务、又要改代码的补上实现，见 fillImplementTasks */

import { EFlowRank, ERoundStatus, ESkillName, ETaskStatus, IFlowInfo, IRoundItem, ITaskItem, TParamValue, TRunFlowInfo } from '../../types/common'
import { EDiscussScene } from '../../types/deep-discuss'
import { EImplementScene } from '../../types/implement'
import {
  EFlowLayer,
  EFlowWriteAction,
  IAffectContextInfo,
  IAffectedTaskItem,
  IAffectFindResult,
  IAffectSourceInfo,
  IChangeItem,
  IChangeNoticeItem,
  IContentPartItem,
  IDocFillItem,
  IHandleWriteResult,
  INewRoundItem,
  INewTaskItem,
  IRoundUpdateItem,
  ISchemeItem,
  IUnplacedItem,
  TContentPartKind,
  TFlowWriteItem,
} from '../../types/start-flow'
import {
  buildImplementTask,
  DISCUSS_KEYS,
  getArrangedWait,
  getImplementStage,
  isAppendedRound,
  isImplementKey,
  isTestNeeded,
  SCENE_ORDER,
} from './arrange-tasks'
import { findQueuedRound, hasPendingRound, isCheckDeclined, isClosedRound, isDeclineReason, isUnusedTask, PROMPT_REF } from './common'
import { hasProjectFileChanged } from './next-step'
import { fetchSettledParts, getRoundParts, isPartSettled, isPartsRound, readPartKind } from './settle-parts'

/** 放在讨论那一轮的内容开头的标记：还没聊的讨论收到的别的场景的内容 */
const STASH_MARK = '其他场景内容：'

/** 下一步的任务：执行测试、CR、写总结、提交推送，按清单先后；只在前面的任务做完时加轮次，见 addNextRounds */
export const NEXT_STEP_KEYS = ['run_test', 'code_review', 'flow_summary', 'commit_push']

/** 执行测试、CR 的任务名，按先后 */
export const CHECK_KEYS = ['run_test', 'code_review'] as const

/** 一轮由哪几部分组成、各部分定了没有；定了、这一轮里还没写明确内容的，带上取到的最新完整内容 */
interface IRoundPartItem {
  kind: TContentPartKind
  settled: boolean
  /** 最新的完整内容，不带开头的标记；取不到的不带 */
  content?: string
}

/** 各技能入参里放内容的位置，按各技能入参的先后 */
const CONTENT_INDEXES: Partial<Record<ESkillName, number>> = {
  [ESkillName.DEEP_DISCUSS]: 1,
  [ESkillName.WRITE_FILE]: 0,
  [ESkillName.UPDATE_FILE]: 1,
  [ESkillName.IMPLEMENT]: 1,
  [ESkillName.DESIGN_UI]: 0,
  [ESkillName.RUN_TEST]: 0,
  [ESkillName.CODE_REVIEW]: 0,
}

/**
 * 给还没聊的讨论收到的别的场景的内容开头标上「其他场景内容：」
 * @param content 别的场景带来的内容
 * @returns 带标记的内容
 */
export function markStash(content: string): string {
  return `${STASH_MARK}${content}`
}

/**
 * 取入参里放内容的那一项，按一份一项给
 * @param params 入参
 * @param skill 这一轮的技能
 * @returns 内容，一份一项；没有内容这一项时为空数组
 */
export function getContent(params: TParamValue[] = [], skill: ESkillName | undefined): TParamValue[] {
  const index = skill === undefined ? undefined : CONTENT_INDEXES[skill]
  if (index === undefined || params[index] === undefined) return []
  return [params[index]].flat()
}

/**
 * 换掉入参里放内容的那一项，其余原样；原来是一份的、新内容也只有一份，照原来的样子写那一份；新内容只有一个代指的，写成一个代指
 * @param params 原来的入参
 * @param skill 这一轮的技能
 * @param content 新的内容
 * @returns 换过内容的入参
 */
export function replaceContent(params: TParamValue[] = [], skill: ESkillName | undefined, content: TParamValue[]): TParamValue[] {
  // 按技能找内容的位置，没有内容这一项的技能原样不动
  const index = skill === undefined ? undefined : CONTENT_INDEXES[skill]
  if (index === undefined) return params
  const res = [...params]
  res[index] = content.length === 1 && (!Array.isArray(res[index]) || content[0] === PROMPT_REF) ? content[0] : content
  return res
}

/**
 * 模型执行：把这次变了什么换进一轮原来的内容里，换好的内容整份写回；还没派出的轮次和正在跑的轮次都用它
 *  - 只动改到的那几处，换成最新的写法，别的原样；不留旧的写法，也不写「原来是什么、改成什么」
 *  - 按部分组成的轮次（给了 parts）：改到的部分写了明确内容的，换进那一部分；还是代指、已经定了的，在 parts 带的最新完整内容上换进这次的变化写上（开头的标记见 formatPart），按 parts 的先后放；代指只留给还没定的部分，parts 都写上了的去掉代指；改到的部分还没定的不写，定了之后再换进来；parts 里没带内容的不编
 *  - 正在跑的轮次：入参都是明文，不写代指
 *  - 开头带「其他场景内容：」的（给还没聊的讨论的）：去掉标记后按上面的规则换；这一轮用到它改的那一场方案的，换进或者写上那一场方案，这一条不再留；用不到的整条连同标记原样留着，接在后面
 *  - 删除、不做了的（删除功能，或者写文档的方案变动改成本次不做）、改回原样的：
 *    - 撤的是这一轮里写着的变更（改回原样、先新增后删除、先删除后新增都算）：还没做，直接去掉这一条，不看 done_before
 *    - 撤的不在这一轮里、是前面的轮次做过的（done_before 为 true）：写成删除功能，写明去掉哪些内容，不能只去掉
 *    - 前面没有轮次做过的：从内容里去掉这块，写文档的照写这条方案变动、原来的内容保留
 *    - 整轮都去掉了，返回空数组
 *  - 原来的内容里没有对应处的，比如新加一个按钮，写进它该在的那一段；哪一段都不合适才新增一条；补的用例、要审的那处这类不分类型的文本接在后面
 *  - 追加的那一轮里是变更：同一处又改了，合成一条，开头的类型和写法照最新的（见 IChangeItem），方案变动原来的值取最早的、改成的值取最新的；没提过的新增一条
 *  - 补的用例、要审的那处又说不要了的：去掉写着它的那一条，别的原样；整轮只有这一条的，返回空数组，正在跑的轮次也一样；这一轮里没写着它的（写在已经返回的那一轮里），不用测了的这一条接在后面
 *  - 测试方案、CR 方案里的某一条说不测、不审了的：从那份方案里去掉这一条，别的原样
 *  - CR 意见、缺陷用户说不改了的：还没派出的去掉写着它的那几条，别的原样，整轮都去掉了返回空数组；正在跑的把那几条换成写明不改了
 *  - 只换同一来源的内容：变更换方案和变更，不动缺陷、CR 意见、上轮意见、快照，这些另起一条
 *  - CR：内容最后那个代指（CR 要派出时主会话汇总的实现总结和测试总结）原样留在最后
 * @param existing 原来的内容，一份一项
 * @param changes 这次的内容，一份一项
 * @param appended 这一轮是后来追加的、里面是变更时为 true
 * @param parts 还没派出、按部分组成的轮次由哪几部分组成，按先后，见 readRoundParts；不按部分组成的、正在跑的轮次给空数组
 * @param done_before 用到这块内容的轮次里有派出过的为 true
 * @returns 换好的内容，一份一项；整轮都去掉了时为空数组
 */
declare function replaceChangedContent(
  existing: TParamValue[],
  changes: TParamValue[],
  appended: boolean,
  parts: IRoundPartItem[],
  done_before: boolean,
): TParamValue[]

/**
 * 模型执行：看执行测试、CR 这一轮的内容里，补的用例、要审的那处是不是都撤光了：只剩聊过的方案、从项目上下文和历史对话里读的方案、代指；还有别的要它测、要它审的（比如这次的改动、接着测的用例）不算
 *  - 用户说过整个不用测、不用审之后才加的那一轮，和简单档清单里有实现、这次撤掉的是补的用例的执行测试那一轮，这次的改动、接着测的用例也不算别的，只看补的还在不在；用户又说要测、要审的那句算补的
 * @param content 撤掉之后的内容，一份一项
 * @param supplement_only 只看补的还在不在的为 true：说过整个不用测、不用审之后才加的那一轮，简单档清单里有实现、这次撤掉的是补的用例的执行测试那一轮
 * @returns 撤光了为 true
 */
declare function isSupplementGone(content: TParamValue[], supplement_only: boolean): boolean

/**
 * 执行测试、CR 补的那处撤掉之后，还没派出的那一轮还要不要做
 *  - 只看为补的内容当场建的那一轮，前面有轮次派出过、后来追加的不算；内容里有自己那一场的方案（测试方案、CR 方案）的不算；清单里有提交推送的，这一轮是排清单时排的，也不算
 *  - 简单档的执行测试，清单里有提交推送的也要看：简单档排清单时默认不排执行测试，有提交推送不说明这一轮是排清单时排的。内容里有测试方案的一定测，这一轮留着；没有测试方案的，补的用例撤光之后，按聊过的方案和后来的变更重新判一次要不要测（动了业务逻辑或者调用者主动要求测的要测，见 isTestNeeded），要测的这一轮留着，不用测的这一轮不做了。这一轮是排清单时排的，或者内容后面已经接上实现结果的，都这样判。简单档的执行测试这样判有三个前提，有一个前提不满足的，清单里有提交推送的这一轮留着，清单里没有提交推送的照最后一条「其余的」判：
 *    - 清单里有实现任务，并且实现任务不是每一轮都已取消
 *    - 这次撤掉的是补的用例；这一轮的内容因为别的原因变少的，不满足这个前提
 *    - 这一轮撤掉之前的内容里没有测试方案；这次撤掉的是测试方案里的条目、把整份测试方案撤没了的，不满足这个前提
 *  - 用户说过整个不用测、不用审（见 isCheckDeclined）之后又为补的内容加的那一轮，别的都不看，补的撤光了就不做，回到不用测、不用审
 *  - 其余的，补的都撤光了的不做，见 isSupplementGone；CR 例外，项目里改过文件的本来就要审，照做。实现、执行测试还没做完、之后才改文件的，做完时再加，见 addNextRounds
 * @param flow 流程信息
 * @param preview 清单
 * @param task 执行测试或者 CR
 * @param round 还没派出的那一轮
 * @param content 撤掉之后的内容，一份一项
 * @param dropped 这次撤掉的是补的用例、要审的那处为 true；这一轮的内容因为别的原因变少的为 false
 * @returns 不做了为 true
 */
function isSupplementDropped(flow: TRunFlowInfo, preview: ITaskItem[], task: ITaskItem, round: IRoundItem, content: TParamValue[], dropped: boolean): boolean {
  // 说过整个不用测、不用审之后加的
  const check_key = task.key === 'run_test' ? 'run_test' : 'code_review'
  if (isCheckDeclined(flow, check_key, { ...task, items: task.items.filter(({ id }) => id < round.id) })) return isSupplementGone(content, true)
  if (isAppendedRound(task, round)) return false
  // 内容里有自己那一场的方案
  const own_scene = task.key === 'run_test' ? EDiscussScene.TEST : EDiscussScene.REVIEW
  if (content.some((value) => readPartKind(value) === own_scene)) return false
  // 简单档的执行测试，清单里有实现、这次撤掉的是补的用例、撤掉之前的内容里没有测试方案：补的用例撤光了，按这一批写到这里的清单重新判要不要测
  const has_implement = preview.some((item) => isImplementKey(item.key) && !isUnusedTask(item))
  const had_scheme = getContent(round.params, round.skill ?? task.skill).some((value) => readPartKind(value) === own_scene)
  if (flow.rank === EFlowRank.SIMPLE && task.key === 'run_test' && has_implement && dropped && !had_scheme)
    return isSupplementGone(content, true) && !isTestNeeded(collectFlowSchemes({ ...flow, tasks: preview }, []))
  // 其余的：排清单时排的、补的没撤光的照做
  if (preview.some(({ key }) => key === 'commit_push') || !isSupplementGone(content, false)) return false
  return task.key === 'run_test' || !hasProjectFileChanged(flow as IFlowInfo)
}

/**
 * 把给任务的内容写成入参里的一份一项：变更的每一条开头写上类型，见 IChangeItem；不分类型的文本照写
 * @param content 给任务的内容
 * @returns 一份一项
 */
export function formatChanges(content: IAffectedTaskItem['content']): string[] {
  return [content].flat().map((item) => (typeof item === 'string' ? item : `${item.type}：${item.content}`))
}

/**
 * 取任务写的文件：第一轮 write-file 的产物落点，或者 update-file 的目标文件；写文档、写总结任务都有
 * @param task 任务
 * @returns 写的文件；不写文件时返回 undefined
 */
export function getDocPath(task: ITaskItem): string | undefined {
  const [first] = task.items
  const skill = first?.skill ?? task.skill
  // write-file 的第二项是产物落点，update-file 的第一项是目标文件
  if (skill === ESkillName.WRITE_FILE) return String(first.params?.[1])
  if (skill === ESkillName.UPDATE_FILE) return String(first.params?.[0])
  return undefined
}

/**
 * 取任务写的文档停派的原因：写同一份文档的任务里有一个记了停派，都停；一般档写文档和写总结都写 spec.md，一停全停，复杂档只停那一份
 *  - 停派的不派出，也不卡别的任务：等它的算等到，流程记完成、看任务都做完没有时不算它
 * @param tasks 清单
 * @param task 任务；不写文档的不会停派
 * @returns 停派的原因；没停派时返回 undefined
 */
export function getHoldReason(tasks: ITaskItem[], task: ITaskItem): string | undefined {
  const doc_path = getDocPath(task)
  return doc_path === undefined ? undefined : tasks.find((item) => item.hold_reason && getDocPath(item) === doc_path)?.hold_reason
}

/**
 * 看一个任务是不是在等另一个任务：顺着待派发轮次的等待一路找，间接在等的也算
 * @param tasks 清单
 * @param from 从哪个任务找
 * @param target 等的是不是它
 * @returns 在等为 true
 */
export function isWaitingOn(tasks: ITaskItem[], from: string, target: string): boolean {
  const seen = new Set<string>()
  const queue = [from]
  while (queue.length > 0) {
    const key = queue.shift()!
    if (seen.has(key)) continue
    seen.add(key)
    const task = tasks.find((item) => item.key === key)
    const waits = task?.items.filter(({ status }) => status === ERoundStatus.TODO).flatMap(({ wait }) => wait ?? []) ?? []
    for (const item of waits) {
      const name = item.slice(1)
      if (name === target) return true
      queue.push(name)
    }
  }
  return false
}

/**
 * 同组的任务一次只有一个在做：给一个任务追加一轮时，同组里没做完的任务它都等，已经在等它的不等（见 isWaitingOn）；这个任务自己有在跑的轮次的，不写等待
 *  - 组一：实现、执行测试、CR；实现之间不互相等
 *  - 组二：写同一份文件的任务，比如一般档写 spec.md 的写文档任务和写总结
 * @param tasks 清单，一批里前面追加的轮次已经放进去
 * @param key 要追加轮次的任务
 * @returns 要等的任务
 */
export function findGroupWaits(tasks: ITaskItem[], key: string): `$${string}`[] {
  const task = tasks.find((item) => item.key === key)
  if (!task || task.items.some(({ status }) => status === ERoundStatus.DOING)) return []
  const is_check = (item: ITaskItem) => item.key === 'run_test' || item.key === 'code_review'
  const doc_path = getDocPath(task)
  const group = tasks.filter((item) => {
    if (item.key === key) return false
    // 组一：实现之间不互相等
    if (isImplementKey(key) || is_check(task)) return is_check(item) || (isImplementKey(item.key) && !isImplementKey(key))
    // 组二：写同一份文件
    return doc_path !== undefined && getDocPath(item) === doc_path
  })
  return group.filter((item) => item.status !== ETaskStatus.DONE && !isWaitingOn(tasks, item.key, key)).map(({ key: name }): `$${string}` => `$${name}`)
}

/**
 * 下一步的任务追加一轮时等谁：按排清单的写法在现在的清单上重新算（见 getArrangedWait），再加上同组里没做完的（见 findGroupWaits）；两部分里已经在等它的都不等（见 isWaitingOn），不去改别人的等待
 * @param tasks 清单
 * @param key 下一步的任务
 * @param rank 档位
 * @returns 要等的任务
 */
export function buildNextWait(tasks: ITaskItem[], key: string, rank: EFlowRank): `$${string}`[] {
  const arranged = getArrangedWait(tasks, key, rank).filter((name) => !isWaitingOn(tasks, name.slice(1), key))
  return [...new Set([...arranged, ...findGroupWaits(tasks, key)])]
}

/**
 * 执行测试、CR 还没派出的轮次，按实现、执行测试、CR 的先后排，三个档位一样：排在它前面的任务还有没做完的轮次时，它排到后面；一批写入算完之后调
 *  - 还没派出的轮次：原来的等待加上排清单的写法，见 getArrangedWait
 *  - 排在它前面的任务，还没派出的轮次上有等它的去掉，免得互相等：那是它在跑时写的，等的是当时在跑、已经返回的那一轮
 *  - 它正在跑的不动，等它返回；它没有还没派出的轮次的、排在它前面的任务都做完了的也不动
 * @param tasks 清单，写入边算边放进去
 * @param rank 档位
 * @returns 写入；没有要改的为空数组
 */
export function arrangeCheckWaits(tasks: ITaskItem[], rank: EFlowRank): TFlowWriteItem[] {
  const queuedOf = (key: string) => tasks.find((task) => task.key === key)?.items.filter((round) => round.status === ERoundStatus.TODO) ?? []
  // 等待有变化的才写
  const update = (key: string, round: IRoundItem, wait: `$${string}`[]): TFlowWriteItem[] => {
    if (JSON.stringify(wait) === JSON.stringify(round.wait ?? [])) return []
    round.wait = wait
    return [{ layer: EFlowLayer.ROUND, action: EFlowWriteAction.UPDATE, key, id: round.id, data: { wait } }]
  }
  const keys = tasks.map(({ key }) => key)
  const order = [...keys.filter(isImplementKey), 'run_test', 'code_review']
  return ['run_test', 'code_review'].flatMap((key) => {
    const running = tasks.find((task) => task.key === key)?.items.some(({ status }) => status === ERoundStatus.DOING)
    const queued = queuedOf(key)
    const before = order.slice(0, order.indexOf(key))
    const blocked = before.some((name) => hasPendingRound(tasks.find((task) => task.key === name)))
    if (running || queued.length === 0 || !blocked) return []
    const arranged = getArrangedWait(tasks, key, rank)
    // 前面的不再等它，它等前面的
    const released = before.flatMap((name) =>
      queuedOf(name).flatMap((round) =>
        update(
          name,
          round,
          (round.wait ?? []).filter((item) => item !== `$${key}`),
        ),
      ),
    )
    return [...released, ...queued.flatMap((round) => update(key, round, [...new Set([...(round.wait ?? []), ...arranged])]))]
  })
}

/**
 * 看给实现的内容能不能并进排队的那一轮：联调那一轮不并；同一种场景类型的、两边有一边是需求变更的能并
 * @param task 任务
 * @param round 排队的那一轮
 * @param scene_type 这次给实现的场景类型
 * @returns 能并为 true；不是实现任务的都能并
 */
function canMergeScene(task: ITaskItem, round: IRoundItem, scene_type: EImplementScene): boolean {
  if ((round.skill ?? task.skill) !== ESkillName.IMPLEMENT) return true
  const queued = round.params?.[0]
  if (queued === EImplementScene.JOINT) return false
  return queued === scene_type || queued === EImplementScene.REQ || scene_type === EImplementScene.REQ
}

/**
 * 找任务里接这次内容的、还没派出的那一轮：按给的那一轮是哪一种找，不按这一场聊的是什么找
 *  - 给的那一轮还没派出：就是它
 *  - 给的那一轮派出过、取消了，或者没给：排清单时排的、同一种的、还没派出的那一轮，补回来的轮次也在里面；实现按 getImplementStage 认是哪一种，没给的看逻辑那一轮；给的是追加的轮次的不找
 *  - 都没有：并进排队的那一轮（追加的、还没派出的），给实现的看场景类型能不能并，见 canMergeScene
 * @param task 任务
 * @param id 给的那一轮；没给时不传
 * @param scene_type 这次给实现的场景类型
 * @returns 还没派出的那一轮；要追加一轮时返回 undefined
 */
function findTargetRound(task: ITaskItem, id: number | undefined, scene_type: EImplementScene): IRoundItem | undefined {
  const given = task.items.find((round) => round.id === id)
  if (given?.status === ERoundStatus.TODO) return given
  // 排清单时排的、同一种的、还没派出的
  const stageOf = (round: IRoundItem) => (task.key.startsWith('implement_') ? getImplementStage(round.wait) : undefined)
  const basis = given ?? task.items.find((round) => !isAppendedRound(task, round))
  const same =
    given && isAppendedRound(task, given)
      ? undefined
      : task.items.find((round) => round.status === ERoundStatus.TODO && !isAppendedRound(task, round) && (!basis || stageOf(round) === stageOf(basis)))
  if (same) return same
  // 排队的那一轮
  return task.items.find((round) => round.status === ERoundStatus.TODO && isAppendedRound(task, round) && canMergeScene(task, round, scene_type))
}

/**
 * 把这次新排的任务换成清单里任务的样子，和已有的任务一起找影响：轮次序号从 1 起，没写状态的是待派发
 * @param data 新排的任务
 * @returns 清单里任务的样子
 */
export function toTaskItem(data: INewTaskItem): ITaskItem {
  return {
    ...structuredClone(data),
    status: data.status ?? ETaskStatus.TODO,
    items: data.items.map((round, index) => ({ ...structuredClone(round), id: index + 1, status: round.status ?? ERoundStatus.TODO })),
  }
}

/**
 * 建找影响用的清单：已有的任务加这次新排的，复制一份，这一批的写入边算边放进去，不改流程信息
 * @param tasks 清单里已有的任务
 * @param added_list 这次新排的任务
 * @returns 清单
 */
export function buildPreview(tasks: ITaskItem[], added_list: INewTaskItem[]): ITaskItem[] {
  return [...structuredClone(tasks), ...added_list.map(toTaskItem)]
}

/** 受影响的任务，给实现的带上写着原来那条变更的那一轮 */
type TLocatedAffectItem = IAffectedTaskItem & { written_id?: number }

/** 落到一轮上的一份影响 */
interface IRoundAffectItem {
  task: ITaskItem
  /** 落到哪一轮：待派发的或者正在跑的；没有时要追加一轮 */
  round?: IRoundItem
  /** 这次的内容，一份一项 */
  content: string[]
  /** 给执行测试、CR 的，全是补的用例、要审的那处 */
  supplement: boolean
  /** 用到这块内容的轮次里有派出过的 */
  done_before: boolean
  /** 内容里又说不要了的那几条 */
  dropped: string[]
}

/**
 * 模型执行：这次给实现的一条变更是再改一次、或者改回去的，找出原来那条变更写在哪一轮里
 *  - 只在给的轮次的内容里找，说的是同一处的才算；几轮里都写着的给最后一轮
 *  - 第一次改到的、只在排清单时的方案里写着的，算没有
 *  - 说某几条 CR 意见、缺陷不改了的，找写着它们的那一轮
 * @param rounds 后来追加的轮次，已取消的不在里面
 * @param change 这次的一条变更
 * @returns 那一轮的序号；没有时返回 undefined
 */
declare function findChangeRound(rounds: IRoundItem[], change: string): number | undefined

/**
 * 给实现的变更逐条找写着它的那一轮，见 findChangeRound；找到的带上那一轮的序号，这一条按那一轮自己的状态落
 * @param item 受影响的任务
 * @param preview 清单
 * @returns 一条变更一项；不是给实现的、后来没有追加过轮次的原样返回
 */
function splitByChangeRound(item: IAffectedTaskItem, preview: ITaskItem[]): TLocatedAffectItem[] {
  const task = preview.find(({ key }) => key === item.key)
  const appended =
    task?.skill === ESkillName.IMPLEMENT ? task.items.filter((round) => isAppendedRound(task, round) && round.status !== ERoundStatus.CANCELED) : []
  if (appended.length === 0) return [item]
  return [item.content].flat().map((content) => ({ ...item, content: [content], written_id: findChangeRound(appended, formatChanges([content]).join('\n')) }))
}

/**
 * 模型执行：看正在跑的执行测试、CR 这一轮是不是已经让它整轮停下交回了：用户说整个不用测、不用审时给它发过停下交回的消息、入参已经写成不用做了，见 declineCheck；换了会话的从这一轮的入参认
 * @param task 执行测试或者 CR
 * @param round 正在跑的那一轮
 * @returns 已经让它停下交回了为 true
 */
declare function isStopRequested(task: ITaskItem, round: IRoundItem): boolean

/**
 * 模型执行：写着这块内容的那一轮已经返回、同一个任务另有一轮在跑，这次的改动什么时候改，主会话在两种里选一种，没有第三种
 *  - 现在就改：落到在跑的那一轮，改它的入参、给那个实例发一条消息，它在这一轮里一起改；消息发不出去的改按等它做完再改
 *  - 等它做完再改：不动在跑的那一轮；并进承接同一部分的待派发轮次，没有的追加一轮，只写这次变了什么，等在跑的那一轮返回再派
 * @param task 任务
 * @param running 正在跑的那一轮
 * @param content 这次的内容
 * @returns 现在就改为 true
 */
declare function isChangedNow(task: ITaskItem, running: IRoundItem, content: IAffectedTaskItem['content']): boolean

/**
 * 给每一份影响找落到哪一轮，先看给的那一轮的状态，没给的看排清单时的那一轮；同一个任务同一轮的合成一条，内容按先后接上，去掉一模一样的
 *  - 先定看哪一轮的状态：给实现的，写着原来那条变更的那一轮另外找（见 splitByChangeRound），找到的看那一轮；其余看给的那一轮。前面有没有轮次做过这块（done_before）、补的又说不要了的，仍看给的那一轮
 *  - 待派发：就是它
 *  - 正在跑：落到它，一次只给那个实例发一条消息
 *  - 已返回、已取消，这个任务另有一轮在跑：现在就改还是等它做完再改由主会话定，只有这两种，见 isChangedNow；现在就改的落到在跑的那一轮，等它做完再改的照任务没在跑的落
 *  - 已返回、任务没在跑：待派发的那一轮，见 findTargetRound；没有的追加一轮
 *  - 缺陷、CR 意见不发消息，按已返回的落
 *  - 执行测试、CR、写总结、提交推送：没有待派发的轮次时不在这里加，前面的任务做完时加，见 addNextRounds；执行测试、CR 正在跑、这次要改代码的，不打断、不改它的入参。例外是补的用例、要审的那处（不分类型的文本），照待派发、正在跑、已返回这三条落，有正在跑的就落到它，不做二选一；正在跑的那一轮已经让它停下交回了的（后面有因为整个不用测、不用审而取消的轮次，或者说的时候后面没有排着的轮次、只给它发了停下交回的消息，见 isStopRequested），不落到它，按已返回的落
 *  - 补的用例、要审的那处，或者测试方案、CR 方案里的某一条又说不要了的（dropped）：写着它的那一轮正在跑的，落到它；已经返回的 CR、已取消的不处理，没有可撤的；其余照上面几条
 * @param affected_list 受影响的任务
 * @param preview 清单，已有的加这次新排的
 * @param scene_type 这次给实现的场景类型
 * @returns 落到哪一轮
 */
function locateAffected(affected_list: IAffectedTaskItem[], preview: ITaskItem[], scene_type: EImplementScene): IRoundAffectItem[] {
  const merged = new Map<string, IRoundAffectItem>()
  const is_change = scene_type === EImplementScene.REQ
  const items = affected_list.flatMap((item): TLocatedAffectItem[] => (is_change ? splitByChangeRound(item, preview) : [item]))
  for (const { key, id, content, dropped, written_id } of items) {
    const task = preview.find((target) => target.key === key)
    if (!task) continue
    const given = task.items.find((round) => (id === undefined ? !isAppendedRound(task, round) : round.id === id))
    const status = given?.status
    if (dropped && (status === ERoundStatus.CANCELED || (key === 'code_review' && status === ERoundStatus.DONE))) continue
    const is_next = NEXT_STEP_KEYS.includes(key)
    const is_check = CHECK_KEYS.some((name) => name === key)
    const texts = [content].flat().filter((item): item is string => typeof item === 'string')
    // 给的那一轮派出过：前面有轮次做过这块
    const done_before = is_change && (status === ERoundStatus.DOING || status === ERoundStatus.DONE)
    // 落到哪一轮看写着原来那条变更的那一轮，没有的看给的那一轮
    const located = (written_id === undefined ? undefined : task.items.find((round) => round.id === written_id)) ?? given
    const at = located?.status
    // 那一轮派出过或者取消了的，看任务有没有一轮在跑；补的用例、要审的那处同样看
    const sees_running =
      is_change && (at === ERoundStatus.DOING || at === ERoundStatus.DONE || at === ERoundStatus.CANCELED || (is_check && at !== ERoundStatus.TODO))
    const found = sees_running && task.background ? task.items.find((round) => round.status === ERoundStatus.DOING) : undefined
    // 那一轮自己不在跑、任务另有一轮在跑：主会话定等它做完再改的，不看在跑的那一轮；执行测试、CR 不做二选一
    const waits_done = !is_next && found !== undefined && found.id !== located?.id && !isChangedNow(task, found, content)
    const running = waits_done ? undefined : found
    const is_stopping =
      running !== undefined &&
      (task.items.some((round) => round.id > running.id && isDeclineReason(round.skip_reason)) || (is_check && isStopRequested(task, running)))
    const can_check = dropped ? status === ERoundStatus.DOING : is_check && !is_stopping
    // 实现、写文档、出稿：在跑的那一轮照上面定的落；执行测试、CR 只收补的
    const can_change = !is_next || can_check
    const doing = can_change ? running : undefined
    const queued = is_next && running ? findQueuedRound(task) : findTargetRound(task, written_id ?? id, scene_type)
    const round = doing ?? queued
    // 执行测试、CR 在跑、做过的只收补的；写总结、提交推送做过的不收
    const list = is_next && (running || !round) ? (is_check ? texts : []) : formatChanges(content)
    if (list.length === 0) continue
    const merge_key = `${key}#${round?.id ?? ''}`
    const prev = merged.get(merge_key)
    merged.set(merge_key, {
      task,
      round,
      content: [...new Set([...(prev?.content ?? []), ...list])],
      supplement: is_check && list.every((line) => texts.includes(line)) && prev?.supplement !== false,
      done_before: done_before || prev?.done_before === true,
      dropped: [...(prev?.dropped ?? []), ...(dropped ? list : [])],
    })
  }
  return [...merged.values()]
}

/**
 * 写一轮的入参，同时原地改这一轮，找影响用的清单跟着变：改的写更新，这次新排的直接改它的入参
 * @param added_list 这次新排的任务
 * @param key 任务名
 * @param round 改的那一轮
 * @param params 新的入参
 * @returns 写入；这次新排的、没有变化的为空数组
 */
export function updateRoundParams(added_list: INewTaskItem[], key: string, round: IRoundItem, params: TParamValue[]): TFlowWriteItem[] {
  if (JSON.stringify(params) === JSON.stringify(round.params)) return []
  round.params = params
  const added = added_list.find((item) => item.key === key)
  if (added) {
    added.items[round.id - 1].params = params
    return []
  }
  return [{ layer: EFlowLayer.ROUND, action: EFlowWriteAction.UPDATE, key, id: round.id, data: { params } }]
}

/**
 * 追加一轮，同时放进找影响用的清单，一批里后追加的轮次算等待时看得到前面的
 * @param preview 清单
 * @param key 任务名
 * @param data 新的一轮
 * @returns 写入
 */
export function appendPreviewRound(preview: ITaskItem[], key: string, data: INewRoundItem): TFlowWriteItem {
  const task = preview.find((item) => item.key === key)!
  task.items.push({ ...structuredClone(data), id: (task.items.at(-1)?.id ?? 0) + 1, status: ERoundStatus.TODO })
  if (task.status === ETaskStatus.DONE) task.status = ETaskStatus.DOING
  return { layer: EFlowLayer.ROUND, action: EFlowWriteAction.ADD, key, data }
}

/**
 * 这一轮由哪几部分组成、各部分定了没有，交给 replaceChangedContent；定了、这一轮里还没写明确内容的，带上取到的最新完整内容；不按部分组成的（见 isPartsRound）为空数组
 * @param preview 清单
 * @param task 任务
 * @param round 这一轮
 * @param rank 档位
 * @param fetched 取到的已经定了的部分，见 fetchSettledParts
 * @returns 各部分
 */
function readRoundParts(preview: ITaskItem[], task: ITaskItem, round: IRoundItem, rank: EFlowRank, fetched: IContentPartItem[]): IRoundPartItem[] {
  if (!isPartsRound(preview, task, round)) return []
  const existing = getContent(round.params, round.skill ?? task.skill)
  return getRoundParts(preview, task.key, round.wait, rank).map((kind) => {
    const settled = isPartSettled(preview, kind)
    const found = settled && !existing.some((value) => readPartKind(value) === kind) ? fetched.find((item) => item.kind === kind) : undefined
    return found ? { kind, settled, content: found.content } : { kind, settled }
  })
}

/**
 * 把待派发的一轮记已取消，同时原地改这一轮；任务里别的轮次都了结了的，任务记回已完成
 * @param task 任务
 * @param round 待派发的那一轮
 * @param skip_reason 不做的原因
 * @returns 写入
 */
export function cancelRound(task: ITaskItem, round: IRoundItem, skip_reason: string): TFlowWriteItem[] {
  Object.assign(round, { status: ERoundStatus.CANCELED, skip_reason })
  const write_list: TFlowWriteItem[] = [
    { layer: EFlowLayer.ROUND, action: EFlowWriteAction.UPDATE, key: task.key, id: round.id, data: { status: ERoundStatus.CANCELED, skip_reason } },
  ]
  if (task.items.every(isClosedRound)) {
    task.status = ETaskStatus.DONE
    write_list.push({ layer: EFlowLayer.TASK, action: EFlowWriteAction.UPDATE, key: task.key, data: { status: ETaskStatus.DONE } })
  }
  return write_list
}

/** 并进待派发的那一轮时另外要看的 */
interface IMergeRoundOptions {
  /** 这次给实现的场景类型，没给是需求变更 */
  scene_type?: EImplementScene
  /** 这一轮由哪几部分组成，见 readRoundParts */
  parts?: IRoundPartItem[]
  /** 用到这块内容的轮次里有派出过的 */
  done_before?: boolean
  /** 给执行测试、CR 的才给：撤掉补的内容后看这一轮还要不要做 */
  flow?: TRunFlowInfo
  /** 这次的内容里有补的用例、要审的那处又说不要了的为 true */
  dropped?: boolean
}

/**
 * 这次的内容并进待派发的那一轮，见 replaceChangedContent
 *  - 撤掉之后什么都不剩：这一轮记已取消，不管前面的轮次做没做过；执行测试、CR 补的都撤光了、这一轮不用做了的也记已取消，见 isSupplementDropped
 *  - 并进排队的实现那一轮，场景类型不一样的写成需求变更，见 canMergeScene；只是去掉了几条的不变
 * @param preview 清单
 * @param added_list 这次新排的任务，改入参时直接改它们
 * @param task 任务
 * @param round 待派发的那一轮
 * @param content 这次的内容，一份一项
 * @param options 另外要看的
 * @returns 写入
 */
function mergeIntoRound(
  preview: ITaskItem[],
  added_list: INewTaskItem[],
  task: ITaskItem,
  round: IRoundItem,
  content: string[],
  { scene_type = EImplementScene.REQ, parts = [], done_before = false, flow, dropped = false }: IMergeRoundOptions = {},
): TFlowWriteItem[] {
  const skill = round.skill ?? task.skill
  const existing = getContent(round.params, skill)
  const appended = !isPartsRound(preview, task, round)
  const merged = existing.length === 0 ? content : replaceChangedContent(existing, content, appended, parts, done_before)
  // 什么都不剩，或者补的撤光了、不用做了：记已取消
  if (merged.length === 0 || (flow && merged.length < existing.length && isSupplementDropped(flow, preview, task, round, merged, dropped)))
    return cancelRound(task, round, `不做了：${content.join('；')}`)
  const params = replaceContent(round.params, skill, merged)
  const only_removed = merged.every((value) => existing.includes(value))
  if (skill === ESkillName.IMPLEMENT && appended && params[0] !== scene_type && !only_removed) params[0] = EImplementScene.REQ
  return updateRoundParams(added_list, task.key, round, params)
}

/**
 * 派出过的任务追加一轮，只写这次的内容：照最后一轮的入参换掉内容；写文档、写总结用 update-file 补同一份文件；实现的场景类型按这次的来源写，不照抄上一轮
 *  - 等待：执行测试、CR 见 buildNextWait，其余等同组里没做完的，见 findGroupWaits；这个任务自己有一轮在跑的只等讨论，排在自己后面
 * @param preview 清单
 * @param task 任务
 * @param content 这次的内容，一份一项
 * @param rank 档位
 * @param scene_type 这次给实现的场景类型
 * @returns 写入
 */
export function appendAffectedRound(
  preview: ITaskItem[],
  task: ITaskItem,
  content: string[],
  rank: EFlowRank,
  scene_type: EImplementScene = EImplementScene.REQ,
): TFlowWriteItem {
  const last = task.items.at(-1)!
  const doc_path = getDocPath(task)
  const skill = last.skill ?? task.skill
  const params = doc_path ? replaceContent([doc_path, ''], ESkillName.UPDATE_FILE, content) : replaceContent(last.params, skill, content)
  if (!doc_path && skill === ESkillName.IMPLEMENT) params[0] = scene_type
  const data: INewRoundItem = doc_path ? { skill: ESkillName.UPDATE_FILE, params } : { skill: last.skill, params }
  const running = task.items.some(({ status }) => status === ERoundStatus.DOING)
  const waits = CHECK_KEYS.some((key) => key === task.key) ? buildNextWait(preview, task.key, rank) : findGroupWaits(preview, task.key)
  const wait = waits.filter((name) => !running || name.endsWith('_discuss'))
  if (wait.length > 0) data.wait = wait
  return appendPreviewRound(preview, task.key, data)
}

/**
 * 正在跑的一轮有变更：入参换成最新的内容，写入带 changing，状态不变；写入之后给那个实例发消息，见 IChangeNoticeItem
 * @param task 任务
 * @param round 正在跑的那一轮
 * @param content 这次变了什么，一条一项
 * @param merged 这一轮更新后的内容，一份一项
 * @returns 这一轮入参的写入，和要发的消息；消息发不出去时的写入见 buildFallback
 */
export function changeRunningRound(
  task: ITaskItem,
  round: IRoundItem,
  content: string[],
  merged: TParamValue[],
): { write: TFlowWriteItem; notice: IChangeNoticeItem } {
  round.params = replaceContent(round.params, round.skill ?? task.skill, merged)
  return {
    write: { layer: EFlowLayer.ROUND, action: EFlowWriteAction.UPDATE, key: task.key, id: round.id, data: { params: round.params, changing: true } },
    notice: { key: task.key, id: round.id, content, fallback: [] },
  }
}

/**
 * 正在跑的一轮换成最新的内容，见 replaceChangedContent：入参是明文，不带各部分；什么都不剩的写这次变了什么
 * @param preview 清单
 * @param task 任务
 * @param round 正在跑的那一轮
 * @param content 这次变了什么，一条一项
 * @param done_before 前面有轮次做过这块的为 true
 * @returns 换好的内容，一份一项
 */
export function mergeRunningContent(preview: ITaskItem[], task: ITaskItem, round: IRoundItem, content: string[], done_before: boolean): TParamValue[] {
  const merged = replaceChangedContent(getContent(round.params, round.skill ?? task.skill), content, !isPartsRound(preview, task, round), [], done_before)
  return merged.length > 0 ? merged : content
}

/**
 * 变更的消息发不出去时按已返回的处理：并进这个任务待派发的那一轮，没有的追加一轮；在副本上算，不放进清单，一批都算完之后调，看得到这一批加的轮次
 * @param preview 清单
 * @param notice 要发的消息
 * @param rank 档位
 * @returns 写入
 */
export function buildFallback(preview: ITaskItem[], { key, id, content }: IChangeNoticeItem, rank: EFlowRank): TFlowWriteItem[] {
  const copy = structuredClone(preview)
  const task = copy.find((item) => item.key === key)!
  const queued = findTargetRound(task, id, EImplementScene.REQ)
  return queued ? mergeIntoRound(copy, [], task, queued, content, { done_before: true }) : [appendAffectedRound(copy, task, content, rank)]
}

/**
 * 受影响的内容按落到的那一轮的状态写，见 locateAffected；三个档位、各种来源都走这里，清单是已有的加这次新排的
 *  - 待派发：并进去，见 mergeIntoRound；还是代指、已经定了的部分，最新的完整内容先一次取好带进去，见 fetchSettledParts；只有补的用例、要审的那处的不带，免得又被写成方案
 *  - 正在跑：改入参、写入之后发消息，见 changeRunningRound；消息发不出去的见 buildFallback，CR 撤掉的那处不写进去，已经返回的 CR 没有可撤的
 *  - 没有落到的轮次：追加一轮，见 appendAffectedRound
 *  - 执行测试、CR 放在最后，这一批给实现加的轮次算进去
 * @param preview 清单，见 buildPreview，写入边算边放进去
 * @param added_list 这次新排的任务，改入参时直接改它们
 * @param affected_list 落到哪一轮，见 locateAffected
 * @param context 流程信息、档位、从哪来的、给实现的场景类型
 * @returns 已有任务的写入，排在新增任务后面写；正在跑的轮次要发的消息
 */
function applyAffected(preview: ITaskItem[], added_list: INewTaskItem[], affected_list: IRoundAffectItem[], context: IAffectContextInfo): IHandleWriteResult {
  const { flow, rank, scene_type = EImplementScene.REQ } = context
  const write_list: TFlowWriteItem[] = []
  const notices: IChangeNoticeItem[] = []
  // 消息发不出去时要写的内容，和要发的消息一一对应
  const unsent: IChangeNoticeItem[] = []
  // 待派发、按部分组成的：还是代指、已经定了的部分先一次取好
  const pending = affected_list.flatMap(({ task, round, supplement }) =>
    round?.status === ERoundStatus.TODO && !supplement && isPartsRound(preview, task, round)
      ? [{ kinds: getRoundParts(preview, task.key, round.wait, rank), existing: getContent(round.params, round.skill ?? task.skill) }]
      : [],
  )
  const fetched = fetchSettledParts(flow, preview, pending, [])
  const isCheck = ({ task }: IRoundAffectItem) => CHECK_KEYS.some((key) => key === task.key)
  for (const item of [...affected_list.filter((item) => !isCheck(item)), ...affected_list.filter(isCheck)]) {
    const { task, round, content, supplement, done_before, dropped } = item
    if (!round) write_list.push(appendAffectedRound(preview, task, content, rank, scene_type))
    else if (round.status === ERoundStatus.DOING) {
      const { write, notice } = changeRunningRound(task, round, content, mergeRunningContent(preview, task, round, content, done_before))
      write_list.push(write)
      notices.push(notice)
      unsent.push({ ...notice, content: task.key === 'code_review' ? content.filter((line) => !dropped.includes(line)) : content })
    } else {
      const parts = supplement ? [] : readRoundParts(preview, task, round, rank, fetched)
      const options = { scene_type, parts, done_before, flow: isCheck(item) ? flow : undefined, dropped: dropped.length > 0 }
      write_list.push(...mergeIntoRound(preview, added_list, task, round, content, options))
    }
  }
  notices.forEach((notice, index) => {
    if (unsent[index].content.length > 0) notice.fallback = buildFallback(preview, unsent[index], rank)
  })
  return notices.length > 0 ? { write_list, notices } : { write_list }
}

/**
 * 写文档派出过之后才定的结果追加给它：复杂档聊完的 CR 方案给写技术文档，出稿的稿子给写 UI 文档；一般档后来才聊完的方案、后来才出的稿子都给那一个写文档任务；还没派出的由 fillSettledParts 换进那一轮
 *  - 还有按部分组成的轮次没派出的（见 isPartsRound）不在这里写
 *  - 这一部分之前没给过它的，内容是给的 added；给过的，内容是给的 changes，没给的由找受影响的任务给，这里不写
 *  - 有追加的一轮还在排队的并进那一轮，见 mergeIntoRound；没有的追加一轮，等待见 findGroupWaits
 * @param preview 清单，见 buildPreview，写入边算边放进去
 * @param added_list 这次新排的任务，改入参时直接改它们
 * @param fills 要追加的结果
 * @param rank 档位
 * @returns 写入
 */
export function appendDocResults(preview: ITaskItem[], added_list: INewTaskItem[], fills: IDocFillItem[], rank: EFlowRank): TFlowWriteItem[] {
  return fills.flatMap(({ key, kind, added, changes = [] }) => {
    const task = preview.find((item) => item.key === key)
    if (!task || task.items.some((round) => round.status === ERoundStatus.TODO && isPartsRound(preview, task, round))) return []
    // 之前给过的写 changes，没给过的写 added
    const title = added.split('\n')[0]
    const given = task.items.some(
      (round) =>
        round.status !== ERoundStatus.CANCELED &&
        getContent(round.params, round.skill ?? task.skill).some((item) => readPartKind(item) === kind || (typeof item === 'string' && item.startsWith(title))),
    )
    const content = given ? formatChanges(changes) : [added]
    if (content.length === 0) return []
    // 有在排队的并进去，没有的追加一轮
    const queued = findQueuedRound(task)
    return queued ? mergeIntoRound(preview, added_list, task, queued, content) : [appendAffectedRound(preview, task, content, rank)]
  })
}

/**
 * 清单变了之后，没派出的轮次的等待按现在的清单重新算，先算排清单的那部分，再一个个加同组的，见 findGroupWaits
 *  - 下一步的任务（执行测试、CR、写总结、提交推送）：按排清单的写法，见 getArrangedWait
 *  - 每个项目的实现排清单时排的轮次：逻辑等聊技术，交互再等聊 UI，样式和布局再等出稿
 *  - 其余排清单时排的轮次：按排清单的写法；追加的轮次：只等同组的
 *  - 这个任务自己有在跑的轮次的，追加的轮次不写等待，排在在跑的那一轮后面
 * @param preview 清单，改它上面的等待和入参
 * @param rank 档位
 * @returns 等待或者入参变了的轮次，写入时两样都写
 */
export function recomputeWaits(preview: ITaskItem[], rank: EFlowRank): { key: string; round: IRoundItem }[] {
  const pending = preview.flatMap((task) => task.items.filter((round) => round.status === ERoundStatus.TODO).map((round) => ({ task, round })))
  const before = pending.map(({ round }) => JSON.stringify([round.wait ?? [], round.params]))
  // 排清单的那部分
  for (const { task, round } of pending) {
    if (isAppendedRound(task, round) && task.items.some(({ status }) => status === ERoundStatus.DOING)) continue
    const stage = task.key.startsWith('implement_') ? getImplementStage(round.wait) : undefined
    const wait = NEXT_STEP_KEYS.includes(task.key) || !isAppendedRound(task, round) ? getArrangedWait(preview, task.key, rank) : []
    round.wait = stage ? (stage === '$tech_discuss' ? [stage] : ['$tech_discuss', stage]) : wait
  }
  // 再一个个加同组的
  for (const { task, round } of pending) {
    const wait = [...new Set([...(round.wait ?? []), ...findGroupWaits(preview, task.key)])]
    round.wait = wait.length > 0 ? wait : undefined
  }
  return pending
    .filter(({ round }, index) => JSON.stringify([round.wait ?? [], round.params]) !== before[index])
    .map(({ task, round }) => ({ key: task.key, round }))
}

/**
 * 清单里没有实现任务、又要改代码时，补上实现，只有简单档会没有；变更、执行测试有缺陷、CR 不通过要修时共用，清单里已经有实现任务的走 writeAffected 或者直接追加
 *  - 只补实现，排在执行测试、CR、提交前面；执行测试、CR、提交推送用到哪个当场建哪个，实现做完后由 addNextRounds 建或者加轮次
 *  - 已经有、还没派出的执行测试和 CR：多了实现结果这一部分，还没定，内容最后补一个代指（见 fillSettledParts）；内容里一份方案都没有的执行测试不补（按补的用例当场建的，见 addSupplementTask），实现做完时把这次要测的接在后面
 *  - 等待：没派出的轮次，新补的和已经有的，按补好的清单重新算，见 recomputeWaits
 *  - 任务名、入参写法和简单档排清单时一样，也是主任务
 * @param tasks 清单，写入边算边放进去
 * @param branch 工作分支名
 * @param scene 实现的场景类型：变更是 requirement、缺陷是 bug-fix、CR 意见是 review-items-handle
 * @param content 给实现的内容
 * @returns 写入：补的任务在前，再是重算的等待
 */
export function fillImplementTasks(tasks: ITaskItem[], branch: string, scene: EImplementScene, content: TParamValue[]): TFlowWriteItem[] {
  const added: { data: INewTaskItem; before?: string }[] = []
  // 补的任务放进清单：排在给的任务前面，没给的放最后
  const insert = (data: INewTaskItem, before_keys: string[]) => {
    const before = tasks.find(({ key }) => before_keys.includes(key))?.key
    tasks.splice(before ? tasks.findIndex(({ key }) => key === before) : tasks.length, 0, toTaskItem(data))
    added.push({ data, before })
  }
  insert(buildImplementTask(scene, content.length === 1 ? content[0] : content, branch), ['run_test', 'code_review', 'commit_push'])
  // 已经有、还没派出的执行测试和 CR：实现结果还没定，内容最后补一个代指
  const updates = new Map<IRoundItem, IRoundUpdateItem['data']>()
  for (const task of tasks.filter(({ key }) => key === 'run_test' || key === 'code_review')) {
    const round = task.items.find(({ status }) => status === ERoundStatus.TODO)
    if (!round || !isPartsRound(tasks, task, round)) continue
    const content = getContent(round.params, task.skill)
    if (content.includes(PROMPT_REF) || (task.key === 'run_test' && !content.some((value) => readPartKind(value) !== undefined))) continue
    round.params = replaceContent(round.params, task.skill, [...content, PROMPT_REF])
    updates.set(round, { params: round.params })
  }
  // 等待：没派出的轮次按补好的清单重算；新补的任务写在它的数据上，已经有的写更新
  const keys = new Map(tasks.flatMap((task) => task.items.map((round) => [round, task.key] as const)))
  for (const { key, round } of recomputeWaits(tasks, EFlowRank.SIMPLE)) {
    const data = added.find((item) => item.data.key === key)?.data
    if (data) Object.assign(data.items[round.id - 1], { wait: round.wait, params: round.params })
    else updates.set(round, { ...updates.get(round), wait: round.wait ?? [], params: round.params })
  }
  const write_list = [...updates].map(([round, data]): TFlowWriteItem => ({
    layer: EFlowLayer.ROUND,
    action: EFlowWriteAction.UPDATE,
    key: keys.get(round) as string,
    id: round.id,
    data,
  }))
  return [...added.map(({ data, before }) => ({ layer: EFlowLayer.TASK, action: EFlowWriteAction.ADD, data, before }) as const), ...write_list]
}

/**
 * 模型执行：从流程信息里取出已经聊出来的各场景方案，都是改过之后最新的；同一场景用这次的方案
 *  - 首聊聊过的场景：已完成的讨论任务入参里的方案
 *  - 流程里聊完的场景：写文档那一轮的内容、派出过的轮次换成明文的入参、已经写好的文档，开头标明了是哪一场的
 *  - 技术聊完之前：聊需求和聊技术那一轮入参里带着的方案
 *  - 讨论任务没聊全接着聊的那一轮：入参里带着这一场到那时为止的方案，是完整的
 *  - 同一个任务里，派出过的轮次里是当时的方案，后面因为变更追加的轮次里只是变更，合起来才是最新的
 *  - 简单档说清楚、没聊过的变更没有记进讨论任务：从写着它的轮次里取，合进它改的那一场，比如给实现的变更、还没派出时换进内容里的；已取消的轮次不算
 *  - 简单档变更时补的用例、要 CR 审的那处不算方案，不管是哪一次补的；一场里去掉这些、去掉已经改回去的，什么都不剩的，这一场不给
 * @param flow 流程信息
 * @param schemes 这次的方案
 * @returns 各场景最新的方案
 */
export declare function collectFlowSchemes(flow: TRunFlowInfo, schemes: ISchemeItem[]): ISchemeItem[]

/**
 * 要接着聊的，放进改到的那几场
 *  - 简单档变更里还没定的当场聊完，不走这里，见 discussChange；技术确认时档位定成简单、用户要改的走这里
 *  - 那一场的讨论任务聊过的，追加一轮；没聊过的，接在它那一轮的内容后面；内容是这次变了什么（按类型分条，见 IChangeItem），再写「要接着聊的：」
 *  - 清单里没有那一场讨论任务的：照样给出它的任务名，由 writeAffected 当场建，见 createMissingDiscuss；没有页面的流程要聊 UI 的也一样
 * @param change 要接着聊的：属于哪几场、变了什么、要聊什么；没有时不传
 * @returns 受影响的任务和要给的内容；没有任务能接的内容这里总是空的
 */
export function routeChange(change: IAffectSourceInfo['change']): IAffectFindResult {
  const res: IAffectFindResult = { affected: [], unplaced: [] }
  if (!change) return res
  // 改到的那几场，变了什么在前、要接着聊的在后
  const content: (string | IChangeItem)[] = [...(change.changes ?? []), `要接着聊的：\n${change.content}`]
  // 清单里没有那一场讨论任务的也照样给出任务名
  for (const scene of change.scenes) res.affected.push({ key: DISCUSS_KEYS[scene], content })
  return res
}

/**
 * 受影响的讨论任务清单里还没有的，当场建，三个档位一样：一轮待派发，场景是这一场，讨论内容先写代指，派出前换成前面聊过的各场方案；给它的内容由 writeAffected 照常写进这一轮
 *  - 只在清单里没有别的任务能接这块内容时才会给到这里：要不要给讨论任务由找影响的那一步定，见 findAffectedTasks、findChangeAffected、routeChange
 *  - 一般、复杂档首聊没聊技术、清单只排到聊技术为止时，别的场景的内容也是当场建那一场的讨论任务，不先放在聊需求、聊技术那一轮里
 *  - 位置按场景先后：插在清单里排在它后面的第一个讨论任务前面；后面没有讨论任务的，插在第一个不是讨论任务的任务前面；都没有的加在最后
 *  - 按排清单的等待规则本来就等这一场讨论的任务（执行测试、CR、出稿、这一场的写文档、写总结、提交推送，见 getArrangedWait），还没派出的轮次补上等它
 *  - 简单档的实现、执行测试、CR 等用到的方案；每个项目的实现不补，它的轮次靠等谁认是哪一种（见 getImplementStage），多等一场就认错了
 *  - 同时放进清单，一批里后面的写入看得到；补的又说不要了的（dropped）不为它建
 * @param preview 清单，建的任务放进去
 * @param affected_list 受影响的任务
 * @param rank 档位
 * @returns 新增任务的写入，和补等待的写入
 */
function createMissingDiscuss(preview: ITaskItem[], affected_list: IAffectedTaskItem[], rank: EFlowRank): TFlowWriteItem[] {
  // 给了内容、清单里还没有的那几场，按场景先后
  const scenes = SCENE_ORDER.filter(
    (scene) => affected_list.some(({ key, dropped }) => key === DISCUSS_KEYS[scene] && !dropped) && !preview.some(({ key }) => key === DISCUSS_KEYS[scene]),
  )
  return scenes.flatMap((scene): TFlowWriteItem[] => {
    // 入参按 deep-discuss 的先后：场景、讨论内容
    const data: INewTaskItem = { key: DISCUSS_KEYS[scene], skill: ESkillName.DEEP_DISCUSS, items: [{ params: [scene, PROMPT_REF] }] }
    // 位置：排在它后面的第一个讨论任务，没有就是第一个不是讨论任务的任务
    const later_keys = SCENE_ORDER.slice(SCENE_ORDER.indexOf(scene) + 1).map((item) => DISCUSS_KEYS[item])
    const before = (preview.find(({ key }) => later_keys.includes(key)) ?? preview.find(({ skill }) => skill !== ESkillName.DEEP_DISCUSS))?.key
    // 放进清单，后面的写入看得到
    const index = before ? preview.findIndex(({ key }) => key === before) : preview.length
    preview.splice(index, 0, toTaskItem(data))
    // 按排清单的等待规则本来就等这一场讨论的任务，还没派出的轮次补上等它；每个项目的实现、讨论任务不在里面
    const own_wait = `$${data.key}` as const
    const waits = preview
      .filter(({ key }) => getArrangedWait(preview, key, rank).includes(own_wait))
      .flatMap(({ key, items }) =>
        items
          .filter((round) => round.status === ERoundStatus.TODO && !round.wait?.includes(own_wait))
          .map((round): TFlowWriteItem => {
            round.wait = [...(round.wait ?? []), own_wait]
            return { layer: EFlowLayer.ROUND, action: EFlowWriteAction.UPDATE, key, id: round.id, data: { wait: round.wait } }
          }),
      )
    return [{ layer: EFlowLayer.TASK, action: EFlowWriteAction.ADD, data, ...(before ? { before } : {}) }, ...waits]
  })
}

/**
 * 把各技能找出的受影响任务写进清单，各技能的结果处理共用
 *  - 清单里没有的讨论任务当场建，见 createMissingDiscuss；别的清单里没有的任务名算没有任务能接
 *  - 没有任务能接的写进异常信息：从哪来的、什么内容、为什么没有任务接
 *  - 同一个任务同一轮的合成一条，再按那一轮的状态写，见 locateAffected、applyAffected；给实现追加的轮次的场景类型见 IAffectContextInfo
 *  - 项目、页面加减的写入不在这里写，由调用方写在前面；清单用加减之后的
 * @param preview 清单，见 buildPreview；范围变了的用 IScopeChangeResult 的 preview；写入边算边放进去
 * @param added_list 这次新排的任务，改入参时直接改它们
 * @param affected_list 受影响的任务和要补的内容
 * @param unplaced_list 已经知道没有任务能接的内容
 * @param context 档位、从哪来的、给实现的场景类型
 * @returns 当场建的讨论任务和已有任务的写入、正在跑的轮次要发的消息和异常信息
 */
export function writeAffected(
  preview: ITaskItem[],
  added_list: INewTaskItem[],
  affected_list: IAffectedTaskItem[],
  unplaced_list: IUnplacedItem[],
  context: IAffectContextInfo,
): IHandleWriteResult {
  // 清单里没有的讨论任务：当场建，放进清单
  const created = createMissingDiscuss(preview, affected_list, context.rank)
  // 清单里没有的别的任务名：算没有任务能接
  const known_list = affected_list.filter(({ key }) => preview.some((task) => task.key === key))
  const unknown_list = affected_list
    .filter(({ key }) => !preview.some((task) => task.key === key))
    .map(({ key, content }) => ({ content: formatChanges(content).join('\n'), reason: `清单里没有任务 ${key}` }))
  const unplaced = [...unplaced_list, ...unknown_list]
  // 同一个任务同一轮合成一条，再按那一轮的状态写
  const applied = applyAffected(preview, added_list, locateAffected(known_list, preview, context.scene_type ?? EImplementScene.REQ), context)
  const written = { ...applied, write_list: [...created, ...applied.write_list] }
  // 没有任务能接的写进异常信息
  const errors = unplaced.map(({ content, reason }) => `${context.from}带出的内容没有任务能接，${reason}：${content}`)
  return errors.length > 0 ? { ...written, errors } : written
}
