/** @module 执行中的调整和变更：后台子任务返回里列出的调整怎么读、怎么确认，用户提的变更怎么处理；最后都按受影响的任务那一条规则写，见 writeAffected */

import { EFlowRank, EFlowStatus, ERoundStatus, ESkillName, ETaskStatus, IFlowInfo, ITaskItem, TRunFlowInfo } from '../../types/common'
import { EDiscussScene, IDiscussResult } from '../../types/deep-discuss'
import { EImplementScene } from '../../types/implement'
import { ISkillResult } from '../../types/skill'
import {
  EFlowLayer,
  EFlowRecordKind,
  EFlowWriteAction,
  IAdjustConfirmReplyResult,
  IAdjustDecideResult,
  IAffectContextInfo,
  IAffectedTaskItem,
  IAffectFindResult,
  IChangeSplitResult,
  IChattedChangeInfo,
  IHandleInterruptResult,
  IHandleWriteResult,
  IRoundResultItem,
  IScopeChangeResult,
  ISchemeItem,
  IUnplacedItem,
  TFlowWriteItem,
} from '../../types/start-flow'
import { applyFlowWrites } from '../start-flow'
import { appendAffectedRound, buildPreview, CHECK_KEYS, fillImplementTasks, formatChanges, getContent, routeChange, writeAffected } from './affect-tasks'
import { DISCUSS_KEYS, formatSchemes, isImplementKey, isWriteKey, SCENE_ORDER } from './arrange-tasks'
import { buildScopeBase, checkScope, withScopeWrites } from './change-scope'
import { buildRecordWrites, buildRoundPrompt, formatDeclineRecord, invokeSkill, isDeclineReason, isUnusedTask, showToUser } from './common'
import { addSupplementTask, declineCheck } from './next-step'

/** 返回里的调整只展示、记进决策、不停下确认的技能，不论这一轮成功与否都看，见 handleReturnAdjustments */
export const SHOW_ONLY_ADJUST_SKILLS = [ESkillName.IMPLEMENT, ESkillName.RUN_TEST, ESkillName.CODE_REVIEW]

/** 简单档实现任务的任务名 */
const IMPLEMENT_KEY = 'implement'

/**
 * 模型执行：把变更内容分成已经说清楚的，和还没定的
 *  - 还没定的写明属于哪几场、这次变了什么（按类型一条一项，见 IChangeItem）、要聊什么；说清楚的内容带出来的、还没人定过的新问题也算还没定
 *  - 用户认可过的调整都算说清楚的，不放进返回的说清楚的里，只找它们带出来、还没人定过的新问题，比如出稿加了导出按钮、技术方案没定怎么导出
 * @param flow 流程信息，看方案和清单用
 * @param change 用户要改的内容；只有认可过的调整时不传
 * @param approved 用户认可过的调整；没有时给空数组
 * @returns 变更内容里已经说清楚的，以及还没定的
 */
declare function splitChange(flow: TRunFlowInfo, change: string | undefined, approved: string[]): IChangeSplitResult

