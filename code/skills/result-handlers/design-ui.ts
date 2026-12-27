/** @module design-ui 的处理：出稿途中交回的答复，以及做完的返回 */

import { EFlowRank, ERoundStatus, ESkillName, IFlowInfo, ITaskItem, TParamValue, TRunFlowInfo } from '../../types/common'
import { EDesignStatus, IDesignUiResult } from '../../types/design-ui'
import { EDiscussScene } from '../../types/deep-discuss'
import { ISkillResult } from '../../types/skill'
import {
  EChangeType,
  EHandBackKind,
  IAffectedTaskItem,
  IChangeItem,
  IDesignHandBackInfo,
  IHandBackItem,
  IHandleInterruptResult,
  IHandleWriteResult,
  IPageReviewResult,
  IRepresentativeInfo,
  IRoundResultItem,
  TFlowWriteItem,
} from '../../types/start-flow'
import { appendDocResults, buildPreview, getContent, replaceContent, updateRoundParams, writeAffected } from './affect-tasks'
import { getWriteKey } from './arrange-tasks'
import { findLiveStageRound } from './change-scope'
import { buildTaskDoneWrite, PROMPT_REF } from './common'
import { settleQuestions } from './hand-back'
import { fillSettledParts, getRoundParts, readPartKind } from './settle-parts'

/**
 * 模型执行：读出稿途中交回的内容，看交回的是什么、有没有夹着需求问题
 * @param hand_back 交回的内容
 * @returns 交回的是什么，以及夹着的需求问题
 */
declare function readHandBack(hand_back: string): IDesignHandBackInfo

/**
 * 模型执行：主会话看拟定清单，合适的批准，不合适的改了再批；用户刚定下的需求内容一起对照
 * @param flow 流程信息，看方案用
 * @param hand_back 交回的内容
 * @param decided 用户刚定下的需求内容；没有时不传
 * @returns 答复：批准，或者改过的清单和批准
 */
declare function reviewDraftList(flow: TRunFlowInfo, hand_back: string, decided?: string): string

/**
 * 模型执行：问用户、等到实际答复，照用户的原话写答复
 *  - 定方向：问用户选哪个，用户刚定下的需求内容一起给用户看；工具用不了：问用户换工具还是停
 *  - 用户说不做了，照原话答复，design-ui 会返回失败
 *  - 正在等用户答别的问题时，等那一批答完再问
 * @param hand_back 交回的内容
 * @param decided 用户刚定下的需求内容；没有时不传
 * @returns 答复
 */
declare function askUserForHandBack(hand_back: string, decided?: string): Promise<string>

/**
 * 模型执行：主会话审稿，看三点：页面状态齐不齐，和方案对不对得上，有没有照选定的方向做
 *  - 给了用户刚定下的需求内容的，稿子和它对不上也算不通过，答复里写要调整的地方
 * @param flow 流程信息，看方案用
 * @param hand_back 交回的稿子位置、截图和问题
 * @param decided 用户刚定下的需求内容；没有时不传
 * @returns 通过没有，以及答复
 */
declare function reviewPages(flow: TRunFlowInfo, hand_back: string, decided?: string): IPageReviewResult

/**
 * 模型执行：从交回的内容里取出代表页信息
 * @param hand_back 交回的内容
 * @returns 代表页信息
 */
declare function readRepresentative(hand_back: string): IRepresentativeInfo

/**
 * 模型执行：在对话里把这段话发给用户，不自动打开稿子，不等用户回复，流程照常往下
 * @param text 要发的话
 */
declare function tellUser(text: string): void

/**
 * 模型执行：把出稿返回的设计稿清单和截图路径原样发到对话里，不等用户回复，流程照常往下
 *  - 设计稿清单：每个页面的页面、页面状态、位置、确认情况，照返回里的写
 *  - 截图路径：补充里有的照写，没有就不写截图
 *  - 不重新组织、不加总结，不自动打开稿子
 * @param result design-ui 的返回
 */
declare function showDesignResult(result: ISkillResult<IDesignUiResult>): void

/**
 * 模型执行：把出稿返回的稿子整理成给实现用的内容，不加开头的标记
 *  - 工具和交付方式，每个页面的状态和稿子位置，超出内容的调整，变量清单和布局约定
 *  - 确认情况是「不出」的页面，写明没有稿子、按 UI 方案做
 * @param result design-ui 的返回
 * @returns 稿子内容
 */
declare function summarizeDesign(result: ISkillResult<IDesignUiResult>): string

/**
 * 模型执行：列出这一次改稿的变更点，一条一项，写成「<哪里>，<原来> → <改成>」，开头的「方案变动：」由代码写
 *  - 从这一次改稿来：看这一轮出稿的入参（要改的地方）和这次的返回；不和上一版稿子比，改稿沿用原来的位置，两版的文字可能一样
 *  - 第一次出稿没有变更点
 * @param round_params 这一轮出稿的入参
 * @param result 这一轮 design-ui 的返回
 * @returns 变更点；没有变更时为空数组
 */
