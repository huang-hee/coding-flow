/** @module 深度讨论的事项、问答记录与返回类型 */

/** 场景决定讨论边界，多场景取所选边界的并集。 */
export enum EDiscussScene {
  /** 需求，以产品为边界 */
  REQUIREMENT = 'requirement',
  /** 技术，以技术实现为边界 */
  TECH = 'tech',
  /** UI，以 UI 设计为边界 */
  UI = 'ui',
  /** 测试，以产品和开发测试为边界 */
  TEST = 'test',
  /** CR 方案，以技术审查为边界 */
  REVIEW = 'review',
  /** 设计稿，以页面长相为边界。不在本技能讨论：只有它时直接返回，和其他场景同给时只讨论其他场景，相关内容写进补充 */
  DESIGN = 'design',
}

/** 结论怎样形成。用户批准已有内容时保留原来源，给出新内容或明确改法时记为用户。 */
export enum EConclusionSource {
  /** 用户直接给出的决定、要求或具体改法 */
  USER = 'user',
  /** 模型拟定的做法、常规项或默认值 */
  PROPOSED = 'proposed',
  /** 可由材料或查证直接证实的内容 */
  FACT = 'fact',
  /** 根据已知信息推导出的判断，用户同意后仍记为推断 */
  INFERRED = 'inferred',
}

/** 讨论中已生效的一条结论，保留事项归属和稳定编号，供后续答复更正或撤销。 */
export type TConclusionItem = {
  /** 同一结论更正时沿用此编号，收尾时另编表格行号 */
  id: string
  /** 所属事项，用于判断重聊时是否应返回 */
  matter_id: string
  /** 结论标题 */
  title: string
  /** 已获批准的内容，或用户直接给出的决定 */
  content: string
  source: EConclusionSource
  /** 结论成立所依赖的事实问题。任一前提正在复查时暂缓使用，独立决定可省略 */
  fact_subjects?: string[]
  /** 额外信息或本期不处理的原因，有内容时填写 */
  note?: string
}

/** 返回给调用者的五列，按整场确认顺序排列。 */
export type TConclusionRow = {
  /** 本次返回的行号，从 1 开始连续编号 */
  id: number
  title: string
  content: string
  source: EConclusionSource
  /** 没有备注也保留这一列，值为空字符串 */
  note: string
}

/** 越出本次讨论边界、可供其他场景参考的内容。 */
interface IOtherSceneContent {
  scene: EDiscussScene
  content: string
}

export interface IDiscussResult {
  /** 实际讨论的场景，可以有多个；包含设计稿时设计稿只返回不讨论。确定场景前退出时省略 */
  scenes?: EDiscussScene[]
  /** 只列本次范围内已生效的结论。没有结论时省略 */
  conclusion_list?: TConclusionRow[]
  /** 单独交付的跨场景信息。没有时省略 */
  other_scene_content?: IOtherSceneContent[]
}

/** 围绕一个目标需要讨论的事项。一个事项可以形成多条结论。 */
export interface IDiscussMatterItem {
  /** 在依赖、联动和结论中引用同一事项的编号 */
  id: string
  title: string
  /** 本次还要确定什么，来自目标、上游结论或必要前提的缺口 */
  content: string
  /** 明确的事项可逐层细化，模糊的事项先用周围已定结论限定范围 */
  clarity: 'clear' | 'fuzzy'
  /** 当前事项依赖的前置事项编号，答案会改变后续出题内容或选项 */
  depends_on: string[]
  /** 与当前事项联动的事项编号，重聊时从两端检查影响 */
  related: string[]
  /** 必要结论是否都已得到用户答复。已有一条结论的事项仍可能需要追问 */
  settled: boolean
}

export type TPendingSource = Exclude<EConclusionSource, EConclusionSource.USER>

/** 已能给出具体判断、仍需用户批准的条目。 */
export interface IPendingConfirmItem {
  /** 拟定用 C、事实用 D、推断用 T。同一条目提前批准和集中确认时使用同一编号 */
  id: string
  matter_id: string
  title: string
  /** 给用户核对的背景和依据 */
  content: string
  /** 请用户逐条批准的具体内容，获批后进入结论清单 */
  conclusion: string
  source: TPendingSource
  /** 本条目依赖的事实问题。批准后随结论保留，便于在前提变化时复核 */
  fact_subjects?: string[]
}

/** 同一问题跨轮沿用 subject。condition 记录影响答案的前提，如当前 SDK 版本或与旧依据冲突的新材料。 */
export interface IRequiredFact {
  subject: string
  condition: string
}

/** 用于项目记忆和讨论更新的完整事实，数值相同的问题仍可分别定位。 */
export interface IVerifiedFact extends IRequiredFact {
  content: string
}

/** 已结束的一次查证。未查明的事实进入事实题，同一条件下换轮次也沿用这个结果。 */
export type TFactFinding = { status: 'verified'; content: string } | { status: 'unconfirmed' }