/**
 * 模型执行：已经说清楚的内容还影响到哪些任务，给出要给每个任务的内容，以及没有任务能接的内容
 *  - 只给清单里已有的任务；简单档的实现，和执行测试、CR 例外，清单里没有的也照样给，见下；一般、复杂档清单里还没有实现任务的（只排到聊技术为止）也例外：内容属于还没排出的那一场的（测试、UI、CR 方案的内容，补的用例、要审的那处也算），给那一场的讨论任务名，由代码当场建，见 createMissingDiscuss，执行测试、CR 这时不建
 *  - 按改的是哪一部分，去找用到这一部分的轮次（各任务的内容由哪几部分组成见 getRoundParts）
 *  - 给的是这次改了什么，怎么落由代码看那一轮做到哪了：还没派出的，这一部分写了明确内容的换进原来的内容里，还是代指的写上这一部分最新的完整内容（见 replaceChangedContent）；正在跑的改它的入参、给那个实例发消息；做过、任务没在跑的并进待派发的那一轮或者追加一轮
 *  - 简单档要改代码的就给实现，不看是哪一场聊出来的结论、也不看排清单时实现用的是哪份方案；只聊出需求结论、清单里聊过技术的也给实现
 *  - 按类型一条一项，见 IChangeItem，开头的类型由代码写：
 *    - 方案变动：<哪里>，<原来> → <改成>
 *    - 新增功能：<功能名>，换行写这个功能的完整方案，不带别的功能
 *    - 删除功能：<功能名>，<去掉哪些内容>
 *    - 这次不做了：给写文档的是方案变动，改成本次不做、原来的内容保留；给实现的是删除功能。给实现的内容里不写「不做」，实现会当成跳过
 *    - 砍掉的功能又要做的：给新增功能，照这次的变更写，不另外找原来聊定的内容
 *  - 讨论任务：聊过的不追加补聊；没聊过的给它那一轮要补的内容
 *  - 实现看用得到这次内容的那一轮：逻辑给只等聊技术的那一轮、交互给等聊 UI 的、样式和布局给等出稿的，写在 id 上；取消了的轮次不给
 *  - 用到这一部分的轮次都给，写明 id，还没派出、正在跑、做过的都算，改需求、新增功能、删除、不做了都一样
 *  - 执行测试、CR：还没派出、用到这一部分（测试方案、CR 方案）的照常给；正在跑的、做过的不给这次要改代码的，不打断它，实现改完由代码加轮次；写总结、提交推送不给
 *  - 补的用例、要 CR 再审的那处，看和代码改动（这次要改的，和已经在排队、在跑的实现改动）有没有关系：
 *    - 有关的是同一件事（例：导出改成只导当前页，再补一条只导当前页的用例）：不为它单独加一轮，派出过的执行测试、CR 不给这一条；执行测试、CR 还没派出的，那一轮里的测试方案、CR 方案照常给；写测试文档照常给；实现做完后加的那一轮会测到、审到
 *    - 无关的是两件事（例：导出改成只导当前页，再补一条用户信息字段是否正常的用例）：给执行测试、CR 补的用例、要审的那处，写成不分类型的文本，由代码按那一轮做到哪了落：还没派出的并进去，正在跑的给它发消息，做过的加一轮
 *  - 项目、页面减掉的：减掉的项目的实现、减掉页面的那个项目实现、执行测试、CR，以及没有项目有页面了时的聊 UI、写 UI 文档、出稿，都由代码处理（见 checkScope），不给，免得处理两遍；别的用到的照常给，比如写文档改成本次不做、出稿去掉那个项目的页面
 *  - 项目、页面这次有加的，清单里已经补上了对应的任务，新补的任务照样给
 *  - 简单档清单里没有实现任务、要改代码的，照样给 implement，由代码补上实现任务；只补用例、只补审一处这类不改代码的不给实现
 *  - 简单档清单里没有执行测试的（没排过，或者每一轮都取消了）：执行测试默认不排，实现做完不一定建，见 isTestNeeded；补的用例和代码改动有没有关系都给 run_test，由代码当场建任务，有关的等实现做完把这次要测的接在后面，见 addSupplementTask
 *  - 清单里没有 CR 的：和代码改动无关、单独要审的那处照样给 code_review，由代码当场建任务；有关的不给，实现做完后建的那一轮会审到
 *  - 补的用例、要审的那处又说不要了的，还有测试方案、CR 方案里的某一条说不测、不审了、不涉及改代码的：给写着它的那个执行测试、CR，dropped 为 true，id 是写着它的那一轮，写在方案里、有一轮正在跑的写正在跑的那一轮；还没派出、正在跑、已经返回的都给，怎么落由代码看那一轮做到哪了
 *    - 内容是不分类型的文本，一条一项，写明不要的是哪一条；写在已经返回的执行测试里的，再写上为它往项目里写过测试文件的由这一轮去掉
 *  - 用户说这次整个不用测、不用审的：给 run_test、code_review，declined 为 true，不写 id，内容写用户的意思；正在跑、还没派出、清单里没有的都给，怎么落由代码定，见 declineCheck
 *  - 说过整个不用测、不用审之后（见 isCheckDeclined），用户又补用例、补审一处、说还是要测要审的：写成不分类型的文本给 run_test、code_review，和代码改动有没有关系都给
 *  - 用户说某几条或者全部 CR 意见、缺陷不改了的：给写着它们的那一轮实现，写不分类型的文本，写明不改的是哪几条
 *  - 出稿要改稿的：写明是改稿、已有稿子的位置和要改的地方
 *  - 给了返回调整的子任务的：它自己已经照着做了的调整不给它；用户要改的涉及它做完的内容，给它
 *  - 除了上面说的这几个，内容该给的任务清单里没有的，列进没有任务能接的，写明什么内容、为什么没有任务接
 * @param tasks 清单
 * @param settled 已经说清楚的内容
 * @param own_key 返回调整的子任务；用户提的变更不传
 * @returns 受影响的任务和要给它的内容；没有任务能接的内容
 */
declare function findChangeAffected(tasks: ITaskItem[], settled: string[], own_key?: string): IAffectFindResult

