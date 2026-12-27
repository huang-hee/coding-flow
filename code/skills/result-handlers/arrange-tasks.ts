/** @module 按档位排任务清单：任务名、角色、技能、等待和入参先后都按固定的写法排，聊过的场景排成已完成的讨论任务；能立即执行的轮次写明确的内容，其余的内容写代指 */

import { EAgentPositionType, EFlowRank, ERoundStatus, ESkillName, ETaskStatus, IRoundItem, ITaskItem, TParamValue, TRunFlowInfo } from '../../types/common'
import { EDiscussScene } from '../../types/deep-discuss'
import { EImplementScene } from '../../types/implement'
import { EFlowLayer, EFlowWriteAction, INewTaskItem, ISchemeItem, ITaskAddItem, ITaskArrangeInfo } from '../../types/start-flow'
import { PROMPT_REF } from './common'

/** 各场景的名字，方案写进入参时放在开头标明是哪一场的 */
export const SCENE_NAMES: Record<EDiscussScene, string> = {
  [EDiscussScene.REQUIREMENT]: '需求',
  [EDiscussScene.TECH]: '技术',
  [EDiscussScene.UI]: 'UI',
  [EDiscussScene.TEST]: '测试',
  [EDiscussScene.REVIEW]: 'CR',
}

/** 场景按清单里的先后 */
export const SCENE_ORDER = [EDiscussScene.REQUIREMENT, EDiscussScene.TECH, EDiscussScene.UI, EDiscussScene.TEST, EDiscussScene.REVIEW]

/** 各场景的讨论任务名 */
export const DISCUSS_KEYS: Record<EDiscussScene, string> = {
  [EDiscussScene.REQUIREMENT]: 'req_discuss',
  [EDiscussScene.TECH]: 'tech_discuss',
  [EDiscussScene.UI]: 'ui_discuss',
  [EDiscussScene.TEST]: 'test_discuss',
  [EDiscussScene.REVIEW]: 'review_discuss',
}

/** 讨论任务的内容用哪几场的方案 */
const DISCUSS_USES: Record<EDiscussScene, EDiscussScene[]> = {
  [EDiscussScene.REQUIREMENT]: [],
  [EDiscussScene.TECH]: [EDiscussScene.REQUIREMENT],
  [EDiscussScene.UI]: [EDiscussScene.REQUIREMENT, EDiscussScene.TECH],
  [EDiscussScene.TEST]: [EDiscussScene.REQUIREMENT, EDiscussScene.TECH, EDiscussScene.UI],
  [EDiscussScene.REVIEW]: [EDiscussScene.REQUIREMENT, EDiscussScene.TECH, EDiscussScene.UI, EDiscussScene.TEST],
}

/** 一般、复杂档出稿、执行测试、CR 的内容用哪几场的方案；简单档见 SIMPLE_CONTENT_SCENES */
const CONTENT_SCENES: Record<string, EDiscussScene[]> = {
  design_discuss: [EDiscussScene.REQUIREMENT, EDiscussScene.UI],
  run_test: [EDiscussScene.TEST],
  code_review: [EDiscussScene.REVIEW],
}

/** 简单档实现、执行测试、CR 的内容用哪几场的方案，按写进内容的先后；一格里前一场没聊过时用后一场替代，都没聊过的这一格不写 */
const SIMPLE_CONTENT_SCENES: Record<string, EDiscussScene[][]> = {
  implement: [[EDiscussScene.TECH, EDiscussScene.REQUIREMENT], [EDiscussScene.UI]],
  run_test: [[EDiscussScene.REQUIREMENT, EDiscussScene.TECH], [EDiscussScene.TEST], [EDiscussScene.UI]],
  code_review: [[EDiscussScene.REVIEW], [EDiscussScene.TECH, EDiscussScene.REQUIREMENT]],
}

/** 每个项目的实现排清单时的轮次靠等谁认，按这个先后认：等出稿的是样式和布局，等聊 UI 的是交互，只等聊技术的是逻辑 */
const IMPLEMENT_STAGES: `$${string}`[] = ['$design_discuss', '$ui_discuss', '$tech_discuss']

/** 每个项目的实现排清单时的轮次的内容用哪几场的方案：逻辑用技术，交互用 UI，样式和布局用出稿结果、不用方案 */
const IMPLEMENT_STAGE_SCENES: Record<string, EDiscussScene[]> = {
  $tech_discuss: [EDiscussScene.TECH],
  $ui_discuss: [EDiscussScene.UI],
  $design_discuss: [],
}

