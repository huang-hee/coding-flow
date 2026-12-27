/** @module 一轮的内容由哪几部分组成，一部分定了之后换掉用到它的、还没派出的轮次里对应的代指：讨论、出稿的返回处理调，实现结果由加下一步的调；下一步加的轮次也按这个写内容 */

import { EFlowRank, ERoundStatus, ESkillName, ETaskStatus, IFlowInfo, IRoundItem, ITaskItem, TParamValue, TRunFlowInfo } from '../../types/common'
import { EDiscussScene } from '../../types/deep-discuss'
import { IContentPartItem, TContentPartKind, TFlowWriteItem } from '../../types/start-flow'
import {
  DISCUSS_KEYS,
  getContentScenes,
  getImplementStage,
  getSimpleContentScenes,
  getWriteScene,
  isAppendedRound,
  isImplementKey,
  SCENE_NAMES,
  SCENE_ORDER,
  WRITE_SPEC_KEY,
} from './arrange-tasks'
import { getContent, replaceContent, updateRoundParams } from './affect-tasks'
import { isUnusedTask, PROMPT_REF } from './common'

/** 设计稿清单开头的标记 */
const DESIGN_MARK = '设计稿：'

/** 实现结果开头的标记：简单档写「实现结果：」，每个项目的写「<项目名> 的实现结果：」 */
const IMPLEMENT_MARK = '实现结果：'

/**
 * 取一部分开头的标记，后面换行接内容；方案的标记和 formatSchemes 一样
 * @param kind 哪一部分
 * @returns 标记
 */
function getPartMark(kind: TContentPartKind): string {
  if (SCENE_ORDER.includes(kind as EDiscussScene)) return `${SCENE_NAMES[kind as EDiscussScene]}方案：`
  if (kind === 'design') return DESIGN_MARK
  return kind === 'implement' ? IMPLEMENT_MARK : `${kind.slice('implement_'.length)} 的${IMPLEMENT_MARK}`
}

/**
 * 把一部分写成内容里的一份：开头写标记，换行接内容
 * @param part 定了的一部分
 * @returns 内容里的一份
 */
export function formatPart(part: IContentPartItem): string {
  return `${getPartMark(part.kind)}\n${part.content}`
}

/**
 * 看内容里的一份是哪一部分，按开头的标记认
 * @param value 内容里的一份
 * @returns 哪一部分；不是哪一部分的（变更、补的用例、其他场景内容、代指）返回 undefined
 */
export function readPartKind(value: TParamValue): TContentPartKind | undefined {
  if (typeof value !== 'string') return undefined
  const scene = SCENE_ORDER.find((item) => value.startsWith(`${getPartMark(item)}\n`))
  if (scene) return scene
  if (value.startsWith(`${DESIGN_MARK}\n`)) return 'design'
  // 实现结果：「实现结果：」是简单档的实现，「<项目名> 的实现结果：」是那个项目的
  const matched = /^(?:(\S+) 的)?实现结果：\n/.exec(value)
  if (!matched) return undefined
  return matched[1] === undefined ? 'implement' : `implement_${matched[1]}`
}

/**
 * 一轮的内容由哪几部分组成，按先后；只算清单里有的：聊过或者要聊的场景、出稿、执行测试、没有整个取消的实现
 *  - 复杂档写需求、技术、UI、测试文档：这一场的方案；写技术文档另加 CR 方案，写 UI 文档另加设计稿清单
 *  - 一般档的写文档任务：各场的方案，设计稿清单接在 UI 方案后面
 *  - 实现：逻辑、交互、样式和布局分别是技术方案、UI 方案、设计稿清单
 *  - 出稿：需求方案、UI 方案；讨论：前面各场的方案
 *  - 执行测试：测试方案，再是每个项目的实现结果
 *  - CR：CR 方案；三个档位的 CR 都只有方案，内容最后的代指是 CR 要派出时主会话汇总的实现总结和测试总结，不按部分换
 *  - 简单档：实现、执行测试、CR 的方案见 getSimpleContentScenes；执行测试再加实现结果
 *  - 写总结、提交推送：派出前整理，不按部分组成
 * @param tasks 清单
 * @param key 任务名
 * @param wait 这一轮的等待，每个项目的实现靠它认是哪一轮
 * @param rank 档位
 * @returns 组成内容的部分；没有时为空数组
 */