/**
 * 模型执行：已完成、已终止的流程上又提了一件事，看这次说的内容明显涉及哪些场景，比如只聊过测试的流程上又说要做一个新功能，涉及需求、技术；拿不准的不算
 * @param flow 流程信息
 * @param request 这次提的事
 * @returns 涉及的场景
 */
declare function readRequestScenes(flow: IFlowInfo, request: string): EDiscussScene[]

/**
 * 模型执行：变更聊完，从 deep-discuss 的返回里读出这次聊定的变更，按返回里实际聊到的场景一场一项
 *  - 内容只写这次聊定的变更，不重写整场方案；之后要用最新方案时把讨论任务各轮合起来取，见 collectFlowSchemes
 *  - 讨论内容里写着「已经拍板的」不是这次聊定的，不写：进行中的流程聊之前已经落过了，已完成、已终止的由调用方另外带着
 *  - 返回里的「其他场景内容」按它的场景并进对应的那一项
 * @param data deep-discuss 返回的数据
 * @returns 这次聊定的变更，一场一项；什么都没聊定时为空数组
 */
declare function readChangeSchemes(data: IDiscussResult | undefined): ISchemeItem[]

/**
 * 模型执行：从子任务的返回里读出它列出的调整，一条一项，不筛选，有就列
 *  - 补充里列的对方案（写文档是内容，实现是实现内容，测试是测试方案，CR 是 CR 方案）的调整
 *  - 简单档的实现、执行测试是主会话自己做的，做的时候对方案的调整也算，返回里没列的一样带上
 *  - 出稿另外带上「超出内容的调整」
 *  - 每条写清改了什么、影响范围是什么
 * @param result 子任务的返回
 * @param skill 子任务调的技能
 * @returns 调整；没有时为空数组
 */
declare function readAdjustments(result: ISkillResult<unknown>, skill: ESkillName): string[]

/**
 * 模型执行：写文档返回里的调整，主会话逐条定采用不采用，定不了的问用户，等到实际答复
 * @param flow 流程信息，看方案用
 * @param adjustments 调整，一条一项
 * @returns 采用的和不采用的
 */
declare function decideAdjustments(flow: IFlowInfo, adjustments: string[]): Promise<IAdjustDecideResult>

/**
 * 模型执行：把出稿返回的调整列给用户确认，一次返回的合在一起问一次
 *  - 中途交回时用户已经定过的只列出来，不再问；全是用户定过的，只发出来，不等回复，按都认可返回
 *  - 正在等用户答别的问题时，等那一批答完再问
 * @param adjustments 调整
 * @returns 用户的答复：都认可、有要改的（带上认可的那些）、不做了
 */
declare function confirmAdjustments(adjustments: string[]): Promise<IAdjustConfirmReplyResult>

/**
 * 判断讨论任务聊过没有：没有待派发的轮次算聊过
 * @param task 任务
 * @returns 聊过的讨论任务为 true；不是讨论任务时为 false
 */
function isChattedDiscuss(task: ITaskItem): boolean {
  return task.skill === ESkillName.DEEP_DISCUSS && !task.items.some(({ status }) => status === ERoundStatus.TODO)
}

/**
 * 受影响的任务清单里没有的，当场建，给它的内容写进新建的任务；先后是实现、执行测试、CR
 *  - 实现：要改代码的，见 fillImplementTasks；只有简单档会没有
 *  - 执行测试、CR：补的用例、要审的那处，见 addSupplementTask；每一轮都取消了的也算没有，见 isUnusedTask
 *  - 补的又说不要了的（dropped）不为它建
 *  - 别的任务名不建，由 writeAffected 算没有任务能接
 * @param flow 流程信息，建的任务放进它的清单
 * @param affected 受影响的任务和要给的内容
 * @param new_discuss_keys 这次变更当场加的讨论任务
 * @returns 写入，和建了哪几个任务
 */
function createMissingTasks(flow: IFlowInfo, affected: IAffectedTaskItem[], new_discuss_keys?: string[]): { write_list: TFlowWriteItem[]; keys: string[] } {
  const contentOf = (name: string) => affected.filter(({ key, dropped }) => key === name && !dropped).flatMap(({ content }) => formatChanges(content))
  const needs = (name: string) => contentOf(name).length > 0 && isUnusedTask(flow.tasks.find(({ key }) => key === name))
  const creates_implement = needs(IMPLEMENT_KEY) && !flow.tasks.some(({ key }) => isImplementKey(key))
  const check_keys = CHECK_KEYS.filter(needs)
  return {
    keys: [...(creates_implement ? [IMPLEMENT_KEY] : []), ...check_keys],
    write_list: [
      ...(creates_implement ? fillImplementTasks(flow.tasks, flow.branch, EImplementScene.REQ, contentOf(IMPLEMENT_KEY)) : []),
      ...check_keys.flatMap((key) => addSupplementTask(flow, key, contentOf(key), new_discuss_keys)),
    ],
  }
}

