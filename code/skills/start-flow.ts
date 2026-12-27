/** 流程入口技能：读写流程信息和流程文件、接上中断的轮次、定位并派发当下能派的轮次、处理各轮的返回，按流程往下执行 */

import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parse, stringify } from 'yaml'
import { getCurrentBranch, getRepoRoot, isGitRepo, readFileContent, resolveFileContent, writeFileContent } from './common'
import {
  buildFinishWrites,
  buildRecordWrites,
  buildRoundPrompt,
  getPluginRoot,
  hasRef,
  invokeSkill,
  IRoundPromptOptions,
  isClosedRound,
  PROMPT_REF,
  showToUser,
} from './result-handlers/common'
import { arrangeCheckWaits, getHoldReason, replaceContent } from './result-handlers/affect-tasks'
import { discussChange, handleReturnAdjustments, processChange, SHOW_ONLY_ADJUST_SKILLS, splitUserChange } from './result-handlers/change-flow'
import { handleCodeReviewResult } from './result-handlers/code-review'
import { handleDeepDiscussResult } from './result-handlers/deep-discuss'
import { handleDesignUiResult, replyDesignHandBack } from './result-handlers/design-ui'
import { handleFlowCommitResult } from './result-handlers/flow-commit'
import { replyHandBack } from './result-handlers/hand-back'
import { handleImplementResult } from './result-handlers/implement'
import { addAfterCancel, addUncheckedChange, hasProjectFileChanged } from './result-handlers/next-step'
import { handleRunTestResult } from './result-handlers/run-test'
import { handleWriteDocResult, releaseHeldDocs } from './result-handlers/write-doc'
import {
  EAgentPositionType,
  EFlowRank,
  EFlowStatus,
  ERoundStatus,
  ESkillName,
  ETaskStatus,
  IFlowInfo,
  IFlowRecordItem,
  IRoundItem,
  ITaskItem,
  TParamValue,
  TRunFlowInfo,
} from '../types/common'
import {
  EEntryIntent,
  EFlowEntry,
  EFlowLayer,
  EFlowRecordKind,
  EFlowWriteAction,
  EUserMessageKind,
  ICommitConfirmReplyResult,
  IChangeNoticeItem,
  IChattedChangeInfo,
  IEntryIntentResult,
  IFlowDispatchResult,
  IFlowHandleResult,
  IFlowLocateResult,
  IFlowResumeResult,
  IFlowProgressInfo,
  IFlowRunResult,
  IHandBackItem,
  INewRoundItem,
  INoFlowReplyResult,
  IRecordAddItem,
  IRecordUpdateItem,
  IRoundAddItem,
  IRoundResultItem,
  IRoundUpdateItem,
  IRunnableRoundItem,
  ITaskAddItem,
  ITaskUpdateItem,
  IUserMessageItem,
  IUserMessageResult,
  TFlowRecordSummary,
  TFlowSummaryInfo,
  TFlowWriteItem,
  THandBackReplyHandler,
  TRoundResultHandler,
} from '../types/start-flow'
import { IDiscussResult } from '../types/deep-discuss'
import { EFlowCommitStatus, IFlowCommitResult } from '../types/operate-git'
import { ISkillResult } from '../types/skill'

/** 结构检查里一个值的规则：值要满足的判断，以及不满足时说它不是什么 */
type TFieldRule = [is_valid: (value: unknown) => boolean, desc: string]

/** 字符串 */
const STRING_RULE: TFieldRule = [(value) => typeof value === 'string', '字符串']

/** 数组，不看里面的每一项 */
const LIST_RULE: TFieldRule = [(value) => Array.isArray(value), '数组']

/**
 * 生成枚举值的规则：值得是枚举里的某一个
 * @param enum_value 枚举
 * @param desc 不满足时说它不是什么
 * @returns 结构检查用的规则
 */
function enumRule(enum_value: object, desc: string): TFieldRule {
  // 枚举都是字符串枚举，取出全部值逐个比
  return [(value) => Object.values(enum_value).includes(value), desc]
}

/**
 * 取流程文件路径：<仓库根>/.coding-flow/<分支名>/state.yaml，分支名带 / 时目录原样嵌套
 * @param branch 工作分支名
 * @returns 流程文件路径
 */
function getFlowFilePath(branch: string): string {
  // 分支名原样拼进路径，里面的 / 就是一层目录
  return join(getRepoRoot(), '.coding-flow', branch, 'state.yaml')
}

/**
 * 判断值是不是对象，null 和数组不算
 * @param value 要判断的值
 * @returns 是对象返回 true
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  // typeof 对 null 和数组也给 object，要单独排除
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * 检查对象里的一个字段：在不在、值满不满足规则
 * @param record 字段所在的对象
 * @param field 字段名
 * @param path 字段所在对象的路径，顶层为空串
 * @param rule 值要满足的规则
 * @param optional 为 true 时是可选字段，没有这个字段不算错
 * @returns 字段的值；可选字段不在时返回 undefined
 * @throws 必填字段不在、值不满足规则时抛出，原因带字段路径
 */
function assertField(record: Record<string, unknown>, field: string, path: string, [is_valid, desc]: TFieldRule, optional?: true): unknown {
  // 拼出字段路径，用在抛出的原因里
  const field_path = path ? `${path}.${field}` : field
  const value = record[field]
  // 字段不在：可选的跳过，必填的抛出
  if (value === undefined && optional) return undefined
  if (value === undefined) throw new Error(`缺少 ${field_path}`)
  // 字段在：值要满足规则
  if (!is_valid(value)) throw new Error(`${field_path} 不是${desc}`)
  return value
}

/**
 * 检查对象里一个数组字段：先按数组检查字段，再逐项检查
 * @param record 字段所在的对象
 * @param field 字段名
 * @param path 字段所在对象的路径，顶层为空串
 * @param item_rule 每一项要满足的规则
 * @param optional 为 true 时是可选字段，没有这个字段不算错
 * @throws 必填字段不在、不是数组、有一项不满足规则时抛出，原因带字段路径，项的路径带下标
 */
function assertListField(record: Record<string, unknown>, field: string, path: string, [is_valid, desc]: TFieldRule, optional?: true): void {
  // 先按数组检查字段本身；可选字段不在时没有要逐项看的
  const list = assertField(record, field, path, LIST_RULE, optional) as unknown[] | undefined
  // 逐项检查，原因里带上下标
  const field_path = path ? `${path}.${field}` : field
  for (const [index, item] of (list ?? []).entries()) {
    if (!is_valid(item)) throw new Error(`${field_path}[${index}] 不是${desc}`)
  }
}

/**
 * 检查读出来的值是不是流程文件的结构，按 IFlowInfo、ITaskItem、IRoundItem 三层查，再查顶层的过程记录 IFlowRecordItem：
 *  - 只查字段在不在、类型对不对、枚举值对不对；可选字段不在不算错
 *  - 不查各字段之间是否一致，比如任务名重复、轮次序号不连续；多出来的字段不拒绝
 *  - wait 每一项得是 $ 开头的字符串；params 只查是不是数组，不查里面的每一项
 * @param value 解析出来的值
 * @throws 不是流程文件的结构时抛出，原因带字段路径，例如 tasks[2].items[0].status 不是有效的轮次状态
 */
function assertFlowInfo(value: unknown): asserts value is IFlowInfo {
  // 顶层得是对象：空文件解析出来是 null，整份只有一段文字解析出来是字符串，都不是
  if (!isRecord(value)) throw new Error('流程文件内容不是对象')
  // 顶层字段
  assertField(value, 'name', '', STRING_RULE)
  assertField(value, 'branch', '', STRING_RULE)
  assertField(value, 'status', '', enumRule(EFlowStatus, '有效的流程状态'))
  assertListField(value, 'projects', '', STRING_RULE)
  assertField(value, 'rank', '', enumRule(EFlowRank, '有效的档位'))
  const tasks = assertField(value, 'tasks', '', LIST_RULE) as unknown[]
  // 逐个任务查
  for (const [task_index, task] of tasks.entries()) {
    const task_path = `tasks[${task_index}]`
    if (!isRecord(task)) throw new Error(`${task_path} 不是对象`)
    assertField(task, 'key', task_path, STRING_RULE)
    assertField(task, 'skill', task_path, enumRule(ESkillName, '有效的技能名'), true)
    assertField(task, 'status', task_path, enumRule(ETaskStatus, '有效的任务状态'))
    assertField(task, 'agent', task_path, enumRule(EAgentPositionType, '有效的角色'), true)
    assertField(task, 'background', task_path, [(item) => item === true, '布尔值 true'], true)
    assertField(task, 'task_id', task_path, [(item) => typeof item === 'string' || typeof item === 'number', '字符串或数字'], true)
    assertField(task, 'fail_count', task_path, [(item) => Number.isInteger(item) && (item as number) > 0, '正整数'], true)
    assertField(task, 'hold_reason', task_path, STRING_RULE, true)
    const items = assertField(task, 'items', task_path, LIST_RULE) as unknown[]
    // 逐个轮次查
    for (const [round_index, round] of items.entries()) {
      const round_path = `${task_path}.items[${round_index}]`
      if (!isRecord(round)) throw new Error(`${round_path} 不是对象`)
      assertField(round, 'id', round_path, [(item) => typeof item === 'number', '数字'])
      assertField(round, 'status', round_path, enumRule(ERoundStatus, '有效的轮次状态'))
      assertField(round, 'skip_reason', round_path, STRING_RULE, true)
      assertField(round, 'skill', round_path, enumRule(ESkillName, '有效的技能名'), true)
      assertListField(round, 'wait', round_path, [(item) => typeof item === 'string' && item.startsWith('$'), '以 $ 开头的字符串'], true)
      assertField(round, 'params', round_path, LIST_RULE, true)
    }
  }
  // 逐项过程记录查
  const records = assertField(value, 'records', '', LIST_RULE, true) as unknown[] | undefined
  for (const [index, record] of (records ?? []).entries()) {
    const record_path = `records[${index}]`
    if (!isRecord(record)) throw new Error(`${record_path} 不是对象`)
    for (const kind of Object.values(EFlowRecordKind)) assertListField(record, kind, record_path, STRING_RULE, true)
    assertField(record, 'flow_finished', record_path, [(item) => item === true, '布尔值 true'], true)
  }
}

/**
 * 读流程文件：<仓库根>/.coding-flow/<分支名>/state.yaml，分支名带 / 时目录原样嵌套
 *  - 文件里的 branch 和要读的分支对不上，也算结构不对：写回时按文件里的 branch 定路径，会写到别的分支的目录
 * @param branch 工作分支名
 * @returns 流程文件内容；文件不存在时返回空对象，读不了或结构不对时返回原因
 */
function readFlowInfo(branch: string): { flow?: IFlowInfo; error?: string } {
  try {
    // 空文件、一段文字、缺字段都能解析，要靠结构检查拦下
    const flow: unknown = parse(readFileContent(getFlowFilePath(branch)))
    assertFlowInfo(flow)
    // 文件里的分支要和读的分支一致，写回时才是同一份
    if (flow.branch !== branch) throw new Error(`文件里的 branch 是 ${flow.branch}，对不上`)
    return { flow }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {}
    return { error: `分支 ${branch} 的流程文件读不了或者结构不对：${(err as Error).message}` }
  }
}

/**
 * 把流程文件内容整份写回 <仓库根>/.coding-flow/<分支名>/state.yaml，分支名取内容里的 branch
 *  - 目录不存在时先建出来
 *  - 三层各按固定先后写，每次写出来的字段顺序都一样；值为 undefined 的字段不写
 *    - 顶层：name、branch、status、projects、rank、tasks、records
 *    - 任务：key、skill、status、agent、background、task_id、fail_count、hold_reason、items
 *    - 轮次：id、status、skip_reason、skill、wait、params，params 里面原样写
 *    - 过程记录的一项：六样按 EFlowRecordKind 的先后，flow_finished 在最后
 * @param flow 流程文件内容
 * @throws 会抛出无写入权限、磁盘已满等异常
 */
function saveFlowInfo(flow: IFlowInfo): void {
  const { name, branch, status, projects, rank, tasks, records } = flow
  // 三层各按固定先后重新拼对象，字段顺序就是写出来的顺序
  const ordered_flow = {
    name,
    branch,
    status,
    projects,
    rank,
    tasks: tasks.map(({ key, skill, status: task_status, agent, background, task_id, fail_count, hold_reason, items }) => ({
      key,
      skill,
      status: task_status,
      agent,
      background,
      task_id,
      fail_count,
      hold_reason,
      items: items.map(({ id, status: round_status, skip_reason, skill: round_skill, wait, params }) => ({
        id,
        status: round_status,
        skip_reason,
        skill: round_skill,
        wait,
        params,
      })),
    })),
    records: records?.map((record) => ({
      ...Object.fromEntries(Object.values(EFlowRecordKind).map((kind) => [kind, record[kind]])),
      flow_finished: record.flow_finished,
    })),
  }
  // 目录不存在时先建出来，分支名带 / 时逐层建
  const file_path = getFlowFilePath(branch)
  mkdirSync(dirname(file_path), { recursive: true })
  // 转成 YAML 整份覆盖写回，值为 undefined 的字段转换时跳过
  writeFileContent(file_path, stringify(ordered_flow))
}

/**
 * 看 wait 里的一项等到了没有：`$<任务名>` 等那个任务完成；文档停派的写文档、写总结不算它，见 getHoldReason
 * @param flow 流程信息
 * @param wait wait 里的一项
 * @returns 还没等到的原因；等到了返回 undefined
 */
function checkWait(flow: TRunFlowInfo, wait: string): string | undefined {
  // 去掉开头的 $，找到那个任务
  const name = wait.slice(1)
  const task = flow.tasks.find(({ key }) => key === name)
  if (!task) return `等的任务 ${name} 在清单里找不到`
  return task.status === ETaskStatus.DONE || getHoldReason(flow.tasks, task) ? undefined : `等的任务 ${name} 还没完成`
}

/**
 * 定位当下能派的轮次，只读不写。一轮能派要同时满足：
 *  - 流程是有效的
 *  - 这一轮是待派发的，并且这个任务当下没有在跑的轮次：一个任务同一时间只有一轮在跑；已取消的轮次不派
 *  - wait 里等的任务都已完成
 *  - 写的文档没有停派，见 getHoldReason；停派的主任务（写总结）不挡后面的主任务
 *  - 同一个任务有几轮都等到了，只派一轮：没写等待的先派，都写了或者都没写的先派序号小的；追加的变更只等同组里没做完的任务，同组都做完了就不写等待，等到了不用排在还没派出的轮次后面
 *  - 主任务还要等清单里排在它前面的主任务都完成：主任务由主会话自己做，按清单里的先后来
 *  - 主任务还要等别的主任务没有已派发还没返回的轮次：主会话一次只做一轮，给前面已完成的主任务追加了轮次，也要等手上这一轮返回
 *
 * 主任务按清单排队的前提：清单按流程的先后排，不按聊的先后；先聊过的任务也放在它在流程里本来的位置，状态是已完成。主任务之间的先后只看清单，不写 wait
 * @param flow 流程信息
 * @returns 能派的、已派发还没返回的、还不能派的轮次，以及清单是不是都已完成，见 IFlowLocateResult
 */
