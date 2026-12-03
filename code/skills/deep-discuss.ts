/** 深度讨论的执行逻辑。模型负责识别事项、查资料和解读答复，讨论记录贯穿各轮。 */
import { ISkillResult } from '../types/skill'
import { IRuleItem } from '../types/common'
import {
  EConclusionSource,
  EDiscussScene,
  EQuestionType,
  IApprovalRecommendation,
  IDiscussion,
  IDiscussionReply,
  IDiscussMatterItem,
  IDiscussResult,
  IFactCheck,
  IPendingConfirmItem,
  IRequiredFact,
  IVerifiedFact,
  TConclusionChange,
  TConclusionItem,
  TCurrentDiscussion,
  TDiscussAction,
  TDiscussionRound,
  TDiscussQuestion,
  TFactFinding,
} from '../types/deep-discuss'
import { applyRuleList, generateSkillResult, parseRuleList, resolveFileContent } from './common'

/** 用所选场景圈定事项和结论的范围，多选时合并对应边界。 */
const SCENE_SCOPE: Record<EDiscussScene, string> = {
  requirement: '业务背景、产品目标、业务与产品流程、功能、内外部依赖、受影响模块、产品边界、规划与验收标准',
  tech: '技术现状、实现路径、技术栈与工具选型、架构与工程骨架、模块模型、接口、服务、通信、联动、数据与权限、风险、性能与扩展规划',
  ui: '模块、交互、风格与设计工具、布局与组件、状态与边界、设计资产、交付方式与设计范围',
  test: '产品与开发测试涉及的模块、验证范围与条件、场景边界、工具、用例设计、改动与性能及 UI 还原覆盖、模拟数据',
  review: '技术审查范围、改动规范与质量要求、方案匹配度、改动边界、意见分类与判定',
  // 设计稿只用来认出不讨论的内容，不并进讨论范围
  design: '页面长相：出稿、改稿的请求，以及位置、间距、颜色、文案措辞这类只改变长相、在稿子上看得全的调整',
}

/** 次序也是确认轮的展示顺序，条目在首次拟定时就取得对应前缀的编号。 */
const CONFIRM_GROUPS = [
  [EConclusionSource.PROPOSED, 'C'],
  [EConclusionSource.FACT, 'D'],
  [EConclusionSource.INFERRED, 'T'],
] as const

/**
 * 模型执行：根据目标、上游结论和项目现状识别必要事项。上游方案缺少落地前提时，判断这个缺口是否影响本次目标。
 * @param content 要讨论的事及已有结论。遇到重聊要求时，沿前置和联动关系找出结论会改变的事项
 * @param scope 所选场景共同覆盖的讨论边界
 * @returns 事项及其关系。普通讨论省略 reopen，重聊则列出指定和受影响的事项编号，其余事项只提供背景
 */
declare function identifyMatters(content: string, scope: string): { matters: IDiscussMatterItem[]; reopen?: string[] }

/**
 * 模型执行：把输入中已经明确的答案对应到本次事项。
 * @param content 已读出的讨论内容，可能同时包含本次决定和引用的历史结论
 * @param scope 界定哪些内容可作为本次结论
 * @param state 按本次事项匹配答案，跨场景内容放进 other_scene_content；设计稿边界（SCENE_SCOPE.design）内的内容不讨论，放进 design_content
 * @returns 本次已定结论按确认顺序交给 applyConclusions。结论成立所依赖的事实问题写入 fact_subjects；仅作背景的历史结论不入表
 */
declare function applyDiscussContent(content: string, scope: string, state: IDiscussion): TConclusionChange[]

/** 模型执行：优先从讨论内容推导场景，拿不准再结合当前对话。仍无法判断时返回空列表，由入口采用全场景。 */
declare function inferScenes(content: string): EDiscussScene[]

/** 模型执行：按设计稿边界（SCENE_SCOPE.design）从讨论内容里摘出设计稿相关的部分，不讨论，原样收下。没有时返回空列表。 */
declare function pickDesignContent(content: string): string[]

/** 讨论中出现设计稿的内容时不讨论，场景里还没有设计稿就加进去，返回时带上。 */
function addDesignScene(state: IDiscussion): void {
  if (state.design_content.length && !state.scenes.includes(EDiscussScene.DESIGN)) state.scenes.push(EDiscussScene.DESIGN)
}