/**
 * 已经说清楚的内容更新受影响的任务，见 findChangeAffected；在项目、页面加减之后的清单上找，见 checkScope
 *  - 给聊过的讨论的去掉：说清楚的内容不用再聊，它带出来的新问题已经由变更处理给到对应的讨论
 *  - 只有认可过的调整时，返回调整的子任务自己已经照着做了，给它的不算
 *  - 清单里没有的实现、执行测试、CR 当场建，见 createMissingTasks；一般、复杂档清单里还没有实现任务的不建，等技术聊完按清单排出来；其余在建好的清单上照常写，见 writeAffected
 *  - 用户说整个不用测、不用审的，等这一批别的都算完再处理，见 declineCheck
 * @param flow 流程信息
 * @param scope 看范围的结果
 * @param settled 已经说清楚的内容
 * @param context 档位、哪一场来的
 * @param unplaced 已经知道没有任务能接的内容，比如没有讨论接得住的还没定的内容
 * @param own_key 返回调整的子任务；用户提的变更不传
 * @param drop_own 为 true 时给返回调整的子任务的不算：只有认可过的调整时
 * @returns 写入和异常信息
 */
function writeSettled(
  flow: IFlowInfo,
  scope: IScopeChangeResult,
  settled: string[],
  context: IAffectContextInfo,
  unplaced: IUnplacedItem[],
  own_key?: string,
  drop_own = false,
): IHandleWriteResult {
  const { preview } = scope
  const added_list = scope.add_list.map(({ data }) => data)
  const found = findChangeAffected(preview, settled, own_key)
  // 只有认可过的调整时，自己已经照着做了的不算；聊过的讨论不追加补聊
  const all = found.affected.filter(({ key }) => !(drop_own && key === own_key) && !preview.some((task) => task.key === key && isChattedDiscuss(task)))
  // 整个不用测、不用审的放在最后处理
  const declined = all.filter((item) => item.declined)
  const affected = all.filter((item) => !declined.includes(item))
  // 清单里没有的当场建；一般、复杂档清单里还没有实现任务的不建，等技术聊完排出来
  const before_implement = context.rank !== EFlowRank.SIMPLE && !preview.some(({ skill }) => skill === ESkillName.IMPLEMENT)
  const created = before_implement ? { write_list: [], keys: [] } : createMissingTasks({ ...flow, tasks: preview }, affected, context.new_discuss_keys)
  const rest = affected.filter(({ key }) => !created.keys.includes(key))
  const written = writeAffected(preview, added_list, rest, [...unplaced, ...found.unplaced], context)
  const skipped = CHECK_KEYS.flatMap((key) => {
    const content = declined.filter((item) => item.key === key).flatMap((item) => formatChanges(item.content))
    return content.length > 0 ? [declineCheck(preview, key, content)] : []
  })
  const notices = [...(written.notices ?? []), ...skipped.flatMap((item) => item.notices ?? [])]
  return {
    ...written,
    write_list: [...created.write_list, ...written.write_list, ...skipped.flatMap((item) => item.write_list)],
    ...(notices.length > 0 ? { notices } : {}),
  }
}

/**
 * 生成写受影响任务时要用的信息：来源按调用方给，给实现追加的是需求变更
 * @param flow 流程信息
 * @param from 哪一场来的
 * @returns 写入要用的信息
 */
function buildChangeContext(flow: IFlowInfo, from: string): IAffectContextInfo {
  return { flow, rank: flow.rank, from }
}

/** 给讨论的内容里带上已经说清楚的，写成已经拍板的，讨论时不重问；没有说清楚的为空数组 */
function formatSettled(settled: string[]): string[] {
  return settled.length > 0 ? [`已经拍板的：\n${settled.join('\n')}`] : []
}

/**
 * 简单档用户提的变更先分一遍，见 splitChange；写变更时先写说清楚的、再聊还没定的
 * @param flow 流程信息
 * @param change 用户要改的内容
 * @returns 说清楚的，以及还没定的
 */
export function splitUserChange(flow: IFlowInfo, change: string): IChangeSplitResult {
  return splitChange(flow, change, [])
}

