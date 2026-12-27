/** @module 一轮做完之后加下一步的轮次，三个档位共用：实现都做完、代码在上一次执行测试之后改过的加执行测试，执行测试通过加 CR，CR 通过加写总结（简单档没有，直接加提交推送），写文档都做完加写总结，写总结做完加提交推送；清单里没有的用到哪个当场建哪个，简单档的执行测试例外，默认不排，清单里没有、也不用测的不建。各技能的返回处理在这一轮做完、没有要返修的时候调；用户补的用例、整个不用测、撤掉之后补下一步的也在这里 */

import { EFlowRank, ERoundStatus, ETaskStatus, IFlowInfo, ITaskItem, TParamValue } from '../../types/common'
import { EImplementScene } from '../../types/implement'
import {
  EFlowLayer,
  EFlowRecordKind,
  EFlowWriteAction,
  IHandleWriteResult,
  INewTaskItem,
  IProjectContentItem,
  IRoundResultItem,
  TFlowWriteItem,
} from '../../types/start-flow'
import { applyFlowWrites } from '../start-flow'
import {
  buildCommitTask,
  buildReviewTask,
  buildRunTestTask,
  getArrangedWait,
  isAppendedRound,
  isImplementKey,
  isTestNeeded,
  isWriteKey,
  readContextContent,
  SCENE_ORDER,
} from './arrange-tasks'
import {
  appendPreviewRound,
  buildNextWait,
  cancelRound,
  changeRunningRound,
  collectFlowSchemes,
  getContent,
  getHoldReason,
  isWaitingOn,
  NEXT_STEP_KEYS,
  replaceContent,
  toTaskItem,
  updateRoundParams,
} from './affect-tasks'
import {
  buildRecordWrites,
  clearFailure,
  findQueuedRound,
  formatDeclineReason,
  formatDeclineRecord,
  hasPendingRound,
  isCheckDeclined,
  isUnusedTask,
  PROMPT_REF,
} from './common'
import { buildNextContent, collectSettledParts, fillSettledParts, readPartKind } from './settle-parts'

/** 实现返回里有自测脚本时，执行测试第 1 轮的「要求」 */
const REUSE_SCRIPT_RULE = '现有自测脚本逻辑符合用例要求时不新建脚本，也可以修改自测脚本逻辑来减少编写脚本的工作量，不重复造轮子'

/**
 * 模型执行：看某个任务最近一轮派出之后，代码改过没有：那之后有实现的轮次返回过改动的文件（implement 返回里的 changed_files，没有改动就不返回）
 *  - 看 CR 时，那之后执行测试返回过项目内的测试文件（返回里的 local_test_files，新增、修改的都算，撤掉用例时去掉的也算）的也算改过，可以从流程文件里提交推送、CR 的入参看出改过哪些文件；流程目录 .coding-flow/ 不算。看执行测试时只看实现
 *  - 换会话之后看不准的算改过；这个任务一轮都没派出过的也算改过
 * @param flow 流程信息
 * @param key 执行测试或者 CR
 * @returns 改过为 true
 */
declare function hasCodeChangedSince(flow: IFlowInfo, key: 'run_test' | 'code_review'): boolean

/**
 * 模型执行：看上一次执行测试派出之后，实现有没有修缺陷（bug-fix）的轮次返回过；那之后的各轮都看，不只看最后返回的那一轮
 *  - 执行测试一轮都没派出过的，从头看
 * @param flow 流程信息
 * @returns 有为 true
 */
declare function hasBugFixSinceTest(flow: IFlowInfo): boolean

/**
 * 模型执行：看 CR 最近一次返回的是不是通过：通过、跳过 CR、用户选了跳过进入提交的都算；不通过的、一轮都没返回过的为 false
 *  - 不通过之后，用户说意见都不改了的也算通过：给实现的那一轮因此取消了，或者正在跑的收到消息不改了；实现自己把意见全判成误判的不算
 * @param flow 流程信息
 * @returns 通过为 true
 */
declare function isLastReviewPassed(flow: IFlowInfo): boolean