export function getRoundParts(tasks: ITaskItem[], key: string, wait: IRoundItem['wait'], rank: EFlowRank): TContentPartKind[] {
  const has = (name: string) => tasks.some((task) => task.key === name)
  const results = tasks.filter((task) => isImplementKey(task.key) && !isUnusedTask(task)).map(({ key: name }) => name as TContentPartKind)
  const kinds = ((): TContentPartKind[] => {
    // 简单档：按聊过的场景取，执行测试再加实现结果
    if (rank === EFlowRank.SIMPLE && (key === 'implement' || key === 'run_test' || key === 'code_review')) {
      const scenes = getSimpleContentScenes(
        key,
        SCENE_ORDER.filter((scene) => has(DISCUSS_KEYS[scene])),
      )
      return key === 'run_test' ? [...scenes, ...results] : scenes
    }
    if (key === 'run_test') return [EDiscussScene.TEST, ...results]
    if (key === WRITE_SPEC_KEY) return getContentScenes(key).flatMap((scene): TContentPartKind[] => (scene === EDiscussScene.UI ? [scene, 'design'] : [scene]))
    if (getWriteScene(key) === EDiscussScene.UI) return [EDiscussScene.UI, 'design']
    if (key.startsWith('implement_') && getImplementStage(wait) === '$design_discuss') return ['design']
    return getContentScenes(key, wait)
  })()
  // 只算清单里有的
  return kinds.filter((kind) => {
    if (SCENE_ORDER.includes(kind as EDiscussScene)) return has(DISCUSS_KEYS[kind as EDiscussScene])
    return has(kind === 'design' ? 'design_discuss' : kind)
  })
}

/**
 * 看一轮的内容是不是按部分组成的：排清单时排的轮次，以及下一步加的执行测试、CR，补用例、补审追加的那一轮实现做完时补成整份的（见 addNextRounds）；变更追加的、补用例补审追加的只写补的内容的、简单档后来补上的实现不是
 * @param tasks 清单
 * @param task 这一轮所在的任务
 * @param round 这一轮
 * @returns 按部分组成为 true
 */
export function isPartsRound(tasks: ITaskItem[], task: ITaskItem, round: IRoundItem): boolean {
  // 排清单时排的：简单档后来补上的实现例外，清单里一场需求、技术、UI 都没聊过
  if (!isAppendedRound(task, round))
    return (
      task.key !== 'implement' ||
      [EDiscussScene.REQUIREMENT, EDiscussScene.TECH, EDiscussScene.UI].some((scene) => tasks.some(({ key }) => key === DISCUSS_KEYS[scene]))
    )
  // 追加的：下一步加的执行测试、CR，内容是部分或者代指
  if (task.key !== 'run_test' && task.key !== 'code_review') return false
  return getContent(round.params, round.skill ?? task.skill).some((value) => value === PROMPT_REF || readPartKind(value) !== undefined)
}

/**
 * 看一部分定了没有：出它的任务做完了
 *  - 方案：那一场的讨论任务做完；设计稿清单：出稿做完；实现结果：那个实现任务做完
 * @param tasks 清单
 * @param kind 哪一部分
 * @returns 定了为 true
 */
export function isPartSettled(tasks: ITaskItem[], kind: TContentPartKind): boolean {
  const key = SCENE_ORDER.includes(kind as EDiscussScene) ? DISCUSS_KEYS[kind as EDiscussScene] : kind === 'design' ? 'design_discuss' : kind
  return tasks.some((task) => task.key === key && task.status === ETaskStatus.DONE)
}