/**
 * 变更聊完之后，给讨论任务记上这次聊定的：只看返回里实际聊到的场景
 *  - 清单里有那一场的讨论任务：追加一轮，写入时就是已返回，入参按 deep-discuss 的先后：场景、这次聊定的变更
 *  - 清单里没有的：当场加那一场的讨论任务，记已完成，排在清单里第一个不是讨论任务的任务前面
 *  - 那一场的讨论任务还有待派发的轮次的不记，它还要聊，聊定的由受影响的任务给进那一轮
 *  - 不重新定档位，不重排清单
 * @param flow 流程信息
 * @param schemes 这次聊定的变更，一场一项
 * @returns 写入
 */
function writeChatted(flow: IFlowInfo, schemes: ISchemeItem[]): TFlowWriteItem[] {
  const discuss_keys: string[] = Object.values(DISCUSS_KEYS)
  const before = flow.tasks.find(({ key }) => !discuss_keys.includes(key))?.key
  const waiting = flow.tasks.filter(({ items }) => items.some(({ status }) => status === ERoundStatus.TODO)).map(({ key }) => key)
  const list = SCENE_ORDER.flatMap((scene) => schemes.filter((item) => item.scene === scene && !waiting.includes(DISCUSS_KEYS[scene])))
  return list.map(({ scene, content }): TFlowWriteItem => {
    const key = DISCUSS_KEYS[scene]
    const round = { status: ERoundStatus.DONE as const, params: [scene, content] }
    if (flow.tasks.some((task) => task.key === key)) return { layer: EFlowLayer.ROUND, action: EFlowWriteAction.ADD, key, data: round }
    const data = { key, skill: ESkillName.DEEP_DISCUSS, status: ETaskStatus.DONE as const, items: [round] }
    return before ? { layer: EFlowLayer.TASK, action: EFlowWriteAction.ADD, data, before } : { layer: EFlowLayer.TASK, action: EFlowWriteAction.ADD, data }
  })
}

/**
 * 用户说不做了的记进过程记录，和这次变更一批写，确认提交时展示：
 *  - 整个不用测、不用审而取消的：记进未按方案执行；说的时候没有排着的轮次可取消的，由 declineCheck 直接记
 *  - 不改了的 CR 意见、缺陷，从还没派出、正在跑的实现里去掉的：记进跳过没解决的意见、跳过没修的缺陷
 *  - 一条的第一行是「意见 O1：」「缺陷 D1：」，改过的内容里还有同一个开头的不算去掉
 * @param flow 写之前的流程信息
 * @param write_list 这次变更的写入
 * @returns 过程记录的写入；没有的为空数组
 */
function buildSkippedRecords(flow: IFlowInfo, write_list: TFlowWriteItem[]): TFlowWriteItem[] {
  const declined = write_list.flatMap((item) => {
    if (item.layer !== EFlowLayer.ROUND || item.action !== EFlowWriteAction.UPDATE) return []
    const { skip_reason } = item.data
    return isDeclineReason(skip_reason) ? [formatDeclineRecord(item.key === 'run_test' ? 'run_test' : 'code_review', skip_reason ?? '')] : []
  })
  const titleOf = (value: unknown) => (typeof value === 'string' ? /^(意见|缺陷) .+：(?=\n)/.exec(value)?.[0] : undefined)
  const removed = write_list.flatMap((item) => {
    if (item.layer !== EFlowLayer.ROUND || item.action !== EFlowWriteAction.UPDATE || !isImplementKey(item.key)) return []
    const { status, params } = item.data
    const round = flow.tasks.find(({ key }) => key === item.key)?.items.find(({ id }) => id === item.id)
    if (!round || (status !== ERoundStatus.CANCELED && !params)) return []
    const left = status === ERoundStatus.CANCELED ? [] : getContent(params, ESkillName.IMPLEMENT).map(titleOf)
    return getContent(round.params, ESkillName.IMPLEMENT).filter((value): value is string => titleOf(value) !== undefined && !left.includes(titleOf(value)))
  })
  return [
    ...buildRecordWrites(EFlowRecordKind.UNEXECUTED, declined),
    ...buildRecordWrites(
      EFlowRecordKind.SKIPPED_OPINION,
      removed.filter((value) => value.startsWith('意见')),
    ),
    ...buildRecordWrites(
      EFlowRecordKind.SKIPPED_DEFECT,
      removed.filter((value) => value.startsWith('缺陷')),
    ),
  ]
}

/**
 * 变更里还没定的，主会话当场调用一次 deep-discuss（不管是否调用过都调用）聊完；简单档的变更，和已完成、已终止的流程上又提了一件事，都这样聊
 *  - 先分成已经说清楚的和还没定的，三个档位一样，见 splitChange；都说清楚了的不聊
 *  - 有还没定的，聊哪几场照各档位的聊法：
 *    - 简单档：清单里讨论任务的那几场；已完成、已终止的流程再加上这次明显涉及的别的场景
 *    - 一般、复杂档：还没定的属于哪几场就聊哪几场
 *  - 说清楚的当作已经拍板的，接在讨论内容最后，只作背景、不重问
 *  - 聊的期间在跑的后台轮次照常跑，不先挂在哪个讨论任务上
 * @param flow 流程信息
 * @param change 用户要改的内容
 * @param split 已经分好的；没分过的不传
 * @returns deep-discuss 的返回，没有要聊的不返回；聊定的变更，见 IChattedChangeInfo
 */
