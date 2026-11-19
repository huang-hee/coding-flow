/** 深度讨论的场景、问题和结果数据 */
export enum EDiscussScene {
  REQUIREMENT = 'requirement',
  TECH = 'tech',
  UI = 'ui',
  TEST = 'test',
  REVIEW = 'review',
}

export enum EConclusionSource {
  USER = 'user',
  PROPOSED = 'proposed',
  FACT = 'fact',
  INFERRED = 'inferred',
}

export interface TConclusionItem {
  /** 讨论内的稳定编号，用于更正和撤销结论 */
  id: string
  matter_id: string
  title: string
  /** 已生效的结论内容 */
  content: string
  source: EConclusionSource
  note?: string
}

/** 最终结论表的五列，行号从 1 开始 */
export type TConclusionRow = Pick<TConclusionItem, 'title' | 'content' | 'source'> & { id: number; note: string }

export interface IDiscussResult {
  conclusion_list?: TConclusionRow[]
  other_scene_content?: { scene: EDiscussScene; content: string }[]
}

/** 前置事项指向当前事项，联动关系双向生效 */
export interface IDiscussMatterItem {
  id: string
  title: string
  content: string
  clarity: 'clear' | 'fuzzy'
  depends_on: string[]
  related: string[]
  settled: boolean
}

export type TPendingSource = Exclude<EConclusionSource, EConclusionSource.USER>

export interface IPendingConfirmItem {
  /** 同一条内容在提前批准和确认轮中使用相同编号 */
  id: string
  matter_id: string
  title: string
  content: string
  conclusion: string
  source: TPendingSource
}

export enum EQuestionType {
  DECISION = 'decision',
  FACT = 'fact',
  APPROVAL = 'approval',
}

interface IChoice {
  key: string
  content: string
  tradeoff: string
}

export type TDiscussQuestion =
  | { type: EQuestionType.FACT; content: string; impact: string }
  | { type: EQuestionType.DECISION; content: string; options: [IChoice, IChoice, ...IChoice[]]; multiple: boolean; recommended: string[]; reason: string }
  | { type: EQuestionType.APPROVAL; items: IPendingConfirmItem[]; options: ['对', '不对']; recommended: '对' | '不对'; reason: string }

/** 普通提问连续编号，确认轮的批准题只显示条目编号 */
export type TDiscussionRound = { id?: string; question: TDiscussQuestion }[]
