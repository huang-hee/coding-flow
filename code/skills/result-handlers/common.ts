/** @module 派发和结果处理都要用的：参数值里的代指、插件根目录、主会话调起技能、生成任务说明和后台子任务的执行要求、固定要求、一轮返回后记任务完成、执行测试和 CR 连着没通过的次数、过程记录的写入 */

import { join } from 'node:path'
import { stringify } from 'yaml'
import { EFlowRank, EFlowStatus, ERoundStatus, ESkillName, ETaskStatus, IRoundItem, ITaskItem, TParamValue, TRunFlowInfo } from '../../types/common'
import { EFlowLayer, EFlowRecordKind, EFlowWriteAction, ITaskUpdateItem, TFlowWriteItem } from '../../types/start-flow'
import { ISkillResult } from '../../types/skill'

/** 参数值里的代指，见 TRef */
export const PROMPT_REF = '$prompt'

/**
 * 判断参数值里有没有代指，数组和对象逐层找
 * @param value 参数值，没有参数时不传
 * @returns 有代指返回 true
 */
export function hasRef(value?: TParamValue): boolean {
  // 数组：逐项找
  if (Array.isArray(value)) return value.some((item) => hasRef(item))
  // 对象：逐个值找
  if (value && typeof value === 'object') return Object.values(value).some((item) => hasRef(item))
  // 单个值：整个值就是代指才算，文本里出现同样的字样不算
  return value === PROMPT_REF
}

/**
 * 模型执行：主会话自己调起技能，按任务说明执行到技能返回
 *  - 宿主有调起技能的工具时，任务说明作为技能的入参传进去，比如 Claude Code 的 Skill 的 args；没有的，主会话读技能正文，按任务说明执行
 * @param skill 技能名
 * @param prompt 任务说明
 * @returns 技能的返回结果
 */
export declare function invokeSkill(skill: ESkillName, prompt: string): Promise<ISkillResult<unknown>>

/**
 * 模型执行：取插件根目录，也就是 start-flow 技能目录往上两级
 * @returns 插件根目录的绝对路径
 */
export declare function getPluginRoot(): string

/**
 * 派出时用的入参：write-file 的参考模板写的是从 start-flow 技能目录算起的 ./ 路径，换成绝对路径；流程文件里不改
 * @param skill 技能名
 * @param params 入参
 * @returns 派出时用的入参
 */
function resolveTemplatePath(skill: ESkillName, params: TParamValue[]): TParamValue[] {
  // 只有 write-file 的第三项是参考模板，./ 开头的才换
  const template = params[2]
  if (skill !== ESkillName.WRITE_FILE || typeof template !== 'string' || !template.startsWith('./')) return params
  const res = [...params]
  res[2] = join(getPluginRoot(), 'skills', 'start-flow', template)
  return res
}

/** 「要求」在各技能入参里的位置，从 0 数，按各技能入参的先后 */
const RULE_INDEXES: Partial<Record<ESkillName, number>> = {
  [ESkillName.DEEP_DISCUSS]: 2,
  [ESkillName.WRITE_FILE]: 3,
  [ESkillName.UPDATE_FILE]: 2,
  [ESkillName.IMPLEMENT]: 3,
  [ESkillName.DESIGN_UI]: 1,
  [ESkillName.RUN_TEST]: 1,
  [ESkillName.CODE_REVIEW]: 1,
  [ESkillName.FLOW_COMMIT]: 3,
}

/** 加执行要求的后台子任务，以及要求里「方案」按技能换的说法 */
const EXECUTE_SCHEMES: Partial<Record<ESkillName, string>> = {
  [ESkillName.IMPLEMENT]: '方案',
  [ESkillName.DESIGN_UI]: '方案',
  [ESkillName.WRITE_FILE]: '内容',
  [ESkillName.UPDATE_FILE]: '内容',
  [ESkillName.RUN_TEST]: '测试方案',
  [ESkillName.CODE_REVIEW]: 'CR 方案',
}

/** 写文档、更新文档返回时怎么列调整，代替执行要求里的最后一条 */
const DOC_ADJUST_RULE = '对方案有调整的，返回时在补充里列出调整列表，每一条写清哪一处、原来怎么写、改成了什么、为什么；没有就不列'

/** 发给没有上下文的一方时加的一条要求，见 IRoundPromptOptions.check_progress */
const CHECK_PROGRESS_RULE = '先核对项目里已经做到哪，做过的不要重复做'