/**
 * 模型执行：缺话题时，从对话、项目和记忆找候选。有候选出决策题，没有则出事实题，等到用户实际答复。
 * @returns 本次指令和用户给出的路径或正文，交给入口按讨论内容的规则读取
 */
declare function requestTopic(): Promise<{ action: TDiscussAction; content?: string | string[] }>

/**
 * 模型执行：从事项及其结论、待批准条目找出仍要使用的依据。复查期间继续跟踪这些依赖，直到用户补足信息或移除依赖。
 * @param state 完整讨论记录，包括暂缓使用的结论，以及刚查明的事实引出的前置问题
 * @returns 每个问题一条。涉及 API、配置项或参数、函数、库的能力与用法的依据都要列出查证，参数名、默认值、返回结构、版本行为、某个 API 存不存在不凭印象判断。相同问题沿用 subject；只有适用条件变化或出现新的冲突依据时才改变 condition
 */
declare function identifyRequiredFacts(state: IDiscussion): IRequiredFact[]

/** 模型执行：从项目记忆、上下文、本地资料和对话历史找出能回答该问题、且适用于当前条件的依据。记忆和历史里的依据先核对它记录的版本、路径、参数是否仍适用，不适用的不算。查不到时返回 undefined。 */
declare function findLocalFact(fact: IRequiredFact): string | undefined

/**
 * 模型执行：为这一条事实派出子代理。只用搜索和抓取读取官方文档，浏览器、安装依赖、运行代码和写文件均在任务范围外。
 * @param fact 事实问题及本次适用条件。根据该条件查询，主讨论可继续问独立的问题
 * @param on_result 查询结束即交回查明的内容（带上文档链接、版本号和关键参数），或在缺乏依据、查询失败时交回 unconfirmed。无需等当前提问收到答复
 */
declare function startOfficialFactLookup(fact: IRequiredFact, on_result: (finding: TFactFinding) => void): void

/** 模型执行：按事实问题和适用条件将查明的答案写入当前项目的记忆，带上文档链接、版本号和关键参数，供后续讨论判断能否复用；访问令牌、API Key、密码等密钥一律不写，记忆只用来查证事实、不当作规则用。 */
declare function writeProjectFact(fact: IVerifiedFact): void

/**
 * 模型执行：根据新依据更新受影响事项，重新打开需要追问的部分。有下一批问题时将查明的结果并入开头说明。
 * @param state 完整讨论记录，用于逐条判断原结论和待批准项在新条件下是否仍成立
 * @param fact 本次查明的问题、条件和答案
 * @param previous 上一次查明的依据。新依据仍支持原决定时保留编号和原批准顺序，不能只比较两段答案的字面值
 * @returns invalidated 列出已经失效的条目编号；pending 只列本次需要用户核对的新事实项（D）。已批准且仍成立的条目和纯背景事实均跳过，替代失效内容用新编号
 */
declare function updateDiscussionFact(
  state: IDiscussion,
  fact: IVerifiedFact,
  previous?: IVerifiedFact,
): { invalidated: string[]; pending: (IPendingConfirmItem & { source: EConclusionSource.FACT })[] }

/** 条目依赖的每条依据都已查明，或用户已答复对应事实题（含答不出，由备注说明），才能把它用于追问、批准和返回。独立决定始终可用。 */
function hasCurrentFacts(item: TConclusionItem | IPendingConfirmItem, state: IDiscussion): boolean {
  return (item.fact_subjects ?? []).every((subject) => {
    const status = state.facts.get(subject)?.status
    return status === 'verified' || status === 'answered'
  })
}

/**
 * 供提问和收尾读取有效条目。等待用户时仍可能收到查证回执，因此在每次读取时按当前依据筛选。
 * 原记录保留确认顺序，复查重新证实后仍在原位。事项和跨场景内容由各轮共同维护。
 */
function currentDiscussion(state: IDiscussion): TCurrentDiscussion {
  return {
    scenes: state.scenes,
    facts: state.facts,
    get matters() {
      return state.matters
    },
    get other_scene_content() {
      return state.other_scene_content
    },
    get design_content() {
      return state.design_content
    },
    get pending() {
      return state.pending.filter((item) => hasCurrentFacts(item, state))
    },
    get conclusions() {
      return new Map([...state.conclusions].filter(([, item]) => hasCurrentFacts(item, state)))
    },
  }
}