/**
 * 模型执行：取出这几部分已经定了的最新内容，都是改过之后最新的
 *  - 方案：见 collectFlowSchemes 的取法
 *  - 设计稿清单：对话里最近一次的返回，流程文件里写过它的轮次（开头的标记见 formatPart）；里面的页面全都不出稿的不给
 *  - 实现结果：实现各轮的返回合起来，不是只取最近一次；范围是上一次给执行测试的实现结果之后的各轮，第一次从头算。写改动的内容和自测信息：自测脚本列表（按「自测脚本列表」这个名字找）、对方案的调整，免得测试把调整过的地方报成缺陷；没改任何文件的：写「没有修改任何代码」，加上各任务不改的依据
 *  - 简单档变更时补的用例、要 CR 审的那处不算方案，不管是哪一次补的，它们另外写在执行测试、CR 的内容里；一场里去掉这些、去掉已经改回去的，什么都不剩的，这一场不给
 *  - 取不到的不给，不编
 * @param flow 流程信息
 * @param kinds 要取的部分
 * @returns 取到的部分
 */
export declare function collectSettledParts(flow: TRunFlowInfo, kinds: TContentPartKind[]): IContentPartItem[]

/**
 * 看一轮的内容是不是已经写全了：有内容、没有代指；没写的部分是有意不写的（比如页面全都不出稿时去掉的设计稿清单），之后别的部分再定也不补
 * @param existing 这一轮原来的内容，一份一项
 * @returns 写全了为 true
 */
function isClosedContent(existing: TParamValue[]): boolean {
  return existing.length > 0 && !existing.includes(PROMPT_REF)
}

/**
 * 按部分写一轮的内容：已经定了的部分按先后写明确的最新内容，还有没定的，后面留一个代指；不是哪一部分的（补的用例、其他场景内容这些）原样留着，接在最后
 *  - 一部分的内容先用这次定了的，再用这一轮里已经写了的，再用取到的
 *  - 原来已经写全的（见 isClosedContent）：只换这次定了的和已经写了的，没写的不补，也不留代指
 * @param kinds 组成内容的部分，见 getRoundParts
 * @param existing 这一轮原来的内容，一份一项
 * @param given 这次定了的部分
 *  - CR：内容最后那个代指是 CR 要派出时汇总的实现总结和测试总结，不是哪一部分，原来有的留在最后
 * @param fetched 取到的已经定了的部分，见 collectSettledParts
 * @param keep_ref 原来的代指不按部分算、要原样留着的为 true：CR
 * @returns 内容，一份一项
 */
function buildPartsContent(
  kinds: TContentPartKind[],
  existing: TParamValue[],
  given: IContentPartItem[],
  fetched: IContentPartItem[],
  keep_ref = false,
): TParamValue[] {
  const closed = isClosedContent(existing)
  const list = kinds.map((kind) => {
    const part = given.find((item) => item.kind === kind)
    if (part) return formatPart(part)
    const written = existing.find((value) => readPartKind(value) === kind)
    if (written !== undefined) return written
    if (closed) return null
    const found = fetched.find((item) => item.kind === kind)
    return found ? formatPart(found) : undefined
  })
  const others = existing.filter((value) => value !== PROMPT_REF && !kinds.includes(readPartKind(value) as TContentPartKind))
  const has_ref = list.includes(undefined) || (keep_ref && existing.includes(PROMPT_REF))
  return [...list.filter((value) => typeof value === 'string'), ...(has_ref ? [PROMPT_REF] : []), ...others]
}

/**
 * 取要补的已经定了的部分：这几轮里没写、这次也没定、但已经定了的，一次交给模型取，见 collectSettledParts；已经写全的轮次不补（见 isClosedContent）
 * @param flow 流程信息
 * @param tasks 清单
 * @param rounds 要写的轮次：组成内容的部分、原来的内容
 * @param given 这次定了的部分
 * @returns 取到的部分
 */
export function fetchSettledParts(
  flow: TRunFlowInfo,
  tasks: ITaskItem[],
  rounds: { kinds: TContentPartKind[]; existing: TParamValue[] }[],
  given: IContentPartItem[],
): IContentPartItem[] {
  const missing = rounds
    .filter(({ existing }) => !isClosedContent(existing))
    .flatMap(({ kinds, existing }) =>
      kinds.filter(
        (kind) => !given.some((item) => item.kind === kind) && !existing.some((value) => readPartKind(value) === kind) && isPartSettled(tasks, kind),
      ),
    )
  return missing.length > 0 ? collectSettledParts(flow, [...new Set(missing)]) : []
}