/**
 * 模型执行：看这条流程有没有往项目里写过文件：实现返回过改动的文件，或者执行测试返回过项目内的测试文件（返回里的 local_test_files，新增、修改的都算）；流程目录 .coding-flow/ 不算
 *  - 换会话之后看不准的算写过；可以从流程文件里提交推送、CR 的入参看出改过哪些文件
 * @param flow 流程信息
 * @returns 写过为 true
 */
export declare function hasProjectFileChanged(flow: IFlowInfo): boolean

/**
 * 模型执行：看流程最近一次做完（提交）、重新打开之后（已完成的流程上又提了变更、补了用例、补了要审的一处），写文档、实现、执行测试、CR 有没有轮次派出过，做完的、在跑的都算；讨论不算
 *  - 从最近一次做完算起，更早那几次重新打开之后派出过的不算
 *  - 没有重新打开过的算有
 *  - 换会话之后，拿流程文件上一次提交进 git 的内容和现在的比，看写文档、实现、执行测试、CR 多没多出派出过的轮次；比不了的算有
 * @param flow 流程信息
 * @returns 有为 true
 */
declare function hasDispatchedSinceReopen(flow: IFlowInfo): boolean

/**
 * 模型执行：看实现各轮的返回里有没有自测脚本，按「自测脚本列表」这个名字找
 * @param flow 流程信息
 * @returns 有为 true
 */
declare function hasSelfTestScripts(flow: IFlowInfo): boolean

/**
 * 模型执行：给执行测试追加的那一轮的内容，一条一项，只写下面这几样，不重写方案、不重写实例已经知道的用例清单：
 *  1. 这次实现的改动，只测相关的，无关的不重测；执行测试一轮都没派出过的，写每个项目的实现结果，写法见 collectSettledParts
 *  2. 哪个问题被判为误报和原因；误报由执行测试自己核对，主会话不裁决
 *  3. 上次没执行到的用例：冒烟中断没执行的、阻塞的
 *  4. 卡点解决了的无法验证用例和怎么解决的
 *  - 执行测试一轮都没派出过，而且没聊过需求、技术、测试方案的（只聊 CR 的流程里 CR 意见改了代码）：验收依据就是 CR 意见和实现对它的处理，一起写上
 *  - 没有的那一样不写；接进还没派出的那一轮时，那一轮里已经写了的不再写
 * @param flow 流程信息
 * @returns 内容，一条一项
 */
declare function buildRetestContent(flow: IFlowInfo): string[]

/**
 * 模型执行：多个项目时，一个项目的实现做完，按技术方案里的接口约定看它和哪几个项目要对接，派给用接口的那一方，给出内容：和哪个项目对接、对接哪几个接口
 *  - 两边都写好了再对接：有一边还没写好的不给，等它做完再看；这时用接口的那一方可能就是刚做完的这个项目，派给它自己
 *  - 已经对接过、这次没有动到接口的不给
 * @param flow 流程信息
 * @param key 刚做完的实现任务
 * @param others 别的项目的实现任务
 * @returns 用接口的那一方和给它的内容，刚做完的这个项目、别的项目都可以；都不用对接时为空数组
 */
declare function findJointProjects(flow: IFlowInfo, key: string, others: string[]): IProjectContentItem[]

/**
 * 看任务做过没有：有派出过、已经返回的轮次，已取消的不算
 * @param task 任务；清单里没有时不传
 * @returns 做过为 true
 */
function isReturnedTask(task?: ITaskItem): boolean {
  return task?.items.some(({ status }) => status === ERoundStatus.DONE) ?? false
}

/**
 * 看实现还有没有没做完的轮次，全部实现任务都看：有的话不往下走，等它们都做完把各轮合起来再派执行测试
 * @param tasks 清单
 * @returns 有为 true
 */
function isImplementing(tasks: ITaskItem[]): boolean {
  return tasks.some((task) => isImplementKey(task.key) && hasPendingRound(task))
}

/**
 * 内容写进入参：只有一份写那一份，几份写成一组
 * @param content 内容，一份一项
 * @returns 入参里的内容
 */
function toContentParam(content: TParamValue[]): TParamValue {
  return content.length === 1 ? content[0] : content
}

/**
 * 看执行测试这一轮的内容里有没有实现结果的位置：写着代指，或者已经写了实现结果；没有的是只写了补的用例、接着测的用例的
 * @param content 内容，一份一项
 * @returns 有为 true
 */