export async function discussChange(
  flow: IFlowInfo,
  change: string,
  split: IChangeSplitResult = splitUserChange(flow, change),
): Promise<{ result?: ISkillResult<IDiscussResult>; chatted: IChattedChangeInfo }> {
  const { settled, open } = split
  if (open.length === 0) return { chatted: { settled, schemes: [] } }
  const listed = SCENE_ORDER.filter((scene) => flow.tasks.some(({ key }) => key === DISCUSS_KEYS[scene]))
  const involved =
    flow.rank !== EFlowRank.SIMPLE
      ? open.flatMap(({ scenes }) => scenes)
      : [...listed, ...(flow.status === EFlowStatus.ACTIVE ? [] : readRequestScenes(flow, change))]
  const scenes = SCENE_ORDER.filter((scene) => involved.includes(scene))
  const prompt = buildRoundPrompt(ESkillName.DEEP_DISCUSS, undefined, [scenes, [change, ...formatSettled(settled)].join('\n\n')])
  const result = (await invokeSkill(ESkillName.DEEP_DISCUSS, prompt)) as ISkillResult<IDiscussResult>
  return { result, chatted: { settled, schemes: result.success ? readChangeSchemes(result.data) : [] } }
}

/**
 * 说清楚的、聊定的变更写进清单，三个档位一样
 *  1. 按返回里实际聊到的场景给讨论任务记上，见 writeChatted；说清楚、没聊过的不记，写在受影响的任务里
 *  2. 看项目、页面有没有加减，见 checkScope
 *  3. 聊定的变更更新受影响的任务，见 writeSettled：内容是这次改了什么，和排清单时任务用哪份方案无关；简单档这次没有技术结论，实现就用这次的需求结论
 *  4. 执行测试、CR、写总结、提交推送不在这时加轮次，前面的任务做完时由 addNextRounds 加；例外是和代码改动无关、单独补的用例和要 CR 审的那处：清单里有任务的见 writeAffected，没有的这时就建，见 createMissingTasks；简单档清单里没有执行测试的，补的用例和代码改动有没有关系都这时建
 * @param flow 流程信息，只读
 * @param from 哪一场来的，写进异常信息
 * @param chatted 聊定的变更
 * @returns 写入和异常信息；什么都没聊定时没有写入
 */
function writeChattedChange(flow: IFlowInfo, from: string, { settled, schemes }: IChattedChangeInfo): IHandleWriteResult {
  const content = [...settled, ...formatSchemes(schemes)]
  if (content.length === 0) return { write_list: [] }
  // 给讨论任务记上这次聊定的，再在记好的清单上更新受影响的任务
  const discussed = writeChatted(flow, schemes)
  const draft = structuredClone(flow)
  applyFlowWrites(draft, discussed)
  // 当场加的讨论任务里只有这次聊定的变更
  const new_discuss_keys = draft.tasks.filter(({ key }) => !flow.tasks.some((task) => task.key === key)).map(({ key }) => key)
  const scope = checkScope(draft, content, [])
  const written = withScopeWrites(scope, writeSettled(draft, scope, content, { ...buildChangeContext(draft, from), new_discuss_keys }, []))
  return { ...written, write_list: [...discussed, ...written.write_list] }
}

/**
 * 一般、复杂档的变更，和子任务返回的调整
 *  1. 分成已经说清楚的和还没定的，见 splitChange；用户认可过的调整都算说清楚的，只找它们带出来的新问题
 *  2. 实现、执行测试、CR 返回的调整不走这里，见 handleReturnAdjustments
 *  3. 一般、复杂档看项目、页面有没有加减，见 checkScope：说清楚的现在就看；还没定的里有技术的，没定的这次不看，等技术聊完返回再看；只有 UI 没定的现在就看，页面相关的任务现在就补，要聊的放进新补的聊 UI；之后都在加减之后的清单上找
 *  4. 说清楚的马上更新受影响的任务，不等还没定的聊完，见 writeSettled；只有认可过的调整时，返调整的子任务自己不算；用户要改的涉及子任务做完的内容，它自己也算进去
 *  5. 还没定的给那几场讨论，见 routeChange：聊过的追加一轮，写这次变了什么和要接着聊的；没聊过的接在它那一轮的内容后面；清单里没有那一场讨论任务的当场建，见 createMissingDiscuss
 *     - 说清楚的当作已经拍板的带上，只作背景、不重问；聊完返回时只更新这次聊定的，见 findAffectedTasks
 *  6. 执行测试、CR、写总结、提交推送不在这时加轮次，前面的任务做完时由 addNextRounds 加；例外是和代码改动无关、单独补的用例和要 CR 再审的那处，当场按那一轮做到哪了落，见 writeAffected
 * @param flow 流程信息，只读
 * @param from 哪一场来的，写进异常信息
 * @param change 用户要改的内容；只有认可过的调整时不传
 * @param adjusted 子任务返回的调整：用户认可的那些、返回调整的子任务；用户提的变更不传
 * @returns 写入和异常信息
 */