export function locateRunnableRounds(flow: TRunFlowInfo): IFlowLocateResult {
  // 结果里的三份列表先都为空
  const res: IFlowLocateResult = { runnable_list: [], doing_list: [], blocked_list: [] }
  // 流程已经完成或终止，没有要派的
  if (flow.status !== EFlowStatus.ACTIVE) return res
  // 主任务里能派的那一轮，最多一轮，循环完再放到结果的最后
  let main_round: IRunnableRoundItem | undefined
  // 清单里第一个还没完成的主任务；有它在，排在它后面的主任务都不能派
  let main_blocker: string | undefined
  // 主会话正在做的主任务：它有已派发还没返回的轮次；有它在，别的主任务都不能派
  const main_doing = flow.tasks.find(({ background, items }) => !background && items.some(({ status }) => status === ERoundStatus.DOING))?.key
  // 按清单里的先后逐个任务看
  for (const task of flow.tasks) {
    const { key, agent, background, task_id } = task
    const hold_reason = getHoldReason(flow.tasks, task)
    // 这个任务里还没了结的轮次（已返回、已取消的不算），以及当下在跑的那一轮：有它在，别的轮次都不能派
    const pending_rounds = task.items.filter((round) => !isClosedRound(round))
    const running = pending_rounds.find(({ status }) => status === ERoundStatus.DOING)
    // 等的都等到了的轮次里先派哪一轮：没写等待的先派，没有时按序号先后
    const ready_rounds = pending_rounds.filter(({ status, wait = [] }) => status === ERoundStatus.TODO && wait.every((item) => !checkWait(flow, item)))
    const first_ready = ready_rounds.find(({ wait }) => !wait?.length) ?? ready_rounds[0]
    for (const round of pending_rounds) {
      const { id, status, wait = [], params } = round
      // 已派发还没返回：记进在跑的列表
      if (status === ERoundStatus.DOING) {
        res.doing_list.push({ key, id, background, task_id })
        continue
      }
      // 待派发：逐条看还差什么，差的都记成原因
      const reasons: string[] = []
      // 写的文档停派了
      if (hold_reason) reasons.push(`文档停派：${hold_reason}`)
      // 同一个任务有在跑的轮次
      if (running) reasons.push(`同一个任务的第 ${running.id} 轮还没返回`)
      // wait 里还没等到的，一项一条原因
      for (const item of wait) {
        const reason = checkWait(flow, item)
        if (reason) reasons.push(reason)
      }
      // 等的都等到了，同一个任务里有别的轮次先派
      if (ready_rounds.includes(round) && first_ready !== round) reasons.push(`同一个任务的第 ${first_ready.id} 轮先派`)
      // 主任务：清单里排在前面的主任务还没完成
      if (!background && main_blocker) reasons.push(`排在前面的主任务 ${main_blocker} 还没完成`)
      // 主任务：主会话正在做别的主任务
      if (!background && main_doing && main_doing !== key) reasons.push(`主会话正在做主任务 ${main_doing}`)
      // 有原因就是还不能派
      if (reasons.length > 0) {
        res.blocked_list.push({ key, id, reasons })
        continue
      }
      // 能派：带上派出要用的信息，技能在轮次上写了用轮次的，没写用任务上的；入参里还有代指的标出来
      const runnable: IRunnableRoundItem = { key, id, skill: round.skill ?? task.skill, params, agent, background, task_id }
      if (hasRef(params)) runnable.has_ref = true
      // 后台子任务按清单先后直接进结果；主任务先记下，循环完放最后
      if (background) res.runnable_list.push(runnable)
      else main_round = runnable
    }
    // 这个主任务还没完成，并且前面的主任务都完成了：它就是挡住后面主任务的那一个；停派的不挡
    if (!background && !main_blocker && !hold_reason && task.status !== ETaskStatus.DONE) main_blocker = key
  }
  // 主任务能派的那一轮排在最后：后台子任务派出后不用等，主任务一做就占住主会话
  if (main_round) res.runnable_list.push(main_round)
  // 清单里有任务，并且都已完成，停派的不算
  if (flow.tasks.length > 0 && flow.tasks.every((task) => task.status === ETaskStatus.DONE || getHoldReason(flow.tasks, task))) res.all_done = true
  return res
}

/**
 * 让任务状态跟上它的轮次，任务里的轮次有变化后都调用：
 *  - 每一轮都是待派发的：todo
 *  - 有派出过或者取消过的轮次，并且还有没了结的：doing
 *  - 每一轮都已返回或者已取消：完成没有由结果处理来定，已经记了 done 的保持，其余是 doing
 * @param task 任务
 */
function syncTaskStatus(task: ITaskItem): void {
  const { items } = task
  // 每一轮都是待派发的
  if (items.every(({ status }) => status === ERoundStatus.TODO)) task.status = ETaskStatus.TODO
  // 还有没了结的轮次，或者都了结了但还没记完成：都是 doing；都了结了并且已经记了 done 的不动
  else if (items.some((round) => !isClosedRound(round)) || task.status !== ETaskStatus.DONE) task.status = ETaskStatus.DOING
}

/**
 * 生成要追加到任务里的一轮：序号接着任务里最后一轮加 1，第一轮是 1
 * @param task 要追加到哪个任务
 * @param data 新增的一轮
 * @param status 这一轮的状态，没传是待派发；新增任务时带的轮次、变更聊完给讨论任务追加的轮次会传已返回
 * @returns 带序号和状态的轮次
 */
function buildRound(task: ITaskItem, data: INewRoundItem, status: ERoundStatus = ERoundStatus.TODO): IRoundItem {
  // 只取技能、等谁、入参，别的字段不认
  const { skill, wait, params } = data
  // 序号接着最后一轮加 1；wait 给了空数组按没有要等的处理，不写这个字段
  return { id: (task.items.at(-1)?.id ?? 0) + 1, status, skill, wait: wait?.length ? wait : undefined, params }
}

/**
 * 新增任务：任务名在清单里不能重复，至少带一轮；直接写成已完成的，要求每一轮都已返回；写了 before 插在那个任务前面，没写加在清单最后
 * @param flow 流程信息
 * @param item 这条写入
 * @returns 不合规的原因；写成了返回 undefined
 */
function addTask(flow: TRunFlowInfo, { data, before }: ITaskAddItem): string | undefined {
  const { key, skill, status = ETaskStatus.TODO, agent, background, items } = data
  // 任务名不能和清单里已有的重复
  if (flow.tasks.some((task) => task.key === key)) return `清单里已经有任务 ${key}，不能重复新增`
  // 至少带一轮：没有轮次的任务派不出去，也完成不了
  if (items.length === 0) return `任务 ${key} 至少要有一轮`
  // 直接写成已完成的，每一轮都得是已返回
  if (data.status && items.some((round) => round.status !== ERoundStatus.DONE)) return `任务 ${key} 还有没返回的轮次，不能直接写成已完成`
  // 定位置：写了 before 就插在那个任务前面，那个任务得在清单里；没写加在最后
  const index = before ? flow.tasks.findIndex((task) => task.key === before) : flow.tasks.length
  if (index < 0) return `清单里没有任务 ${before}，没法插在它前面`
  // 生成任务，轮次逐个生成，序号从 1 起；建流程文件之前就聊完的轮次带着已返回的状态
  const task: ITaskItem = { key, skill, status, agent, background, items: [] }
  for (const round of items) task.items.push(buildRound(task, round, round.status))
  // 任务状态按轮次定，再放进清单
  syncTaskStatus(task)
  flow.tasks.splice(index, 0, task)
  return undefined
}

/**
 * 更新任务：记实例 ID；记完成，要求每一轮都已返回或者已取消；记连着没通过的次数，要求是不小于 0 的整数，0 时去掉这个字段；记文档停派的原因，空串时去掉这个字段
 * @param flow 流程信息
 * @param item 这条写入
 * @returns 不合规的原因；写成了返回 undefined
 */
function updateTask(flow: TRunFlowInfo, { key, data }: ITaskUpdateItem): string | undefined {
  // 找到任务
  const task = flow.tasks.find((task) => task.key === key)
  if (!task) return `清单里没有任务 ${key}`
  // 记完成：每一轮都得是已返回或者已取消
  if (data.status && task.items.some((round) => !isClosedRound(round))) return `任务 ${key} 还有没返回的轮次，不能记成已完成`
  // 连着没通过的次数：不小于 0 的整数
  const { fail_count } = data
  if (fail_count !== undefined && !(Number.isInteger(fail_count) && fail_count >= 0)) return `任务 ${key} 连着没通过的次数要是不小于 0 的整数`
  // 给了哪个字段改哪个；次数为 0 时去掉
  if (data.task_id !== undefined) task.task_id = data.task_id
  if (data.status) task.status = data.status
  if (fail_count !== undefined && fail_count > 0) task.fail_count = fail_count
  else if (fail_count === 0) delete task.fail_count
  if (data.hold_reason) task.hold_reason = data.hold_reason
  else if (data.hold_reason === '') delete task.hold_reason
  return undefined
}

/**
 * 新增轮次：追加在任务最后，是待派发，任务原来已完成的回到 doing；变更聊完给讨论任务追加的那一轮带着已返回，已完成的任务保持已完成
 * @param flow 流程信息
 * @param item 这条写入
 * @returns 不合规的原因；写成了返回 undefined
 */
function addRound(flow: TRunFlowInfo, { key, data }: IRoundAddItem): string | undefined {
  // 找到任务
  const task = flow.tasks.find((task) => task.key === key)
  if (!task) return `清单里没有任务 ${key}`
  // 追加在最后，没带状态的是待派发；任务状态跟着对齐
  task.items.push(buildRound(task, data, data.status))
  syncTaskStatus(task)
  return undefined
}

/** 已返回的轮次能改回待派发的技能：没提交上的提交推送，没写成的写文档 */
const REOPEN_SKILLS: (ESkillName | undefined)[] = [ESkillName.FLOW_COMMIT, ESkillName.WRITE_FILE, ESkillName.UPDATE_FILE]

/**
 * 更新轮次：
 *  - 参数和等谁只有待派发的轮次能改；已派发、已返回的轮次内容不动，变动追加新的轮次
 *  - 例外：正在跑的轮次有变更，带 changing 只改入参，状态不变，入参是明文；之后给那个实例发消息，见 sendChangeNotices
 *  - 状态一次只往前走一步：待派发 → 已派发 → 已返回；记已派发，要求这一轮是 locateRunnableRounds 算出来当下能派的
 *  - 例外：没提交上的提交推送、没写成的写文档回退，已返回改回待派发，入参原样保留，任务跟着改回未完成
 *  - 没派出就不做了：待派发直接记已取消，必须同时给不做的原因；不做的原因只有这样写；只有待派发的轮次能取消
 *  - 同一条里又改内容又改状态的，先改内容
 * @param flow 流程信息
 * @param item 这条写入
 * @returns 不合规的原因；写成了返回 undefined
 */
function updateRound(flow: TRunFlowInfo, { key, id, data }: IRoundUpdateItem): string | undefined {
  // 找到任务和这一轮
  const task = flow.tasks.find((task) => task.key === key)
  const round = task?.items.find((round) => round.id === id)
  if (!task || !round) return `清单里没有 ${key} 的第 ${id} 轮`
  const { status, params, wait, skip_reason, changing } = data
  // 不做的原因：只有待派发的轮次、和记已取消一起写；记已取消要同时给原因
  if (skip_reason !== undefined && (status !== ERoundStatus.CANCELED || round.status !== ERoundStatus.TODO))
    return `${key} 的第 ${id} 轮只有还没派出、同时记成已取消的才能写不做的原因`
  if (status === ERoundStatus.CANCELED && !skip_reason) return `${key} 的第 ${id} 轮记已取消要同时给不做的原因`
  // 正在跑的轮次有变更：只改入参，状态不变
  if (changing) {
    if (round.status !== ERoundStatus.DOING || params === undefined || status || wait !== undefined || skip_reason !== undefined)
      return `${key} 的第 ${id} 轮只有正在跑的、只改入参时才能按变更更新`
    round.params = params
    return undefined
  }
  // 改参数、改等谁：只有待派发的轮次能改；wait 给了空数组按没有要等的处理
  if (params !== undefined || wait !== undefined) {
    if (round.status !== ERoundStatus.TODO) return `${key} 的第 ${id} 轮已经派出，参数和等谁不能再改，变动请追加新的轮次`
    if (params !== undefined) round.params = params
    if (wait !== undefined) round.wait = wait.length ? wait : undefined
  }
  // 不改状态的到这里结束
  if (!status) return undefined
  // 改状态，一次只往前走一步：
  //  - 记已派发：这一轮得是待派发的，并且是定位算出来当下能派的；不能派的带上定位给的原因，流程不是有效状态时定位不给原因
  //  - 记已返回：这一轮得是已派发的
  //  - 记已取消：带着不做的原因从待派发记，原因和待派发前面已经查过
  //  - 改回待派发：只有已返回的提交推送、写文档，见 REOPEN_SKILLS
  if (status === ERoundStatus.DOING) {
    if (round.status !== ERoundStatus.TODO) return `${key} 的第 ${id} 轮已经派出过，不能再记一次已派发`
    const { runnable_list, blocked_list } = locateRunnableRounds(flow)
    if (!runnable_list.some((item) => item.key === key && item.id === id)) {
      const reasons = blocked_list.find((item) => item.key === key && item.id === id)?.reasons ?? ['流程已经完成或终止']
      return `${key} 的第 ${id} 轮现在还不能派：${reasons.join('；')}`
    }
  } else if (status === ERoundStatus.DONE && round.status !== ERoundStatus.DOING)
    return `${key} 的第 ${id} 轮不是已派发的状态，不能记成已返回；没派出就不做了的记已取消`
  else if (status === ERoundStatus.TODO && (round.status !== ERoundStatus.DONE || !REOPEN_SKILLS.includes(round.skill ?? task.skill)))
    return `${key} 的第 ${id} 轮只有已返回的提交推送、写文档才能改回待派发`
  // 记下新状态和不做的原因，任务状态跟着对齐
  round.status = status
  if (skip_reason) round.skip_reason = skip_reason
  syncTaskStatus(task)
  return undefined
}

/**
 * 记过程记录：记进这次进入流程的那一项，还没有的在 records 最后加一项；那一项里已经有的同一条不重复记
 * @param flow 流程信息
 * @param item 这条写入
 */
function addRecord(flow: TRunFlowInfo, { kind, items }: IRecordAddItem): void {
  const records = (flow.records ??= [])
  const run_record = (flow.run_record ??= {})
  // 这次还没记过：在最后加一项
  run_record.current ??= records.push({}) - 1
  const record = records[run_record.current]
  record[kind] = [...new Set([...(record[kind] ?? []), ...items])]
}

/**
 * 更新过程记录的完成标记：打上时给所有没有标记的项打，记下是哪几项；撤掉时只撤这次打上的，以前完成时打上的不动
 * @param flow 流程信息
 * @param item 这条写入
 */