/** 用稳定编号合并新条目。提前批准、集中确认和重复收到同一依据共用这一份清单。 */
function addPending(state: IDiscussion, items: IPendingConfirmItem[]): void {
  const known = new Set([...state.conclusions.keys(), ...state.pending.map((item) => item.id)])
  for (const item of items) {
    if (known.has(item.id)) continue
    state.pending.push(item)
    known.add(item.id)
  }
}

/** 撤销同时覆盖已确认和待批准两种状态，后续提问只能引用仍有效的条目。 */
function withdraw(state: IDiscussion, id: string): void {
  state.conclusions.delete(id)
  state.pending = state.pending.filter((item) => item.id !== id)
}

/**
 * 收下本地或官方查明的依据。在同一次回执内撤销失效条目、登记须批准的事实并重判事项，用户此时要求返回也能看到完整进度。
 * @param state 保存整场讨论的记录，复查重新成立的结论保留原确认位置
 * @param check 当前问题在本次适用条件下的查证记录。保留上次依据供判断原决定是否仍成立
 * @param content 该条件下新查明的答案
 */
function onVerified(state: IDiscussion, check: IFactCheck, content: string): void {
  const fact = { subject: check.subject, condition: check.condition, content }
  const previous = check.last_verified
  check.status = 'verified'
  check.last_verified = fact
  writeProjectFact(fact)
  const { invalidated, pending } = updateDiscussionFact(state, fact, previous)
  for (const id of invalidated) withdraw(state, id)
  const fact_items = pending.map((item) => ({ ...item, fact_subjects: [...new Set([fact.subject, ...(item.fact_subjects ?? [])])] }))
  addPending(state, fact_items)
  reassessMatters(currentDiscussion(state))
  // 本条回执可能改变另一个正在查询的问题的适用条件。先停用旧查询，同轮晚到的回执就无法再写入记忆。
  syncFactRequirements(state)
}

/** 同步当前需要的事实。替换记录即暂停旧依据并使旧回执失效；收尾时也执行这一步，期间不发起查询。 */
function syncFactRequirements(state: IDiscussion): void {
  const requirements = identifyRequiredFacts(state)
  const subjects = new Set(requirements.map((fact) => fact.subject))
  for (const subject of state.facts.keys()) {
    if (!subjects.has(subject)) state.facts.delete(subject)
  }
  for (const { subject, condition } of requirements) {
    const previous = state.facts.get(subject)
    if (previous && previous.condition === condition) continue
    state.facts.set(subject, { subject, condition, status: 'unchecked', last_verified: previous?.last_verified })
  }
}

/**
 * 先查本地，缺依据再派官方查询。每处理一项就重看必要事实：例如查明生产渠道后，才能确定还要查哪家渠道的文件上限。
 * 查过仍未知或已在查询的记录都不会原地重试；有独立题时允许带着未完成的查询进入提问。
 */
function resolveFacts(state: IDiscussion): void {
  syncFactRequirements(state)
  while (true) {
    const current = [...state.facts.values()].find((fact) => fact.status === 'unchecked')
    if (!current) return
    const fact = { subject: current.subject, condition: current.condition }
    const content = findLocalFact(fact)
    if (content !== undefined) onVerified(state, current, content)
    else {
      current.status = 'checking'
      startOfficialFactLookup(fact, (finding) => {
        // 查询可能在更换条件、移出范围或讨论结束后才返回。只有当前仍在等待的这一次查询可以写入。
        if (state.facts.get(fact.subject) !== current || current.status !== 'checking') return
        if (finding.status === 'verified') onVerified(state, current, finding.content)
        else current.status = 'unconfirmed'
      })
    }
  }
}

/**
 * 模型执行：没有独立问题可问时，等待进行中的查询或用户输入。
 * @returns 仅查询完成时返回 continue 和空的 changes。收到用户补充或收尾指令时，与普通提问一样保留指令及有效答复，补充里设计稿的内容放进 design_content
 */
declare function waitForFactOrRequest(state: TCurrentDiscussion): Promise<IDiscussionReply>