function processScopedChange(flow: IFlowInfo, from: string, change?: string, adjusted?: { approved: string[]; key: string }): IHandleWriteResult {
  const approved = adjusted?.approved ?? []
  // 分成已经说清楚的和还没定的，认可过的调整算说清楚的
  const split = splitChange(flow, change, approved)
  const settled = [...approved, ...split.settled]
  // 只有认可过的调整：返调整的子任务自己不算
  const adjust_only = change === undefined && adjusted !== undefined
  const context = buildChangeContext(flow, from)
  // 看项目、页面有没有加减：说清楚的现在就看；还没定的里有技术的，没定的等技术聊完返回再看
  const open_scenes = split.open.flatMap(({ scenes }) => scenes)
  const scope_content = [...settled, ...(open_scenes.includes(EDiscussScene.TECH) ? [] : split.open.map(({ content }) => content))]
  const scope = scope_content.length > 0 ? checkScope(flow, scope_content, [], open_scenes) : buildScopeBase(flow.tasks)
  const { preview } = scope
  // 说清楚的：马上更新受影响的任务
  const landed: IHandleWriteResult = settled.length > 0 ? writeSettled(flow, scope, settled, context, [], adjusted?.key, adjust_only) : { write_list: [] }
  // 还没定的：给那几场讨论，说清楚的当作已经拍板的带上；没有一场接得住的写进异常信息
  const routed = split.open.map((item) => routeChange(item))
  const affected = routed.flatMap((item) => item.affected).map((item) => ({ ...item, content: [...[item.content].flat(), ...formatSettled(settled)] }))
  const added_list = scope.add_list.map(({ data }) => data)
  const unplaced = routed.flatMap((item) => item.unplaced)
  const opened = writeAffected(preview, added_list, affected, unplaced, context)
  const errors = [...(landed.errors ?? []), ...(opened.errors ?? [])]
  // 给讨论的都是主任务，没有要发的消息
  return withScopeWrites(scope, { ...landed, write_list: [...landed.write_list, ...opened.write_list], ...(errors.length > 0 ? { errors } : {}) })
}

/**
 * 变更处理：用户在入口或者流程执行中提的变更、子任务返回里的调整（认可的和要改的），都走这里
 *  - 说清楚的都不聊，直接落到受影响的任务，三个档位一样
 *  - 说清楚的不等还没定的聊完：还没定的聊定之后再落一次，只落聊定的
 *  - 已经分好、不用再聊的，见 IChattedChangeInfo：直接写，见 writeChattedChange；简单档进行中的变更由 applyChange 分两次给
 *  - 简单档实现返回后用户选的改方案：这时没有别的轮次在跑，还没定的当场聊完，和说清楚的、这一轮的返回一批写，见 discussChange；没聊完（用户不做了）的中断，什么都不写
 *  - 其余见 processScopedChange，还没定的给讨论任务追加一轮
 *  - 用户说整个不用测、不用审的，不改了的 CR 意见、缺陷，记进过程记录，见 buildSkippedRecords
 * @param flow 流程信息，只读
 * @param from 哪一场来的，写进异常信息
 * @param change 用户要改的内容；只有认可过的调整时不传
 * @param adjusted 子任务返回的调整：用户认可的那些、返回调整的子任务；用户提的变更不传
 * @param chatted 已经分好、不用再聊的变更；没分过的不传
 * @returns 写入和异常信息，或者要求中断
 */