function takesResult(content: TParamValue[]): boolean {
  return content.some((value) => value === PROMPT_REF || isImplementKey(readPartKind(value) ?? ''))
}

/**
 * 当场建一个任务：等待只写清单里有的任务，按排清单的写法，见 getArrangedWait；位置按实现、执行测试、CR、写总结、提交推送的先后，插在清单里排在它后面的第一个任务前面，后面没有的加在最后；同时放进清单，一批里后面的写入看得到
 *  - 清单里排在它后面的任务正在跑的（比如 CR 在跑时补的用例），也等它：执行测试、CR 一次只有一个在做
 *  - 清单里已经有、每一轮都取消了的（见 isUnusedTask）：在它上面追加这一轮，别的一样
 *  - 清单里排在它后面的任务有还没派出的轮次的，补上等它：那些轮次写等待时还没有这个任务；这个任务已经在等它们的不补，免得互相等
 * @param tasks 清单
 * @param data 新建的任务，一轮
 * @param rank 档位
 * @returns 写入
 */
function createTask(tasks: ITaskItem[], data: INewTaskItem, rank: EFlowRank): TFlowWriteItem[] {
  const later = NEXT_STEP_KEYS.slice(NEXT_STEP_KEYS.indexOf(data.key) + 1)
  const listed = tasks.some(({ key }) => key === data.key)
  const before = tasks.find(({ key }) => later.includes(key))?.key
  const running = tasks.filter(({ key, items }) => later.includes(key) && items.some(({ status }) => status === ERoundStatus.DOING))
  const wait = [
    ...getArrangedWait([...tasks.filter((task) => task.key !== data.key), data], data.key, rank),
    ...running.map(({ key }): `$${string}` => `$${key}`),
  ]
  const task_data: INewTaskItem = wait.length > 0 ? { ...data, items: data.items.map((round) => ({ ...round, wait })) } : data
  const added: TFlowWriteItem = listed
    ? appendPreviewRound(tasks, data.key, task_data.items[0])
    : { layer: EFlowLayer.TASK, action: EFlowWriteAction.ADD, data: task_data, ...(before ? { before } : {}) }
  if (!listed) tasks.splice(before ? tasks.findIndex(({ key }) => key === before) : tasks.length, 0, toTaskItem(task_data))
  // 排在后面、还没派出的轮次补上等它
  const own_wait = `$${data.key}` as const
  const waits = tasks
    .filter(({ key }) => later.includes(key) && !isWaitingOn(tasks, data.key, key))
    .flatMap(({ key, items }) =>
      items
        .filter((round) => round.status === ERoundStatus.TODO && !round.wait?.includes(own_wait))
        .map((round): TFlowWriteItem => {
          round.wait = [...(round.wait ?? []), own_wait]
          return { layer: EFlowLayer.ROUND, action: EFlowWriteAction.UPDATE, key, id: round.id, data: { wait: round.wait } }
        }),
    )
  return [added, ...waits]
}

/**
 * 执行测试、CR 用的方案里聊过的：照排清单的映射取，见 buildNextContent，只取方案，不取实现结果
 * @param flow 这一批写完之后的流程信息
 * @param tasks 清单，不算聊过的讨论任务先去掉
 * @param key 执行测试或者 CR
 * @returns 方案，一份一项；没有聊过的为空数组
 */
function readChattedSchemes(flow: IFlowInfo, tasks: ITaskItem[], key: string): TParamValue[] {
  return buildNextContent(flow, tasks, key).filter((value) => SCENE_ORDER.some((scene) => scene === readPartKind(value)))
}

/**
 * 当场建的执行测试、CR 用的方案：聊过的见 readChattedSchemes；对应的方案和替代的都没有的，由主会话从项目上下文和历史对话里读，见 readContextContent
 *  - 读不出的不写，执行测试按技能自己的默认做法，CR 按项目规范审
 * @param flow 这一批写完之后的流程信息
 * @param tasks 清单，不算聊过的讨论任务先去掉
 * @param key 执行测试或者 CR
 * @returns 方案，一份一项；没有时为空数组
 */