function markRecords(flow: TRunFlowInfo, { data }: IRecordUpdateItem): void {
  const records = flow.records ?? []
  const run_record = (flow.run_record ??= {})
  if (data.flow_finished) {
    run_record.marked = records.flatMap(({ flow_finished }, index) => (flow_finished ? [] : [index]))
    for (const index of run_record.marked) records[index].flow_finished = true
    return
  }
  for (const index of run_record.marked ?? []) delete records[index].flow_finished
  delete run_record.marked
}

/**
 * 判断流程信息有没有流程文件：有分支的就有，需求名、档位在新建流程文件时和分支一起写下；没有分支的是临时流程信息
 * @param flow 流程信息
 * @returns 有流程文件返回 true
 */
function hasFlowFile(flow: TRunFlowInfo): flow is IFlowInfo {
  // 分支只在新建流程文件时写下
  return flow.branch !== undefined
}

/**
 * 在流程信息上按顺序逐条执行一批写入，只改对象，不写文件；有不合规的照样往下看，把原因一次给全
 *  - 顶层：新建时流程文件不能已经存在，需求名、分支在这时写下、之后不改；临时流程信息里带可替换标识的任务在这时去掉，正式清单由同一批的新增任务写进来；更新只改给了的字段，能改的是流程状态、涉及的项目、档位
 *  - 任务：见 addTask、updateTask；执行中的状态不用写，跟着轮次自动改，见 syncTaskStatus
 *  - 轮次：见 addRound、updateRound
 *  - 过程记录：见 addRecord、markRecords
 *  - 整批执行完再对改完的内容做整体检查：流程是完成状态的，清单里的任务都已完成，文档停派的不算；已派发、已返回的轮次参数里不留代指，已取消的不算。整体检查只看整批的结果，不看是哪一条写的，原因里不带第几条
 *  - 没有删除任务、删除轮次、把已派发的轮次改回待派发这几种写入；已返回改回待派发只有提交推送、写文档的回退，见 updateRound
 * @param draft 流程信息，原地改；有不合规的时改到一半，调用方不要再用
 * @param write_list 这一批写入
 * @returns 每一条不合规的原因；都合规时为空数组
 */
export function applyFlowWrites(draft: TRunFlowInfo, write_list: TFlowWriteItem[]): string[] {
  // 每一条不合规的原因
  const errors: string[] = []
  // 按顺序逐条执行，后面的写入看得到前面写入的结果：
  //  - 新建流程文件：已经有分支、或者那个分支上已经有流程文件的不能再建；状态从有效开始，涉及的项目没给按空数组；去掉带可替换标识的任务，换成同一批新增的正式清单
  //  - 更新顶层：直接改给了的字段
  //  - 任务、轮次的新增和更新：各走各的函数，返回不合规的原因
  //  - 过程记录：没有不合规的情况
  for (const [index, item] of write_list.entries()) {
    let error: string | undefined
    if (item.layer === EFlowLayer.FLOW && item.action === EFlowWriteAction.ADD) {
      const { name, branch, rank, projects = [] } = item.data
      if (hasFlowFile(draft) || existsSync(getFlowFilePath(branch))) error = '流程文件已经存在，不能重复新建'
      else Object.assign(draft, { name, branch, status: EFlowStatus.ACTIVE, projects, rank, tasks: draft.tasks.filter(({ replaceable }) => !replaceable) })
    } else if (item.layer === EFlowLayer.FLOW) Object.assign(draft, item.data)
    else if (item.layer === EFlowLayer.TASK) error = item.action === EFlowWriteAction.ADD ? addTask(draft, item) : updateTask(draft, item)
    else if (item.layer === EFlowLayer.ROUND) error = item.action === EFlowWriteAction.ADD ? addRound(draft, item) : updateRound(draft, item)
    else if (item.action === EFlowWriteAction.ADD) addRecord(draft, item)
    else markRecords(draft, item)
    // 不合规的记下是第几条，接着看后面的，把原因一次给全
    if (error) errors.push(`第 ${index + 1} 条：${error}`)
  }
  // 有不合规的不再做整体检查
  if (errors.length > 0) return errors
  // 流程是完成状态的，清单里的任务得都已完成，文档停派的不算：这一批把流程记成完成的、流程原来就是完成这一批又追加了轮次的，都在这里拦下
  const undone_tasks = draft.tasks.filter((task) => task.status !== ETaskStatus.DONE && !getHoldReason(draft.tasks, task)).map(({ key }) => key)
  if (draft.status === EFlowStatus.FINISHED && undone_tasks.length > 0) errors.push(`流程是完成状态，清单里还有没完成的任务：${undone_tasks.join('、')}`)
  // 已派发、已返回的轮次，入参里不能还有代指；已取消的没派出过，不算
  for (const { key, items } of draft.tasks) {
    for (const round of items) {
      const { id, status, params } = round
      if (status !== ERoundStatus.TODO && status !== ERoundStatus.CANCELED && hasRef(params))
        errors.push(`${key} 的第 ${id} 轮参数里还有 ${PROMPT_REF}，派出前要换成明文`)
    }
  }
  return errors
}

/**
 * 写入和更新流程信息，流程信息只经这个函数改。一次给一批写入，全部合规才改到流程信息上；有一条不合规整批都不改，流程信息保持原样，返回每一条不合规的原因
 *  - 逐条执行和整体检查见 applyFlowWrites
 *  - 有分支的改完整份写回流程文件；没有分支的是临时流程信息，只改对象，不写文件
 * @param flow 流程信息，写进去了原地改成写入后的内容
 * @param write_list 这一批写入
 * @returns - success: 写进去了为 true
 *          - errors: 没写入的原因，写进去了不返回
 */
export function writeFlowInfo(flow: TRunFlowInfo, write_list: TFlowWriteItem[]): { success: boolean; errors?: string[] } {
  // 改在副本上，全部合规才换到流程信息上，有不合规的流程信息保持原样
  const draft = structuredClone(flow)
  const errors = applyFlowWrites(draft, write_list)
  if (errors.length > 0) return { success: false, errors }
  // 有流程文件的先写回文件，写成了再换到流程信息上；临时流程信息只改对象
  if (hasFlowFile(draft)) {
    try {
      saveFlowInfo(draft)
    } catch (err) {
      return { success: false, errors: [`分支 ${draft.branch} 的流程文件写入失败：${(err as Error).message}`] }
    }
  }
  Object.assign(flow, draft)
  return { success: true }
}

/**
 * 模型执行：把这一轮入参里的代指整理成明文，只换代指，已经是明文的值原样保留，项数和先后不变；明文要跟着改的只有两处：CR 内容里的方案、没提交上回退的提交推送，见下
 *  - 内容那一项里的代指换成这一轮还没写的那几部分（各任务的内容由哪几部分组成见 getRoundParts），前面已经写了的部分不再带：
 *    - 复杂档写需求、测试文档：那一场的方案；写技术文档：技术方案、CR 方案；写 UI 文档：UI 方案、设计稿清单
 *    - 一般档写文档：只有一个任务，清单里各场的方案，排了出稿的设计稿清单接在 UI 方案后面
 *    - 实现：逻辑那一轮是技术方案，交互那一轮是 UI 方案，样式和布局那一轮是设计稿清单；简单档的实现按排清单的映射，见 getSimpleContentScenes
 *    - 出稿：需求方案和 UI 方案
 *    - 讨论：前面聊过的各场方案
 *    - 执行测试：方案简单档按映射，一般、复杂档是测试方案；代指换成每个项目的实现结果（各轮合起来，写改动的内容和自测信息：自测脚本列表、对方案的调整）；实现一个文件都没改的，写「没有修改任何代码」加各任务不改的依据
 *    - CR：方案明文照写，代指换成主会话汇总的两部分，几个项目的分开写；给执行测试的那份实现结果不能拿来用，各提一份：
 *      1. 实现总结（去掉自测相关的）加实现改动的文件列表
 *      2. 测试总结加项目内测试改动的文件列表，自测文件算在里面；跳过测试的写没有测试和原因；有无法验证的用例写明哪些没验证和原因；用户确认跳过、没修的缺陷写明
 *      - 范围是上一次给 CR 的总结之后的实现轮次和测试轮次，第一次从头算；总结开头写明覆盖到实现第几轮、测试第几轮，下次从这之后算
 *      - 里面的技术方案（没有技术方案时用的是需求方案）按实现、测试返回过的调整一起更新，调整从过程记录的决策里取，打过完成标记的也算
 *      - CR 追加的轮次（二审、变更后再审）同样只写这两部分
 *    - 写总结：主会话整理整个流程的结果；过程记录（决策、未按方案执行、误报的缺陷、跳过没修的缺陷、跳过没解决的意见、停派的文档和原因）取全部没有完成标记的，见 readPendingRecords，一并写入
 *      - 一般档：不照总结模板的章节，直接整理；写明补进 spec.md 的最后一节
 *      - 复杂档：照总结模板（./templates/summary.md）的章节写：交付内容、主要改动、质量结果、遗留与交接；过程记录写进对应的章节，停派的文档和原因写进遗留与交接
 *    - 提交推送：入参先后是文件范围、目标分支、提交信息。文件范围是实现改动的文件、测试写进项目的测试文件、项目内的自测文件、流程目录 .coding-flow/<分支>/；实现、测试在补充里列的环境临时改动不算；写的文档在流程目录里。提交信息按这次需求和改动写
 *      - 没提交上回退的那一轮，入参已经是上次汇总的明文：只汇总回退之后返回的实现、执行测试轮次的改动，补进原来的文件范围和提交信息（补上新改的文件、这次修了什么），上次汇总过的不重新汇总；回退之后没有新改动的原样返回
 *      - 流程没有改动任何项目文件的，文件范围只写流程目录
 *  - 都用改过之后最新的：变动的是改后的，新增的在里面，删除的不出现，不写「原来是什么」
 *  - 复杂档写技术文档的 CR 方案、写 UI 文档的设计稿清单，这时还没定的（CR 还没聊、稿子还没出）不写，定了之后另外追加一轮（见 appendDocResults）；别的部分派出时都已经定了；一般档的写文档等清单里的讨论和出稿都做完才派出，派出时各部分都已经定了
 *  - 页面全都不出稿的，写文档不写设计稿清单
 *  - 从对话、流程文件里派出过的轮次换成明文的入参、已经写好的文档里取；已经定了却都找不到的不编，停下告诉用户缺什么
 * @param flow 流程信息
 * @param round 要派的这一轮
 * @returns 换成明文后的入参
 */
declare function fillRefParams(flow: TRunFlowInfo, round: IRunnableRoundItem): TParamValue[]

/**
 * 模型执行：把任务说明续派给已有的实例，实例带着之前各轮的上下文接着做；派出去就返回，不等实例做完
 *  - 用宿主给已有子代理发消息、让它开始新一轮的工具，比如 Claude Code 的 SendMessage、Codex 的 followup_task、Antigravity 的 send_message
 * @param task_id 实例 ID
 * @param prompt 任务说明
 * @returns 派出去了为 true；宿主报实例找不到、续不上、已经停掉时为 false
 */
declare function resumeTaskInstance(task_id: NonNullable<ITaskItem['task_id']>, prompt: string): boolean

/**
 * 模型执行：看宿主能不能按这个角色开子代理，比如 Claude Code 的子代理类型里有没有 coding-flow:<角色>；Codex、Antigravity 不注册插件角色，都按没有算
 * @param agent 角色
 * @returns 能按角色开为 true
 */
declare function isAgentRegistered(agent: EAgentPositionType): boolean

/**
 * 模型执行：用宿主开后台子代理的工具新开一个实例执行任务说明；派出去就返回，不等实例做完
 * @param agent 按宿主注册的这个角色开；不传用默认子代理，比如 Claude Code 的 general-purpose、Codex 的默认子 agent、Antigravity 的内置 self
 * @param prompt 任务说明
 * @returns 派出去了返回实例 ID；派不出去返回原因
 */
declare function createTaskInstance(agent: EAgentPositionType | undefined, prompt: string): { task_id?: NonNullable<ITaskItem['task_id']>; reason?: string }

/**
 * 插件里角色定义 roles/<角色>.md 的绝对路径；只给路径，主会话不读这份文件
 * @param agent 角色
 * @returns 角色文件的绝对路径
 */
function getRoleFilePath(agent: EAgentPositionType): string {
  return join(getPluginRoot(), 'roles', `${agent}.md`)
}

/**
 * 新开一个后台实例执行任务说明，按任务上的角色开；派出去就返回，不等实例做完
 *  - 没有角色：用默认子代理
 *  - 宿主注册了这个角色：按角色开，角色定义由宿主带上
 *  - 宿主没注册：用默认子代理开，任务说明最前面加一句让实例先读角色正文，正文由实例自己读；只在新开时加，续派给已有实例不再加
 * @param agent 角色，没有时不传
 * @param prompt 任务说明
 * @returns 派出去了返回实例 ID；派不出去返回原因
 */
function startTaskInstance(agent: EAgentPositionType | undefined, prompt: string): { task_id?: NonNullable<ITaskItem['task_id']>; reason?: string } {
  // 没有角色，或者宿主注册了这个角色：直接开
  if (!agent || isAgentRegistered(agent)) return createTaskInstance(agent, prompt)
  // 宿主没注册：读角色正文的那一句在前、任务说明在后，用默认子代理开
  return createTaskInstance(undefined, `先读取 ${getRoleFilePath(agent)} frontmatter 以下的正文，按该角色的职责执行。\n\n# 任务\n\n${prompt}`)
}

/**
 * 看任务里除了这一轮，还有没有做完的轮次；已取消的没做过，不算
 * @param task 任务
 * @param id 这一轮的序号
 * @returns 有为 true
 */
function hasDoneRounds(task: ITaskItem, id: number): boolean {
  return task.items.some((round) => round.id !== id && round.status === ERoundStatus.DONE)
}

/**
 * 模型执行：在当前会话的上下文里找这个任务前面各轮做过的内容；新会话没有之前的上下文，找不到
 * @param key 任务名
 * @param id 这一轮的序号
 * @returns 找得到为 true
 */
declare function hasEarlierContext(key: string, id: number): boolean

/**
 * 看主任务这一轮的执行缺不缺前面的上下文：这个任务有别的轮次做完了，当前会话里却找不到它们，比如换了会话
 * @param task 任务
 * @param id 这一轮的序号
 * @returns 缺的为 true
 */
function lacksEarlierContext(task: ITaskItem, id: number): boolean {
  return hasDoneRounds(task, id) && !hasEarlierContext(task.key, id)
}

/** 接着做的任务说明开头的一句：续派原实例、主任务在找得到前面各轮的会话里重新调起时用；发给没有上下文的一方用「要求」里的一条，见 buildHandoverPrompt */
const RESUME_LEAD = '接着做这一轮，做过的不要重复做。'

/**
 * 模型执行：取实现自测脚本列表里不在项目内的脚本路径，按「自测脚本列表」这个名字找；范围和这一轮 CR 的总结覆盖的实现轮次一样
 *  - CR 正要派出：上一次给 CR 的总结之后的实现轮次，第一次从头算
 *  - CR 已派发，接上中断或者新开实例：这一轮自己的总结开头写明的实现轮次，不从它之后算
 * @param flow 流程信息
 * @returns 脚本路径；没有时为空数组
 */