/** 每个项目的实现排清单时的几轮等谁：逻辑等聊技术；有页面的交互再等聊 UI，样式和布局再等出稿，清单里没排出稿的不排这一轮 */
const IMPLEMENT_ROUND_WAITS: Record<'page' | 'logic', `$${string}`[][]> = {
  logic: [['$tech_discuss']],
  page: [['$tech_discuss'], ['$tech_discuss', '$ui_discuss'], ['$tech_discuss', '$design_discuss']],
}

/** 一般档的写文档任务名：只有这一个，各场方案和设计稿清单都由它写进 spec.md */
export const WRITE_SPEC_KEY = 'write_spec'

/** 复杂档的写文档任务，一场一个：任务名、角色、文件名和模板 */
const WRITE_TASKS: Partial<Record<EDiscussScene, { key: string; agent: EAgentPositionType; file: string; template: string }>> = {
  [EDiscussScene.REQUIREMENT]: { key: 'write_req_spec', agent: EAgentPositionType.PD_ASSISTANT, file: 'spec_req.md', template: './templates/requirement.md' },
  [EDiscussScene.TECH]: { key: 'write_tech_spec', agent: EAgentPositionType.ENGINEER, file: 'spec_tech.md', template: './templates/spec-tech.md' },
  [EDiscussScene.UI]: { key: 'write_ui_spec', agent: EAgentPositionType.UI, file: 'spec_ui.md', template: './templates/spec-ui.md' },
  [EDiscussScene.TEST]: { key: 'write_test_spec', agent: EAgentPositionType.TESTER, file: 'spec_test.md', template: './templates/spec-test.md' },
}

/** 排出来还没定内容的任务：build 按轮次的下标给入参，给了代指的内容那一项写代指；聊过的讨论不用再定，没有 build */
type TArrangedTaskItem = INewTaskItem & { build?: (index: number, ref?: typeof PROMPT_REF) => TParamValue[] }

/**
 * 看一个任务是不是实现任务：简单档的 implement，或者每个项目的 implement_<项目名>
 * @param key 任务名
 * @returns 是实现任务为 true
 */
export function isImplementKey(key: string): boolean {
  return key === 'implement' || key.startsWith('implement_')
}

/**
 * 取一场的写文档任务名：一般档哪一场都是 WRITE_SPEC_KEY；复杂档一场一个，见 WRITE_TASKS
 * @param scene 场景
 * @param rank 档位
 * @returns 任务名；这一场没有写文档任务时返回 undefined
 */
export function getWriteKey(scene: EDiscussScene, rank: EFlowRank): string | undefined {
  return rank === EFlowRank.NORMAL ? WRITE_SPEC_KEY : WRITE_TASKS[scene]?.key
}

/**
 * 看一个任务是不是复杂档一场一个的写文档任务，是的话写的是哪一场
 * @param key 任务名
 * @returns 写的场景；不是的返回 undefined，一般档的写文档任务也返回 undefined
 */
export function getWriteScene(key: string): EDiscussScene | undefined {
  return SCENE_ORDER.find((scene) => WRITE_TASKS[scene]?.key === key)
}

/**
 * 看一个任务是不是写文档任务：一般档的那一个，或者复杂档一场一个的；写总结不算
 * @param key 任务名
 * @returns 是写文档任务为 true
 */
export function isWriteKey(key: string): boolean {
  return key === WRITE_SPEC_KEY || getWriteScene(key) !== undefined
}

/**
 * 认每个项目的实现排清单时的一轮是哪一种，见 IMPLEMENT_STAGES；序号不能用来认，补回来的轮次序号接在最后
 * @param wait 这一轮的等待
 * @returns 等的是哪一个：$design_discuss 样式和布局、$ui_discuss 交互、$tech_discuss 逻辑；都不等的是追加的，返回 undefined
 */
export function getImplementStage(wait: IRoundItem['wait']): `$${string}` | undefined {
  return IMPLEMENT_STAGES.find((stage) => wait?.includes(stage))
}

/**
 * 排清单时的一轮的内容用哪几场的方案，按任务名查，每个项目的实现再看等谁；排清单写明确内容、一轮由哪几部分组成（见 getRoundParts）都从这里取
 *  - 讨论任务：见 DISCUSS_USES
 *  - 写文档任务：一般档的那一个用全部场景；复杂档的用自己那一场，写技术文档另带 CR 方案
 *  - 每个项目的实现：见 IMPLEMENT_STAGE_SCENES
 *  - 出稿、执行测试、CR：见 CONTENT_SCENES
 *  - 简单档的实现、执行测试、CR 看聊过哪几场，不在这里取，见 getSimpleContentScenes
 *  - 写总结、提交推送：不按场景取
 * @param key 任务名
 * @param wait 这一轮的等待，每个项目的实现靠它认是哪一轮
 * @returns 用到的场景，按场景先后；不按场景取时为空数组
 */