function buildCreatedSchemes(flow: IFlowInfo, tasks: ITaskItem[], key: string): TParamValue[] {
  const schemes = readChattedSchemes(flow, tasks, key)
  if (schemes.length > 0) return schemes
  const read = readContextContent(key)
  return read ? [read] : []
}

/**
 * 给下一步的任务加一轮
 *  - 清单里没有，或者每一轮都取消了的（见 isUnusedTask），当场建：
 *    - 执行测试：是第一次派，前面写上聊过的方案（见 readChattedSchemes），再接这次要测的，见 buildRetestContent
 *    - CR、提交推送：流程改过项目里的文件才建，没改过的不建，清单都已完成时流程结束。CR 的内容是方案加一个代指，见 buildCreatedSchemes，代指派出时换成实现总结和测试总结
 *  - 已经有一轮待派发的不另加：执行测试里没有实现结果的（补的用例、卡点解决后接着测的），把这次要测的接在后面；CR 里没有代指的，代码在上一次 CR 之后改过、上一次 CR 不通过的补一个代指，其余只审原来写的；写总结、提交推送的不动
 *  - 其余追加一轮，等待见 buildNextWait，执行测试只等还没做完的：执行测试只写这次要测的，不重写方案；CR、写总结、提交推送写代指，派出时整理
 * @param flow 这一批写完之后的流程信息，写入边算边放进它的清单
 * @param key 下一步的任务
 * @returns 写入
 */
function addNextRound(flow: IFlowInfo, key: string): TFlowWriteItem[] {
  const { tasks, rank, branch } = flow
  const task = tasks.find((item) => item.key === key)
  if (!task || isUnusedTask(task)) {
    if (key === 'run_test') {
      const schemes = readChattedSchemes(flow, tasks, key)
      return createTask(tasks, buildRunTestTask(toContentParam([...schemes, ...buildRetestContent(flow)]), rank), rank)
    }
    if (!hasProjectFileChanged(flow)) return []
    const data = key === 'code_review' ? buildReviewTask(toContentParam([...buildCreatedSchemes(flow, tasks, key), PROMPT_REF])) : buildCommitTask(branch)
    return createTask(tasks, data, rank)
  }
  // 已经有一轮待派发的
  const queued = findQueuedRound(task)
  if (queued) {
    const skill = queued.skill ?? task.skill
    const existing = getContent(queued.params, skill)
    const added =
      key === 'run_test' && !takesResult(existing)
        ? buildRetestContent(flow)
        : key === 'code_review' && !existing.includes(PROMPT_REF) && (hasCodeChangedSince(flow, key) || !isLastReviewPassed(flow))
          ? [PROMPT_REF]
          : []
    return added.length > 0 ? updateRoundParams([], key, queued, replaceContent(queued.params, skill, [...existing, ...added])) : []
  }
  // 追加一轮
  const { skill, params = [] } = task.items[0]
  const isPending = (name: string) => tasks.some((item) => item.key === name && item.status !== ETaskStatus.DONE)
  const wait = buildNextWait(tasks, key, rank).filter((name) => key !== 'run_test' || isPending(name.slice(1)))
  const next_params =
    key === 'run_test'
      ? [toContentParam(buildRetestContent(flow))]
      : key === 'flow_summary'
        ? replaceContent(params, skill ?? task.skill, [PROMPT_REF])
        : key === 'commit_push'
          ? buildCommitTask(branch).items[0].params
          : [PROMPT_REF]
  return [appendPreviewRound(tasks, key, { ...(skill ? { skill } : {}), ...(wait.length > 0 ? { wait } : {}), params: next_params })]
}

/**
 * 有别的项目的，一个项目的实现做完时看要不要对接，要的给用接口的那一方追加一轮 joint，不等谁，可能就是刚做完的这个项目，见 findJointProjects；刚做完的这一轮就是对接的不再看。不设单独的联调任务，实现和对接都做完才测
 * @param flow 这一批写完之后的流程信息，写入边算边放进它的清单
 * @param item 刚做完的这一轮
 * @returns 写入
 */