declare function listOutsideScripts(flow: TRunFlowInfo): string[]

/**
 * 生成任务说明时按这一轮另外加的内容，见 buildRoundPrompt
 *  - CR：调技能之前先删掉实现自测留下的项目外脚本，没有就不写这一步。删除发生在调技能之前，code-review 的「只审不改」不受影响
 *  - 提交推送：流程没有改动任何项目文件的标出来，看流程做过什么，不看文件范围里有什么，见 IRoundPromptOptions.no_project_files
 * @param flow 流程信息
 * @param skill 这一轮的技能
 * @returns 另外加的内容
 */
function buildPromptOptions(flow: TRunFlowInfo, skill: ESkillName): IRoundPromptOptions {
  if (skill === ESkillName.FLOW_COMMIT && hasFlowFile(flow)) return hasProjectFileChanged(flow) ? {} : { no_project_files: true }
  const scripts = skill === ESkillName.CODE_REVIEW ? listOutsideScripts(flow) : []
  return scripts.length > 0 ? { before: `删掉实现自测留下的项目外脚本：${scripts.join('、')}` } : {}
}

/**
 * 模型执行：主会话把这个任务做完的各轮和这一轮的内容整理成一份，发给没有上下文的一方；是归纳整理，不是把各轮的入参拼起来
 *  - 各轮的内容从流程文件里它们的入参取
 *  - 已经做完的：做完的各轮合起来，按最新的写，原方案加上后面的变动；已取消的轮次不带；没有做完的轮次不写
 *  - 这一轮要做的：这一轮自己的内容
 *  - 主会话手里有、对方从项目里读不到的整理进去：这一轮里答复过子任务什么、用户定了什么（确认过的写明，不用再确认）、上一轮返回里哪些没做和这次为什么接着做；给了答复的，答复也写进去；主会话也没有的（换了会话）不带、不编
 *  - 项目里看得到的进度（已经写出的文件、改到一半的代码）由对方自己核对，不转述
 * @param flow 流程信息
 * @param key 任务名
 * @param id 这一轮的序号
 * @param params 这一轮的入参，已经是明文
 * @param reply 这次要发的答复；没有时不传
 * @returns 整理好的两部分；没有做完的轮次、主会话手里也没有要带的，返回 undefined，内容照这一轮的原样
 */
declare function summarizeRounds(
  flow: TRunFlowInfo,
  key: string,
  id: number,
  params: TParamValue[],
  reply?: string,
): { done?: string; todo: string } | undefined

/**
 * 发给没有上下文的一方的任务说明，三个档位一样：原来的实例续不上、没有实例 ID 要新开，或者主任务换了会话找不到前面各轮
 *  - 「内容」换成主会话整理过的一份，分已经做完的、这一轮要做的两部分，见 summarizeRounds
 *  - 「要求」里加上先核对项目里做到哪了，见 IRoundPromptOptions.check_progress；同一轮接着做的也是这一条，开头不加 RESUME_LEAD
 *  - 提交推送的入参没有「内容」这一项，不整理，只加要求
 *  - 只用在发出去的任务说明里，不写回流程信息，各轮的入参保持原样
 * @param flow 流程信息，只读
 * @param task 这一轮所在的任务
 * @param round 这一轮：序号、技能、明文的入参
 * @param options 按这一轮另外加的内容，见 buildPromptOptions
 * @param reply 这次要发的答复；没有时不传
 * @returns 任务说明
 */
function buildHandoverPrompt(
  flow: TRunFlowInfo,
  task: ITaskItem,
  round: { id: number; skill: ESkillName; params?: TParamValue[] },
  options: IRoundPromptOptions,
  reply?: string,
): string {
  const { id, skill, params = [] } = round
  // 提交推送没有「内容」这一项；没有要整理的照原样
  const summary = skill === ESkillName.FLOW_COMMIT ? undefined : summarizeRounds(flow, task.key, id, params, reply)
  const parts = summary ? [...(summary.done ? [`已经做完的：\n${summary.done}`] : []), `这一轮要做的：\n${summary.todo}`] : []
  const full_params = summary ? replaceContent(params, skill, [parts.join('\n\n')]) : params
  return buildRoundPrompt(skill, task.background, full_params, { ...options, check_progress: true })
}

/**
 * 后台子任务的一轮接着做，接上中断和答复中途交回共用：
 *  - 先续派原来的实例
 *  - 续不上、或者没有实例 ID 的：新开实例接着做，内容整理过、要求里加上先核对做到哪了，见 buildHandoverPrompt；新开后记下实例 ID
 * @param flow 流程信息，写入时原地改
 * @param task 这一轮所在的任务
 * @param round 这一轮
 * @param message 续派给原实例的内容：接上中断是「接着做这一轮」加任务说明，答复交回是答复
 * @param reply 答复交回时的答复，新开时整理进内容；接上中断时不传
 * @returns 续派了为 resumed；新开的带新的实例 ID；新开不成或者实例 ID 没记上返回原因
 */
function continueTaskRound(
  flow: TRunFlowInfo,
  task: ITaskItem,
  round: IRoundItem,
  message: string,
  reply?: string,
): { resumed?: true; task_id?: NonNullable<ITaskItem['task_id']>; error?: string } {
  const { key, agent, task_id } = task
  const { id, params } = round
  // 先续派原来的实例
  if (task_id !== undefined && resumeTaskInstance(task_id, message)) return { resumed: true }
  // 续不上或者没有实例 ID：新开，内容由主会话整理
  const skill = round.skill ?? task.skill
  if (!skill) return { error: `${key} 的第 ${id} 轮没有技能，接不上` }
  const started = startTaskInstance(agent, buildHandoverPrompt(flow, task, { id, skill, params }, buildPromptOptions(flow, skill), reply))
  if (started.task_id === undefined) return { error: `${key} 的第 ${id} 轮接不上，新开也派不出去：${started.reason}` }
  // 记下新的实例 ID
  const { success, errors } = writeFlowInfo(flow, [{ layer: EFlowLayer.TASK, action: EFlowWriteAction.UPDATE, key, data: { task_id: started.task_id } }])
  if (!success) return { task_id: started.task_id, error: `${key} 的第 ${id} 轮已经新开实例接着做了，但实例 ID 没记上：${errors?.join('；')}` }
  return { task_id: started.task_id }
}

/**
 * 模型执行：按展示顺序整理非空的过程记录、一般和复杂档的总结、文件清单、提交信息、环境临时改动。
 * 总结有文档时列位置和要点，否则列全文。已汇报过的过程记录仍逐条列出。
 */
declare function buildCommitPreview(flow: IFlowInfo, params: TParamValue[], records: TFlowRecordSummary): string

/** 模型执行：逐类逐条核对过程记录，再核对适用的总结、提交范围、说明和环境临时改动。 */
declare function isCommitPreviewComplete(preview: string, flow: IFlowInfo, params: TParamValue[], records: TFlowRecordSummary): boolean

/**
 * 模型执行：先完整展示，再询问是否提交并推送，等实际答复。可去掉项目文件、提出变更或先处理停派的文档。
 *  - 展示内容写进问题本身：用提问工具的写进题干，文字提问的写进最终回复，不指向上文
 *  - 同时说先别提交和要改的，保留要改的内容；明确要求改完后暂停的，另记 pause_after_change
 *  - 重新确认和第一次确认一样问：之前说过的「先别提交」不带到这一次，也不当成这一次的推荐项
 */
declare function askCommitConfirmation(preview: string): Promise<ICommitConfirmReplyResult>

/** 每次确认都从最新流程重新汇总，缺项时重新组装并核对；之前确认时的答复不带进来。 */
async function confirmCommit(flow: IFlowInfo, params: TParamValue[]): Promise<ICommitConfirmReplyResult> {
  const records = readPendingRecords(flow)
  let preview: string
  do {
    preview = buildCommitPreview(flow, params, records)
  } while (!isCommitPreviewComplete(preview, flow, params, records))
  return askCommitConfirmation(preview)
}

/**
 * 派发当下能派的轮次并回写，按定位给的先后派一遍就返回：
 *  - 后台子任务：有实例 ID 的续派给那个实例，续不上就新开；没有的新开。任务里有做完的轮次、这次要新开的，内容整理过再发，见 buildHandoverPrompt；续派的只发这一轮的。派出去之后一次写入：已派发、换成明文的入参、新开时的实例 ID
 *  - 主任务：先写入已派发和换成明文的入参，再由主会话自己调用技能（不管是否调用过都调用），技能的返回放进结果，交给结果处理；当前会话里找不到前面各轮的，内容同样整理过再调，见 lacksEarlierContext
 *  - 提交推送：入参换成明文（文件范围、提交信息）后先问用户确认提交，见 confirmCommit；没提交上回退的那一轮已经是明文，派出前同样过一遍 fillRefParams，补上回退之后的改动
 *    - 用户确认：用户去掉了项目文件的按去掉之后的文件范围；先一批写成最终的样子（这一轮已派发再已返回、任务已完成、流程完成，见 buildFinishWrites），再由主会话调 flow-commit；没提交上的由结果处理改回，见 handleFlowCommitResult
 *    - 用户说先不提交、说要改、停派的文档处理好了：什么都不写，这一轮保持待派发，答复放进结果，由往下执行处理；后面的不再派
 *  - 任务说明按这一轮加的内容见 buildPromptOptions
 *  - 入参里有代指的，派出前先整理成明文；整理完还有代指的不派
 *  - 有一轮没派成或者没记上就停下，后面的不再派，返回失败，按中断处理；失败之前已经派出去的照样列出来
 *  - 没有能派的直接返回定位结果：等后台返回、清单都已完成、卡住，由调用方按定位结果判断
 * @param flow 流程信息，写入时原地改
 * @returns 见 IFlowDispatchResult
 */
export async function dispatchRunnableRounds(flow: TRunFlowInfo): Promise<IFlowDispatchResult> {
  // 定位当下能派的轮次：后台子任务在前，主任务最多一轮、在最后
  const locate = locateRunnableRounds(flow)
  const res: IFlowDispatchResult = { success: true, locate, dispatched_list: [] }
  // 有一轮没派成或者没记上：停下，记原因，已经派出去的留在结果里
  const fail = (error: string): IFlowDispatchResult => ({ ...res, success: false, errors: [error] })
  for (const round of locate.runnable_list) {
    const { key, id, skill, agent, background, task_id, has_ref } = round
    // 技能定位时已经按轮次、任务取好了，两处都没写的派不了
    if (!skill) return fail(`${key} 的第 ${id} 轮没有技能，派不了`)
    // 定位出来的轮次一定在清单里，整理前面各轮时用它
    const task = flow.tasks.find((item) => item.key === key)!
    // 入参里有代指的先整理成明文，整理完还有代指的不派
    const is_commit = skill === ESkillName.FLOW_COMMIT
    // 提交推送已经是明文的，是没提交上回退的，补上之后的改动
    const params = has_ref || is_commit ? fillRefParams(flow, round) : round.params
    if (hasRef(params)) return fail(`${key} 的第 ${id} 轮入参里的 ${PROMPT_REF} 没整理出明文，没有派`)
    // 这一轮记成已派发，入参换过明文的一起写
    const round_write: IRoundUpdateItem = { layer: EFlowLayer.ROUND, action: EFlowWriteAction.UPDATE, key, id, data: { status: ERoundStatus.DOING } }
    if (has_ref) round_write.data.params = params
    // 任务说明：前台、后台的返回要求不同，另外加的见 buildPromptOptions
    const options = buildPromptOptions(flow, skill)
    const prompt = buildRoundPrompt(skill, background, params, options)
    // 提交推送：先问用户确认提交，确认了先写成最终的样子再调技能
    if (is_commit && hasFlowFile(flow)) {
      const reply = await confirmCommit(flow, params ?? [])
      if (reply.change) return { ...res, commit_reply: { change: reply.change, pause_after_change: reply.pause_after_change } }
      if (reply.declined || reply.pause_after_change) return { ...res, commit_reply: { declined: true } }
      if (reply.docs_fixed) return { ...res, commit_reply: { docs_fixed: true } }
      const final_params = reply.files ? [reply.files, ...(params ?? []).slice(1)] : params
      round_write.data.params = final_params
      const { success, errors } = writeFlowInfo(flow, [
        round_write,
        { layer: EFlowLayer.ROUND, action: EFlowWriteAction.UPDATE, key, id, data: { status: ERoundStatus.DONE } },
        { layer: EFlowLayer.TASK, action: EFlowWriteAction.UPDATE, key, data: { status: ETaskStatus.DONE } },
        ...buildFinishWrites(),
      ])
      if (!success) return fail(`${key} 的第 ${id} 轮确认提交后没记上，没有提交：${errors?.join('；')}`)
      const commit_prompt = lacksEarlierContext(task, id)
        ? buildHandoverPrompt(flow, task, { id, skill, params: final_params }, options)
        : buildRoundPrompt(skill, background, final_params, options)
      res.main_round = { key, id, background, skill, result: await invokeSkill(skill, commit_prompt) }
      continue
    }
    // 主任务：先记已派发，再由主会话自己调用技能（不管是否调用过都调用），返回交给结果处理
    if (!background) {
      const { success, errors } = writeFlowInfo(flow, [round_write])
      if (!success) return fail(`${key} 的第 ${id} 轮没记上已派发，没有做：${errors?.join('；')}`)
      const main_prompt = lacksEarlierContext(task, id) ? buildHandoverPrompt(flow, task, { id, skill, params }, options) : prompt
      res.main_round = { key, id, background, skill, result: await invokeSkill(skill, main_prompt) }
      continue
    }
    // 后台子任务：有实例 ID 先续派，续不上或者没有实例 ID 就新开；有做完的轮次的，新实例没有前面的上下文，内容整理过再发
    let new_task_id: ITaskItem['task_id']
    if (task_id === undefined || !resumeTaskInstance(task_id, prompt)) {
      const started = startTaskInstance(agent, hasDoneRounds(task, id) ? buildHandoverPrompt(flow, task, { id, skill, params }, options) : prompt)
      if (started.task_id === undefined) return fail(`${key} 的第 ${id} 轮派不出去：${started.reason}`)
      new_task_id = started.task_id
    }
    // 派出去了：先列进结果，再一次写入已派发、明文入参、新开时的实例 ID
    res.dispatched_list.push({ key, id, background, task_id: new_task_id ?? task_id })
    const write_list: TFlowWriteItem[] = [round_write]
    if (new_task_id !== undefined) write_list.push({ layer: EFlowLayer.TASK, action: EFlowWriteAction.UPDATE, key, data: { task_id: new_task_id } })
    const { success, errors } = writeFlowInfo(flow, write_list)
    if (!success) return fail(`${key} 的第 ${id} 轮已经派出去了，但没记上：${errors?.join('；')}`)
  }
  return res
}