/**
 * 模型执行：先判断各事项还缺什么，再从中选出一批答案互不影响的问题。前置已定的明确事项逐层细化，模糊事项用周围已定结论限定范围。
 * 仍无法限定范围的事项暂缓。依赖进行中查询的问题等结果，已查过仍未知的事实用无选项的事实题询问，题目带上对应的事实问题并说明影响；用户已答复过的不再问。
 * 决策题说明各选项的取舍。推荐先用用户已有倾向，没有时结合当前场景和项目。后题依赖答案的留到下批重新出题。
 * @param state 当前有效的结论和待批准项。新拟定或推断的条目标明所依赖的事实；查明的事实项已由回执登记
 * @param groups 各来源的编号前缀。同一条目沿用原号，新条目用本次尚未使用的编号
 * @returns questions 是可独立回答的问题，含确实挡住后续追问的提前批准题；pending 是新增的具体条目，由入口统一登记
 */
declare function buildBatch(state: TCurrentDiscussion, groups: typeof CONFIRM_GROUPS): { questions: TDiscussQuestion[]; pending: IPendingConfirmItem[] }

/** 模型执行：按最新事项判断是否仍有后续问题必须先批准该条目才能问。相关追问已取消时，条目留到集中确认。 */
declare function needsEarlyApproval(item: IPendingConfirmItem, state: TCurrentDiscussion): boolean

/**
 * 模型执行：读取对本轮问题实际生效的数量要求，按已合并规则的优先级和范围取值。
 * @param rules 已生效的要求、路径、项目和全局规则
 * @param phase 普通轮或确认轮；仅约束普通问题的规则不扩展到确认轮
 * @param round 拟展示的题目，用于判断“这五个独立问题同问”等限定范围的要求
 * @returns 明确适用于本轮的正整数。规则未规定或不明确时返回 undefined，沿用该轮默认值
 */
declare function pickRoundLimit(rules: IRuleItem[], phase: 'ordinary' | 'confirmation', round: TDiscussionRound): number | undefined

/** 实际发问时才截取题目。普通轮默认四题，确认轮默认一次覆盖三个非空来源组。 */
function takeRound(round: TDiscussionRound, phase: 'ordinary' | 'confirmation', rules: IRuleItem[]): TDiscussionRound {
  const limit = pickRoundLimit(rules, phase, round)
  const fallback = phase === 'ordinary' ? 4 : CONFIRM_GROUPS.length
  return round.slice(0, limit !== undefined && Number.isSafeInteger(limit) && limit > 0 ? limit : fallback)
}

/** 模型执行：结合用户已有倾向、场景和项目给这组条目推荐“对”或“不对”，说明条目的依据及推荐理由。 */
declare function recommendApproval(items: IPendingConfirmItem[]): IApprovalRecommendation

/** 普通问题与必要查证均已结束才进入确认轮。每个非空来源组出一道批准题，用户按条目编号答复。 */
function confirmationRound(state: TCurrentDiscussion): TDiscussionRound {
  const round: TDiscussionRound = []
  const pending = state.pending
  for (const [source] of CONFIRM_GROUPS) {
    const items = pending.filter((item) => item.source === source)
    if (!items.length) continue
    round.push({ question: { type: EQuestionType.APPROVAL, items, options: ['对', '不对'], ...recommendApproval(items) } })
  }
  return round
}

/**
 * 模型执行：有结构化提问工具时用该工具提出本轮问题，等待实际答复。用户询问某条的意思时先解释，该条仍待答。
 * @param round 本轮实际展示的问题。普通轮按 Q 编号识别，确认轮按 C、D、T 条目编号识别
 * @param state 根据答复更新事项、收下跨场景内容；答复里设计稿的内容不讨论，放进 design_content。连续两次明确说本次或本期不处理，形成相应的结论
 * @returns 用户指令及按答复先后生效的变动，含顺带答复。更正用原编号 record 并列出新决定实际依赖的事实，撤回用 withdraw。事实题答不出时也记一条用户来源的结论，备注写明仍未确认。两者都可与停止指令同时出现
 */
declare function askRound(round: TDiscussionRound, state: TCurrentDiscussion): Promise<IDiscussionReply>

/** 模型执行：依据当前有效结论逐项更新 matters 中的 settled，确定哪些后续问题需要调整。 */
declare function reassessMatters(state: TCurrentDiscussion): void