/** 为了跑通环境临时改的配置怎么报，实现和执行测试共用的一条固定要求 */
const ENV_CHANGE_RULE = '为了跑通环境临时改的配置不算这次的改动，不列进改动的文件，在补充里单独列出改了哪个文件、改了什么'

/** 每一轮都加的固定要求，一条一项 */
const FIXED_RULES: Partial<Record<ESkillName, string[]>> = {
  [ESkillName.IMPLEMENT]: [
    '自测产生的脚本文件，不管是项目内的还是项目外的，都不删除',
    '返回时去掉自测总结，增加自测脚本列表，项目内、项目外的脚本都列进去，每一项：编号、脚本文件路径、自测内容（写内容，不写任务编号）、自测结果',
    ENV_CHANGE_RULE,
  ],
  [ESkillName.RUN_TEST]: [
    '保留没通过用例的临时或者项目外的测试脚本或工具，并把这些文件路径写进缺陷清单对应项的复现步骤里',
    '缺少判定依据的自行拟定，拟定的依据在补充里列出；拟定不了的记无法验证',
    ENV_CHANGE_RULE,
  ],
  [ESkillName.FLOW_COMMIT]: ['提交后推送'],
}

/** 流程没有改动任何项目文件、走到提交时加的要求 */
const NO_COMMIT_FILES_RULE = '本次没有需要提交的文件，不要中断'

/**
 * 把几条要求接到入参的「要求」那一项后面，位置见 RULE_INDEXES
 *  - 「要求」前面有没给的入参，按空串补上，位置不错开
 *  - 原来有要求的接在后面
 * @param skill 技能名
 * @param params 入参
 * @param rule_list 要接上的要求
 * @returns 接上要求的入参；不在表里的技能原样返回
 */
function appendRules(skill: ESkillName, params: TParamValue[], rule_list: string[]): TParamValue[] {
  const index = RULE_INDEXES[skill]
  if (index === undefined) return params
  // 「要求」前面没给的入参补空串
  const res = [...params]
  while (res.length < index) res.push('')
  // 原来有要求的接在后面
  const existing = res[index] === undefined || res[index] === '' ? [] : [res[index]].flat()
  res[index] = [...existing, ...rule_list]
  return res
}

/**
 * 给后台子任务的入参加上执行要求：执行中遇到方案没写的、要调整的怎么办，返回时列出做了哪些调整
 *  - 写文档、更新文档返回时列调整的那一条换成 DOC_ADJUST_RULE：主会话要逐条定采用不采用
 *  - 只给 EXECUTE_SCHEMES 里的技能加，放在这个技能的「要求」那一项，见 appendRules
 *  - 只在生成任务说明时加，不写回流程信息的入参
 * @param skill 技能名
 * @param params 入参
 * @returns 加上执行要求的入参；不在表里的技能原样返回
 */
function appendExecuteRules(skill: ESkillName, params: TParamValue[]): TParamValue[] {
  const scheme = EXECUTE_SCHEMES[skill]
  if (!scheme) return params
  return appendRules(skill, params, [
    `执行中发现${scheme}有遗漏、错误的，职责范围内有把握的尝试补全或修正，接着做`,
    `不确定的、要调整或者新增的，先做不受影响的部分，攒到一起交回主会话：写清问题、推荐的做法、影响范围，写明不是最终返回，等答复后接着做；不问用户`,
    skill === ESkillName.WRITE_FILE || skill === ESkillName.UPDATE_FILE
      ? DOC_ADJUST_RULE
      : `做完返回时，在补充里列出对${scheme}做了哪些调整：原来怎么写、现在怎么做、影响范围；没有就不列`,
  ])
}

/**
 * 给入参加上固定要求，见 FIXED_RULES；每次派出都重新加，不写回流程信息的入参
 *  - 流程没有改动任何项目文件的提交推送，前面再加一条 NO_COMMIT_FILES_RULE
 *  - 这些要求和技能的默认做法不一致，技能会在返回的原因里记一句「以下规则与默认做法不一致，已按规则执行：…」，返回处理不把这一句当异常
 * @param skill 技能名
 * @param params 入参
 * @param no_project_files 流程没有改动任何项目文件的提交推送为 true，见 IRoundPromptOptions
 * @returns 加上固定要求的入参；不在表里的技能原样返回
 */
function appendFixedRules(skill: ESkillName, params: TParamValue[], no_project_files?: true): TParamValue[] {
  const rules = FIXED_RULES[skill]
  if (!rules) return params
  return appendRules(skill, params, no_project_files ? [NO_COMMIT_FILES_RULE, ...rules] : rules)
}

