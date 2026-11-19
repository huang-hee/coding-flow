/** 深度讨论的执行逻辑。语义判断、用户交互和资料查询由宿主模型完成。 */
import { ISkillResult } from '../types/skill'
import {
  EConclusionSource,
  EDiscussScene,
  EQuestionType,
  IDiscussMatterItem,
  IDiscussResult,
  IPendingConfirmItem,
  TConclusionItem,
  TDiscussionRound,
  TDiscussQuestion,
} from '../types/deep-discuss'
import { applyRuleList, generateSkillResult, parseRuleList, resolveFileContent } from './common'

const SCENE_SCOPE: Record<EDiscussScene, string> = {
  requirement: '业务背景、产品目标、业务与产品流程、功能、内外部依赖、受影响模块、产品边界、规划与验收标准',
  tech: '技术现状、实现路径、技术栈与工具选型、架构与工程骨架、模块模型、接口、服务、通信、联动、数据与权限、风险、性能与扩展规划',
  ui: '模块、交互、风格与设计工具、布局与组件、状态与边界、设计资产、交付方式与设计范围',
  test: '产品与开发测试涉及的模块、验证范围与条件、场景边界、工具、用例设计、改动与性能及 UI 还原覆盖、模拟数据',
  review: '技术审查范围、改动规范与质量要求、方案匹配度、改动边界、意见分类与判定',
}

type TAction = 'continue' | 'return' | 'interrupt'
interface IDiscussion {
  scenes: EDiscussScene[]
  /** 仅维护本次范围内的事项，后续答复可引入新事项 */
  matters: IDiscussMatterItem[]
  /** 以稳定编号定位结论，插入顺序为本次讨论的确认顺序 */
  conclusions: Map<string, TConclusionItem>
  other_scene_content: NonNullable<IDiscussResult['other_scene_content']>
  /** 尚未获批的条目，编号在整场讨论中唯一 */
  pending: IPendingConfirmItem[]
}

type TConclusionChange =
  | { kind: 'record'; item: TConclusionItem }
  | { kind: 'approve'; id: string; correction?: string; note?: string }
  | { kind: 'withdraw'; id: string }

interface IDiscussionReply {
  action: TAction
  /** 按答复中的实际先后交付新生效、更正或失效的条目 */
  changes: TConclusionChange[]
}

const CONFIRM_GROUPS = [
  [EConclusionSource.PROPOSED, 'C'],
  [EConclusionSource.FACT, 'D'],
  [EConclusionSource.INFERRED, 'T'],
] as const

/** 结合目标、上游结论和项目现状（含缺失的必要前提）识别事项。重聊时沿依赖和联动关系判断影响，
 * reopen 只列明确重聊和结论确实受影响的事项编号。其余旧结论仍可作为推导依据。
 */
declare function identifyMatters(content: string, scope: string): { matters: IDiscussMatterItem[]; reopen?: string[] }
/** 落实入参中本次明确的答案，按确认顺序交付结论变动。其他场景内容另存，历史结论仅作背景。 */
declare function applyDiscussContent(content: string, scope: string, state: IDiscussion): TConclusionChange[]
/** 优先从讨论内容推导场景，拿不准再结合当前对话；仍未确定时返回空列表。 */
declare function inferScenes(content: string): EDiscussScene[]
/** 从项目、历史和记忆找候选话题。有候选出决策题，无候选出事实题，等待实际答复。 */
declare function requestTopic(): Promise<{ action: TAction; content?: string | string[] }>

/** 复用仍适用的事实，条件变化或冲突时复查。先查项目记忆、上下文、本地资料和对话历史。
 * 仍未知的每条事实分别派子代理，只用搜索和抓取读取官方文档，不开浏览器、不装包、不跑代码、不留文件。
 * 每条新查明的事实交给 onVerified；仍未知的列为事实题，跨轮不自动重查。查询期间可继续独立问题。
 */