/** 模型执行：根据最新答复、事项及查证结果，判断原决策题或事实题是否仍然需要且可以照原题询问。事实题用户已答复（含答不出）的不再需要。 */
declare function needsAnswer(question: Exclude<TDiscussQuestion, { type: EQuestionType.APPROVAL }>, state: TCurrentDiscussion): boolean

/**
 * 按答复顺序更新待批准条目和已生效结论，最后统一重判事项。入参、普通问答、等待时的补充和确认轮共用这一步。
 * @param state 待批准条目保存在 pending，已生效的保存在 conclusions，以同一编号联系两份记录
 * @param changes 同一编号表示同一条内容。撤销使条目失效，明确改法以用户为来源，仅同意则保留形成该项时的来源
 */
function applyConclusions(state: IDiscussion, changes: TConclusionChange[]): void {
  for (const change of changes) {
    if (change.kind === 'withdraw') {
      withdraw(state, change.id)
      continue
    }
    let item: TConclusionItem
    if (change.kind === 'approve') {
      const index = state.pending.findIndex((entry) => entry.id === change.id && hasCurrentFacts(entry, state))
      if (index < 0) continue
      const [pending] = state.pending.splice(index, 1)
      item = {
        id: pending.id,
        matter_id: pending.matter_id,
        title: pending.title,
        content: change.correction ?? pending.conclusion,
        source: change.correction === undefined ? pending.source : EConclusionSource.USER,
        fact_subjects: pending.fact_subjects,
        note: change.note,
      }
    } else {
      item = change.item
      // 用户直接给出了同一条目的决定时，确认轮无需再问这条。
      state.pending = state.pending.filter((entry) => entry.id !== item.id)
    }
    // Map 替换同一键会保留原位置，先删再写才能让更正后的结论排在这次确认的位置。
    state.conclusions.delete(item.id)
    state.conclusions.set(item.id, item)
  }
  if (changes.length) reassessMatters(currentDiscussion(state))
}

/** 重看原轮和同批余题。决策题或事实题仍需回答就保留原号；提前批准只保留仍挡住后题的条目。 */
function outstanding(round: TDiscussionRound, state: TCurrentDiscussion): TDiscussionRound {
  const remaining: TDiscussionRound = []
  for (const entry of round) {
    const question = entry.question
    if (question.type === EQuestionType.APPROVAL) {
      const asked_ids = new Set(question.items.map((item) => item.id))
      const items = state.pending.filter((item) => asked_ids.has(item.id) && needsEarlyApproval(item, state))
      if (items.length === 0) continue
      remaining.push({ ...entry, question: { ...question, items, ...recommendApproval(items) } })
    } else if (needsAnswer(question, state)) remaining.push(entry)
  }
  return remaining
}

/**
 * 判断本次要的结论是否都已得到用户答复，供自然结束和直接返回共用。主动中断单独判为失败。
 * @param state 用户最后一次答复生效后的事项、事实和待确认条目
 * @param questions 本轮和同批尚未发出的题。用户可能在最后一条答复里顺带答完，按当前记录复核
 * @param conclusions 本次范围内仍有效的结论。每个必要事项都要有结论，并且确实已经讨论完
 */
function isDiscussionComplete(state: TCurrentDiscussion, questions: TDiscussionRound, conclusions: TConclusionItem[]): boolean {
  // 提前批准的题和确认轮都以 pending 为准，决策题与事实题按最后一次答复判断。
  if (state.pending.length) return false
  if (questions.some(({ question }) => question.type !== EQuestionType.APPROVAL && needsAnswer(question, state))) return false
  // 事实已查明，或用户已答复对应事实题（含答不出）都算答复过；答不出的怎么处理交给调用方。
  if ([...state.facts.values()].some((fact) => fact.status !== 'verified' && fact.status !== 'answered')) return false
  const concluded_matters = new Set(conclusions.map((item) => item.matter_id))
  return state.matters.every((item) => item.settled && concluded_matters.has(item.id))
}

/**
 * 逐值读取路径或正文。未给值可以补问，明确给出的空文件则记录读取异常，因此分别检查每个值再按顺序合并。
 * @param input 路径或正文，可为单值或列表，空白参数按未提供处理
 * @param label 异常中显示“讨论内容”或“要求”，由入口按各自的失败条件处理
 * @returns 已读到的正文与全部读取异常，两者可以同时存在
 */