/**
 * 模型执行：在上下文里找这一轮已经返回、文件里还没记已返回的结果；新会话没有之前的上下文，找不到
 *  - 能找到：技能或实例已经交回，还没来得及交给结果处理就断了；交给结果处理了但没记上，比如没有对应的处理、写不进去
 *  - 不算找到：已经交给结果处理、处理要求中断的那份返回，按没找到处理；这一轮照没有返回接上，主任务重新调起，后台子任务续派或新开
 * @param key 这一轮所在任务的任务名
 * @param id 轮次序号
 * @returns 找到的返回结果；没找到返回 undefined
 */
declare function findReturnedResult(key: string, id: number): ISkillResult<unknown> | undefined

/**
 * 模型执行：在上下文里找这一轮交回了、还没答复的那份交回；新会话没有之前的上下文，找不到
 * @param key 这一轮所在任务的任务名
 * @param id 轮次序号
 * @returns 找到的交回；没找到返回 undefined
 */
declare function findPendingHandBack(key: string, id: number): IHandBackItem | undefined

/**
 * 接上中断的轮次，入口刚进来、派发之前做一次：这时候已派发还没返回的轮次都按中断处理
 *  - 上下文里找到这一轮还没记上的返回：不再派，带着返回交给结果处理；处理要求中断的那份返回不算，这一轮照没有返回接上，找法见 findReturnedResult
 *  - 主任务：入口在执行，主会话就不在做任何主任务，这一轮一定是断掉的。主会话重新调起技能，先核对做过的，有就接着做，没有就按入参从头做
 *  - 后台子任务断在交回了、还没答复的：上下文里找得到那份交回，直接答复，见 answerHandBack；找不到的照下一条
 *  - 后台子任务：见 continueTaskRound，先续派给原实例，让它核对做过的、接着做，实例还在跑、原会话重开过都续得上；续不上（会话换了 ID、实例没了）或者没有实例 ID 的新开，记下新的实例 ID
 *  - 主任务重新调起、后台续派，任务说明前面加上「接着做这一轮，做过的不要重复做。」；主任务当前会话里找不到前面各轮的、后台新开的不加这一句，见 buildHandoverPrompt
 *  - 轮次本来就是已派发、入参已经是明文，接上时不改轮次，只在新开实例时记实例 ID
 *  - 后台子任务在前、主任务在后：后台续派出去就返回，主任务一调起就占住主会话
 *  - 有一轮新开不成或者没记上就停下，后面的不再接，返回失败，按中断处理；失败之前已经接上的照样列出来
 *  - 临时流程信息刚建出来，没有已派发的轮次，接不到任何东西
 * @param flow 流程信息，写入时原地改
 * @returns 见 IFlowResumeResult
 */
export async function resumeInterruptedRounds(flow: TRunFlowInfo): Promise<IFlowResumeResult> {
  const res: IFlowResumeResult = { success: true, returned_list: [], resumed_list: [], restarted_list: [] }
  // 流程已经完成或终止，没有要接的
  if (flow.status !== EFlowStatus.ACTIVE) return res
  // 有一轮新开不成或者没记上：停下，记原因，已经接上的留在结果里
  const fail = (error: string): IFlowResumeResult => ({ ...res, success: false, errors: [error] })
  // 已派发还没返回的轮次：后台子任务在前、主任务在后，各自按清单里的先后
  const doing_rounds = flow.tasks.flatMap((task) => task.items.filter(({ status }) => status === ERoundStatus.DOING).map((round) => ({ task, round })))
  const ordered_rounds = [...doing_rounds.filter(({ task }) => task.background), ...doing_rounds.filter(({ task }) => !task.background)]
  for (const { task, round } of ordered_rounds) {
    const { key, background, task_id } = task
    const { id, params } = round
    // 技能在轮次上写了用轮次的，没写用任务上的
    const skill = round.skill ?? task.skill
    if (!skill) return fail(`${key} 的第 ${id} 轮没有技能，接不上`)
    // 上下文里找到还没记上的返回：交给结果处理
    const returned = findReturnedResult(key, id)
    if (returned) {
      res.returned_list.push({ key, id, background, task_id, skill, result: returned })
      continue
    }
    // 任务说明：前台、后台的返回要求不同；接着做的前面加一句，让执行的一方先核对做过的
    const options = buildPromptOptions(flow, skill)
    const resume_prompt = `${RESUME_LEAD}${buildRoundPrompt(skill, background, params, options)}`
    // 主任务：主会话重新调起技能，返回交给结果处理
    if (!background) {
      const main_prompt = lacksEarlierContext(task, id) ? buildHandoverPrompt(flow, task, { id, skill, params }, options) : resume_prompt
      res.main_round = { key, id, background, skill, result: await invokeSkill(skill, main_prompt) }
      continue
    }
    // 后台子任务断在交回还没答复：直接答复；找不到交回的续派或者新开
    const hand_back = findPendingHandBack(key, id)
    const continued = hand_back ? await answerHandBack(flow, hand_back) : continueTaskRound(flow, task, round, resume_prompt)
    if (continued.task_id !== undefined) res.restarted_list.push({ key, id, background, task_id: continued.task_id })
    else if (continued.resumed) res.resumed_list.push({ key, id, background, task_id })
    if (continued.error) return fail(continued.error)
  }
  return res
}

/**
 * 各技能返回的处理，按技能名取，每个技能一个文件放在 result-handlers/ 下；每个技能的处理见 TRoundResultHandler
 *  - 有流程文件之后，后续要再调技能的（返修、重聊、回归），写成追加轮次或新增任务，交给派发，不在处理里直接调；还没有流程文件时要调的（比如首聊读不到讨论内容后重调）在处理里直接调
 *  - 三个档位共用；随档位不同的在各自的处理里分开：给哪个实现任务见 appendImplementRound，下一步见 addNextRounds，上限见 countFailure
 *  - 这一轮做完、没有要返修的，下一步要加的轮次、换进下游的内容见 addNextRounds；不通过的给实现追加，见 appendImplementRound，场景类型写缺陷或者 CR 意见
 */
const ROUND_RESULT_HANDLERS: Partial<Record<ESkillName, TRoundResultHandler>> = {
  [ESkillName.DEEP_DISCUSS]: handleDeepDiscussResult,
  [ESkillName.DESIGN_UI]: handleDesignUiResult,
  [ESkillName.WRITE_FILE]: handleWriteDocResult,
  [ESkillName.UPDATE_FILE]: handleWriteDocResult,
  [ESkillName.IMPLEMENT]: handleImplementResult,
  [ESkillName.RUN_TEST]: handleRunTestResult,
  [ESkillName.CODE_REVIEW]: handleCodeReviewResult,
  [ESkillName.FLOW_COMMIT]: handleFlowCommitResult,
}

/** 有自己一套中途答复的技能，按技能名取；其余技能按默认的答复，见 replyHandBack；每个技能的答复见 THandBackReplyHandler */
const HAND_BACK_HANDLERS: Partial<Record<ESkillName, THandBackReplyHandler>> = {
  [ESkillName.DESIGN_UI]: replyDesignHandBack,
}

/**
 * 答复一份中途交回：这一轮保持已派发，流程文件不动，答复发给原来的实例接着做
 *  - 按技能取答复，没有自己一套的按默认的答复：交回的问题主会话先定，定不了的问用户，见 replyHandBack
 *  - 主会话自己定的，这一轮做完返回时记进决策，见 settleQuestions
 *  - 发答复见 continueTaskRound：原来的实例续不上就新开，这次的答复整理进内容，记下新的实例 ID
 * @param flow 流程信息，记新实例 ID 时原地改
 * @param item 交回的内容
 * @returns 答复发给原实例为 resumed；新开的带新的实例 ID；清单里没有这一轮、发不出去返回原因
 */
async function answerHandBack(
  flow: TRunFlowInfo,
  item: IHandBackItem,
): Promise<{ resumed?: true; task_id?: NonNullable<ITaskItem['task_id']>; error?: string }> {
  const { key, id, skill } = item
  // 按技能取答复，没有自己一套的按默认的答复
  const handler = HAND_BACK_HANDLERS[skill] ?? replyHandBack
  // 找到这一轮
  const task = flow.tasks.find((task) => task.key === key)
  const round = task?.items.find((round) => round.id === id)
  if (!task || !round) return { error: `清单里没有 ${key} 的第 ${id} 轮` }
  // 给出答复，发给原来的实例
  const reply = await handler(flow, item)
  return continueTaskRound(flow, task, round, reply, reply)
}

/**
 * 一批写入算完之后收尾，三个档位一样；还没定档位的首聊没有这些任务，不处理
 *  - 取消了轮次的，补上该做的下一步，见 addAfterCancel
 *  - 执行测试、CR 新加了一轮的，接上还没测过、没审过的改动，见 addUncheckedChange；补下一步时已经写过执行测试的不再接，CR 等它做完时接
 *  - 执行测试、CR 没派出的轮次，按实现、执行测试、CR 的先后排，见 arrangeCheckWaits
 * @param flow 流程信息，只读
 * @param write_list 这一批里已有的写入
 * @param next_added 这一轮的返回处理已经加过下一步的为 true，不再补
 * @returns 接在这一批后面的写入
 */
function buildClosingWrites(flow: TRunFlowInfo, write_list: TFlowWriteItem[], next_added = false): TFlowWriteItem[] {
  if (!hasFlowFile(flow)) return []
  const added = next_added ? [] : addAfterCancel(flow, write_list)
  const draft = structuredClone(flow)
  applyFlowWrites(draft, [...write_list, ...added])
  const has_test = added.some((item) => 'key' in item && item.key === 'run_test')
  const unchecked = next_added || has_test ? [] : addUncheckedChange(flow as IFlowInfo, draft as IFlowInfo)
  return [...added, ...unchecked, ...arrangeCheckWaits(draft.tasks, flow.rank)]
}

/**
 * 模型执行：从上下文里读出这一轮中途交回时主会话自己定的，这一轮做完返回时记进决策；没有交回过、换了会话找不到的为空数组
 * @param key 这一轮所在任务的任务名
 * @param id 轮次序号
 * @returns 主会话定的，一条一项，写明问题和怎么定的
 */
declare function readHandBackDecisions(key: string, id: number): string[]

/**
 * 处理一轮的返回，一次一条：主任务的执行结果，或者后台子任务做完的交回
 *  - 是哪个任务、哪一轮、哪个技能由调用方从上下文带上，不去流程信息里找；带错了写入时对不上已派发的轮次，写不进去
 *  - 按技能走对应的处理，拿到后续的写入；要问用户的，处理里问完才返回
 *  - 后台子任务返回成功的：技能自己的处理之后，统一处理返回里列出的调整，见 handleReturnAdjustments；在技能自己的处理写完的样子上算，比如出稿先把稿子填进实现的样式和布局那一轮，调整再往同一轮补内容，不把稿子盖掉
 *  - 实现、执行测试、CR：不论成功与否都看返回里列出的调整
 *  - 这一轮已经记了已返回的（确认提交时先写的）不再记一次
 *  - 后台子任务这一轮中途交回时主会话自己定的，在这一批里记进决策，见 readHandBackDecisions
 *  - 这一轮处理完才记已返回，和技能自己的处理、调整的写入一批写：有流程文件的，处理中途换会话，这一轮仍是已派发，按接上中断重做；首聊没有流程文件，换会话后临时流程信息就没了，下次继续时重新建临时流程信息、从首聊开始
 *  - 处理要求中断的什么都不写，这一轮保持已派发，有流程文件的下次继续时由接上中断重新调起
 *  - 没有对应的处理、处理要求中断或者写不进去，返回失败，按中断处理；写不进去的，把这一轮处理带出的异常和要停下的原因一起返回，提交推送没提交上、这一轮要回退的再带上没提交上的原因
 *  - 处理带出的异常，写成了一起返回；写成之后要停下的，带上停下的原因
 * @param flow 流程信息，写入时原地改
 * @param item 这一轮的返回
 * @returns 见 IFlowHandleResult
 */
export async function handleRoundResult(flow: TRunFlowInfo, item: IRoundResultItem): Promise<IFlowHandleResult> {
  const { key, id, skill } = item
  // 按技能取处理，没有的处理不了
  const handler = ROUND_RESULT_HANDLERS[skill]
  if (!handler) return { success: false, errors: [`${key} 的第 ${id} 轮返回了，但 ${skill} 还没有对应的处理`] }
  // 技能的处理给出后续写入，或者要求中断
  const follow = await handler(flow, item)
  // 要求中断：什么都不写，这一轮保持已派发
  if ('interrupted' in follow) return { success: false, errors: [`${key} 的第 ${id} 轮按中断停下：${follow.reason}`] }
  // 这一轮记已返回写在最前面，任务记完成时才看得到这一轮已返回；已经记了的不再记
  const returned = flow.tasks.find((task) => task.key === key)?.items.find((round) => round.id === id)?.status === ERoundStatus.DONE
  const write_list: TFlowWriteItem[] = [
    ...(returned ? [] : [{ layer: EFlowLayer.ROUND, action: EFlowWriteAction.UPDATE, key, id, data: { status: ERoundStatus.DONE } } as const]),
    ...(item.background ? buildRecordWrites(EFlowRecordKind.DECISION, readHandBackDecisions(key, id)) : []),
    ...follow.write_list,
  ]
  const notes = [...(follow.errors ?? [])]
  const notices = [...(follow.notices ?? [])]
  // 后台子任务返回成功，或者实现、执行测试、CR：在技能自己的处理写完的样子上，统一看返回里的调整
  if ((item.background && item.result.success) || SHOW_ONLY_ADJUST_SKILLS.includes(skill)) {
    const preview = structuredClone(flow)
    const preview_errors = applyFlowWrites(preview, write_list)
    if (preview_errors.length > 0) return { success: false, errors: [`${key} 的第 ${id} 轮的返回没记上：${preview_errors.join('；')}`] }
    if (hasFlowFile(preview)) {
      const adjusted = await handleReturnAdjustments(preview, item)
      if ('interrupted' in adjusted) return { success: false, errors: [`${key} 的第 ${id} 轮按中断停下：${adjusted.reason}`] }
      write_list.push(...adjusted.write_list)
      notes.push(...(adjusted.errors ?? []))
      notices.push(...(adjusted.notices ?? []))
    }
  }
  // 收尾：实现、执行测试、CR 的处理自己加过下一步
  write_list.push(...buildClosingWrites(flow, write_list, SHOW_ONLY_ADJUST_SKILLS.includes(skill)))
  // 记已返回、技能自己的处理、调整一批写
  const { success, errors } = writeFlowInfo(flow, write_list)
  // 写不进去：处理带出的异常和要停下的原因一起返回，提交推送没提交上、前面没写原因的再带上原因；结果处理给出的写入不为空，才是没提交上、这一轮要回退，没有可提交的改动时流程正常结束，给出的写入为空，不带
  if (!success) {
    const reasons = [...notes, ...(follow.stop ? [follow.stop] : [])]
    const { success: committed, reason } = item.result
    const reopened = skill === ESkillName.FLOW_COMMIT && !committed && follow.write_list.length > 0
    if (reopened && reason && !reasons.some((line) => line.includes(reason))) reasons.push(`没有提交上：${reason}`)
    return { success: false, errors: [`${key} 的第 ${id} 轮的返回没记上：${errors?.join('；')}`, ...reasons] }
  }
  // 写成了：给正在跑、有变更的实例发消息
  const failed = sendChangeNotices(flow, notices)
  if (failed.length > 0) return { success: false, errors: [...failed, ...notes] }
  // 处理带出的异常一起返回
  return { success: true, ...(notes.length > 0 ? { errors: notes } : {}), ...(follow.stop ? { stop: follow.stop } : {}) }
}