export function getContentScenes(key: string, wait?: IRoundItem['wait']): EDiscussScene[] {
  // 讨论任务、写文档任务
  const discuss = SCENE_ORDER.find((scene) => DISCUSS_KEYS[scene] === key)
  if (discuss) return DISCUSS_USES[discuss]
  if (key === WRITE_SPEC_KEY) return SCENE_ORDER
  const write = getWriteScene(key)
  if (write) return write === EDiscussScene.TECH ? [EDiscussScene.TECH, EDiscussScene.REVIEW] : [write]
  // 每个项目的实现：按等谁认
  if (key.startsWith('implement_')) return IMPLEMENT_STAGE_SCENES[getImplementStage(wait) ?? ''] ?? []
  // 出稿、执行测试、CR
  return CONTENT_SCENES[key] ?? []
}

/**
 * 简单档实现、执行测试、CR 的内容用哪几场的方案，按 SIMPLE_CONTENT_SCENES 的先后；没聊过的那一场不写，有替代的用替代的
 *  - 实现：技术方案、UI 方案，没有技术方案用需求方案
 *  - 执行测试：需求方案、测试方案、UI 方案，没有需求方案用技术方案
 *  - CR：CR 方案、技术方案，没有技术方案用需求方案
 *  - 变更时的替代按这次聊出来的结论算：这次没有技术结论，实现就用这次的需求结论
 * @param key 任务名
 * @param chatted 聊过的场景；变更时是这次聊出来结论的场景
 * @returns 用到的场景；别的任务、一场都对不上时为空数组
 */
export function getSimpleContentScenes(key: string, chatted: EDiscussScene[]): EDiscussScene[] {
  return (SIMPLE_CONTENT_SCENES[key] ?? []).flatMap((choices) => choices.filter((scene) => chatted.includes(scene)).slice(0, 1))
}

/**
 * 看清单里的一轮是不是后来追加的
 *  - 每个项目的实现：排清单时排的轮次都等聊技术，追加的不等，见 getImplementStage
 *  - 其余任务：排清单时只排第 1 轮；前面的轮次都取消了、按排清单时的写法补回来的那一轮也算排的
 * @param task 这一轮所在的任务
 * @param round 清单里的一轮
 * @returns 追加的为 true
 */
export function isAppendedRound(task: Pick<ITaskItem, 'key' | 'items'>, round: IRoundItem): boolean {
  if (task.key.startsWith('implement_')) return getImplementStage(round.wait) === undefined
  return task.items.some((item) => item.id < round.id && item.status !== ERoundStatus.CANCELED)
}

/**
 * 出稿每次都带的要求
 * @param branch 工作分支名
 * @returns 要求，一条一项
 */
function buildDesignRequirements(branch: string): string[] {
  return [
    '走到要调用者确认的地方（拟定清单、定方向、每一批稿子、工具用不了），把稿子位置、截图和问题交回主会话，写明不是最终返回，等主会话答复后接着做；不问用户，也不自己判定已确认',
    `本地稿放 .coding-flow/${branch}/design`,
    '返回带上稿子位置、截图、变量清单和拿不准的点',
    '不改项目代码',
  ]
}

/**
 * 把方案写成入参，每份开头标明是哪一场的
 * @param schemes 方案
 * @returns 方案，一份一项
 */
export function formatSchemes(schemes: ISchemeItem[]): string[] {
  return schemes.map(({ scene, content }) => `${SCENE_NAMES[scene]}方案：\n${content}`)
}

/**
 * 按固定场景取聊过的方案，按场景先后
 * @param schemes 已经聊出来的方案
 * @param scenes 要用哪几场
 * @returns 方案，一份一项
 */
function buildSchemeContent(schemes: ISchemeItem[], scenes: EDiscussScene[]): string[] {
  return formatSchemes(SCENE_ORDER.filter((scene) => scenes.includes(scene)).flatMap((scene) => schemes.filter((item) => item.scene === scene)))
}

/**
 * 排清单时一个任务等谁，按清单现在有的任务；每个项目的实现见 IMPLEMENT_ROUND_WAITS
 *  - 写文档：复杂档等对应的讨论；一般档只写一次，等清单里的全部讨论和出稿，没排出稿的只等讨论
 *  - 出稿：聊需求、聊 UI
 *  - 执行测试：全部实现、出稿，清单里的聊需求、技术、UI、测试
 *  - CR：全部实现、出稿、执行测试，清单里的全部讨论
 *  - 写总结、提交推送：清单里排在它前面的全部任务
 *  - 简单档：实现、执行测试、CR 等内容用到的那几场讨论，聊完了的也写着，这场讨论之后再追加轮次，等它的任务跟着被挡住；没用到的替代方案不等
 * @param tasks 当前清单，按清单先后，要算的任务也在里面
 * @param key 要算的任务
 * @param rank 档位
 * @returns 等的任务
 */