/** 生成任务说明时按这一轮另外加的内容 */
export interface IRoundPromptOptions {
  /** 调技能之前的一步，比如 CR 先删掉实现自测留下的项目外脚本；没有时不传 */
  before?: string
  /** 发给没有上下文的一方，「要求」里加上先核对做到哪了，见 CHECK_PROGRESS_RULE；不写回流程信息的入参。不是的不传 */
  check_progress?: true
  /** 流程没有改动任何项目文件的提交推送，「要求」里加上 NO_COMMIT_FILES_RULE；不写回流程信息的入参。不是的不传 */
  no_project_files?: true
}

/**
 * 生成一轮的任务说明：有调技能之前的一步的先写它，再点名技能，按先后列出入参，最后写返回要求
 *  - 入参：write-file 的参考模板换成绝对路径，见 resolveTemplatePath；发给没有上下文的一方的加上先核对做到哪了，见 CHECK_PROGRESS_RULE；后台子任务加上执行要求，见 appendExecuteRules；再加固定要求，前台、后台都加，见 appendFixedRules
 *  - 返回要求：严格按技能返回结果的结构原样返回，不额外处理和加工，「要求」里写明要增减的照要求，比如 implement 的固定要求去掉自测总结、增加自测脚本列表；后台子任务再加一条，技能执行完把结果原路返回给主会话
 *  - 调技能之前的一步在调技能之前做完，不算技能的一部分，技能「只审不改」这类约束不受影响
 * @param skill 技能名
 * @param background 是否后台子任务
 * @param params 入参，已经是明文；没有时不传
 * @param options 按这一轮另外加的内容；都没有时不传
 * @returns 任务说明
 */
export function buildRoundPrompt(
  skill: ESkillName,
  background: ITaskItem['background'],
  params: TParamValue[] = [],
  options: IRoundPromptOptions = {},
): string {
  const { before, check_progress, no_project_files } = options
  // 技能自己的返回就是这一轮的结果，执行的一方不加工
  const rule_list = ['严格按技能返回结果的结构原样返回，不额外处理和加工：不增删、不改写、不加自己的总结和判断；「要求」里写明要增减的照要求']
  // 后台子任务由实例执行，做完要把结果交回主会话
  if (background) rule_list.push('技能执行完，把执行结果返回给主会话处理')
  const tail = `返回要求：\n${rule_list.map((rule) => `- ${rule}`).join('\n')}`
  // 没有上下文的先核对做到哪了，后台子任务加上执行要求，再加固定要求
  const checked = check_progress ? appendRules(skill, params, [CHECK_PROGRESS_RULE]) : params
  const executed = background ? appendExecuteRules(skill, checked) : checked
  const full_params = appendFixedRules(skill, executed, no_project_files)
  // 调技能之前的一步写在最前面
  const head = before ? `调技能之前先做这一步：${before}\n\n` : ''
  // 没有入参：点名技能后直接接返回要求
  if (full_params.length === 0) return `${head}调用 coding-flow 插件的技能 ${skill}（不管是否调用过都调用）执行。\n\n${tail}`
  // 入参按技能入参的先后列成 YAML 列表，一项一个值，长文本原样保留
  return `${head}调用 coding-flow 插件的技能 ${skill}（不管是否调用过都调用），按下面的入参执行。\n\n入参：\n${stringify(resolveTemplatePath(skill, full_params))}\n${tail}`
}

/**
 * 取任务待派发的那一轮
 * @param task 任务；清单里没有时不传
 * @returns 那一轮；没有时返回 undefined
 */
export function findQueuedRound(task?: ITaskItem): IRoundItem | undefined {
  return task?.items.find(({ status }) => status === ERoundStatus.TODO)
}

/**
 * 看一轮是不是已经了结：已返回或者已取消；任务里每一轮都了结了，任务才能记已完成
 * @param round 轮次
 * @returns 已返回或者已取消为 true
 */
export function isClosedRound(round: Pick<IRoundItem, 'status'>): boolean {
  return round.status === ERoundStatus.DONE || round.status === ERoundStatus.CANCELED
}

/**
 * 看任务是不是等于没有：清单里没有，或者每一轮都已取消；要用到它时照当场建的写法加
 * @param task 任务；清单里没有时不传
 * @returns 等于没有为 true
 */
export function isUnusedTask(task?: ITaskItem): boolean {
  return task?.items.every(({ status }) => status === ERoundStatus.CANCELED) ?? true
}