/** 给正在跑的实例的变更消息里带的说明 */
const CHANGE_NOTE = '还没做的照新的做，已经写过的照新的改，不做了的撤掉'

/**
 * 写入之后给正在跑的实例发变更的消息，用续派送到那个实例，见 resumeTaskInstance
 *  - 一次变更一个任务只发一条：同一个任务的合成一条，内容按先后接上
 *  - 内容是这次变了什么，一条一项；说明还没做的照新的做、写过的照新的改、不做了的撤掉，做完照原来的返回要求一起交回
 *  - 发不出去的（没有实例、续派失败）按已返回的处理，见 buildFallback
 * @param flow 流程信息，写入时原地改
 * @param notices 要发的消息
 * @returns 追加的那一轮也没写上的原因；都发出去或者都写上时为空数组
 */
function sendChangeNotices(flow: TRunFlowInfo, notices: IChangeNoticeItem[] = []): string[] {
  // 同一个任务合成一条
  const merged = new Map<string, IChangeNoticeItem>()
  for (const notice of notices) {
    const prev = merged.get(notice.key)
    merged.set(
      notice.key,
      prev ? { ...prev, content: [...new Set([...prev.content, ...notice.content])], fallback: [...prev.fallback, ...notice.fallback] } : notice,
    )
  }
  return [...merged.values()].flatMap(({ key, id, content, fallback }) => {
    const task_id = flow.tasks.find((task) => task.key === key)?.task_id
    const message = `${key} 的第 ${id} 轮有变更：${CHANGE_NOTE}；做完照原来的返回要求一起交回。\n${content.join('\n')}`
    if (task_id !== undefined && resumeTaskInstance(task_id, message)) return []
    const { success, errors } = writeFlowInfo(flow, fallback)
    return success ? [] : [`${key} 的第 ${id} 轮变更的消息发不出去，追加的那一轮也没写上：${errors?.join('；')}`]
  })
}

/**
 * 模型执行：等一个后台子任务交回，拿到一条就返回；等的时候用户说了话，也拿到就返回
 *  - 已经交回、还没处理的：直接拿到，不用等
 *  - 各端等法不同：Claude Code 交回会唤醒主会话；Codex 子 agent 做完不唤醒主会话，要主动等；Antigravity 交回作为一条消息进到主会话
 *  - 是哪个任务、哪一轮、哪个技能，按上下文里派发时的记录带上
 *  - 有「成功」的是做完的返回，技能的返回原样放进 result；没有「成功」的是中途交回，交回的内容原样放进 hand_back
 *  - 用户的话原样放进 user_message
 * @returns 这一轮做完的返回、中途交回，或者用户的话
 */
declare function waitTaskReturn(): Promise<IRoundResultItem | IHandBackItem | IUserMessageItem>

/**
 * 模型执行：流程执行中用户说了话，看是什么意思
 *  - 要改：给出变更内容
 *  - 只是问问题：回答完返回，不动清单
 *  - 提新需求：等后台交回时才会收到用户的话，这时一定有任务在跑，不开新需求；告诉用户原因：当前流程还有哪几个任务在跑，等做完或者终止后再开；按只是问问题返回，不动清单
 *  - 听不出是不是要改：先问清楚，按问清楚的再看
 *  - 暂停：先不做、先停一下、先停止流程这类；和终止或结束分开
 *  - 停派的文档处理好了：用户说文档没写成的原因已经处理好
 *  - 终止或结束：给出停下的原因
 *  - 暂停和别的意图一起说的：kind 写别的意图，pause 为 true，先处理别的意图再暂停；例：「先停一下，导出改成只导当前页」是要改加暂停
 * @param flow 流程信息，回答问题、看是不是要改、找在跑的任务时用
 * @param message 用户的原话
 * @returns 是什么意思，要改的带变更内容，终止的带原因
 */
declare function readUserMessage(flow: TRunFlowInfo, message: string): Promise<IUserMessageResult>

/**
 * 写变更：入口意图是变更、流程执行中用户要改，都走这里，见 processChange
 *  - 简单档一句话里既有说清楚的、又有还没定的：说清楚的先写一次，再当场聊还没定的，见 discussChange，聊定的再写一次；没聊完的停下，说清楚的已经写上了。一般、复杂档说清楚的和给讨论追加的一轮在一批里写，聊定的等讨论返回再写
 *  - 流程已完成、已终止的先改回进行中，和变更一批写
 *  - 改回去、说不要了、不用测了、不用审了，把还没派出的轮次取消之后，补上该做的下一步，和变更一批写，见 buildClosingWrites
 *  - 变更处理要求中断、写不进去，返回失败
 * @param flow 流程信息，写入时原地改
 * @param change 变更内容
 * @param chatted 已经分好、不用再聊的变更（已完成、已终止的流程上又提了一件事，聊完判断是有关的；简单档分开写的那两次）；没分过的不传
 * @returns 写上了为 true；变更带出的异常写成了也一起返回
 */
async function applyChange(flow: IFlowInfo, change: string, chatted?: IChattedChangeInfo): Promise<{ success: boolean; errors?: string[] }> {
  // 简单档有还没定的：说清楚的先写，聊完再写聊定的
  const split = !chatted && flow.rank === EFlowRank.SIMPLE ? splitUserChange(flow, change) : undefined
  if (split && split.open.length > 0) {
    const landed = split.settled.length > 0 ? await applyChange(flow, change, { settled: split.settled, schemes: [] }) : { success: true }
    if (!landed.success) return landed
    const { result, chatted: talked } = await discussChange(flow, change, split)
    const next =
      result && !result.success
        ? { success: false, errors: [`变更按中断停下：变更没聊完：${result.reason ?? '用户不做了'}`] }
        : await applyChange(flow, change, { ...talked, settled: [] })
    const errors = [...(landed.errors ?? []), ...(next.errors ?? [])]
    return { success: next.success, ...(errors.length > 0 ? { errors } : {}) }
  }
  const changed = await processChange(flow, '变更', change, undefined, chatted ?? (split && { settled: split.settled, schemes: [] }))
  if ('interrupted' in changed) return { success: false, errors: [`变更按中断停下：${changed.reason}`] }
  // 流程已完成、已终止的先改回进行中
  const reopen: TFlowWriteItem[] =
    flow.status === EFlowStatus.ACTIVE ? [] : [{ layer: EFlowLayer.FLOW, action: EFlowWriteAction.UPDATE, data: { status: EFlowStatus.ACTIVE } }]
  const write_list = [...reopen, ...changed.write_list]
  write_list.push(...buildClosingWrites(flow, write_list))
  const { success, errors } = writeFlowInfo(flow, write_list)
  if (!success) return { success: false, errors: [`变更没写上：${errors?.join('；')}`] }
  // 写成了：给正在跑、有变更的实例发消息
  const failed = sendChangeNotices(flow, changed.notices)
  if (failed.length > 0) return { success: false, errors: [...failed, ...(changed.errors ?? [])] }
  return changed.errors?.length ? { success: true, errors: changed.errors } : { success: true }
}

/** 临时流程信息里首聊那个任务的任务名 */
const TEMP_TASK_KEY = 'first_discuss'

/**
 * 建临时流程信息，首聊的结果处理完之前用，只在对象上改，不写文件
 *  - 没有分支、需求名、档位，首聊的结果处理完才定；状态是进行中，涉及的项目为空数组
 *  - 清单里只有一个主任务，技能 deep-discuss，带可替换标识，首聊完成后替换成正式任务；下面一轮待派发
 * @param content 这次要做的事，入口读好的「内容」；没有时不传
 * @returns 临时流程信息
 */
function createTempFlowInfo(content?: string): TRunFlowInfo {
  // 入参按 deep-discuss 的先后：场景给空列表由它推导，再是讨论内容；没有内容时不给入参，由 deep-discuss 自己问
  const params: TParamValue[] | undefined = content ? [[], content] : undefined
  // 一个主任务、一轮待派发，状态进行中
  return {
    status: EFlowStatus.ACTIVE,
    projects: [],
    tasks: [
      {
        key: TEMP_TASK_KEY,
        skill: ESkillName.DEEP_DISCUSS,
        status: ETaskStatus.TODO,
        replaceable: true,
        items: [{ id: 1, status: ERoundStatus.TODO, params }],
      },
    ],
  }
}

/**
 * 模型执行：当前分支没有流程文件，问用户切到别的分支接着做那个分支上的流程，还是开新流程，等到实际答复；答的是别的内容的原样带回
 * @param branch 当前分支名
 * @returns 用户选的，见 INoFlowReplyResult
 */
declare function askNoFlowFile(branch: string): Promise<INoFlowReplyResult>

/**
 * 模型执行：流程已终止、用户没带内容进来，问用户是否继续，等到实际答复；用户明确说了继续的不问，见 openFlow
 * @param flow 流程信息
 * @returns 继续为 true
 */
declare function askResumeAbandoned(flow: IFlowInfo): Promise<boolean>

/**
 * 模型执行：流程已完成，提示用户流程已经完成，问这次要做什么，等到实际答复
 * @param flow 流程信息
 * @returns 用户这次要做的事；用户什么都不做时返回 undefined
 */
declare function askAfterFinished(flow: IFlowInfo): Promise<string | undefined>

/**
 * 模型执行：已完成、已终止的流程上又提了一件事，聊完之后看和这条流程的需求有没有关系；判断用分支规则里已有的「当前分支和这次的需求是否匹配」
 * @param flow 流程信息
 * @param request 这次提的事
 * @param discussed 这件事聊完的 deep-discuss 返回；都说清楚了、没聊的不传
 * @returns 有关为 true
 */
declare function isRelatedToFlow(flow: IFlowInfo, request: string, discussed?: ISkillResult<IDiscussResult>): boolean

/**
 * 模型执行：马上停掉这条流程在跑的后台实例，不等它们做完；用宿主停子代理的工具。被停掉的轮次保持已派发，工作区里做到一半的改动不还原
 * @param flow 流程信息，按已派发的轮次和实例 ID 找
 */
declare function stopRunningInstances(flow: TRunFlowInfo): void

/**
 * 把几项过程记录合起来：六样各按先后接上，同一条只留一次，没有内容的那一样不带
 * @param records 要合的几项
 * @returns 合起来的
 */
function mergeRecords(records: IFlowRecordItem[]): TFlowRecordSummary {
  const res: TFlowRecordSummary = {}
  for (const kind of Object.values(EFlowRecordKind)) {
    const list = [...new Set(records.flatMap((record) => record[kind] ?? []))]
    if (list.length > 0) res[kind] = list
  }
  return res
}

/**
 * 取还没随流程完成返回过的过程记录：全部没有 flow_finished 的项合起来，写总结、确认提交用
 * @param flow 流程信息
 * @returns 合起来的
 */
function readPendingRecords(flow: TRunFlowInfo): TFlowRecordSummary {
  return mergeRecords((flow.records ?? []).filter(({ flow_finished }) => !flow_finished))
}

/**
 * 取返回时带的过程记录
 *  - 流程完成：这次打上标记的那几项合起来，以前完成时返回过的不带
 *  - 中断、暂停、终止：只带这次进入流程记的那一项
 * @param flow 流程信息
 * @returns 合起来的
 */
function readReturnRecords({ status, records = [], run_record = {} }: TRunFlowInfo): TFlowRecordSummary {
  const { current, marked = [] } = run_record
  const indexes = status === EFlowStatus.FINISHED ? marked : current === undefined ? [] : [current]
  return mergeRecords(indexes.map((index) => records[index]))
}

/**
 * 模型执行：每个执行过的任务单列一行，写出具体工作和结果，不能只写「完成」「已确认」「已写入」
 *  - 依据是这个任务各轮的入参、状态和返回；之前的会话里做的，上下文里找不到返回，按各轮的入参、状态和项目里看得到的产物写，不确定的不写成已经通过
 *  - 还有待派发、已派发的轮次：写明还剩什么；流程终止时被停掉的写明停在哪
 *  - 文档停派的：写明没写成和原因，见 hold_reason
 * @param flow 流程信息，只读
 * @param task 执行过的任务
 * @returns 一句话的结果
 */
declare function summarizeTaskResult(flow: TRunFlowInfo, task: ITaskItem): string

/**
 * 组装返回里的流程进度：整条清单都算，不只这一次执行里做的
 *  - 执行过的：有已派发、已返回的轮次；文档停派的也算，它派出过，只是没写成改回了待派发
 *  - 每一轮都已取消的也列在执行过的里，结果写各轮不做的原因
 *  - 其余是没执行的，不看流程状态；流程已完成时一般没有，有的是跟着文档停派、一轮都没派出的
 * @param flow 流程信息；当前分支没有流程文件时不传
 * @returns 流程进度
 */
function buildFlowProgress(flow?: TRunFlowInfo): IFlowProgressInfo {
  if (!flow) return { status: 'none' }
  const isCanceled = ({ items }: ITaskItem): boolean => items.every(({ status }) => status === ERoundStatus.CANCELED)
  const isExecuted = (task: ITaskItem): boolean =>
    isCanceled(task) || !!task.hold_reason || task.items.some(({ status }) => status === ERoundStatus.DOING || status === ERoundStatus.DONE)
  const executed_list = flow.tasks.filter(isExecuted).map((task) => ({
    key: task.key,
    result: isCanceled(task) ? `不做：${[...new Set(task.items.map(({ skip_reason }) => skip_reason))].join('；')}` : summarizeTaskResult(flow, task),
  }))
  const unexecuted_list = flow.tasks.filter((task) => !isExecuted(task)).map(({ key }) => key)
  return { status: flow.status, ...(executed_list.length > 0 ? { executed_list } : {}), ...(unexecuted_list.length > 0 ? { unexecuted_list } : {}) }
}

/**
 * 已完成、已终止的流程上又提了一件事，三个档位一样：还没定的先聊，都说清楚了的不聊，见 discussChange；再看和这条流程的需求有没有关系
 *  - 有关：按变更，流程改回进行中，聊定的直接用，不再聊，见 applyChange
 *  - 无关：按新需求开新流程、定新分支：建临时流程信息，聊过的返回交给首聊处理，不再聊，清单按聊过的场景排；没聊的从首聊开始
 *  - 没聊完（用户不做了）：返回失败
 * @param flow 流程信息
 * @param request 这次提的事
 * @returns 接着往下执行的流程信息；没聊完、变更没写上返回原因
 */