/**
 * 简单档聊过、却没有方案的场景（里面只有补的用例、要审的那处，见 collectSettledParts）从组成内容的部分里去掉，不给它留代指
 * @param flow 流程信息
 * @param tasks 清单
 * @param kinds 组成内容的部分
 * @param existing 这一轮原来的内容，一份一项
 * @param known 这次定了的和取到的部分
 * @returns 去掉之后的部分；一般、复杂档原样
 */
function dropEmptyScenes(
  flow: TRunFlowInfo,
  tasks: ITaskItem[],
  kinds: TContentPartKind[],
  existing: TParamValue[],
  known: IContentPartItem[],
): TContentPartKind[] {
  if (flow.rank !== EFlowRank.SIMPLE) return kinds
  const isFound = (kind: TContentPartKind) => known.some((item) => item.kind === kind) || existing.some((value) => readPartKind(value) === kind)
  return kinds.filter((kind) => !SCENE_ORDER.includes(kind as EDiscussScene) || !isPartSettled(tasks, kind) || isFound(kind))
}

/**
 * 下一步加的执行测试、CR 按部分写的内容：已经定了的部分写明确的内容，没定的留一个代指，见 buildPartsContent；CR 最后那个汇总用的代指由调用方加
 * @param flow 流程信息
 * @param tasks 这一批写完之后的清单
 * @param key 执行测试或者 CR
 * @returns 内容，一份一项
 */
export function buildNextContent(flow: IFlowInfo, tasks: ITaskItem[], key: string): TParamValue[] {
  const kinds = getRoundParts(tasks, key, undefined, flow.rank)
  const fetched = fetchSettledParts(flow, tasks, [{ kinds, existing: [] }], [])
  return buildPartsContent(dropEmptyScenes(flow, tasks, kinds, [], fetched), [], [], fetched)
}

/**
 * 一部分定了（聊完一场、出稿成功、实现都做完），换掉用到它的、还没派出的轮次的内容
 *  - 只看流程里已经有的、按部分组成的轮次（见 isPartsRound），这一批新排的按排清单的写法，不在这里换
 *  - 用到这次定了的部分的才换，内容重写成「已经定了的部分按先后写明确的最新内容，还有没定的最后留一个代指」，见 buildPartsContent；用不到的不动
 *  - 补聊聊完的同样整个换成最新的，不留旧的，不写「原来是什么」
 * @param flow 流程信息
 * @param preview 清单，见 buildPreview，写入边算边放进去
 * @param parts 这次定了的部分
 * @returns 写入
 */
export function fillSettledParts(flow: IFlowInfo, preview: ITaskItem[], parts: IContentPartItem[]): TFlowWriteItem[] {
  // 用到这次定了的部分、还没派出的轮次：流程里已经有的、按部分组成的
  const targets = preview.flatMap((task) => {
    const existing_rounds = flow.tasks.find(({ key }) => key === task.key)?.items ?? []
    return task.items
      .filter((round) => round.status === ERoundStatus.TODO && existing_rounds.some(({ id }) => id === round.id) && isPartsRound(preview, task, round))
      .map((round) => {
        const skill: ESkillName | undefined = round.skill ?? task.skill
        return { task, round, skill, kinds: getRoundParts(preview, task.key, round.wait, flow.rank), existing: getContent(round.params, skill) }
      })
      .filter(({ kinds }) => kinds.some((kind) => parts.some((part) => part.kind === kind)))
  })
  const fetched = fetchSettledParts(flow, preview, targets, parts)
  return targets.flatMap(({ task, round, skill, kinds, existing }) => {
    const keep_ref = task.key === 'code_review'
    const used_kinds = dropEmptyScenes(flow, preview, kinds, existing, [...parts, ...fetched])
    return updateRoundParams([], task.key, round, replaceContent(round.params, skill, buildPartsContent(used_kinds, existing, parts, fetched, keep_ref)))
  })
}