function addJointRounds(flow: IFlowInfo, { key, id }: Pick<IRoundResultItem, 'key' | 'id'>): TFlowWriteItem[] {
  const { tasks, branch } = flow
  const others = tasks.filter((task) => isImplementKey(task.key) && task.key !== key && !isUnusedTask(task)).map((task) => task.key)
  const [scene] = tasks.find((task) => task.key === key)?.items.find((round) => round.id === id)?.params ?? []
  if (others.length === 0 || scene === EImplementScene.JOINT) return []
  return findJointProjects(flow, key, others).map(({ key: name, content }) =>
    appendPreviewRound(tasks, name, { params: [EImplementScene.JOINT, toContentParam(content), branch] }),
  )
}

/**
 * 实现做完之后；还有没做完的轮次的（待派发、已派发，已取消的不算）不往下走，等都做完
 *  - 多个项目的先看要不要对接，见 addJointRounds
 *  - 执行测试有一轮待派发的：代指换成各项目的实现结果（各轮合起来），见 fillSettledParts；是排清单时排的那一轮、实现返回里有自测脚本的，「要求」写上复用自测脚本；没有实现结果的接上这次要测的，见 addNextRound；CR 的代指这时不动，派出时汇总
 *  - 要回归：上一次执行测试之后修过缺陷的一定加，代码一行没改也加，见 hasBugFixSinceTest；别的代码改过才加，清单里没有执行测试的看上一次 CR 之后
 *  - 用户说过整个不用测的不回归，说过整个不用审的不再审，见 isCheckDeclined；清单里没有这个任务的也看
 *  - 简单档清单里没有执行测试的（没排过，或者每一轮都取消了）：执行测试默认不排，这时也不当场建，不回归；动了业务逻辑或者调用者主动要求测的才建，见 isTestNeeded，方案取最新的，后来的变更算在里面；变更时补了用例的那时已经建了，见 addSupplementTask
 *  - 不回归：上一次 CR 不通过的（意见全被判成误判）直接再审；其余照执行测试做完往下走，见 addAfterTest
 * @param flow 这一批写完之后的流程信息，写入边算边放进它的清单
 * @param item 刚做完的这一轮；没有实现做完、只是撤掉之后补下一步的不传
 * @returns 写入
 */
function addAfterImplement(flow: IFlowInfo, item?: Pick<IRoundResultItem, 'key' | 'id'>): TFlowWriteItem[] {
  const { tasks } = flow
  const taskOf = (key: string) => tasks.find((task) => task.key === key)
  if (item && hasPendingRound(taskOf(item.key))) return []
  const joints = item ? addJointRounds(flow, item) : []
  if (joints.length > 0 || isImplementing(tasks)) return joints
  const test = taskOf('run_test')
  const review = taskOf('code_review')
  const queued = findQueuedRound(test)
  // 执行测试有一轮待派发：换上实现结果
  if (test && queued) {
    const implement_keys = tasks.filter((task) => isImplementKey(task.key) && !isUnusedTask(task)).map(({ key }) => key as `implement${string}`)
    const filled = takesResult(getContent(queued.params, test.skill)) ? fillSettledParts(flow, tasks, collectSettledParts(flow, implement_keys)) : []
    const added = addNextRound(flow, test.key)
    const reuse = !isAppendedRound(test, queued) && hasSelfTestScripts(flow)
    return [...filled, ...added, ...(reuse ? updateRoundParams([], test.key, queued, [(queued.params ?? [])[0], REUSE_SCRIPT_RULE]) : [])]
  }
  // 简单档清单里没有执行测试、也不用排的：不回归
  const skips_test = flow.rank === EFlowRank.SIMPLE && isUnusedTask(test) && !isTestNeeded(collectFlowSchemes(flow, []))
  // 要回归
  const changed = hasCodeChangedSince(flow, isUnusedTask(test) && !isUnusedTask(review) ? 'code_review' : 'run_test')
  if (!skips_test && !isCheckDeclined(flow, 'run_test', test) && (changed || hasBugFixSinceTest(flow))) return addNextRound(flow, 'run_test')
  // 不回归：上一次 CR 不通过的直接再审
  if (!isUnusedTask(review) && !isLastReviewPassed(flow) && !isCheckDeclined(flow, 'code_review', review)) return addNextRound(flow, 'code_review')
  return addAfterTest(flow)
}