export function getArrangedWait(tasks: { key: string }[], key: string, rank: EFlowRank): `$${string}`[] {
  const keys = tasks.map((task) => task.key)
  const discuss_keys: string[] = Object.values(DISCUSS_KEYS)
  const listed = (scenes: EDiscussScene[]) =>
    rank === EFlowRank.SIMPLE ? [] : scenes.map((scene) => DISCUSS_KEYS[scene]).filter((item) => keys.includes(item))
  const implement_keys = keys.filter(isImplementKey)
  const design_keys = keys.filter((item) => item === 'design_discuss')
  const before = keys.slice(0, keys.indexOf(key))
  const res = (() => {
    if (key === WRITE_SPEC_KEY) return [...listed(SCENE_ORDER), ...design_keys]
    const write = getWriteScene(key)
    if (write) return [DISCUSS_KEYS[write]]
    if (key === 'design_discuss') return listed([EDiscussScene.REQUIREMENT, EDiscussScene.UI])
    if (key === 'run_test')
      return [...implement_keys, ...design_keys, ...listed([EDiscussScene.REQUIREMENT, EDiscussScene.TECH, EDiscussScene.UI, EDiscussScene.TEST])]
    if (key === 'code_review') return [...implement_keys, ...design_keys, ...keys.filter((item) => item === 'run_test'), ...listed(SCENE_ORDER)]
    if (key === 'flow_summary' || key === 'commit_push') return rank === EFlowRank.SIMPLE ? before.filter((item) => !discuss_keys.includes(item)) : before
    return []
  })()
  // 简单档：按内容的取法选方案，选中的那几场讨论都等，聊完了的也写着
  if (rank === EFlowRank.SIMPLE) {
    const available = SCENE_ORDER.filter((scene) => keys.includes(DISCUSS_KEYS[scene]))
    res.push(...getSimpleContentScenes(key, available).map((scene) => DISCUSS_KEYS[scene]))
  }
  return res.map((item): `$${string}` => `$${item}`)
}

/**
 * 排出来的清单里，每一轮的内容定下来：能立即执行的写明确的内容，其余的内容那一项整个写一个代指，派出前整理
 *  - 能立即执行：等的任务都已完成（聊过的讨论，这一批里要接着聊的不算）；前台任务还要是清单里第一个没完成的前台任务
 *  - 固定值照写：分支、路径、模板、场景类型、出稿要求
 * @param task_list 排出来的清单，内容那一项先放着取明确内容的函数
 * @param reopen 这一批里要接着聊的场景；没有时为空数组
 * @returns 定好内容的清单
 */
function settleContent(task_list: TArrangedTaskItem[], reopen: EDiscussScene[] = []): INewTaskItem[] {
  const isDone = ({ key, status }: TArrangedTaskItem) => status === ETaskStatus.DONE && !reopen.some((scene) => DISCUSS_KEYS[scene] === key)
  const done_keys = task_list.filter(isDone).map(({ key }) => key)
  const first_main = task_list.find((task) => !task.background && !isDone(task))?.key
  return task_list.map(({ build, ...task }) => ({
    ...task,
    items: task.items.map((round, index) => {
      if (!build) return round
      const runnable = (round.wait ?? []).every((item) => done_keys.includes(item.slice(1))) && (task.background || task.key === first_main)
      return { ...round, params: build(index, runnable ? undefined : PROMPT_REF) }
    }),
  }))
}

/**
 * 生成一个讨论任务：聊过的记已完成，第一轮已返回，入参带上方案；没聊过的一轮待派发
 *  - 只排到聊技术为止的、或者它不用别的场景的方案：明确内容带上已经聊出来的全部方案
 *  - 其余：明确内容按它要用的场景取
 * @param scene 场景
 * @param info 排清单要用的信息
 * @returns 讨论任务
 */
function buildDiscussTask(scene: EDiscussScene, info: ITaskArrangeInfo): TArrangedTaskItem {
  const { schemes, until_tech } = info
  const key = DISCUSS_KEYS[scene]
  // 聊过的：已完成，入参按 deep-discuss 的先后：场景、方案
  const own = schemes.find((item) => item.scene === scene)
  if (own) return { key, skill: ESkillName.DEEP_DISCUSS, status: ETaskStatus.DONE, items: [{ status: ERoundStatus.DONE, params: [scene, own.content] }] }
  // 没聊过的：带全部方案，或者按它要用的场景取
  const uses = getContentScenes(key)
  const content = until_tech || uses.length === 0 ? buildSchemeContent(schemes, SCENE_ORDER) : buildSchemeContent(schemes, uses)
  return { key, skill: ESkillName.DEEP_DISCUSS, items: [{}], build: (_, ref) => [scene, ref ?? content] }
}