declare function resolveFacts(state: IDiscussion, onVerified: (fact: string) => void): { waiting: boolean }
declare function writeProjectFact(fact: string): void
/** 更新事实及受影响的事项，撤销失效结论；有下一批问题时，将查询结果并入开头说明。 */
declare function updateDiscussionFact(state: IDiscussion, fact: string): void
/** 无独立问题时等待查询或用户指令。新查明的事实仍交给 onVerified，同时收到的有效答复照常处理。 */
declare function waitForFactOrRequest(state: IDiscussion, onVerified: (fact: string) => void): Promise<IDiscussionReply>
/** 细化前置已定的明确事项；模糊事项先用周围已定内容限定范围。生成一批互不影响的问题。
 * 查到的事实、拟定方案或推断进入 pending，按 groups 的前缀分配稳定编号；已经生效的跳过。仍框不住范围的事项暂缓出题。
 * 只有后续问题必须依赖的待确认项才提前批准。决策题列取舍，优先采用相关用户倾向，否则结合场景和项目推荐。
 */
declare function buildBatch(state: IDiscussion, groups: typeof CONFIRM_GROUPS): TDiscussQuestion[]
/** 根据用户倾向、场景和项目现状给出推荐，说明本组条目的依据和推荐理由。 */
declare function recommendApproval(items: IPendingConfirmItem[]): Pick<Extract<TDiscussQuestion, { type: EQuestionType.APPROVAL }>, 'recommended' | 'reason'>

function confirmationRound(state: IDiscussion): TDiscussionRound {
  const round: TDiscussionRound = []
  for (const [source] of CONFIRM_GROUPS) {
    const items = state.pending.filter((item) => item.source === source)
    if (items.length) round.push({ question: { type: EQuestionType.APPROVAL, items, options: ['对', '不对'], ...recommendApproval(items) } })
  }
  return round
}

/** 有结构化提问工具时用该工具提问，等待实际答复，遇到询问先解释。更新涉及的事项及跨场景内容。
 * 结论变动包括顺带给出的答案、获批或改法明确的条目及失效的旧结论；同时要求停止时也保留变动。
 * 连续两次明确表示本次或本期不处理时，记入本次或本期不处理的结论。
 */
declare function askRound(round: TDiscussionRound, state: IDiscussion): Promise<IDiscussionReply>
/** 根据已生效的结论重新判断事项着落和对后续问题的影响。 */
declare function reassessMatters(state: IDiscussion): void
/** 根据最新答复、事实和事项判断原决策题或事实题是否仍需回答。 */
declare function needsAnswer(question: Exclude<TDiscussQuestion, { type: EQuestionType.APPROVAL }>, state: IDiscussion): boolean

function applyConclusions(state: IDiscussion, changes: TConclusionChange[]): void {
  for (const change of changes) {
    if (change.kind === 'withdraw') {
      state.conclusions.delete(change.id)
      continue
    }
    let item: TConclusionItem
    if (change.kind === 'approve') {
      const index = state.pending.findIndex((entry) => entry.id === change.id)
      if (index < 0) continue
      const [pending] = state.pending.splice(index, 1)
      item = {
        id: pending.id,
        matter_id: pending.matter_id,
        title: pending.title,
        content: change.correction ?? pending.conclusion,
        source: change.correction === undefined ? pending.source : EConclusionSource.USER,
        note: change.note,
      }
    } else {
      item = change.item
    }
    // 更正后的结论按本次重新确认的位置排列。
    state.conclusions.delete(item.id)
    state.conclusions.set(item.id, item)
  }
  if (changes.length) reassessMatters(state)
}

function outstanding(round: TDiscussionRound, state: IDiscussion): TDiscussionRound {
  const remaining: TDiscussionRound = []
  for (const entry of round) {
    const question = entry.question
    if (question.type === EQuestionType.APPROVAL) {
      const items = state.pending.filter((item) => question.items.some((asked) => asked.id === item.id))
      if (items.length) remaining.push({ ...entry, question: { ...question, items, ...recommendApproval(items) } })
    } else if (needsAnswer(question, state)) remaining.push(entry)
  }
  return remaining
}

function readInput(input: string | string[] | undefined, label: string) {
  const contents: string[] = []
  const errors: string[] = []
  for (const value of Array.isArray(input) ? input : [input]) {
    if (!value?.trim()) continue
    const read = resolveFileContent(value)
    if (read.errors.length) errors.push(...read.errors)
    else if (!read.content?.trim()) errors.push(label + '内容为空：' + value)
    else contents.push(read.content)
  }
  return { content: contents.join('\n'), errors }
}