function readInput(input: string | string[] | undefined, label: string): { content: string; errors: string[] } {
  const contents: string[] = []
  const errors: string[] = []
  for (const value of Array.isArray(input) ? input : [input]) {
    if (!value?.trim()) continue
    const read = resolveFileContent(value)
    if (read.errors.length) errors.push(...read.errors)
    else if (!read.content?.trim()) errors.push(label + '为空：' + value)
    else contents.push(read.content)
  }
  return { content: contents.join('\n'), errors }
}

/**
 * 围绕所选场景识别必要事项，根据事实和用户答复逐批追问，直到本次要的结论都已得到用户答复或用户明确要求收尾。
 * @mark 这里说明一下，代码逻辑是体现一个事件的执行逻辑，真实的agent模型的思考、调用和执行的方式会有所不同，正文中应该是从代码的逻辑中总结出的符合模型执行逻辑的内容，而不是照搬逻辑
 * @param scene 可传一个或多个讨论场景。省略时先从内容和对话推导，仍无法确定则采用全部场景
 * @param content 本次要聊的事，接受正文或文件路径，也可按顺序给多个。缺内容时先问话题，给了却读不到时中断
 * @param rules 约束这次讨论的要求，支持正文、路径及多个值。未给时沿用相关路径、项目和全局规则，部分读取失败时保留其余要求
 * @returns 本次已定结论、讨论场景和跨场景参考，场景包含设计稿时设计稿相关内容写进补充。直接返回按实际完成情况判定，主动中断一律失败，两者都保留已有结论和异常
 */