/**
 * 生成复杂档的写文档任务，一场一个，各写一份：内容是那一场的方案，write-file 新建，带模板
 * @param scenes 要写文档的场景，按清单先后
 * @param info 排清单要用的信息
 * @returns 写文档任务，按场景先后，等待由调用方按清单写
 */
function buildWriteTasks(scenes: EDiscussScene[], info: ITaskArrangeInfo): TArrangedTaskItem[] {
  const { branch, schemes } = info
  return scenes.flatMap((scene): TArrangedTaskItem[] => {
    const write = WRITE_TASKS[scene]
    if (!write) return []
    const content = buildSchemeContent(schemes, getContentScenes(write.key))
    // 入参按 write-file 的先后：写入内容、产物落点、参考模板
    return [
      {
        key: write.key,
        agent: write.agent,
        background: true,
        items: [{ skill: ESkillName.WRITE_FILE }],
        build: (_, ref) => [ref ?? content, `./.coding-flow/${branch}/${write.file}`, write.template],
      },
    ]
  })
}

/**
 * 生成一般档的写文档任务：只有一个，讨论都聊完、排了出稿的等稿子也出完之后写一次，由 engineer 写
 *  - 内容是各场的方案，排了出稿的再加设计稿清单，见 getRoundParts；write-file 新建 spec.md，不给模板
 *  - 聊的过程中不提前派出：每聊完一场，那一场的方案换进这一轮，见 fillSettledParts
 * @param info 排清单要用的信息
 * @returns 写文档任务，等待由调用方按清单写
 */
function buildSpecTask(info: ITaskArrangeInfo): TArrangedTaskItem {
  const { branch, schemes } = info
  const content = buildSchemeContent(schemes, getContentScenes(WRITE_SPEC_KEY))
  // 入参按 write-file 的先后：写入内容、产物落点
  return {
    key: WRITE_SPEC_KEY,
    agent: EAgentPositionType.ENGINEER,
    background: true,
    items: [{ skill: ESkillName.WRITE_FILE }],
    build: (_, ref) => [ref ?? content, `./.coding-flow/${branch}/spec.md`],
  }
}

/**
 * 生成写总结任务，主会话做；内容派出前整理
 *  - 复杂档：单独一份 summary.md，write-file 新建，带模板
 *  - 一般档：写进 spec.md 的最后一节，update-file 补
 * @param info 排清单要用的信息
 * @returns 写总结任务，等待由调用方按清单写
 */
function buildSummaryTask(info: ITaskArrangeInfo): INewTaskItem {
  const { rank, branch } = info
  // 复杂档：单独一份；入参按 write-file 的先后：写入内容、产物落点、参考模板
  if (rank === EFlowRank.COMPLEX)
    return {
      key: 'flow_summary',
      skill: ESkillName.WRITE_FILE,
      items: [{ params: [PROMPT_REF, `./.coding-flow/${branch}/summary.md`, './templates/summary.md'] }],
    }
  // 一般档：补进 spec.md；入参按 update-file 的先后：目标文件、改动内容
  return { key: 'flow_summary', skill: ESkillName.UPDATE_FILE, items: [{ params: [`./.coding-flow/${branch}/spec.md`, PROMPT_REF] }] }
}

/**
 * 生成简单档的实现任务：主任务，一个任务一轮；入参按 implement 的先后：场景类型、内容、工作分支
 * @param scene 实现的场景类型
 * @param content 内容
 * @param branch 工作分支名
 * @returns 实现任务，等待由调用方写
 */
export function buildImplementTask(scene: EImplementScene, content: TParamValue, branch: string): INewTaskItem {
  return { key: 'implement', skill: ESkillName.IMPLEMENT, items: [{ params: [scene, content, branch] }] }
}

/**
 * 生成执行测试任务，一轮；简单档是主任务，一般、复杂档派给测试
 * @param content 内容
 * @param rank 档位
 * @returns 执行测试任务，等待由调用方写
 */
export function buildRunTestTask(content: TParamValue, rank: EFlowRank): INewTaskItem {
  const executor = rank === EFlowRank.SIMPLE ? {} : { agent: EAgentPositionType.TESTER, background: true as const }
  return { key: 'run_test', ...executor, skill: ESkillName.RUN_TEST, items: [{ params: [content] }] }
}

/**
 * 生成 CR 任务，一轮
 * @param content 内容
 * @returns CR 任务，等待由调用方按清单写
 */