/** 用户说整个不用测、不用审而取消的轮次，不做的原因用它开头；别的原因取消的不用 */
const DECLINE_MARK = '整轮不用做了：'

/**
 * 用户说整个不用测、不用审时，写取消那一轮的原因
 * @param content 用户的意思，一条一项
 * @returns 不做的原因
 */
export function formatDeclineReason(content: string[]): string {
  return `${DECLINE_MARK}${content.join('；')}`
}

/**
 * 看不做的原因是不是用户说整个不用测、不用审
 * @param skip_reason 不做的原因
 * @returns 是为 true
 */
export function isDeclineReason(skip_reason?: string): boolean {
  return skip_reason?.startsWith(DECLINE_MARK) ?? false
}

/**
 * 模型执行：看这一轮取消之后流程有没有做完过：提交完，或者没有要提交的直接完成；后来又提了新的事、重新打开的也算做完过
 *  - 提交了、没推上去的算，没提交上的不算
 *  - 换会话之后，看流程文件上一次提交进 git 的内容：里面这一轮已经记了已取消的算做完过，没有的不算；比不了的算做完过
 * @param flow 流程信息
 * @param round 已取消的那一轮
 * @returns 做完过为 true
 */
declare function hasFinishedSince(flow: TRunFlowInfo, round: IRoundItem): boolean

/**
 * 用户说整个不用测、不用审时，记进未按方案执行的那一条
 * @param key 执行测试或者 CR
 * @param reason 不做的原因，见 formatDeclineReason
 * @returns 过程记录里的一条
 */
export function formatDeclineRecord(key: 'run_test' | 'code_review', reason: string): string {
  return `${key === 'run_test' ? '跳过测试' : '跳过 CR'}，${reason}`
}

/**
 * 取未按方案执行里记的那一条整个不用测、不用审的原因，见 formatDeclineRecord：只看还没打完成标记的记录项，有几条的取最后一条
 * @param flow 流程信息
 * @param key 执行测试或者 CR
 * @returns 不做的原因，带着用户当时的意思；没有这样的记录返回 undefined
 */
export function readDeclineRecordReason(flow: TRunFlowInfo, key: 'run_test' | 'code_review'): string | undefined {
  const prefix = formatDeclineRecord(key, '')
  const lines = (flow.records ?? []).filter(({ flow_finished }) => !flow_finished).flatMap(({ unexecuted }) => unexecuted ?? [])
  return lines.findLast((line) => line.startsWith(prefix) && isDeclineReason(line.slice(prefix.length)))?.slice(prefix.length)
}

/**
 * 模型执行：说整个不用测、不用审时没有排着的轮次可取消，清单上没留下取消的轮次，只在过程记录的未按方案执行里记了这句话（见 formatDeclineRecord）：看那一条还管不管
 *  - 只看还没打完成标记的记录项；换会话之后也从流程文件里的这条记录认
 *  - 记下之后这个任务没有再加过轮次、用户没有又补用例或者又说要测要审的才管；补的内容又全撤掉了的那一轮、正在判断要不要撤的那一轮不算加过轮次，那一次补的也不算又补过
 *  - 记下之后流程做完过的不管了：提交完，或者没有要提交的直接完成；后来又提了新的事、重新打开的也算做完过
 * @param flow 流程信息
 * @param key 执行测试或者 CR
 * @returns 还管为 true；没有这样的记录为 false
 */
declare function hasDeclineRecord(flow: TRunFlowInfo, key: 'run_test' | 'code_review'): boolean

/**
 * 看用户说的「不用测了」「不用审了」还管不管：管的时候实现再加几轮都不回归、不再审，照清单走到确认提交
 *  - 任务停在这样取消的那一轮上的才管；补的内容撤掉而取消的跳过不看；之后用户又补了一条、又说要测要审而加了轮次的，不管了
 *  - 那之后流程做完过的不管了，见 hasFinishedSince
 *  - 没有这样取消的轮次（说的时候没有排着的轮次，或者清单里没有这个任务）：看未按方案执行里记的那一条，见 hasDeclineRecord
 * @param flow 流程信息
 * @param key 执行测试或者 CR
 * @param task 执行测试或者 CR 的任务；清单里没有时不传
 * @returns 还管为 true
 */