export default async function deepDiscuss(
  scene: EDiscussScene | EDiscussScene[] = [],
  content?: string | string[],
  rules?: string | string[],
): Promise<ISkillResult<IDiscussResult>> {
  // 1、先让要求及相关上下文规则生效，缺话题时的提问也受约束。讨论内容只用来确定要聊的事。
  const requirements = readInput(rules, '要求')
  const parsed = parseRuleList(requirements.content || undefined)
  const errors = [...requirements.errors, ...parsed.errors]
  applyRuleList(parsed.rule_list, errors)
  let action: TDiscussAction = 'continue'
  let step = '确定讨论内容'
  const design_content: string[] = []

  // 补问话题也可能同时收到停止指令和读不到的路径。所有出口都依次保留中断步骤、本步失败原因和已有异常。
  function finish(data: IDiscussResult, complete: boolean, failure?: string) {
    const reasons = [...errors]
    if (failure) reasons.unshift(failure)
    if (action === 'interrupt') reasons.unshift(step + '中断：用户主动要求中断')
    const result = generateSkillResult(data, action !== 'interrupt' && complete, reasons.join('\n') || undefined)
    // 场景包含设计稿时，设计稿相关内容写进补充，交给出稿的环节
    if (data.scenes?.includes(EDiscussScene.DESIGN) && design_content.length) {
      result.extra = { ...(result.extra as object | undefined), design_content }
    }
    return result
  }

  // 2、确定讨论内容。缺内容就等用户给话题，任一指定路径读取失败则随全部异常一起返回。
  let input = readInput(content, '讨论内容')
  while (!input.content && !input.errors.length) {
    const reply = await requestTopic()
    action = reply.action
    input = readInput(reply.content, '讨论内容')
    if (action !== 'continue' && !input.content && !input.errors.length) {
      return finish({}, false, action === 'return' ? '用户要求直接返回，讨论内容尚未确定' : undefined)
    }
  }
  if (input.errors.length) return finish({}, false, ['读取讨论内容异常', ...input.errors].join('\n'))

  // 3、逐个校验场景，再合并讨论边界。显式给出的未知场景在这里中断。
  let selected = Array.isArray(scene) ? scene : [scene]
  if (!selected.length) selected = inferScenes(input.content)
  const scenes = selected.length ? [...new Set(selected)] : Object.values(EDiscussScene)
  for (const value of scenes) {
    if (!Object.hasOwn(SCENE_SCOPE, value)) return finish({}, false, '不认识的讨论场景：' + value)
  }
  // 设计稿不在这里讨论：只有设计稿时直接返回场景，和其他场景同给时只讨论其他场景
  if (scenes.every((value) => value === EDiscussScene.DESIGN)) {
    design_content.push(...pickDesignContent(input.content))
    return finish({ scenes }, true)
  }
  const scope = scenes
    .filter((value) => value !== EDiscussScene.DESIGN)
    .map((value) => SCENE_SCOPE[value])
    .join('\n')

  // 4、重聊只重新打开指定和受影响的事项。先落实输入里已经确定的答案，再决定还有什么要问。
  const { matters, reopen } = identifyMatters(input.content, scope)
  const state: IDiscussion = {
    scenes,
    matters: reopen ? matters.filter((item) => reopen.includes(item.id)).map((item) => ({ ...item, settled: false })) : matters,
    facts: new Map(),
    conclusions: new Map(),
    other_scene_content: [],
    design_content,
    pending: [],
  }
  applyConclusions(state, applyDiscussContent(input.content, scope, state))
  addDesignScene(state)

  const current = currentDiscussion(state)
  let batch: TDiscussionRound = []
  let round: TDiscussionRound = []
  let next_question = 1
  while (action === 'continue') {
    // 5、答复可能改变查证前提，也可能顺带解决后题。先按新状态筛题，本轮漏答保留原号，整批答完才组下一批。
    resolveFacts(state)
    reassessMatters(current)
    round = outstanding(round, current)
    batch = outstanding(batch, current)
    if (!round.length && !batch.length) {
      const { questions, pending } = buildBatch(current, CONFIRM_GROUPS)
      addPending(state, pending)
      // 新拟定的条目可能引出新的依据。先登记依赖，下一次循环查明后再决定这些题能否问。
      syncFactRequirements(state)
      if ([...state.facts.values()].some((fact) => fact.status === 'unchecked')) continue
      batch = outstanding(
        questions.map((question) => ({ question })),
        current,
      )
    }

    // 6、先问可以独立回答的问题。没有普通题时，必要查询还在进行就等，查证结束才按来源集中确认。
    let reply: IDiscussionReply
    let asked: TDiscussionRound = []
    if (round.length || batch.length) {
      step = '普通提问'
      const display = takeRound(round.length ? round : batch, 'ordinary', parsed.rule_list)
      if (!round.length) {
        round = batch.splice(0, display.length)
        for (const entry of round) entry.id = 'Q' + next_question++
      }
      asked = display
      reply = await askRound(display, current)
    } else if ([...state.facts.values()].some((check) => check.status === 'checking')) {
      step = '等待事实查询'
      reply = await waitForFactOrRequest(current)
    } else {
      const confirmation = confirmationRound(current)
      if (!confirmation.length) break
      step = '确认轮'
      reply = await askRound(takeRound(confirmation, 'confirmation', parsed.rule_list), current)
    }

    // 7、同一条答复可以既给答案又要求结束。先落实有效答复，中断时就能带回刚确认的内容。
    // 确认轮余下的条目仍在 pending，继续讨论时优先追问答复引出的新问题。
    applyConclusions(state, reply.changes)
    addDesignScene(state)
    // 用户答过、但仍查不明的事实（比如答「不知道」）标为已答复，不再追问，也不再判为没答完。
    for (const { question } of asked) {
      if (question.type !== EQuestionType.FACT) continue
      const check = state.facts.get(question.subject)
      if (check?.status === 'unconfirmed' && !needsAnswer(question, current)) check.status = 'answered'
    }
    action = reply.action
  }

  // 8、最后一次答复也可能改变前提。只核对依赖，不再派查；按本次范围和确认顺序交付仍然有效的结论。
  syncFactRequirements(state)
  reassessMatters(current)
  const result: IDiscussResult = { scenes: state.scenes }
  const current_matters = new Set(state.matters.map((item) => item.id))
  const conclusions = [...current.conclusions.values()].filter((item) => current_matters.has(item.matter_id))
  if (conclusions.length) {
    result.conclusion_list = conclusions.map(({ title, content, source, note }, index) => ({ id: index + 1, title, content, source, note: note ?? '' }))
  }
  if (state.other_scene_content.length) result.other_scene_content = state.other_scene_content
  const complete = isDiscussionComplete(current, [...round, ...batch], conclusions)
  // 收尾后解除查询回调与本场讨论的关联，保留已经写入项目记忆的事实。
  state.facts.clear()
  return finish(result, complete)
}