export function buildReviewTask(content: TParamValue): INewTaskItem {
  return { key: 'code_review', agent: EAgentPositionType.REVIEWER, background: true, skill: ESkillName.CODE_REVIEW, items: [{ params: [content] }] }
}

/**
 * 生成提交推送任务；入参按 flow-commit 的先后：文件范围、目标分支、提交信息，文件范围和提交信息派出前整理；要求不写进流程文件，简单档派出时加固定要求
 * @param branch 工作分支名
 * @returns 提交推送任务，等待由调用方写
 */
export function buildCommitTask(branch: string): INewTaskItem {
  return { key: 'commit_push', skill: ESkillName.FLOW_COMMIT, items: [{ params: [PROMPT_REF, branch, PROMPT_REF] }] }
}

/**
 * 按清单写排清单时的等待，见 getArrangedWait；每个项目的实现已经按轮次写好，不动
 * @param task_list 清单，按流程先后
 * @param rank 档位
 * @returns 写好等待的清单
 */
function withArrangedWaits<T extends INewTaskItem>(task_list: T[], rank: EFlowRank): T[] {
  return task_list.map((task) => {
    if (task.key.startsWith('implement_') || task.status === ETaskStatus.DONE) return task
    const wait = getArrangedWait(task_list, task.key, rank)
    return wait.length > 0 ? { ...task, items: task.items.map((round) => ({ ...round, wait })) } : task
  })
}

/**
 * 模型执行：主会话从项目上下文和历史对话里读出一个任务要用的内容，写进它的入参；不是让子任务自己读
 *  - 简单档一个任务对应的方案和替代的方案都没聊过时用，比如只聊了 UI，CR 没有 CR 方案、技术方案、需求方案；只聊测试的流程当场建 CR、只聊 CR 的流程按补的用例当场建执行测试也用
 *  - 读不出的不编，返回 undefined，那一项不写，技能按自己的默认做法处理
 * @param key 任务名
 * @returns 读出的内容；读不出时返回 undefined
 */
export declare function readContextContent(key: string): string | undefined

/**
 * 模型执行：简单档看要不要排执行测试，默认不排，下面有一条就排；聊过测试方案的一定排，不用看
 *  - 动了业务逻辑：判法和定档位的第 1 步一样，见 evaluateRank
 *  - 调用者主动要求测
 * @param schemes 已经聊出来的各场景方案，后来的变更也算在里面
 * @returns 要排为 true
 */
export declare function isTestNeeded(schemes: ISchemeItem[]): boolean

/**
 * 模型执行：一般档看要不要排出稿，默认不排，调用者提到要出稿才排
 *  - 主动说了要出设计稿、交互稿的算
 *  - 聊 UI 时问到设计稿怎么交付、答的是要出的算
 * @param schemes 已经聊出来的各场景方案
 * @param content 这次的内容：变更里说的，或者这一场聊完的方案；没有时不传
 * @returns 要排为 true
 */
export declare function isDesignNeeded(schemes: ISchemeItem[], content?: string[]): boolean

/**
 * 简单档一个任务的内容：按 getSimpleContentScenes 取聊过的方案，按它的先后，一份一项；一份都没有时由主会话从上下文里读，见 readContextContent
 * @param key 任务名
 * @param schemes 已经聊出来的方案
 * @returns 内容，一份一项；读不出时为空数组
 */
function buildSimpleContent(key: string, schemes: ISchemeItem[]): string[] {
  const scenes = getSimpleContentScenes(
    key,
    schemes.map(({ scene }) => scene),
  )
  const content = formatSchemes(scenes.flatMap((scene) => schemes.filter((item) => item.scene === scene)))
  if (content.length > 0) return content
  const read = readContextContent(key)
  return read ? [read] : []
}

/**
 * 内容写进入参的那一项：只有一份写那一份，几份写成一组；还要等的在明文后面跟一个代指，派出前换成那时整理的内容
 * @param content 内容，一份一项
 * @param ref 还要等的给代指；能立即执行的不给
 * @returns 入参里的内容；什么都没有时返回 undefined
 */
function toContentParam(content: string[], ref?: typeof PROMPT_REF): TParamValue | undefined {
  const list: TParamValue[] = ref ? [...content, ref] : content
  if (list.length === 0) return undefined
  return list.length === 1 ? list[0] : list
}