async function handleLaterRequest(flow: IFlowInfo, request: string): Promise<{ flow?: TRunFlowInfo; errors?: string[] }> {
  const { result, chatted } = await discussChange(flow, request)
  if (result && !result.success) return { errors: [`这次提的事没聊完：${result.reason ?? '用户不做了'}`] }
  // 有关：按变更
  if (isRelatedToFlow(flow, request, result)) {
    const changed = await applyChange(flow, request, chatted)
    return changed.success ? { flow, errors: changed.errors } : { errors: changed.errors }
  }
  // 无关：当新流程；聊过的，首聊那一轮直接按聊过的返回处理
  return result ? replayFirstDiscuss(result, request) : { flow: createTempFlowInfo(request) }
}

/**
 * 聊过的首聊返回直接交给首聊的处理，不再聊：建临时流程信息，首聊那一轮照已派发写，临时流程信息只在对象上改
 * @param result 聊过的 deep-discuss 返回
 * @param content 这次要做的事；没有时不传
 * @returns 接着往下执行的流程信息；处理要求中断、没写上返回原因
 */
async function replayFirstDiscuss(result: ISkillResult<IDiscussResult>, content?: string): Promise<{ flow?: TRunFlowInfo; errors?: string[] }> {
  const temp = createTempFlowInfo(content)
  temp.tasks[0].items[0].status = ERoundStatus.DOING
  const handled = await handleRoundResult(temp, { key: TEMP_TASK_KEY, id: 1, skill: ESkillName.DEEP_DISCUSS, result })
  return handled.success ? { flow: temp, errors: handled.errors } : { errors: handled.errors }
}

/**
 * 模型执行：从上下文里找这个会话里首聊已经确认、切分支没成功而中断的那一次，给出它的返回；没有这样的一次、换了会话找不到的返回 undefined；那之后流程文件已经建出来了的、用户已经转去做别的流程的、用户指明接着做当前分支上那条流程的不算；用户自己切好了分支、流程文件还没建的算
 * @returns 那一次首聊的返回
 */
declare function findUnswitchedFirstDiscuss(): ISkillResult<IDiscussResult> | undefined

/**
 * 按入口拿到流程信息，见 runFlow
 *  - 用户说继续、这个会话里首聊确认后切分支没成功的（unswitched）：用聊好的结论再切一次，当前分支上有没有流程文件都一样，不问切分支还是开新流程；暂停、接着执行当前流程借继续这个入口进来的不带它，不重切
 *  - 没有流程文件时用户答的是别的内容：带回去，拿它重新识别意图，见 routeEntry
 *  - 切过去的分支上流程文件读不了、结构不对：停下，返回原因
 * @param entry 从哪个入口进
 * @param content 新需求时这次要做的事；变更时是变更内容；继续、无时不传
 * @param unswitched 用户说继续时找到的、切分支没成功的那一次首聊的返回，见 findUnswitchedFirstDiscuss；没有时不传
 * @returns 流程信息；停下时返回原因，已完成的流程上没有要做的什么都不返回；进行中的流程上变更没写完就停下的，流程信息和原因都返回，stopped 为 true，已经写上的那部分过程记录返回时要用；要重新识别意图的，redo 是用户答的内容
 */
async function openFlow(
  entry: EFlowEntry,
  content?: string,
  unswitched?: ISkillResult<IDiscussResult>,
): Promise<{ flow?: TRunFlowInfo; errors?: string[]; stopped?: true; redo?: string; unreadable?: true }> {
  // 新需求：建临时的
  if (entry === EFlowEntry.NEW) return { flow: createTempFlowInfo(content) }
  // 用户说继续、这个会话里首聊确认后切分支没成功的：聊好的返回交回首聊的处理再切一次，不看当前分支上有没有流程文件
  if (unswitched) return replayFirstDiscuss(unswitched)
  // 继续、变更、无：读当前分支的流程文件；继续、变更没有的问用户切分支还是开新流程，无的一定有，见 EFlowEntry.NONE
  let branch = getCurrentBranch()
  let found = readFlowInfo(branch)
  if (!found.flow && !found.error) {
    const reply = await askNoFlowFile(branch)
    if (reply.new_flow) return { flow: createTempFlowInfo(entry === EFlowEntry.CHANGE ? content : undefined) }
    // 答的是别的内容：回到识别意图再走一遍
    if (reply.other) return { redo: reply.other }
    if (!reply.branch) return { errors: [`当前分支 ${branch} 没有流程文件，用户没有选切分支或者开新流程`] }
    // 切分支：入参按 flow-switch-branch 的先后：目标分支、源分支；源分支是当前分支
    const switched = await invokeSkill(ESkillName.FLOW_SWITCH_BRANCH, buildRoundPrompt(ESkillName.FLOW_SWITCH_BRANCH, undefined, [reply.branch, branch]))
    if (!switched.success) return { errors: [`切到分支 ${reply.branch} 没有成功：${switched.reason ?? ''}`] }
    branch = reply.branch
    found = readFlowInfo(branch)
  }
  if (found.error) return { unreadable: true, errors: [found.error] }
  const flow = found.flow
  if (!flow) return { errors: [`分支 ${branch} 上也没有流程文件`] }
  // 继续、无
  if (entry === EFlowEntry.CONTINUE || entry === EFlowEntry.NONE) {
    if (flow.status === EFlowStatus.ACTIVE) return { flow }
    // 已终止：意图是继续的不问，是无的先问是否继续；继续的改回进行中
    if (flow.status === EFlowStatus.ABANDONED) {
      if (entry === EFlowEntry.NONE && !(await askResumeAbandoned(flow))) return { errors: ['流程已终止，用户不继续'] }
      const reopened = writeFlowInfo(flow, [{ layer: EFlowLayer.FLOW, action: EFlowWriteAction.UPDATE, data: { status: EFlowStatus.ACTIVE } }])
      return reopened.success ? { flow } : { errors: reopened.errors }
    }
    // 已完成：提示已完成，问这次要做什么；又提了一件事的见 handleLaterRequest
    const request = await askAfterFinished(flow)
    return request ? handleLaterRequest(flow, request) : {}
  }
  // 变更：已完成、已终止的先看有没有关系；进行中的直接写变更
  if (flow.status !== EFlowStatus.ACTIVE) return handleLaterRequest(flow, content ?? '')
  const changed = await applyChange(flow, content ?? '')
  return { flow, errors: changed.errors, ...(changed.success ? {} : { stopped: true }) }
}

/**
 * 往下执行：按意图拿到流程信息，之后一直拿着它循环「派发 → 处理一条返回」，直到清单都已完成、卡住、暂停或者中断
 *  - 新需求：建临时流程信息，不读当前分支的流程文件，从首聊开始
 *  - 继续、变更、无：读当前分支的流程文件，文件在但读不了、结构不对的停下，流程进度写读不了；继续、变更没有流程文件的问用户切分支还是开新流程，见 openFlow
 *  - 继续、无：已终止的，意图是继续的不问、直接改回进行中，是无的先问是否继续，继续的改回进行中；已完成的提示已完成、问这次要做什么，又提了一件事的，还没定的先聊，再看和这条流程有没有关系，见 handleLaterRequest
 *  - 变更：先写变更，见 applyChange，再往下；已完成、已终止的同样见 handleLaterRequest
 *  - 先接上中断的轮次，接上时找到的还没记上的返回、重新调起的主任务结果，先逐条处理
 *  - 每次派发后：主任务做完了就处理它的返回；没有主任务、但有在跑的后台子任务，就等一条交回再处理；处理完回到派发
 *  - 确认提交时要改的先按变更写，同时说先别提交只取消这次提交；明确要求改完暂停的，完成变更、回归和审查后暂停，否则重新确认
 *  - 只说先不提交：什么都不写，流程保持进行中，返回；说停派的文档处理好了的解除停派（见 releaseHeldDocs）、把积压的派完再确认
 *  - 等到的是中途交回的：给出答复、发给原来的实例，见 answerHandBack，流程文件不动，回到派发接着等
 *  - 等到的是用户的话：看是什么意思，见 readUserMessage；要改的写变更，见 applyChange，停派的文档处理好了的解除停派，只是问问题、提新需求的不动清单，都回到派发接着等
 *    - 终止或结束：马上停掉在跑的后台实例、不等，流程记终止，异常列表记用户要求结束流程
 *    - 暂停：先处理一起说的别的意图，之后不再派出新的轮次；在跑的后台轮次做完的返回照常处理（该记的状态、该追加的轮次、该替换的内容照写，要问用户的照常问），都返回了就停下，流程保持进行中，异常列表记用户要求暂停
 *  - 处理返回时流程记了完成就结束，记了终止就停下；写完之后要停下的（没提交上、用户先不提交）带着原因停下，流程保持进行中
 *  - 清单都已完成，停派的文档不算：流程记完成
 *  - 没有能派的、也没有在跑的：卡住，停下，带上每一轮不能派的原因
 *  - 任何一步失败就停下，按中断处理；处理要求中断的，流程信息不改，有流程文件的下次继续时由接上中断重新调起
 *  - 不管停在哪，返回的都是这几样：
 *    - 流程进度：返回时最新的流程状态，加上执行过的任务和结果、没执行的任务，见 buildFlowProgress；还没有定下分支的，比如首聊没聊完，看当前分支的流程文件，没有文件的只有流程状态，是没有；文件在但读不了、结构不对的是读不了，见 readFlowProgress
 *    - 异常：各轮处理带出的一路收着，返回时都带上
 *    - 总结：过程记录见 readReturnRecords，空的不带；提交过的带上提交信息，取 flow-commit 的返回，提交了、没推上去的写明没推送；都没有时不返回，见 TFlowSummaryInfo
 *    - 返回时流程是进行中的：最后带上 RESUME_HINT
 *  - 返回写在本回合的最终回复里，逐项写全，不能指向上文、命令输出或者提交确认时展示过的内容
 *  - 入口一起说了暂停的（pause_after）：别的意图执行到流程文件写完才开始暂停，新需求要等首聊处理完、流程文件建出来；流程文件已经在的不接中断的轮次、不派新的，在跑的后台任务都返回、已经交回的都处理了就停下，见 listRunningRounds
 *  - 当前分支没有流程文件、用户答的是别的内容：回到识别意图再走一遍，入口一起说了暂停的带过去，见 routeEntry
 * @param entry 从哪个入口进，见 EFlowEntry
 * @param content 新需求时这次要做的事，入口读好的「内容」；变更时是变更内容；继续、无时不传
 * @param pause_after 入口识别出暂停时为 true，见 routeEntry
 * @param unswitched 用户说继续时找到的、切分支没成功的那一次首聊的返回，交给 openFlow；没有时不传
 * @returns 见 IFlowRunResult
 */
export async function runFlow(entry: EFlowEntry, content?: string, pause_after?: true, unswitched?: ISkillResult<IDiscussResult>): Promise<IFlowRunResult> {
  // 各轮处理带出的异常一路收着，返回时都带上：停下的原因在前，异常在后
  const notes: string[] = []
  // flow-commit 提交上了的提交信息，总结用
  let commit: TFlowSummaryInfo['commit']
  // 按意图拿到流程信息
  const opened = await openFlow(entry, content, unswitched)
  if (opened.unreadable) return { progress: { status: 'unreadable' }, errors: opened.errors }
  // 没有流程文件时用户答的是别的内容：回到识别意图再走一遍，不再当成路径读；一起说过的暂停带过去
  if (opened.redo !== undefined) return routeEntry(opened.redo, pause_after)
  const finish = (errors: string[] = []): IFlowRunResult => {
    const all = [...errors, ...notes]
    const branch = opened.flow?.branch ?? getCurrentBranch()
    // 流程信息还没有定下分支的，看当前分支的流程文件
    const progress = opened.flow?.branch ? buildFlowProgress(opened.flow) : readFlowProgress(branch, all)
    const summary: TFlowSummaryInfo = {
      ...(opened.flow ? readReturnRecords(opened.flow) : {}),
      ...(commit ? { commit } : {}),
    }
    return withResumeHint({
      progress,
      ...(all.length > 0 ? { errors: all } : {}),
      ...(Object.keys(summary).length > 0 ? { summary } : {}),
    })
  }
  if (!opened.flow || opened.stopped) return finish(opened.errors)
  notes.push(...(opened.errors ?? []))
  const flow = opened.flow
  // 一轮处理完，记下 flow-commit 的提交信息：推送成功的，提交了、没推上去的
  const handle = async (item: IRoundResultItem): Promise<IFlowHandleResult> => {
    const handled = await handleRoundResult(flow, item)
    const data = item.skill === ESkillName.FLOW_COMMIT ? (item.result.data as IFlowCommitResult | undefined) : undefined
    if (data?.commit_id)
      commit = {
        message: data.message ?? '',
        commit_id: data.commit_id,
        ...(data.pr_link ? { pr_link: data.pr_link } : {}),
        ...(data.status === EFlowCommitStatus.COMMITTED ? { unpushed: true } : {}),
      }
    return handled
  }
  // 用户要求暂停之后不再派出新的轮次；入口一起说了暂停的，流程文件写完才开始算
  let paused = pause_after === true && hasFlowFile(flow)
  let pause_after_change = false
  // 先接上中断的轮次；入口就要暂停的不接
  const resumed: IFlowResumeResult = paused ? { success: true, returned_list: [], resumed_list: [], restarted_list: [] } : await resumeInterruptedRounds(flow)
  if (!resumed.success) return finish(resumed.errors)
  // 接上时找到的还没记上的返回、重新调起的主任务结果，逐条处理
  for (const item of [...resumed.returned_list, ...(resumed.main_round ? [resumed.main_round] : [])]) {
    const handled = await handle(item)
    if (!handled.success) return finish(handled.errors)
    notes.push(...(handled.errors ?? []))
    if (handled.stop) return finish([handled.stop])
  }
  while (true) {
    // 流程不是进行中的不往下派：完成的结束，终止的停下
    if (flow.status === EFlowStatus.FINISHED) return finish()
    if (flow.status !== EFlowStatus.ACTIVE) return finish(['流程已终止'])
    // 入口一起说了暂停的：首聊处理完、流程文件建出来之后开始暂停
    if (pause_after && hasFlowFile(flow)) paused = true
    // 改完再暂停：返修可能追加新的实现、回归和审查。只剩写总结、提交推送时停下，继续时再派。
    if (
      pause_after_change &&
      flow.tasks.every(
        (task) => task.key === 'flow_summary' || task.key === 'commit_push' || task.status === ETaskStatus.DONE || getHoldReason(flow.tasks, task),
      )
    )
      paused = true
    let back: IRoundResultItem | IHandBackItem | IUserMessageItem
    if (paused) {
      // 暂停：不派，在跑的后台任务都返回、已经交回的都处理了就停下；轮次是已派发、实例不在、也没有返回的不等
      if (listRunningRounds(flow).length === 0) return finish(['用户要求暂停'])
      back = await waitTaskReturn()
    } else {
      // 派发当下能派的
      const { success, errors, locate, dispatched_list, main_round, commit_reply } = await dispatchRunnableRounds(flow)
      if (!success) return finish(errors)
      // 确认提交：先处理变更，只有单说先不提交的才直接停下
      if (commit_reply?.change) {
        const changed = await applyChange(flow as IFlowInfo, commit_reply.change)
        if (!changed.success) return finish(changed.errors)
        notes.push(...(changed.errors ?? []))
        pause_after_change = commit_reply.pause_after_change === true
        continue
      }
      if (commit_reply?.declined) return finish(['用户确认提交时说先不提交'])
      if (commit_reply?.docs_fixed) {
        const released = writeFlowInfo(flow, releaseHeldDocs(flow as IFlowInfo))
        if (!released.success) return finish(released.errors)
        continue
      }
      // 清单都已完成：流程记完成
      if (locate.all_done) {
        const finished = writeFlowInfo(flow, buildFinishWrites())
        return finish(finished.errors)
      }
      // 主任务没做、后台也没有在跑的：卡住，带上每一轮不能派的原因
      if (!main_round && locate.doing_list.length === 0 && dispatched_list.length === 0) {
        const reasons = locate.blocked_list.map(({ key, id, reasons }) => `${key} 的第 ${id} 轮：${reasons.join('；')}`)
        return finish(['没有能派的轮次，也没有在跑的', ...reasons])
      }
      // 处理一条返回：主任务做完的先处理，没有就等一条后台交回
      back = main_round ?? (await waitTaskReturn())
    }
    // 中途交回：答复发给原来的实例，回到派发接着等
    if ('hand_back' in back) {
      const answered = await answerHandBack(flow, back)
      if (answered.error) return finish([answered.error])
      continue
    }
    // 用户的话：终止的停下；要改的写变更；停派的文档处理好了的解除停派；只是问问题、提新需求的不动清单；一起说了暂停的处理完再暂停；都回到派发接着等
    if ('user_message' in back) {
      const read = await readUserMessage(flow, back.user_message)
      if (read.kind === EUserMessageKind.STOP) {
        // 马上停掉在跑的后台实例，流程记终止
        stopRunningInstances(flow)
        const stopped = writeFlowInfo(flow, [{ layer: EFlowLayer.FLOW, action: EFlowWriteAction.UPDATE, data: { status: EFlowStatus.ABANDONED } }])
        return finish(['用户要求结束流程', ...(stopped.errors ?? [])])
      }
      if (read.kind === EUserMessageKind.PAUSE || read.pause) paused = true
      if (read.kind === EUserMessageKind.DOCS_FIXED) {
        const released = writeFlowInfo(flow, releaseHeldDocs(flow as IFlowInfo))
        if (!released.success) return finish(released.errors)
      }
      if (read.kind !== EUserMessageKind.CHANGE) continue
      // 等后台交回时一定有流程文件：临时流程信息只有首聊这一个主任务
      const changed = await applyChange(flow as IFlowInfo, read.content ?? '')
      if (!changed.success) return finish(changed.errors)
      notes.push(...(changed.errors ?? []))
      continue
    }
    const handled = await handle(back)
    if (!handled.success) return finish(handled.errors)
    notes.push(...(handled.errors ?? []))
    // 写完之后要停下的：流程保持写入后的状态，下次继续
    if (handled.stop) return finish([handled.stop])
  }
}