/**
 * 执行测试做完、往下走（通过、跳过测试、用户选了跳过进入 CR）：
 *  - 实现还有没做完的轮次的不往下走
 *  - 用户说过整个不用审的（见 isCheckDeclined）：不审，照 CR 做完往下走
 *  - 清单里没有 CR、CR 有一轮待派发、上一次 CR 派出之后代码改过、上一次 CR 不通过的（意见全被判成误判）：加 CR，见 addNextRound
 *  - 其余照 CR 做完往下走，见 addAfterReview
 * @param flow 这一批写完之后的流程信息
 * @returns 写入
 */
function addAfterTest(flow: IFlowInfo): TFlowWriteItem[] {
  if (isImplementing(flow.tasks)) return []
  const review = flow.tasks.find(({ key }) => key === 'code_review')
  if (isCheckDeclined(flow, 'code_review', review)) return addAfterReview(flow)
  const to_review = isUnusedTask(review) || findQueuedRound(review) !== undefined || hasCodeChangedSince(flow, 'code_review') || !isLastReviewPassed(flow)
  return to_review ? addNextRound(flow, 'code_review') : addAfterReview(flow)
}

/**
 * CR 做完、写文档都做完往下走：写总结；写总结停派的它做不完，提交推送一起加，确认提交时展示总结的内容和停派的原因；简单档没有写总结，直接加提交推送；实现还有没做完的轮次的不往下走
 * @param flow 这一批写完之后的流程信息
 * @returns 写入
 */
function addAfterReview(flow: IFlowInfo): TFlowWriteItem[] {
  const { tasks } = flow
  if (isImplementing(tasks)) return []
  const summary = tasks.find(({ key }) => key === 'flow_summary')
  return [
    ...(summary ? addNextRound(flow, summary.key) : []),
    ...(!summary || getHoldReason(tasks, summary) !== undefined ? addNextRound(flow, 'commit_push') : []),
  ]
}

/**
 * 一轮做完、没有要返修时，给出下一步要加的写入，各技能的返回处理调；不通过的不在这里加，由调用方给实现追加
 *  - 在这一批写完之后的清单上看，这一轮记已返回也算进去
 *  - 实现见 addAfterImplement，执行测试见 addAfterTest，CR 见 addAfterReview，写总结加提交推送
 *  - 写文档：写文档都做完，实现、执行测试、CR 也都做完的，照 CR 做完往下走
 * @param flow 流程信息，只读
 * @param item 刚做完的这一轮
 * @param write_list 这一批里已有的写入
 * @returns 下一步要加的写入；不用加时为空数组
 */
export function addNextRounds(flow: IFlowInfo, item: Pick<IRoundResultItem, 'key' | 'id'>, write_list: TFlowWriteItem[]): TFlowWriteItem[] {
  const { key, id } = item
  // 这一批写完之后的清单，这一轮记已返回写在最前面
  const draft = structuredClone(flow)
  applyFlowWrites(draft, [{ layer: EFlowLayer.ROUND, action: EFlowWriteAction.UPDATE, key, id, data: { status: ERoundStatus.DONE } }, ...write_list])
  if (isImplementKey(key)) return addAfterImplement(draft, item)
  if (key === 'run_test') return addAfterTest(draft)
  if (key === 'code_review') return addAfterReview(draft)
  if (key === 'flow_summary') return addNextRound(draft, 'commit_push')
  if (!isWriteKey(key)) return []
  const before = draft.tasks.filter((task) => isWriteKey(task.key) || isImplementKey(task.key) || ['run_test', 'code_review'].includes(task.key))
  return before.every((task) => task.status === ETaskStatus.DONE || getHoldReason(draft.tasks, task) !== undefined) ? addAfterReview(draft) : []
}

/**
 * 用户补的用例、要 CR 审的那处，清单里没有任务能接的（任务每一轮都取消了的也算），当场建对应的任务：补的用例建执行测试，要审的那处建 CR；写变更时调
 *  - 内容：方案见 buildCreatedSchemes，这次变更当场加的讨论任务不算聊过，里面就是补的这处；再写补的内容；CR 最后加一个代指，派出时换成实现总结和测试总结
 *  - 补的又说不要了的，见 isSupplementDropped
 *  - 执行测试不写代指：实现还有没做完的，做完时把这次要测的接在后面，见 addNextRound；已经做完的，这一批写完时接，见 addUncheckedChange
 *  - 等待和位置见 createTask；做完之后照现有的往下走，见 addNextRounds
 * @param flow 这一批写完之后的流程信息，建的任务放进它的清单
 * @param key 建哪个任务
 * @param content 补的内容，一条一项
 * @param new_discuss_keys 这次变更当场加的讨论任务
 * @returns 写入
 */