/**
 * 简单档排讨论任务之后的清单：不写文档、没有总结、不补聊别的场景
 *  - 聊过需求、技术、UI 任一场：实现、CR、提交推送，一开始全排上；执行测试默认不排，动了业务逻辑、调用者主动要求测（见 ITaskArrangeInfo.needs_test）或者聊过测试方案的才排
 *  - 只聊测试：执行测试；只聊 CR：CR；测试和 CR：执行测试、CR。后面用到哪个任务当场建哪个，见 addNextRounds
 *  - 内容：各任务用哪几场的方案见 getSimpleContentScenes；能立即执行的写明文，还要等的写方案明文加一个代指，代指之后换成实现结果、给 CR 的汇总
 *  - 一个任务对应的方案和替代的都没有：主会话从上下文里读，读不出的那一项不写，见 readContextContent
 * @param info 排清单要用的信息
 * @returns 讨论任务之后的清单，按流程先后，等待由调用方按清单写
 */
function arrangeSimpleTasks(info: ITaskArrangeInfo): TArrangedTaskItem[] {
  const { branch, schemes, needs_test } = info
  const chatted = schemes.map(({ scene }) => scene)
  const has_implement = [EDiscussScene.REQUIREMENT, EDiscussScene.TECH, EDiscussScene.UI].some((scene) => chatted.includes(scene))
  const res: TArrangedTaskItem[] = []
  // 实现：入参按 implement 的先后：场景类型、内容、工作分支
  if (has_implement) {
    const content = buildSimpleContent('implement', schemes)
    res.push({
      ...buildImplementTask(EImplementScene.REQ, PROMPT_REF, branch),
      build: (_, ref) => [EImplementScene.REQ, toContentParam(content, ref) ?? '', branch],
    })
  }
  // 执行测试：聊过测试的排；有实现的默认不排，动了业务逻辑或者调用者主动要求测才排
  if ((has_implement && needs_test) || chatted.includes(EDiscussScene.TEST)) {
    const content = buildSimpleContent('run_test', schemes)
    res.push({
      ...buildRunTestTask(PROMPT_REF, EFlowRank.SIMPLE),
      build: (_, ref) => [toContentParam(content, ref)].filter((value): value is TParamValue => value !== undefined),
    })
  }
  // CR：有实现或者聊过 CR
  if (has_implement || chatted.includes(EDiscussScene.REVIEW)) {
    const content = buildSimpleContent('code_review', schemes)
    res.push({ ...buildReviewTask(PROMPT_REF), build: (_, ref) => [toContentParam(content, ref)].filter((value): value is TParamValue => value !== undefined) })
  }
  // 提交推送：有实现才一开始就排
  if (has_implement) res.push(buildCommitTask(branch))
  return res
}

/**
 * 按档位排任务清单，给出整张清单，已经在流程里的由调用方跳过
 *  - 简单档：聊过的场景记已完成，后面的任务见 arrangeSimpleTasks
 *  - 复杂档：聊需求 → 写需求文档 → 聊技术 → 写技术方案 → 实现（每个项目一个）→ 聊 UI → 写 UI 方案 → 出稿 → 聊测试 → 写测试方案 → 聊 CR 方案 → 执行测试 → CR → 写总结 → 提交推送；没有页面时去掉聊 UI、写 UI 方案、出稿，聊过的照样排
 *  - 一般档：聊需求 → 聊技术 → 实现（每个项目一个）→ 聊 UI → 出稿 → 聊测试 → 聊 CR 方案 → 写文档 → 执行测试 → CR → 写总结 → 提交推送
 *    - 文档只写一次，见 buildSpecTask
 *    - 出稿默认不排，有页面、调用者提到要出稿（见 ITaskArrangeInfo.needs_design）才排；没排出稿的，实现不排样式和布局那一轮，页面按 UI 方案做
 *    - 没有页面时去掉聊 UI、出稿，聊过的照样排
 *  - 只排到聊技术为止的：聊需求、聊技术，以及已经聊过的 UI、测试、CR 方案记已完成，各在自己的位置上；写文档等技术聊完、档位最终确定之后再排
 *  - 等待：见 getArrangedWait 和 IMPLEMENT_ROUND_WAITS
 *  - 内容：能立即执行的轮次写明确的内容，其余写代指，见 settleContent
 * @param info 排清单要用的信息
 * @returns 整张清单，按流程先后
 */