export async function processChange(
  flow: IFlowInfo,
  from: string,
  change?: string,
  adjusted?: { approved: string[]; key: string },
  chatted?: IChattedChangeInfo,
): Promise<IHandleWriteResult | IHandleInterruptResult> {
  const talked = !chatted && change !== undefined && !adjusted && flow.rank === EFlowRank.SIMPLE ? await discussChange(flow, change) : undefined
  if (talked?.result && !talked.result.success) return { interrupted: true, reason: `变更没聊完：${talked.result.reason ?? '用户不做了'}` }
  const settled = chatted ?? talked?.chatted
  const changed = settled ? writeChattedChange(flow, from, settled) : processScopedChange(flow, from, change, adjusted)
  return { ...changed, write_list: [...changed.write_list, ...buildSkippedRecords(flow, changed.write_list)] }
}

/**
 * 写文档返回里的调整：逐条定采用不采用，见 decideAdjustments
 *  - 不采用：给这个写文档任务追加一轮 update-file，改回方案原来的写法
 *  - 采用：记进决策，当成方案变了走变更处理，用到这块方案的任务照受影响的任务那一条规则写，见 processChange
 * @param flow 技能自己的处理写完之后的流程信息，只读
 * @param item 这一轮的返回
 * @param adjustments 返回里列出的调整
 * @returns 写入和异常信息，或者要求中断
 */
async function settleDocAdjustments(flow: IFlowInfo, item: IRoundResultItem, adjustments: string[]): Promise<IHandleWriteResult | IHandleInterruptResult> {
  const { key, id } = item
  const { accepted, rejected } = await decideAdjustments(flow, adjustments)
  // 不采用的：在副本上追加一轮改回去，采用的接着在这个样子上算
  const draft = structuredClone(flow)
  const task = draft.tasks.find((target) => target.key === key)!
  const reverted = rejected.length > 0 ? [appendAffectedRound(draft.tasks, task, rejected, flow.rank)] : []
  if (accepted.length === 0) return { write_list: reverted }
  const records = buildRecordWrites(EFlowRecordKind.DECISION, accepted)
  const changed = await processChange(draft, `${key} 的第 ${id} 轮`, undefined, { approved: accepted, key })
  return 'interrupted' in changed ? changed : { ...changed, write_list: [...records, ...reverted, ...changed.write_list] }
}

/**
 * 统一处理返回里列出的调整，各技能共用；在技能自己的处理写完的样子上算
 *  - 没有调整：什么都不写
 *  - 实现、执行测试、CR：成功与否都调；调整展示、记进决策，不确认，流程照常往下；一般、复杂档再把文档更新成调整后的，照受影响的任务那一条规则落到写文档任务上，别的任务不动
 *  - 写文档、更新文档：主会话定采用不采用，见 settleDocAdjustments
 *  - 出稿：列给用户确认一次，见 confirmAdjustments；不做了：中断，什么都不写，这一轮保持已派发
 *  - 出稿的调整都认可、有要改的都走变更处理，见 processChange：都认可的只带认可的调整，有要改的带上要改的和认可的那些
 * @param flow 技能自己的处理写完之后的流程信息，只读
 * @param item 这一轮的返回
 * @returns 写入和异常信息，或者要求中断
 */
export async function handleReturnAdjustments(flow: IFlowInfo, item: IRoundResultItem): Promise<IHandleWriteResult | IHandleInterruptResult> {
  // 没有调整：什么都不写
  const adjustments = readAdjustments(item.result, item.skill)
  if (adjustments.length === 0) return { write_list: [] }
  const { key, id, skill } = item
  // 实现、执行测试、CR：展示、记进决策
  if (SHOW_ONLY_ADJUST_SKILLS.includes(skill)) {
    showToUser(`${key} 的第 ${id} 轮对方案做了调整：\n${adjustments.join('\n')}`)
    const records = buildRecordWrites(EFlowRecordKind.DECISION, adjustments)
    if (flow.rank === EFlowRank.SIMPLE) return { write_list: records }
    // 一般、复杂档：文档更新成调整后的
    const preview = buildPreview(flow.tasks, [])
    const docs = findChangeAffected(preview, adjustments, key).affected.filter((target) => isWriteKey(target.key))
    const written = writeAffected(preview, [], docs, [], buildChangeContext(flow, `${key} 的第 ${id} 轮`))
    return { ...written, write_list: [...records, ...written.write_list] }
  }
  // 写文档：主会话定采用不采用
  if (skill === ESkillName.WRITE_FILE || skill === ESkillName.UPDATE_FILE) return settleDocAdjustments(flow, item, adjustments)
  // 出稿：列给用户确认一次
  const reply = await confirmAdjustments(adjustments)
  if (reply.quit) return { interrupted: true, reason: '用户不做了' }
  // 都认可、有要改的都走变更处理
  const approved = reply.change ? reply.change.approved : adjustments
  return processChange(flow, `${key} 的第 ${id} 轮`, reply.change?.content, { approved, key })
}