/** 每个事实问题只有一份当前查证记录，前提改变时替换整条记录，旧查询回执随之失效。 */
export interface IFactCheck extends IRequiredFact {
  /** unchecked 待查，checking 已发出查询，unconfirmed 查后仍未知，answered 查后仍未知、用户已答复对应事实题（含答不出），verified 已查明当前条件下的答案 */
  status: 'unchecked' | 'checking' | 'unconfirmed' | 'answered' | 'verified'
  /** 最近一次查明的问题、条件和答案。复查期间仅供比较，当前可用性由 status 决定 */
  last_verified?: IVerifiedFact
}

/** 一次讨论共同维护的记录。重新组批和切换到确认轮都沿用这份记录。 */
export interface IDiscussion {
  scenes: EDiscussScene[]
  /** 仅维护本次范围内的事项，后续答复可引入新事项 */
  matters: IDiscussMatterItem[]
  /** 按事实问题定位查证记录，前提改变或有冲突时替换对应记录 */
  facts: Map<string, IFactCheck>
  /** 已确认记录按确认顺序保存。复查期间保留原位置，出题和返回时取当前有效的记录 */
  conclusions: Map<string, TConclusionItem>
  /** 入参和后续答复中可供其他场景参考的内容 */
  other_scene_content: IOtherSceneContent[]
  /** 入参和后续答复中出现的设计稿内容，不讨论，收尾时写进补充 */
  design_content: string[]
  /** 尚待批准的条目，提前批准和集中确认共用。依赖复查的条目待依据重新成立后再问 */
  pending: IPendingConfirmItem[]
}

/** 用于提问和重判事项。事实与条目的写入由讨论流程负责，提问方可随最新回执读取有效条目，原地更新事项、跨场景内容和设计稿内容。 */
export type TCurrentDiscussion = Readonly<Pick<IDiscussion, 'scenes' | 'matters' | 'other_scene_content' | 'design_content'>> & {
  readonly facts: ReadonlyMap<string, Readonly<IFactCheck>>
  readonly conclusions: ReadonlyMap<string, TConclusionItem>
  readonly pending: readonly IPendingConfirmItem[]
}

/** 答复中一条已生效的决定、对已有条目的批准或更正，或对失效内容的撤销。 */
export type TConclusionChange =
  | { kind: 'record'; item: TConclusionItem }
  | {
      kind: 'approve'
      /** 对应 pending 中的稳定条目编号，一条答复可以批准同组内的部分条目 */
      id: string
      /** 用户给出明确改法时填写，只表示同意时省略 */
      correction?: string
      note?: string
    }
  | { kind: 'withdraw'; id: string }

/** 直接返回时按完成情况判断成功，主动中断一律失败。两者都先采纳同一答复中明确的内容。 */
export type TDiscussAction = 'continue' | 'return' | 'interrupt'

export interface IDiscussionReply {
  action: TDiscussAction
  /** 按用户给出答案的实际顺序排列，可包含对其他问题的顺带答复 */
  changes: TConclusionChange[]
}

export enum EQuestionType {
  /** 决策题，列出可选做法及取舍 */
  DECISION = 'decision',
  /** 事实题，让用户补充查证后仍然缺少的信息 */
  FACT = 'fact',
  /** 批准题，按已有的具体内容确认或给出改法 */
  APPROVAL = 'approval',
}

interface IChoice {
  /** 展示给用户的选项编号，如 A、B */
  key: string
  content: string
  /** 采用此选项会得到什么、付出什么 */
  tradeoff: string
}

/** 查证后仍缺少的客观信息，由用户直接填写。 */
interface IFactQuestion {
  type: EQuestionType.FACT
  /** 对应查证记录里的事实问题，答复后据此把查证记录标为已答复 */
  subject: string
  content: string
  /** 缺少这条信息会影响哪项决定 */
  impact: string
}

/** 需要在至少两种做法间选择，一般给三到四项。 */
interface IDecisionQuestion {
  type: EQuestionType.DECISION
  content: string
  options: [IChoice, IChoice, ...IChoice[]]
  /** 选项可以并存时允许多选，互斥时单选 */
  multiple: boolean
  /** 推荐的选项编号，reason 说明为什么适合当前场景 */
  recommended: string[]
  reason: string
}

/** 根据这道批准题包含的条目给出推荐，并说明依据。 */
export interface IApprovalRecommendation {
  recommended: '对' | '不对'
  reason: string
}

interface IApprovalQuestion extends IApprovalRecommendation {
  type: EQuestionType.APPROVAL
  /** 同一道题可按条目编号分别答复 */
  items: IPendingConfirmItem[]
  options: ['对', '不对']
}

/** 一道提问，题型是事实题、决策题或批准题。只为设计稿以外的场景出题；场景只有设计稿时直接返回，不会提问。 */
export type TDiscussQuestion = IFactQuestion | IDecisionQuestion | IApprovalQuestion

/** 普通提问连续编号，确认轮的批准题只显示条目编号 */
export type TDiscussionRound = { id?: string; question: TDiscussQuestion }[]
