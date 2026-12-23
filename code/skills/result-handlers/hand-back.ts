/** @module 后台子任务中途交回的答复：交回的问题主会话先定，定不了的才问用户；没有自己一套答复的技能都按这里答复 */

import { TRunFlowInfo } from '../../types/common'
import { EFlowMemoryKind, IHandBackItem, IQuestionDecideResult, IQuestionSettleResult } from '../../types/start-flow'
import { rememberFlowItems } from './common'

/**
 * 模型执行：读出交回里要定的问题，一条一项
 * @param hand_back 交回的内容
 * @returns 要定的问题
 */
declare function readHandBackQuestions(hand_back: string): string[]

/**
 * 模型执行：主会话逐条定问题
 *  - 依据：方案、对话里已经定下的内容、项目现状；同样的问题之前定过的，用同一个答复
 *  - 找不到依据，或者几种做法差别大、选不出来的，算定不了
 * @param flow 流程信息，看方案用
 * @param questions 要定的问题
 * @returns 主会话定下的，以及定不了的问题
 */
declare function decideQuestions(flow: TRunFlowInfo, questions: string[]): IQuestionDecideResult

/**
 * 模型执行：把问题问用户，等到实际答复
 *  - 正在等用户答别的问题时，等那一批答完再问
 * @param questions 要问的问题
 * @returns 每个问题怎么定的；用户说不做了时是用户的原话，quit 为 true
 */
declare function askUserQuestions(questions: string[]): Promise<IQuestionSettleResult>

/**
 * 把问题定下来：主会话先逐条定，定不了的才问用户，见 decideQuestions
 *  - 用户说不做了：给出用户的原话
 *  - 定下的写清每个问题怎么定的，分成「主会话定的：」「用户定的：」两段，没有的那段不写
 *  - 主会话自己定的记进决策；用户说不做了的不记
 * @param flow 流程信息，看方案用
 * @param questions 要定的问题
 * @returns 定下的内容；用户说不做了时是用户的原话
 */
export async function settleQuestions(flow: TRunFlowInfo, questions: string[]): Promise<IQuestionSettleResult> {
  // 主会话先逐条定
  const judged = decideQuestions(flow, questions)
  const main_part = judged.decided.length > 0 ? [`主会话定的：\n${judged.decided.join('\n')}`] : []
  // 主会话自己定的记进决策
  const remember = () => {
    if (flow.branch !== undefined && judged.decided.length > 0) rememberFlowItems(flow.branch, EFlowMemoryKind.DECISION, judged.decided)
  }
  // 都定了：不问用户
  if (judged.open.length === 0) {
    remember()
    return { decided: main_part.join('\n') }
  }
  // 定不了的问用户；用户说不做了，给出原话
  const answer = await askUserQuestions(judged.open)
  if (answer.quit) return answer
  remember()
  return { decided: [...main_part, `用户定的：\n${answer.decided}`].join('\n') }
}

/**
 * 默认的中途答复：读出交回的问题，定下来后写成答复，见 settleQuestions
 *  - 用户说不做了：照原话答复，技能会返回失败，按中断走
 * @param flow 流程信息，只读
 * @param item 交回的内容
 * @returns 答复
 */
export async function replyHandBack(flow: TRunFlowInfo, item: IHandBackItem): Promise<string> {
  // 读出要定的问题，定下来；用户说不做了的 decided 就是原话
  const settled = await settleQuestions(flow, readHandBackQuestions(item.hand_back))
  return settled.decided
}