declare function listDesignChanges(round_params: TParamValue[], result: ISkillResult<IDesignUiResult>): string[]

/**
 * 把代表页信息排成发给用户的一段话，固定这几项：稿子和整张截图的完整路径、方向、有哪些页面状态、需求里没写而出稿时加的内容、不满意随时说
 * @param info 代表页信息
 * @returns 发给用户的话
 */
function formatRepresentative(info: IRepresentativeInfo): string {
  return [
    `代表页「${info.page}」已经审过`,
    `稿子：${info.design_path}`,
    `整张截图：${info.screenshot_path}`,
    `方向：${info.direction}`,
    `页面状态：${info.page_states.join('、')}`,
    `需求里没写、出稿时加的内容：${info.additions.length > 0 ? info.additions.join('；') : '无'}`,
    '不满意随时说',
  ].join('\n')
}

/**
 * 按交回的是什么给出答复：
 *  - 拟定清单：主会话批准，或者改了再批
 *  - 定方向、工具用不了：问用户，照原话答复
 *  - 代表页：主会话审；行了把代表页信息发给用户，流程不停、不等用户回复；不行就提调整，不发
 *  - 其余页面：主会话同样审，不单独发给用户
 *  - 用户刚定下的需求内容给批清单、定方向、审稿
 * @param flow 流程信息
 * @param item 交回的内容
 * @param kind 交回的是什么
 * @param decided 用户刚定下的需求内容；没有时不传
 * @returns 答复
 */
async function replyByKind(flow: TRunFlowInfo, item: IHandBackItem, kind: EHandBackKind, decided?: string): Promise<string> {
  const { hand_back } = item
  // 拟定清单：主会话定
  if (kind === EHandBackKind.DRAFT) return reviewDraftList(flow, hand_back, decided)
  // 定方向、工具用不了：用户定
  if (kind === EHandBackKind.DIRECTION || kind === EHandBackKind.TOOL) return askUserForHandBack(hand_back, decided)
  // 代表页、其余页面：主会话审，稿子和定下的内容对不上的算不通过
  const review = reviewPages(flow, hand_back, decided)
  // 代表页通过了：把代表页信息发给用户，不等回复
  if (kind === EHandBackKind.REPRESENTATIVE && review.pass) tellUser(formatRepresentative(readRepresentative(hand_back)))
  return review.reply
}

/**
 * 出稿途中交回的答复：交回的这一轮保持已派发，流程文件不动，答复由调用方发给原来的实例
 *  - 夹着需求问题的：主会话先定，定不了的问用户，见 settleQuestions；用户说不做了，照原话答复，不审稿、不发代表页，design-ui 会返回失败；定了再按交回的是什么答复，定下的内容一起写进答复
 *  - 其余按交回的是什么答复，见 replyByKind
 * @param flow 流程信息，只读
 * @param item 交回的内容
 * @returns 答复
 */
export async function replyDesignHandBack(flow: TRunFlowInfo, item: IHandBackItem): Promise<string> {
  const info = readHandBack(item.hand_back)
  // 夹着需求问题：主会话先定，定不了的问用户
  const answer = info.requirement_questions.length > 0 ? await settleQuestions(flow, info.requirement_questions) : undefined
  // 用户说不做了：照原话答复
  if (answer?.quit) return answer.decided
  // 按交回的是什么答复，定下的内容给批清单、定方向、审稿
  const reply = await replyByKind(flow, item, info.kind, answer?.decided)
  // 定下的需求内容一起写进答复
  return answer ? `${reply}\n\n需求问题定下的内容：\n${answer.decided}` : reply
}

/**
 * 改稿的变更给有页面的项目实现派出过的样式和布局那一轮（等 $design_discuss 的那一轮），带上那一轮的序号；只看还在的那一轮，见 findLiveStageRound，没有页面、页面不做了的项目不动；还没派出的由 fillSettledParts 换成最新的稿子
 * @param tasks 清单
 * @param changes 这一次改稿的变更，见 listDesignChanges
 * @returns 受影响的实现和要给它的内容
 */
function fillDesign(tasks: ITaskItem[], changes: IChangeItem[]): IAffectedTaskItem[] {
  if (changes.length === 0) return []
  return tasks
    .filter(({ skill }) => skill === ESkillName.IMPLEMENT)
    .flatMap((task): IAffectedTaskItem[] => {
      const round = findLiveStageRound(task, '$design_discuss')
      return round && round.status !== ERoundStatus.TODO ? [{ key: task.key, id: round.id, content: changes }] : []
    })
}

/**
 * 页面全都不出稿：写设计稿清单的那个写文档任务（见 getWriteKey）还没派出的那一轮去掉稿子的代指，派出时不再写进「全都不出稿」
 *  - 这一轮别的部分都已经写上了的才去：复杂档的写 UI 文档是 UI 方案，一般档的写文档任务是清单里各场的方案；还有没写上的，代指还代表它们，留着
 * @param preview 清单，写入边算边放进去
 * @param rank 档位
 * @returns 写入
 */