export function arrangeTasks(info: ITaskArrangeInfo): INewTaskItem[] {
  const { rank, branch, schemes, projects, until_tech, reopen, needs_design } = info
  const chatted = schemes.map(({ scene }) => scene)
  // 只排到聊技术为止：聊需求、聊技术，聊过的别的场景记已完成
  if (until_tech) {
    const listed = SCENE_ORDER.filter((scene) => scene === EDiscussScene.REQUIREMENT || scene === EDiscussScene.TECH || chatted.includes(scene))
    return settleContent(
      listed.map((scene) => buildDiscussTask(scene, info)),
      reopen,
    )
  }
  // 简单档：聊过的按场景先后记已完成，清单里只有聊过的场景
  if (rank === EFlowRank.SIMPLE)
    return settleContent(
      withArrangedWaits(
        [...SCENE_ORDER.filter((scene) => chatted.includes(scene)).map((scene) => buildDiscussTask(scene, info)), ...arrangeSimpleTasks(info)],
        rank,
      ),
      reopen,
    )
  // 一般、复杂档：有页面的项目才排 UI，聊过的 UI 照样排
  const has_page = projects.some(({ has_page }) => has_page)
  const listed = SCENE_ORDER.filter((scene) => scene !== EDiscussScene.UI || has_page || chatted.includes(scene))
  const discussOf = (scene: EDiscussScene) => (listed.includes(scene) ? [buildDiscussTask(scene, info)] : [])
  // 出稿：有页面才有；复杂档都排，一般档调用者提到要出稿才排
  const has_design = has_page && (rank === EFlowRank.COMPLEX || needs_design === true)
  // 写文档：复杂档一场一个，按清单先后排在各自的讨论后面；一般档只有一个，排在讨论后面
  const writes =
    rank === EFlowRank.COMPLEX
      ? buildWriteTasks([EDiscussScene.REQUIREMENT, EDiscussScene.TECH, ...(has_page ? [EDiscussScene.UI] : []), EDiscussScene.TEST], info)
      : []
  const writeOf = (scene: EDiscussScene) => writes.filter(({ key }) => key === WRITE_TASKS[scene]?.key)
  const spec_tasks = rank === EFlowRank.NORMAL ? [buildSpecTask(info)] : []
  // 实现：每个项目一个，聊完技术就在后台派，不等文档；有页面的再排交互，排了出稿的再排样式和布局，样式和布局的内容是出稿的结果
  const implement_tasks: TArrangedTaskItem[] = projects.map(({ name, has_page: page }) => {
    const key = `implement_${name}`
    const waits = IMPLEMENT_ROUND_WAITS[page ? 'page' : 'logic'].filter((wait) => has_design || !wait.includes('$design_discuss'))
    return {
      key,
      agent: EAgentPositionType.ENGINEER,
      background: true,
      skill: ESkillName.IMPLEMENT,
      items: waits.map((wait) => ({ wait: [...wait] })),
      build: (index, ref) => ['requirement', ref ?? buildSchemeContent(schemes, getContentScenes(key, waits[index])), branch],
    }
  })
  // 出稿：后台，一轮；入参按 design-ui 的先后：内容（需求方案和 UI 方案）、要求
  const design_tasks: TArrangedTaskItem[] = has_design
    ? [
        {
          key: 'design_discuss',
          agent: EAgentPositionType.UI,
          background: true,
          skill: ESkillName.DESIGN_UI,
          items: [{}],
          build: (_, ref) => [ref ?? buildSchemeContent(schemes, getContentScenes('design_discuss')), buildDesignRequirements(branch)],
        },
      ]
    : []
  return settleContent(
    withArrangedWaits(
      [
        ...discussOf(EDiscussScene.REQUIREMENT),
        ...writeOf(EDiscussScene.REQUIREMENT),
        ...discussOf(EDiscussScene.TECH),
        ...writeOf(EDiscussScene.TECH),
        ...implement_tasks,
        ...discussOf(EDiscussScene.UI),
        ...writeOf(EDiscussScene.UI),
        ...design_tasks,
        ...discussOf(EDiscussScene.TEST),
        ...writeOf(EDiscussScene.TEST),
        ...discussOf(EDiscussScene.REVIEW),
        ...spec_tasks,
        buildRunTestTask(PROMPT_REF, rank),
        buildReviewTask(PROMPT_REF),
        buildSummaryTask(info),
        buildCommitTask(branch),
      ],
      rank,
    ),
    reopen,
  )
}

/**
 * 生成新增任务的写入：整张清单里流程里还没有的，插在清单里排在它后面、已经在流程里的第一个任务前面，后面没有的加在最后
 * @param flow 流程信息
 * @param task_list 整张清单
 * @returns 写入
 */
export function addMissingTasks(flow: TRunFlowInfo, task_list: INewTaskItem[]): ITaskAddItem[] {
  // 流程里已经有的任务名
  const keys = new Set(flow.tasks.map(({ key }) => key))
  return task_list.flatMap((data, index) => {
    if (keys.has(data.key)) return []
    // 往后找第一个已经在流程里的，插在它前面
    const before = task_list.slice(index + 1).find(({ key }) => keys.has(key))?.key
    return [{ layer: EFlowLayer.TASK, action: EFlowWriteAction.ADD, data, before } as const]
  })
}