export default async function deepDiscuss(
  scene: EDiscussScene | EDiscussScene[] = [],
  content?: string | string[],
  rules?: string | string[],
): Promise<ISkillResult<IDiscussResult>> {
  const requirements = readInput(rules, '要求')
  const parsed = parseRuleList(requirements.content || undefined)
  const errors = [...requirements.errors, ...parsed.errors]
  applyRuleList(parsed.rule_list, errors)
  function fail(reason: string) {
    return generateSkillResult<IDiscussResult>({}, false, [reason, ...errors].join('\n'))
  }

  let action: TAction = 'continue'
  let step = '确定讨论内容'
  let input = readInput(content, '讨论内容')
  while (!input.content && !input.errors.length) {
    const reply = await requestTopic()
    action = reply.action
    input = readInput(reply.content, '讨论内容')
    if (action !== 'continue' && !input.content && !input.errors.length)
      return fail(action === 'interrupt' ? '确定讨论内容时用户要求中断' : '用户要求直接返回，讨论内容尚未确定')
  }
  if (input.errors.length) return fail(['读取讨论内容异常', ...input.errors].join('\n'))
  let selected = Array.isArray(scene) ? scene : [scene]
  if (!selected.length) selected = inferScenes(input.content)
  const scenes = selected.length ? [...new Set(selected)] : Object.values(EDiscussScene)
  for (const value of scenes) {
    if (!Object.hasOwn(SCENE_SCOPE, value)) return fail('不认识的讨论场景：' + value)
  }
  const scope = scenes.map((value) => SCENE_SCOPE[value]).join('\n')
  const { matters, reopen } = identifyMatters(input.content, scope)
  const state: IDiscussion = {
    scenes,
    matters: reopen ? matters.filter((item) => reopen.includes(item.id)).map((item) => ({ ...item, settled: false })) : matters,
    conclusions: new Map(),
    other_scene_content: [],
    pending: [],
  }
  applyConclusions(state, applyDiscussContent(input.content, scope, state))
  function onVerified(fact: string) {
    writeProjectFact(fact)
    updateDiscussionFact(state, fact)
  }
  let answered = true
  let nextQuestion = 1
  while (action === 'continue') {
    const { waiting } = resolveFacts(state, onVerified)
    let batch = outstanding(
      buildBatch(state, CONFIRM_GROUPS).map((question) => ({ question })),
      state,
    )
    const confirming = batch.length === 0
    if (confirming && waiting) {
      step = '等待事实查询'
      const reply = await waitForFactOrRequest(state, onVerified)
      applyConclusions(state, reply.changes)
      action = reply.action
      continue
    }
    if (confirming) batch = confirmationRound(state)
    if (!batch.length) break
    while (batch.length && action === 'continue') {
      let round = batch.splice(0, 4)
      if (!confirming) for (const entry of round) entry.id = 'Q' + nextQuestion++
      do {
        step = confirming ? '确认轮' : '普通提问'
        const reply = await askRound(round, state)
        applyConclusions(state, reply.changes)
        action = reply.action
        round = outstanding(round, state)
        batch = outstanding(batch, state)
        if (action !== 'continue') answered = round.length === 0 && batch.length === 0
        // 确认回复可能引出新的普通问题，回到出题环节再决定是否继续确认。
      } while (!confirming && round.length && action === 'continue')
    }
  }

  const result: IDiscussResult = {}
  const currentMatters = new Set(state.matters.map((item) => item.id))
  const conclusions = [...state.conclusions.values()].filter((item) => currentMatters.has(item.matter_id))
  if (conclusions.length) {
    result.conclusion_list = conclusions.map(({ title, content, source, note }, index) => ({ id: index + 1, title, content, source, note: note ?? '' }))
  }
  if (state.other_scene_content.length) result.other_scene_content = state.other_scene_content
  if (action === 'interrupt') errors.unshift(step + '中断：用户主动要求中断')
  const concludedMatters = new Set(conclusions.map((item) => item.matter_id))
  const success = action !== 'interrupt' && answered && !state.pending.length && state.matters.every((item) => item.settled && concludedMatters.has(item.id))
  return generateSkillResult(result, success, errors.join('\n') || undefined)
}