export function isCheckDeclined(flow: TRunFlowInfo, key: 'run_test' | 'code_review', task?: ITaskItem): boolean {
  const last = task?.items.findLast((round) => round.status !== ERoundStatus.CANCELED || isDeclineReason(round.skip_reason))
  // 停在这样取消的那一轮上：看那之后流程做完过没有
  if (last !== undefined && isDeclineReason(last.skip_reason)) return !hasFinishedSince(flow, last)
  // 没有这样取消的轮次：看过程记录里记的那一条
  return hasDeclineRecord(flow, key)
}

/**
 * 看任务里有没有还要做的轮次：待派发或者已派发，已取消的不算
 * @param task 任务；清单里没有时不传
 * @returns 有为 true
 */
export function hasPendingRound(task?: ITaskItem): boolean {
  return task?.items.some((round) => !isClosedRound(round)) ?? false
}

/**
 * 一轮返回后，任务里没有别的没了结的轮次就记完成：别的轮次都已返回或者已取消
 * @param flow 流程信息
 * @param key 任务名
 * @param id 返回的这一轮
 * @returns 记完成的写入；还有没了结的轮次时为空数组
 */
export function buildTaskDoneWrite(flow: TRunFlowInfo, key: string, id: number): TFlowWriteItem[] {
  // 除了这一轮，别的轮次都已返回或者已取消才记完成
  const task = flow.tasks.find((item) => item.key === key)
  if (!task?.items.every((round) => round.id === id || isClosedRound(round))) return []
  return [{ layer: EFlowLayer.TASK, action: EFlowWriteAction.UPDATE, key, data: { status: ETaskStatus.DONE } }]
}

/** 执行测试、CR 连着没通过，超过几次停下问用户，按档位 */
const FAIL_LIMITS: Record<EFlowRank, number> = {
  [EFlowRank.SIMPLE]: 2,
  [EFlowRank.NORMAL]: 3,
  [EFlowRank.COMPLEX]: 5,
}

/**
 * 执行测试有缺陷、CR 不通过时调：连着没通过的次数加 1，看要不要停下问用户
 *  - 次数记在任务上，没有就是 0
 *  - 执行测试、CR 用同一个上限：超过档位上限停下，简单 2、一般 3、复杂 5；比如简单档第 1、2 次不通过直接返修，连着第 3 次不通过才停下
 * @param task 执行测试或 CR 任务
 * @param rank 档位
 * @returns 加 1 的写入；要停下问用户时 ask_user 为 true
 */
export function countFailure(task: ITaskItem, rank: EFlowRank): { write: ITaskUpdateItem; ask_user: boolean } {
  const fail_count = (task.fail_count ?? 0) + 1
  return { write: { layer: EFlowLayer.TASK, action: EFlowWriteAction.UPDATE, key: task.key, data: { fail_count } }, ask_user: fail_count > FAIL_LIMITS[rank] }
}

/**
 * 连着没通过的次数清零：执行测试通过清测试的，CR 通过清 CR 的；停下问过用户、用户答了继续的也清零；变更不清零
 * @param task 执行测试或 CR 任务
 * @returns 清零的写入；本来就是 0 时为空数组
 */
export function clearFailure(task: ITaskItem): ITaskUpdateItem[] {
  if (!task.fail_count) return []
  return [{ layer: EFlowLayer.TASK, action: EFlowWriteAction.UPDATE, key: task.key, data: { fail_count: 0 } }]
}

/**
 * 生成过程记录的写入，跟着这一轮的处理结果一批写，不单独写一次
 * @param kind 记成哪一样，见 EFlowRecordKind
 * @param items 要记的内容，一条一项，写清是什么、为什么
 * @returns 写入；没有要记的为空数组
 */
export function buildRecordWrites(kind: EFlowRecordKind, items: string[]): TFlowWriteItem[] {
  return items.length > 0 ? [{ layer: EFlowLayer.RECORD, action: EFlowWriteAction.ADD, kind, items }] : []
}

/**
 * 生成流程记完成的写入：流程状态写成完成，没有标记的过程记录都打上 flow_finished
 * @returns 写入
 */
export function buildFinishWrites(): TFlowWriteItem[] {
  return [
    { layer: EFlowLayer.FLOW, action: EFlowWriteAction.UPDATE, data: { status: EFlowStatus.FINISHED } },
    { layer: EFlowLayer.RECORD, action: EFlowWriteAction.UPDATE, data: { flow_finished: true } },
  ]
}

/**
 * 模型执行：在主会话里把这段话告诉用户，不停下等回复，流程照常往下
 * @param text 要告诉用户的话
 */
export declare function showToUser(text: string): void