/** 返回时流程是进行中的，写在返回最后的那一句 */
const RESUME_HINT = '之后要接着做或者要提交，说「继续」重新进入流程'

/**
 * 模型执行：「内容」没给、或者读完是空的，从就近的历史对话和上下文里提取有意图的内容
 * @returns 提取到的内容；提取不到返回 undefined，照没有内容往下走
 */
declare function readRecentRequest(): string | undefined

/**
 * 模型执行：从「内容」识别用户的意图，可能不止一种，各种意图的说明见 EEntryIntent
 *  - 新需求还是变更，看和当前分支上已有的流程是不是同一个需求
 *  - 无不和别的一起出现：内容、历史对话和上下文都识别不出时才是无
 *  - 新需求和终止或结束一起说的，带上属于新需求的那部分内容
 * @param flow 当前分支的流程信息；没有流程文件时不传
 * @param content 入口读好的「内容」；没有时不传
 * @returns 见 IEntryIntentResult
 */
declare function readEntryIntents(flow: IFlowInfo | undefined, content?: string): IEntryIntentResult

/**
 * 模型执行：一句话里既说了终止或结束、又说了变更或者继续，问用户是否终止当前流程，等到实际答复
 * @returns 终止为 true
 */
declare function askStopFlow(): Promise<boolean>

/**
 * 模型执行：没带内容进来、识别不出意图，当前分支也没有流程文件，问用户这次要做什么，等到实际答复
 * @returns 用户的答复；用户什么都不做时返回 undefined
 */
declare function askWhatToDo(): Promise<string | undefined>

/**
 * 模型执行：看这条流程还没收回来的后台任务：轮次是已派发、实例还在跑的，和实例已经交回、返回还没处理的都算；轮次是已派发、实例已经不在、上下文里也没有它的返回的（之前中断留下的）不算，已经交给结果处理、处理要求中断的那份返回也不算，见 findReturnedResult
 * @param flow 流程信息，按已派发的轮次和实例 ID 找
 * @returns 还没收回来的任务和轮次，一轮一项，写成「<任务名> 的第 <轮次序号> 轮」；没有时为空数组
 */
declare function listRunningRounds(flow: TRunFlowInfo): string[]

/**
 * 一句话里有几种意图时，按先后收成要执行的那一种：
 *  1. 暂停和别的一起说：先去掉暂停，按剩下的执行到流程文件写完，再暂停
 *  2. 终止或结束和变更、继续一起说：问用户是否终止当前流程；终止的去掉变更、继续，不终止的去掉终止或结束
 *  3. 新需求和终止或结束一起说：先终止，再拿属于新需求的那部分内容开新需求
 *  4. 新需求和变更、继续一起说，继续和变更一起说：整份内容按变更
 * @param intents 识别出的意图
 * @returns - intent: 要执行的意图
 *          - pause: 执行完再暂停为 true
 *          - stop_first: 先终止当前流程再执行为 true，只有新需求会带
 */
async function settleEntryIntents(intents: EEntryIntent[]): Promise<{ intent: EEntryIntent; pause: boolean; stop_first: boolean }> {
  // 暂停和别的一起说：先去掉暂停
  const pause = intents.includes(EEntryIntent.PAUSE) && intents.length > 1
  let rest = pause ? intents.filter((item) => item !== EEntryIntent.PAUSE) : [...intents]
  const has = (intent: EEntryIntent): boolean => rest.includes(intent)
  // 终止或结束和变更、继续一起说：问用户
  if (has(EEntryIntent.STOP) && (has(EEntryIntent.CHANGE) || has(EEntryIntent.CONTINUE))) {
    const stops = await askStopFlow()
    rest = rest.filter((item) => (stops ? item !== EEntryIntent.CHANGE && item !== EEntryIntent.CONTINUE : item !== EEntryIntent.STOP))
  }
  // 新需求和终止或结束一起说：先终止，再开新需求
  if (has(EEntryIntent.NEW) && has(EEntryIntent.STOP)) return { intent: EEntryIntent.NEW, pause, stop_first: true }
  // 剩下还有几种的（新需求、继续、变更之间）：按变更
  return { intent: rest.length > 1 ? EEntryIntent.CHANGE : rest[0], pause, stop_first: false }
}

/**
 * 入口就说终止或结束：
 *  - 没有流程文件：没有要停的，按终止返回
 *  - 进行中：在跑的后台实例马上停掉、不等它做完，被停掉的轮次保持已派发，做到一半的改动不还原；流程记终止
 *  - 已完成、已终止：什么都不做
 * @param flow 当前分支的流程信息；没有流程文件时不传
 * @returns 停下的原因，带上没写上的异常；什么都不做时为空数组
 */
function stopFlowAtEntry(flow?: IFlowInfo): string[] {
  if (!flow) return ['用户要求结束流程']
  if (flow.status !== EFlowStatus.ACTIVE) return []
  // 进行中：马上停掉在跑的后台实例，流程记终止
  stopRunningInstances(flow)
  const { errors } = writeFlowInfo(flow, [{ layer: EFlowLayer.FLOW, action: EFlowWriteAction.UPDATE, data: { status: EFlowStatus.ABANDONED } }])
  return ['用户要求结束流程', ...(errors ?? [])]
}

/**
 * 读分支上最新的流程文件组装流程进度；文件在但读不了、结构不对的，流程进度写读不了
 * @param branch 分支
 * @param errors 返回时才发现读不了的，追加原因
 * @returns 流程进度
 */
function readFlowProgress(branch: string, errors: string[]): IFlowProgressInfo {
  const { flow, error } = readFlowInfo(branch)
  if (!error) return buildFlowProgress(flow)
  errors.push(error)
  return { status: 'unreadable' }
}

/**
 * 返回时流程是进行中的，最后带上 RESUME_HINT；入口自己停下和往下执行停下共用
 * @param result 返回
 * @returns 带上之后的返回
 */
function withResumeHint(result: IFlowRunResult): IFlowRunResult {
  return result.progress.status === EFlowStatus.ACTIVE ? { ...result, resume_hint: RESUME_HINT } : result
}

/**
 * 入口自己停下时的返回：流程进度读当前分支最新的流程文件，不在 git 仓库里、取不到当前分支的按没有；当前分支有进行中的流程时照样带上 RESUME_HINT
 * @param errors 停下的原因；什么都不做时给空数组
 * @returns 见 IFlowRunResult
 */
function buildEntryStop(errors: string[]): IFlowRunResult {
  const progress: IFlowProgressInfo = isGitRepo() && getCurrentBranch() ? readFlowProgress(getCurrentBranch(), errors) : { status: 'none' }
  return withResumeHint({ progress, ...(errors.length > 0 ? { errors } : {}) })
}

/**
 * 入口：读「内容」，再从识别意图开始走，见 routeEntry
 *  - 读「内容」：每一个值是路径就读文件，是内容就直接用，多个值按先后拼成一份；路径不存在、不是文件、没有读权限、内容为空的算读不到，有一个读不到就停下
 *  - 内容没给或者是空的：从就近的历史对话和上下文里提取，提取不到的照没有内容往下走
 *  - 不在 git 仓库里、取不到当前分支（detached HEAD）：停下
 *  - 入口自己停下的返回见 buildEntryStop
 * @param content 「内容」：这次要做的事，文件路径或者内容，可以给多个；没给时不传
 * @returns 见 IFlowRunResult
 */
export async function startFlow(content?: string | string[]): Promise<IFlowRunResult> {
  // 读「内容」：有一个路径读不到就停下
  const read = resolveFileContent(content, { strict_file: true })
  if (read.errors.length > 0) return buildEntryStop(['读取内容异常', ...read.errors])
  // 内容没给或者是空的：从就近的历史对话和上下文里提取
  const request = read.content ?? readRecentRequest()
  // 当前分支：不在 git 仓库里、取不到的停下
  if (!isGitRepo() || !getCurrentBranch()) return buildEntryStop(['获取进度异常：不在 git 仓库里，或者取不到当前分支'])
  return routeEntry(request)
}

/**
 * 从识别意图开始走：看当前分支的流程进度、识别意图，按意图和流程进度走到 runFlow
 *  - 入口读好「内容」之后从这里走；用户答了别的内容的（没有流程文件时问切分支还是开新流程、问这次要做什么）也回到这里，拿答的内容重新识别，不再当成路径读
 *  - 流程文件在但读不了、结构不对：停下，原因写清哪里不对，流程进度写读不了
 *  - 几种意图一起说的先收成一种，见 settleEntryIntents
 *  - 终止或结束：见 stopFlowAtEntry；和新需求一起说的，终止的结果告诉用户、不返回，再拿属于新需求的那部分内容开新需求
 *  - 暂停：进行中的不接中断的轮次、不派新的，等在跑的后台任务返回、照常处理，已经交回还没处理的也处理完，都收回来了停下，见 runFlow 的 pause_after；没有流程文件、已完成、已终止的什么都不做
 *  - 新需求：进行中、还有后台任务没收回来的不开新流程，告诉用户原因，接着执行当前流程；其余从首聊开始
 *  - 无、没有流程文件：问这次要做什么，按回复重新识别意图
 *  - 继续：这个会话里首聊确认后切分支没成功的，带上那一次聊好的返回再切一次，见 findUnswitchedFirstDiscuss；暂停、新需求开不了接着执行当前流程的不看这一次
 *  - 其余（继续、变更、有流程文件的无）：按意图进 runFlow，流程进度各种情况见 openFlow
 * @param content 入口读好的「内容」，或者用户答的别的内容；没有时不传
 * @param pause_before 之前一起说过暂停、答了别的内容回到这里的为 true：这一次识别出的意图执行完照样暂停
 * @returns 见 IFlowRunResult
 */
async function routeEntry(content?: string, pause_before?: true): Promise<IFlowRunResult> {
  let request = content
  while (true) {
    // 流程进度：读当前分支的流程文件，文件在但读不了、结构不对的停下
    const { flow, error } = readFlowInfo(getCurrentBranch())
    if (error) return { progress: { status: 'unreadable' }, errors: [error] }
    // 识别意图，几种一起说的收成一种
    const found = readEntryIntents(flow, request)
    const { intent, pause: said_pause, stop_first } = await settleEntryIntents(found.intents)
    // 之前一起说过暂停的接着算
    const pause = said_pause || pause_before === true
    // 终止或结束
    if (intent === EEntryIntent.STOP || stop_first) {
      const stopped = stopFlowAtEntry(flow)
      if (!stop_first || flow?.status === EFlowStatus.ACTIVE) return buildEntryStop(stopped)
      // 和新需求一起说的：终止的结果告诉用户，不返回，再开新需求
      if (stopped.length > 0) showToUser(`当前流程已终止：${stopped.join('；')}`)
      request = found.new_content ?? request
    }
    // 暂停：进行中的才有要等的
    if (intent === EEntryIntent.PAUSE) return flow?.status === EFlowStatus.ACTIVE ? runFlow(EFlowEntry.CONTINUE, undefined, true) : buildEntryStop([])
    // 新需求：进行中、还有后台任务在跑的不开新流程，接着执行当前流程
    if (intent === EEntryIntent.NEW) {
      const running = flow?.status === EFlowStatus.ACTIVE ? listRunningRounds(flow) : []
      if (running.length === 0) return runFlow(EFlowEntry.NEW, request, pause || undefined)
      showToUser(`当前流程还有任务在跑：${running.join('、')}，等它做完或者终止当前流程后再开新需求`)
      return runFlow(EFlowEntry.CONTINUE, undefined, pause || undefined)
    }
    // 无、没有流程文件：问这次要做什么，按回复重新识别意图
    if (intent === EEntryIntent.NONE && !flow) {
      const reply = await askWhatToDo()
      if (!reply) return buildEntryStop(['用户没有说这次要做什么'])
      request = reply
      continue
    }
    // 变更
    if (intent === EEntryIntent.CHANGE) return runFlow(EFlowEntry.CHANGE, request, pause || undefined)
    // 继续：这个会话里首聊确认后切分支没成功的，带上那一次聊好的返回再切一次；只有用户说继续才看，暂停、接着执行当前流程不看
    if (intent === EEntryIntent.CONTINUE) return runFlow(EFlowEntry.CONTINUE, undefined, pause || undefined, findUnswitchedFirstDiscuss())
    // 有流程文件的无
    return runFlow(EFlowEntry.NONE, undefined, pause || undefined)
  }
}