function dropDesignRef(preview: ITaskItem[], rank: EFlowRank): TFlowWriteItem[] {
  const task = preview.find(({ key }) => key === getWriteKey(EDiscussScene.UI, rank))
  return (task?.items ?? [])
    .filter((round) => round.status === ERoundStatus.TODO)
    .flatMap((round) => {
      const skill = round.skill ?? task!.skill
      const content = getContent(round.params, skill)
      const others = getRoundParts(preview, task!.key, round.wait, rank).filter((kind) => kind !== 'design')
      if (!content.includes(PROMPT_REF) || !others.every((kind) => content.some((value) => readPartKind(value) === kind))) return []
      return updateRoundParams(
        [],
        task!.key,
        round,
        replaceContent(
          round.params,
          skill,
          content.filter((value) => value !== PROMPT_REF),
        ),
      )
    })
}

/**
 * 出稿做完的返回；返回里列出的调整由结果处理统一确认，不在这里处理
 *  - 失败（调用者要求停下、工具不可用、内容读不到）：按中断停下，什么都不写，这一轮保持已派发
 *  - 成功：有的页面不出稿、其余都确认了也算成功
 *    1. 设计稿清单和截图路径原样发到对话里，不等用户回复，见 showDesignResult；第一次出稿和改稿都是每轮返回一次、发一次
 *    2. 出稿任务里没有别的没返回的轮次就记完成
 *    3. 稿子由模型整理，是设计稿清单这一部分，换进用到它的、还没派出的轮次（写设计稿清单的写文档任务、实现的样式和布局），换掉上一版稿子，见 fillSettledParts；写设计稿清单的写文档任务，复杂档是写 UI 文档，一般档是那一个写文档任务，见 getWriteKey
 *    4. 这个写文档任务派出过的：第一次给稿子的追加一轮「新增：设计稿」，给过稿子的追加这一次改稿的变更，见 appendDocResults
 *    5. 设计稿清单里的页面全都不出稿的，这个写文档任务不写稿子：还没派出的那一轮去掉稿子的代指，见 dropDesignRef，之后 UI 补聊重写这一轮时也不写回来（见 fillSettledParts）；清单是空的不算全都不出稿
 *    6. 改稿的变更给实现派出过的样式和布局那一轮，见 fillDesign
 * @param flow 流程信息，只读
 * @param item 这一轮的返回
 * @returns 后续的写入，或者要求中断
 */
export async function handleDesignUiResult(flow: TRunFlowInfo, item: IRoundResultItem): Promise<IHandleWriteResult | IHandleInterruptResult> {
  const result = item.result as ISkillResult<IDesignUiResult>
  // 失败：按中断停下，什么都不写
  if (!result.success) return { interrupted: true, reason: result.reason || 'design-ui 返回失败' }
  // 设计稿清单和截图路径原样发给用户，不等回复
  showDesignResult(result)
  // 出稿任务里没有别的没返回的轮次就记完成
  const done_list = buildTaskDoneWrite(flow, item.key, item.id)
  const preview = buildPreview(flow.tasks, [])
  // 这一次改稿的变更：看这一轮出稿的入参（要改的地方）和返回
  const round_params = flow.tasks.find(({ key }) => key === item.key)?.items.find(({ id }) => id === item.id)?.params ?? []
  const changes = listDesignChanges(round_params, result).map((content): IChangeItem => ({ type: EChangeType.MODIFY, content }))
  // 页面全都不出稿：清单不是空的，并且每一页都不出
  const design_list = result.data.design_list ?? []
  const dropped_all = design_list.length > 0 && design_list.every(({ status }) => status === EDesignStatus.DROPPED)
  const summary = summarizeDesign(result)
  // 出稿只在有流程文件的一般、复杂档里
  const run_flow = flow as IFlowInfo
  // 写设计稿清单的写文档任务：复杂档是写 UI 文档，一般档是那一个写文档任务
  const doc_key = getWriteKey(EDiscussScene.UI, run_flow.rank)
  // 稿子换进用到它的、还没派出的轮次；页面全都不出稿的不给这个写文档任务
  const fill_list = fillSettledParts(run_flow, dropped_all ? preview.filter(({ key }) => key !== doc_key) : preview, [{ kind: 'design', content: summary }])
  // 这个写文档任务派出过的追加一轮；全都不出稿的，还没派出的那一轮去掉稿子的代指
  const doc_fills = doc_key ? [{ key: doc_key, kind: 'design' as const, added: `新增：设计稿\n${summary}`, changes }] : []
  const doc_list = dropped_all ? dropDesignRef(preview, run_flow.rank) : appendDocResults(preview, [], doc_fills, run_flow.rank)
  // 改稿的变更给实现派出过的样式和布局那一轮
  const written = writeAffected(preview, [], fillDesign(preview, changes), [], {
    flow: run_flow,
    rank: run_flow.rank,
    from: `${item.key} 的第 ${item.id} 轮`,
  })
  return { ...written, write_list: [...done_list, ...fill_list, ...doc_list, ...written.write_list] }
}