export function addSupplementTask(flow: IFlowInfo, key: 'run_test' | 'code_review', content: string[], new_discuss_keys: string[] = []): TFlowWriteItem[] {
  const schemes = buildCreatedSchemes(
    flow,
    flow.tasks.filter((task) => !new_discuss_keys.includes(task.key)),
    key,
  )
  const data =
    key === 'run_test'
      ? buildRunTestTask(toContentParam([...schemes, ...content]), flow.rank)
      : buildReviewTask(toContentParam([...schemes, ...content, PROMPT_REF]))
  return createTask(flow.tasks, data, flow.rank)
}

/** 正在跑的执行测试、CR 整轮不用做了，消息里写的交回办法：原因照跳过测试、跳过 CR 认的写，返回后照常往下走 */
const DECLINE_RETURNS = {
  run_test: '整轮不用测了：停下交回，按中断返回，原因写「没有可执行的用例」',
  code_review: '整轮不用审了：停下交回，按中断返回，原因写「没有可执行的审查项」',
}

/**
 * 用户说这次整个不用测、不用审：给执行测试、CR 各看一次，写变更时调，在这一批别的写入都算完之后
 *  - 正在跑的：入参写成不用做了，写入之后给那个实例发消息，让它停下交回；消息发不出去的不追加，它照常做完
 *  - 还没派出的轮次：都取消，记进未按方案执行由调用方按取消的轮次写，见 buildSkippedRecords
 *  - 没有还没派出的轮次：不加轮次，清单里没有这个任务的也不建，只把这句话记进未按方案执行
 *  - 之后不再加回归、再审，管到什么时候见 isCheckDeclined
 * @param tasks 清单，写入边算边放进去
 * @param key 执行测试或者 CR
 * @param content 用户的意思，一条一项
 * @returns 写入，和要发的消息
 */
export function declineCheck(tasks: ITaskItem[], key: 'run_test' | 'code_review', content: string[]): IHandleWriteResult {
  const write_list: TFlowWriteItem[] = []
  const notices: IHandleWriteResult['notices'] = []
  const listed = tasks.find((task) => task.key === key)
  const running = listed?.items.find(({ status }) => status === ERoundStatus.DOING)
  // 正在跑的：发消息让它停下交回
  if (listed && running) {
    const { write, notice } = changeRunningRound(listed, running, [...content, DECLINE_RETURNS[key]], content)
    write_list.push(write)
    notices.push(notice)
  }
  const reason = formatDeclineReason(content)
  // 没有还没派出的：不加轮次，只记进未按方案执行
  if (!listed || !findQueuedRound(listed)) write_list.push(...buildRecordWrites(EFlowRecordKind.UNEXECUTED, [formatDeclineRecord(key, reason)]))
  // 还没派出的都取消
  else write_list.push(...listed.items.filter(({ status }) => status === ERoundStatus.TODO).flatMap((round) => cancelRound(listed, round, reason)))
  return notices.length > 0 ? { write_list, notices } : { write_list }
}

/**
 * 改回去、说不要了、不用测了、不用审了，把实现、执行测试、CR 还没派出的轮次取消之后，补上该做的下一步，写变更时调
 *  - 只在这一批取消了这几个任务的轮次、实现因此没有没做完的轮次时补：之前返回的轮次因为后面还有没做完的，没有往下加
 *  - 取消的不是实现、执行测试还有没派出的：不补，它返回时往下加
 *  - 流程做完重新打开之后一轮都没派出过：流程是停着的，不补，不问提交，回到已完成；派出过的照清单往下走，项目没有改动也走到提交，见 hasDispatchedSinceReopen
 *  - 执行测试、CR 正在跑的不补，它返回时往下加
 *  - 实现做过的：照实现做完之后的规则，见 addAfterImplement；用户说整个不用测、不用审而取消的不加回来，见 isCheckDeclined
 *  - 取消的是给实现的 CR 意见、上一次 CR 因此算通过的（见 isLastReviewPassed）：CR 连着没通过的次数清零
 *  - 实现一轮都没做过的：执行测试、CR 还有没派出的不补，照清单走；有返回过的照执行测试做完往下走，见 addAfterTest；都没有返回过的不补
 * @param flow 流程信息，只读
 * @param write_list 这一批里已有的写入
 * @returns 下一步要加的写入；不用补时为空数组
 */
export function addAfterCancel(flow: IFlowInfo, write_list: TFlowWriteItem[]): TFlowWriteItem[] {
  const canceled = write_list.flatMap((item) =>
    item.layer === EFlowLayer.ROUND && item.action === EFlowWriteAction.UPDATE && item.data.status === ERoundStatus.CANCELED ? [item] : [],
  )
  const implement = canceled.findLast(({ key }) => isImplementKey(key))
  if (!implement && !canceled.some(({ key }) => key === 'run_test' || key === 'code_review')) return []
  const draft = structuredClone(flow)
  applyFlowWrites(draft, write_list)
  const { tasks } = draft
  const [test, review] = ['run_test', 'code_review'].map((name) => tasks.find(({ key }) => key === name))
  // 实现还有没做完的轮次，或者执行测试、CR 正在跑：等它们返回
  if (isImplementing(tasks)) return []
  if ([test, review].some((task) => task?.items.some(({ status }) => status === ERoundStatus.DOING))) return []
  if (!implement && hasPendingRound(test)) return []
  // 重新打开之后一轮都没派出过：流程是停着的，不往下走
  if (!hasDispatchedSinceReopen(draft)) return []
  const cleared = implement && review && isLastReviewPassed(draft) ? clearFailure(review) : []
  if (tasks.some((task) => isImplementKey(task.key) && isReturnedTask(task))) return [...cleared, ...addAfterImplement(draft, implement)]
  // 实现一轮都没做过：看执行测试、CR 走到哪了
  if (hasPendingRound(test) || hasPendingRound(review)) return cleared
  return [...cleared, ...(isReturnedTask(test) || isReturnedTask(review) ? addAfterTest(draft) : [])]
}

/**
 * 变更给执行测试、CR 新加了一轮（补的用例、要审的那处、又说要测要审）、前面的任务已经都做完的：把还没测过、没审过的改动接在后面，和前面的做完时接上的一样，见 addNextRound
 *  - 实现还有没做完的不接，做完时接，见 addAfterImplement；实现一轮都没返回过的没有可接的
 *  - 执行测试：上一次派出之后代码没改过、也没修过缺陷的不接，只测补的
 *  - CR：执行测试还有没做完的不接，做完时接，见 addAfterTest；CR 正在跑的不接，它派出之后没有别的改动；上一次派出之后代码没改过、上一次也通过的不接，只审要审的那处
 * @param flow 写之前的流程信息，只读
 * @param draft 这一批写完之后的流程信息，写入边算边放进它的清单
 * @returns 写入；不用接时为空数组
 */
export function addUncheckedChange(flow: IFlowInfo, draft: IFlowInfo): TFlowWriteItem[] {
  const taskOf = ({ tasks }: IFlowInfo, name: string) => tasks.find(({ key }) => key === name)
  // 这一批新加的、还没派出的一轮
  const hasNewRound = (key: string) => {
    const queued = findQueuedRound(taskOf(draft, key))
    return queued !== undefined && !taskOf(flow, key)?.items.some(({ id }) => id === queued.id)
  }
  if (isImplementing(draft.tasks) || !draft.tasks.some((task) => isImplementKey(task.key) && isReturnedTask(task))) return []
  const test = hasNewRound('run_test') && (hasCodeChangedSince(draft, 'run_test') || hasBugFixSinceTest(draft)) ? addNextRound(draft, 'run_test') : []
  const is_reviewing = taskOf(draft, 'code_review')?.items.some(({ status }) => status === ERoundStatus.DOING)
  const review = hasNewRound('code_review') && !is_reviewing && !hasPendingRound(taskOf(draft, 'run_test')) ? addNextRound(draft, 'code_review') : []
  return [...test, ...review]
}
