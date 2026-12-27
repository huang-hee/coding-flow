/** @module deep-discuss 返回的处理：首聊和流程里讨论任务的一轮共用这一份，流程信息没有分支的那一轮就是首聊 */

import { getCurrentBranch } from '../common'
import { EFlowRank, ERoundStatus, ESkillName, IFlowInfo, ITaskItem, TParamValue, TRunFlowInfo } from '../../types/common'
import { EDiscussScene, IDiscussResult } from '../../types/deep-discuss'
import { ISkillResult } from '../../types/skill'
import {
  EFlowLayer,
  EFlowWriteAction,
  IAffectContextInfo,
  IAffectFindResult,
  IAffectSourceInfo,
  IBranchOptionItem,
  IDocFillItem,
  IFirstConfirmReplyResult,
  IFlowBasicsInfo,
  IHandleInterruptResult,
  IContentPartItem,
  IHandleWriteResult,
  INewTaskItem,
  IProjectItem,
  IRankJudgeResult,
  IRoundResultItem,
  ISchemeItem,
  ITaskArrangeInfo,
  ITechConfirmReplyResult,
  TFlowWriteItem,
} from '../../types/start-flow'
import {
  addMissingTasks,
  arrangeTasks,
  DISCUSS_KEYS,
  formatSchemes,
  getWriteKey,
  isDesignNeeded,
  isTestNeeded,
  SCENE_NAMES,
  WRITE_SPEC_KEY,
} from './arrange-tasks'
import {
  appendDocResults,
  appendPreviewRound,
  buildPreview,
  cancelRound,
  collectFlowSchemes,
  formatChanges,
  markStash,
  routeChange,
  writeAffected,
} from './affect-tasks'
import { checkScope, withScopeWrites } from './change-scope'
import { buildRoundPrompt, buildTaskDoneWrite, formatDeclineReason, invokeSkill, isCheckDeclined, readDeclineRecordReason } from './common'
import { fillSettledParts, isPartsRound } from './settle-parts'

/** deep-discuss 读不到讨论内容时，返回的原因里一定带这几个字 */
const READ_ERROR_MARK = '读取讨论内容异常'

/** 用户主动中断时，deep-discuss 返回的原因里一定带这几个字 */
const USER_INTERRUPT_MARK = '用户主动要求中断'

/** 方案条数对应的档位，从低到高：条数不超过 limit 的是这一档，简单 10 条、一般 30 条，再多是复杂；name 写进判断依据 */
const RANK_COUNT_STEPS: { rank: EFlowRank; name: string; limit: number }[] = [
  { rank: EFlowRank.SIMPLE, name: '简单', limit: 10 },
  { rank: EFlowRank.NORMAL, name: '一般', limit: 30 },
  { rank: EFlowRank.COMPLEX, name: '复杂', limit: Infinity },
]

/**
 * 模型执行：把讨论内容读取异常的原因告诉用户，问怎么修正，等到用户实际答复：
 *  - 给出正确的文件路径
 *  - 在原路径下重新写入内容，写好后在对话里说一声
 *  - 不处理
 * @param reason deep-discuss 返回的原因
 * @returns - fixed: 用户修正了为 true，选择不处理为 false
 *          - path: 用户给的新路径，可以给多个；说已在原路径写好的不返回
 */
declare function askContentFix(reason: string): Promise<{ fixed: boolean; path?: string | string[] }>

/**
 * 生成中断：停下，什么都不写
 * @param reason 技能返回的原因；没聊完时可能为空
 * @returns 处理要求的中断
 */
function interruptWith(reason?: string): IHandleInterruptResult {
  // 原因为空时说明技能返回了失败，不另外判断是哪一种
  return { interrupted: true, reason: reason || 'deep-discuss 返回失败' }
}

/**
 * 模型执行：把这次讨论的结论整理成对应场景的方案，一次聊了几个场景就有几份；不增删、不发散、不扩展
 *  - 明确说了本期不做的，写进不做的范围；事实没查到、但有用户确认过的处理办法的，按那个办法写并注明待补
 *  - 给了之前的方案的，把这次的结论并进去：同一场景的合成一份，新场景加一份
 * @param data deep-discuss 返回的结果数据
 * @param base 之前的方案，没有时给空数组
 * @returns 并好之后的各场景方案
 */
declare function buildSchemes(data: IDiscussResult, base: ISchemeItem[]): ISchemeItem[]

/**
 * 模型执行：看给的这几场自己的事项聊全没有，只能从结论的备注和「补充」里看出来，「成功」里看不出来
 *  - 只看这几场自己的事项；涉及别的场景的、「其他场景内容」里的，都不算没聊全，归受影响的任务
 *  - 明确说了本期不做的、事实没查到但有用户确认过处理办法的，算已定
 * @param result deep-discuss 的返回
 * @param scenes 这一场的场景
 * @returns 没聊全时只给要接着聊的内容，已经拍板的在方案里，不重复写；聊全了返回 undefined
 */
declare function findOpenMatters(result: ISkillResult<IDiscussResult>, scenes: EDiscussScene[]): string | undefined

/**
 * 模型执行：按 skills/start-flow/references/branch-naming.md 给出分支：判断当前分支和这次的需求是否匹配，匹配就沿用，不匹配再起名、查重，写明会带过去的内容
 * @param schemes 这次的方案
 * @returns 分支选项：一般一个；起的名字被占用时两个，切到已有的和新建 -vN
 */
declare function proposeBranch(schemes: ISchemeItem[]): IBranchOptionItem[]

/**
 * 模型执行：按方案判基准档位，一步步判，再给一句判断依据；判出来之后还要按方案条数往上修，见 judgeRank
 *  1. 动没动业务逻辑：改样式、字段名、字段结构、字段格式、换接口、修 bug 都算不动
 *  2. 改法是一种还是多种
 *  3. 涉及几个模块，其中几个是从零做的：模块按业务功能数，接口、语言包、类型、公共组件跟着所属的功能算；有自己的数据、操作或规则的一块功能算 1 个模块，挂在同一个页面下也分开数；只是在原有页面上多展示一块内容的，算改原有模块
 *  4. 对表；拿不准有没有动业务逻辑、数不清几个模块时，往上定一档
 *     | 档位 | 不动业务逻辑 | 动了业务逻辑 |
 *     | 简单 | 同一种改法，不管铺到几个模块；或者 1～2 个模块、多种改法 | 1 个原有模块 |
 *     | 一般 | 3～4 个模块、多种改法 | 2～3 个模块，其中从零做的最多 1 个；或者只有 1 个模块、是从零做的 |
 *     | 复杂 | 5 个模块起、多种改法 | 4 个模块起；或者从零做的模块有 2 个及以上 |
 * @param schemes 判档用的方案
 * @returns 档位和一句判断依据，比如「动了业务逻辑，待办、清单、主题 3 个从零做的模块，所以是复杂」
 */
declare function evaluateRank(schemes: ISchemeItem[]): IRankJudgeResult

/**
 * 模型执行：数一场的方案有多少条：照整理好的方案一条一条数，定下来的一条结论算一条，小标题、分组名不算
 * @param scheme 一场的方案
 * @returns 条数
 */
declare function countSchemeItems(scheme: ISchemeItem): number

/**
 * 按方案条数把判出来的档位往上修，只往上修、不往下拉
 *  - 数技术方案的条数；没聊技术的数需求方案的；两场都没聊的不修
 *  - 条数对应的档位见 RANK_COUNT_STEPS；比判出来的高才换成它，判断依据后面接上条数
 * @param judged 按判据表判出来的基准档位和判断依据
 * @param schemes 判档用的方案
 * @returns 修过之后的档位和判断依据；不用修的原样返回
 */
function raiseRankByCount(judged: IRankJudgeResult, schemes: ISchemeItem[]): IRankJudgeResult {
  // 数技术方案的，没聊技术的数需求方案的
  const counted = schemes.find(({ scene }) => scene === EDiscussScene.TECH) ?? schemes.find(({ scene }) => scene === EDiscussScene.REQUIREMENT)
  if (!counted) return judged
  const count = countSchemeItems(counted)
  // 条数对应的档位比判出来的高才换
  const index = RANK_COUNT_STEPS.findIndex(({ limit }) => count <= limit)
  if (index <= RANK_COUNT_STEPS.findIndex(({ rank }) => rank === judged.rank)) return judged
  const { rank, name } = RANK_COUNT_STEPS[index]
  return { rank, basis: `${judged.basis}；${SCENE_NAMES[counted.scene]}方案有 ${count} 条，按条数往上定为${name}` }
}

/**
 * 判档位：先按方案判出基准档位，见 evaluateRank；再按方案条数往上修，见 raiseRankByCount
 * @param schemes 判档用的方案
 * @returns 档位和判断依据
 */
function judgeRank(schemes: ISchemeItem[]): IRankJudgeResult {
  return raiseRankByCount(evaluateRank(schemes), schemes)
}

/** 模型执行：按方案起需求名 */
declare function nameRequirement(schemes: ISchemeItem[]): string

/**
 * 模型执行：从技术方案里取出涉及的项目，每个项目有没有页面
 *  - 至少给一个：技术方案里认不出是哪个项目的，就是当前仓库，用仓库目录名；一般档、复杂档清单里不能没有实现任务
 * @param schemes 方案
 * @returns 涉及的项目
 */
declare function pickProjects(schemes: ISchemeItem[]): IProjectItem[]

/**
 * 模型执行：把方案和需求名、分支、档位（含技术时还有项目）一次交给用户确认，等到实际答复
 *  - 档位带上判断依据
 *  - 分支有两个选项时，用户确认时选的那个写在 branch 里
 * @param schemes 这次的方案
 * @param basics 需求名、分支、档位和项目
 * @returns 用户的答复：确认、改方案、换分支、换档位、不做了，改方案可以和换分支、换档位一起出现
 */
declare function confirmFirstPlan(schemes: ISchemeItem[], basics: IFlowBasicsInfo): Promise<IFirstConfirmReplyResult>

/** 模型执行：看目标分支上有没有流程文件，工作区里有，或者那个分支（本地或远端）提交里有，都算有 */
declare function findFlowFileOnBranch(branch: string): boolean

/**
 * 模型执行：目标分支上已经有流程文件，停下来问用户，等到实际答复：换一个分支，还是接着跑那份流程、把这次结论并进去
 * @param branch 目标分支
 * @returns 用户换的分支；要接着跑那份流程或者要把结论并进去时返回 undefined
 */
declare function askTakenBranch(branch: string): Promise<string | undefined>

/**
 * 模型执行：把技术方案、档位、项目一次交给用户确认，等到实际答复；只确认这一次，这时不提供换分支
 * @param schemes 这次的方案
 * @param judged 按这时的全部方案重新判出来的档位和判断依据
 * @param projects 涉及的项目
 * @param previous_rank 流程信息里原来的档位，和重新判出来的不一样才给；给了就把原来的和新判的都写给用户看
 * @returns 用户的答复：确认、要改的方案、换档位、改项目、不做了
 */
declare function confirmTechPlan(
  schemes: ISchemeItem[],
  judged: IRankJudgeResult,
  projects: IProjectItem[],
  previous_rank?: EFlowRank,
): Promise<ITechConfirmReplyResult>

/**
 * 模型执行：在清单上找这次的内容还影响到哪些任务，给出要给每个任务的内容，以及没有任务能接的内容
 *  - 来源：这次的方案、返回里的「其他场景内容」和「补充」、用户确认时要改的内容
 *  - 讨论内容里写着「已经拍板的」：变更时已经落到受影响的任务了，不再给；只给这次聊定的
 *  - 只给清单里已有的任务，这一场自己的讨论任务不算；清单是已有的加这次新排的。例外是要交给别的场景聊的内容：清单里有任务能接的照常给那个任务；没有任务能接的给那一场的讨论任务名（比如清单只排到聊技术为止时提到的测试内容、没有页面的流程里提到的页面内容），清单里还没有这个讨论任务的由代码当场建，见 createMissingDiscuss；一般、复杂档清单里还没有实现任务的（只排到聊技术为止），别的场景已经定了的内容也这样给，带给那一场作依据
 *  - 按改的是哪一部分，去找用到这一部分的轮次（各任务的内容由哪几部分组成见 getRoundParts），不按这一场聊的是什么找；给实现的写明是哪一轮的 id：技术的改动给逻辑那一轮，UI 的改动给交互那一轮，稿子的改动给样式和布局那一轮
 *  - 给的是这次改了什么，怎么落由代码看那一轮做到哪了：还没派出的，这一部分写了明确内容的换进原来的内容里，还是代指的写上这一部分最新的完整内容（见 replaceChangedContent）；正在跑的改它的入参、给那个实例发消息；做过、任务没在跑的并进待派发的那一轮或者追加一轮
 *  - 这一场自己的方案：用到它的、还没派出的轮次由代码整份换成最新的（见 fillSettledParts），不给；这一场的写文档任务还没派出的也不给；派出过的照下面给这次变了什么
 *    - 一般档只有一个写文档任务，各场的方案都写在它那一轮里：它还没派出的，别的场景跟着变的照常给它，这一场自己的方案不给；派出过的，照下面给这次变了什么，其中这一场是它派出之后才第一次聊完的，这一场自己的方案不给，由代码追加整份，见 appendDocResults，别的场景跟着变的照常给
 *  - 用到这一部分的轮次都给，写明 id，还没派出、正在跑、做过的都算，改需求、新增功能、删除、不做了都一样
 *  - 执行测试、CR：还没派出、用到这一部分（测试方案、CR 方案）的照常给；正在跑的、做过的不给这次要改代码的，不打断它，实现改完由代码加轮次；写总结、提交推送不给
 *  - 补的用例、要 CR 再审的那处，看和代码改动（这次要改的，和已经在排队、在跑的实现改动）有没有关系：
 *    - 有关的是同一件事（例：导出改成只导当前页，再补一条只导当前页的用例）：不为它单独加一轮，派出过的执行测试、CR 不给这一条；执行测试、CR 还没派出的，那一轮里的测试方案、CR 方案照常给；写测试文档照常给；实现做完后加的那一轮会测到、审到
 *    - 无关的是两件事（例：导出改成只导当前页，再补一条用户信息字段是否正常的用例）：给执行测试、CR 补的用例、要审的那处，写成不分类型的文本，由代码按那一轮做到哪了落：还没派出的并进去，正在跑的给它发消息，做过的加一轮
 *  - 项目、页面减掉的：减掉的项目的实现、减掉页面的那个项目实现、执行测试、CR，以及没有项目有页面了时的聊 UI、写 UI 文档、出稿，都由代码处理（见 checkScope），不给，免得处理两遍；别的用到的照常给，比如写文档改成本次不做、出稿去掉那个项目的页面
 *  - 影响到别的场景、那一场已经聊过的：给这次变了什么、要接着聊的事项和已经拍板的内容，不带那一场的方案，聊完返回时原方案从流程信息里取；deep-discuss 把拍板的直接记成结论、不重问；那一场还没聊的给它要补的内容，代码开头标上「其他场景内容：」
 *  - 要补聊的那一场，用它方案的写文档、实现等任务这次不给，等补聊返回再给，没定下的内容不先派出去
 *  - 写文档、实现、出稿派出过的，只给这次变了什么，按类型一条一项，见 IChangeItem，不给整份方案：
 *    - 方案变动：<哪里>，<原来> → <改成>
 *    - 新增功能：<功能名>，换行写这个功能的完整方案，不带别的功能
 *    - 删除功能：<功能名>，<去掉哪些内容>
 *    - 这次不做了：给写文档的是方案变动，改成本次不做、原来的内容保留；给实现的是删除功能。给实现的内容里不写「不做」，实现会当成跳过
 *  - 定稿后用户又要改稿：给出稿追加一轮，写明是改稿、已有稿子的位置和要改的地方
 *  - 清单已经排全、已经定了不用再聊的内容，该给的任务清单里没有的，比如没有页面却定了页面上的改动：不新增任务，也不塞给别的任务，列进没有任务能接的，写明什么内容、为什么没有任务接
 * @param tasks 清单
 * @param source 影响的来源
 * @param own_keys 这一场自己的讨论任务
 * @returns 受影响的任务和要给它的内容；没有任务能接的内容
 */
declare function findAffectedTasks(tasks: ITaskItem[], source: IAffectSourceInfo, own_keys: string[]): IAffectFindResult

/**
 * 这一场聊完，写文档派出过的要追加的，见 appendDocResults；补聊后变了的由找受影响的任务给
 *  - 复杂档：CR 方案给写技术文档，之前没给过的追加一轮「新增：代码审查方案」
 *  - 一般档：文档等清单里的讨论都聊完才写，派出之后才聊完的是后来才加进清单的那一场，比如后来加了页面才聊的 UI；哪一场都给那一个写文档任务，之前没给过的追加一轮「新增：<场景>方案」
 * @param schemes 这一场的方案
 * @param rank 档位
 * @returns 要追加的结果
 */
function buildDocFills(schemes: ISchemeItem[], rank: EFlowRank): IDocFillItem[] {
  if (rank === EFlowRank.NORMAL)
    return schemes.map(({ scene, content }) => ({ key: WRITE_SPEC_KEY, kind: scene, added: `新增：${SCENE_NAMES[scene]}方案\n${content}` }))
  return schemes
    .filter(({ scene }) => scene === EDiscussScene.REVIEW)
    .map(({ content }) => ({ key: 'write_tech_spec', kind: EDiscussScene.REVIEW, added: `新增：代码审查方案\n${content}` }))
}

/**
 * 这一场自己的写文档任务里还有按部分组成的轮次没派出的：已经换成或者派出前换成最新的完整方案，模型给的不算
 *  - 一般档那一个写文档任务各场共用，不算这一场自己的：模型给它的是别的场景跟着变的，照常落进那一轮；这一场自己的方案仍由代码整份换，见 fillSettledParts
 * @param preview 清单
 * @param own_keys 这一场自己的讨论任务
 * @param rank 档位
 * @returns 任务名；一般档为空数组
 */
function findOwnDocKeys(preview: ITaskItem[], own_keys: string[], rank: EFlowRank): string[] {
  // 一般档那一个写文档任务各场共用，不排除
  if (rank === EFlowRank.NORMAL) return []
  const scenes = Object.values(EDiscussScene).filter((scene) => own_keys.includes(DISCUSS_KEYS[scene]))
  return scenes.flatMap((scene) => {
    const task = preview.find(({ key }) => key === getWriteKey(scene, rank))
    const pending = task?.items.some((round) => round.status === ERoundStatus.TODO && isPartsRound(preview, task, round))
    return task && pending ? [task.key] : []
  })
}

/**
 * 这一场的方案写成定了的部分，见 fillSettledParts
 * @param schemes 这一场的方案
 * @returns 定了的部分
 */
function toParts(schemes: ISchemeItem[]): IContentPartItem[] {
  return schemes.map(({ scene, content }) => ({ kind: scene, content }))
}

/**
 * 在清单上找受影响的任务，首聊和流程里的一轮共用；清单是已有的加这次新排的，先排清单再找影响，写入见 writeAffected
 *  - 用户确认时要改的：放进改到的那几场，见 routeChange
 *  - 其余影响交给模型找，见 findAffectedTasks；这一场自己的讨论任务不算；这一场自己的写文档任务还有轮次没派出的不算，一般档那一个写文档任务照常算（见 findOwnDocKeys）；给还没聊的讨论的（清单里还没有、要当场建的也算），开头标上「其他场景内容：」
 *  - 项目、页面有加减的，在加减之后的清单上找，新补的任务直接改入参，见 checkScope
 * @param preview 清单，见 buildPreview；范围变了的用 IScopeChangeResult 的 preview
 * @param added_list 这次新排的任务，改入参时直接改它们
 * @param source 影响的来源
 * @param own_keys 这一场自己的讨论任务
 * @param context 档位、从哪来的
 * @returns 当场建的讨论任务和已有任务的写入、异常信息；项目、页面加减的写入不在里面
 */
function affectTasks(
  preview: ITaskItem[],
  added_list: INewTaskItem[],
  source: IAffectSourceInfo,
  own_keys: string[],
  context: IAffectContextInfo,
): IHandleWriteResult {
  // 两处来源各自给出受影响的任务；模型给的这一场自己的讨论、写文档不算
  const routed = routeChange(source.change)
  const found = findAffectedTasks(preview, source, own_keys)
  const own_docs = findOwnDocKeys(preview, own_keys, context.rank)
  const model_list = found.affected
    .filter(({ key }) => !own_keys.includes(key) && !own_docs.includes(key))
    .map((item) => {
      // 给还没聊的讨论，清单里还没有、要当场建的也算：开头标上「其他场景内容：」
      const task = preview.find(({ key }) => key === item.key)
      const unchatted = task
        ? task.skill === ESkillName.DEEP_DISCUSS && task.items.every(({ status }) => status === ERoundStatus.TODO)
        : Object.values(DISCUSS_KEYS).includes(item.key)
      return unchatted ? { ...item, content: formatChanges(item.content).map(markStash) } : item
    })
  return writeAffected(preview, added_list, [...routed.affected, ...model_list], [...routed.unplaced, ...found.unplaced], context)
}

/**
 * 接着聊的讨论内容：没聊全不算变更，传完整内容，先写这一场到目前为止的方案，再写要接着聊的
 * @param schemes 这一场到目前为止的方案
 * @param open 要接着聊的内容
 * @returns 讨论内容，一份一项
 */
function buildFollowUpContent(schemes: ISchemeItem[], open: string): string[] {
  return [...formatSchemes(schemes), `要接着聊的：\n${open}`]
}

/**
 * 生成接着聊的那一轮：追加在讨论任务最后，场景是这个任务自己的，讨论内容见 buildFollowUpContent；这一轮返回时，原方案从流程信息里取，见 collectFlowSchemes
 * @param key 讨论任务的任务名
 * @param scene 这个任务自己的场景，照它的入参写
 * @param schemes 这一场到目前为止的方案
 * @param open 要接着聊的内容
 * @returns 写入
 */
function buildFollowUpRound(key: string, scene: TParamValue | undefined, schemes: ISchemeItem[], open: string): TFlowWriteItem {
  // 入参按 deep-discuss 的先后：场景、讨论内容
  return { layer: EFlowLayer.ROUND, action: EFlowWriteAction.ADD, key, data: { params: [scene ?? [], buildFollowUpContent(schemes, open)] } }
}

/**
 * 调一次 deep-discuss 接着聊
 * @param scenes 场景
 * @param content 讨论内容
 * @returns deep-discuss 的返回
 */
async function discussFollowUp(scenes: EDiscussScene[], content: TParamValue): Promise<ISkillResult<IDiscussResult>> {
  // 入参按 deep-discuss 的先后：场景、讨论内容
  const params: TParamValue[] = [scenes, content]
  return (await invokeSkill(ESkillName.DEEP_DISCUSS, buildRoundPrompt(ESkillName.DEEP_DISCUSS, undefined, params))) as ISkillResult<IDiscussResult>
}

/**
 * 首聊没有流程文件，没聊全的直接在处理里接着聊，场景是首聊聊过的那几场，讨论内容见 buildFollowUpContent；每次的结论并进前一次的方案，其他场景内容和补充一起收着，直到聊全
 * @param result 这次 deep-discuss 的返回
 * @param scenes 首聊聊过的场景
 * @param base 之前收着的方案、其他场景内容和补充
 * @returns 聊全之后的方案、其他场景内容和补充；任何一次返回「否」时中断
 */
async function settleSchemes(
  result: ISkillResult<IDiscussResult>,
  scenes: EDiscussScene[],
  base: IAffectSourceInfo,
): Promise<IAffectSourceInfo | IHandleInterruptResult> {
  let current = result
  const res: IAffectSourceInfo = { schemes: base.schemes, other_scene_content: [...base.other_scene_content], extra: [...base.extra] }
  while (true) {
    // 任何一次返回「否」：中断
    if (!current.success) return interruptWith(current.reason)
    // 这次的结论并进之前的方案，其他场景内容和补充收着
    res.schemes = buildSchemes(current.data, res.schemes)
    res.other_scene_content.push(...(current.data.other_scene_content ?? []))
    if (current.extra !== undefined) res.extra.push(current.extra)
    // 聊全了：返回
    const open = findOpenMatters(current, scenes)
    if (!open) return res
    // 没聊全：接着聊
    current = await discussFollowUp(scenes, buildFollowUpContent(res.schemes, open))
  }
}

/**
 * 定首聊的项目：首聊含技术、档位不是简单的才定，其余留空；已经定过的沿用
 * @param schemes 这次的方案
 * @param rank 档位
 * @param projects 已经定过的项目，没有时给空数组
 * @returns 涉及的项目
 */
function settleProjects(schemes: ISchemeItem[], rank: EFlowRank, projects: IProjectItem[]): IProjectItem[] {
  // 简单档、不含技术的留空
  if (rank === EFlowRank.SIMPLE || !schemes.some(({ scene }) => scene === EDiscussScene.TECH)) return []
  // 定过的沿用，还没定的从技术方案里取
  return projects.length > 0 ? projects : pickProjects(schemes)
}

/**
 * 排清单之前，看默认不排的任务这次要不要排：简单档的执行测试、一般档的出稿
 *  - 简单档：聊过测试方案的排清单时一定排，不用看；其余见 isTestNeeded
 *  - 一般档：有项目有页面才看，见 isDesignNeeded
 * @param rank 定下的档位
 * @param schemes 已经聊出来的各场景方案
 * @param projects 涉及的项目
 * @returns 排清单要用的那两项，不排的不带
 */
function judgeOptionalTasks(rank: EFlowRank, schemes: ISchemeItem[], projects: IProjectItem[]): Pick<ITaskArrangeInfo, 'needs_test' | 'needs_design'> {
  if (rank === EFlowRank.SIMPLE) return !schemes.some(({ scene }) => scene === EDiscussScene.TEST) && isTestNeeded(schemes) ? { needs_test: true } : {}
  if (rank === EFlowRank.NORMAL) return projects.some(({ has_page }) => has_page) && isDesignNeeded(schemes) ? { needs_design: true } : {}
  return {}
}

/**
 * 生成首聊要确认的需求名、分支、档位和项目；用户选过的分支、档位保留
 *  - 档位：场景里有需求或技术的先判基准档位、再按方案条数往上修，见 judgeRank；需求、技术两场都没聊的为简单
 * @param schemes 这次的方案
 * @param picked 用户选过的分支、档位
 * @returns 需求名、分支、档位和项目
 */
function proposeFlowBasics(schemes: ISchemeItem[], picked: Pick<IFirstConfirmReplyResult, 'branch' | 'rank'>): IFlowBasicsInfo {
  const scenes = schemes.map(({ scene }) => scene)
  // 档位：用户选过的用用户的；场景里有需求或技术的按方案判，只聊了 UI、测试、CR 的固定为简单
  const judged: IRankJudgeResult = picked.rank
    ? { rank: picked.rank, basis: '用户选的档位' }
    : scenes.includes(EDiscussScene.REQUIREMENT) || scenes.includes(EDiscussScene.TECH)
      ? judgeRank(schemes)
      : { rank: EFlowRank.SIMPLE, basis: `只聊了${scenes.map((scene) => SCENE_NAMES[scene]).join('、')}，固定为简单` }
  // 分支：用户选过的用用户的，没选过的按分支规则给
  const branch_options = picked.branch ? [{ branch: picked.branch, note: '用户选的分支' }] : proposeBranch(schemes)
  return { name: nameRequirement(schemes), branch_options, rank: judged.rank, rank_basis: judged.basis, projects: settleProjects(schemes, judged.rank, []) }
}

/**
 * 把用户换的分支、档位换到确认过的内容上，其余照用户看到的用；档位换了的，项目跟着档位定
 * @param schemes 这次的方案
 * @param basics 交给用户确认的需求名、分支、档位和项目
 * @param picked 用户选过的分支、档位
 * @returns 最终的需求名、分支、档位和项目
 */
function applyPicked(schemes: ISchemeItem[], basics: IFlowBasicsInfo, picked: Pick<IFirstConfirmReplyResult, 'branch' | 'rank'>): IFlowBasicsInfo {
  const rank = picked.rank ?? basics.rank
  const rank_basis = picked.rank ? '用户选的档位' : basics.rank_basis
  const branch_options = picked.branch ? [{ branch: picked.branch, note: '用户选的分支' }] : basics.branch_options
  return { ...basics, branch_options, rank, rank_basis, projects: settleProjects(schemes, rank, basics.projects) }
}

/**
 * 模型执行：看首聊的这一次返回是不是这个会话里已经确认过、切分支没成功而中断的那一次（用户处理完说继续，入口把那一次的返回原样交回来，见 start-flow 的 openFlow）
 *  - 是的：从上下文里读出当时聊全的方案、别的场景的内容和补充，确认过的需求名、档位和项目，定下的分支
 *  - 不是的、换了会话找不到的：返回 undefined，照首聊从头处理
 * @param result 首聊的返回
 * @returns 聊全之后的内容、确认过的需求名、档位和项目、定下的分支
 */
declare function readConfirmedFirst(result: ISkillResult<IDiscussResult>): { source: IAffectSourceInfo; basics: IFlowBasicsInfo; branch: string } | undefined

/**
 * 首聊确认之后：切分支、排正式清单、新建流程文件
 *  - 切分支：就是当前分支不用切，给的分支已存在就切过去，没有就从当前分支新建；切失败中断，不建流程文件、不写任何内容
 *  - 新建流程文件：可替换的首聊任务换成正式清单，聊过的场景写成已完成的讨论任务；一般、复杂档首聊不含技术的，只排到聊技术为止；简单档的执行测试、一般档的出稿默认不排，要不要排见 judgeOptionalTasks
 *  - 清单排出来之后，返回里涉及别的场景的内容按受影响的任务那条规则放进对应任务，那一场的讨论任务清单里还没有的当场建，见 affectTasks
 * @param flow 临时流程信息
 * @param source 聊全之后的方案、别的场景的内容和补充
 * @param basics 确认过的需求名、档位和项目
 * @param branch 定下的分支
 * @returns 新建流程文件和正式清单的写入、异常信息，或者要求中断
 */
async function createFirstFlow(
  flow: TRunFlowInfo,
  source: IAffectSourceInfo,
  basics: IFlowBasicsInfo,
  branch: string,
): Promise<IHandleWriteResult | IHandleInterruptResult> {
  // 切分支：就是当前分支不用切；入参按 flow-switch-branch 的先后：目标分支、源分支
  const current = getCurrentBranch()
  if (branch !== current) {
    const switched = await invokeSkill(ESkillName.FLOW_SWITCH_BRANCH, buildRoundPrompt(ESkillName.FLOW_SWITCH_BRANCH, undefined, [branch, current]))
    if (!switched.success) return interruptWith(`切到分支 ${branch} 失败：${switched.reason ?? '没有原因'}`)
  }
  // 排正式清单；一般、复杂档首聊不含技术的，只排到聊技术为止
  const { name, rank, projects } = basics
  const until_tech = rank !== EFlowRank.SIMPLE && !source.schemes.some(({ scene }) => scene === EDiscussScene.TECH) ? true : undefined
  const task_list = arrangeTasks({ rank, branch, schemes: source.schemes, projects, until_tech, ...judgeOptionalTasks(rank, source.schemes, projects) })
  // 清单排出来之后找受影响的任务，新排的任务直接改入参
  const own_keys = source.schemes.map(({ scene }) => DISCUSS_KEYS[scene])
  const affected = affectTasks(buildPreview([], task_list), task_list, source, own_keys, { flow, rank, from: '首聊' })
  // 新建流程文件，正式清单跟在后面
  return {
    write_list: [
      { layer: EFlowLayer.FLOW, action: EFlowWriteAction.ADD, data: { name, branch, rank, projects: projects.map(({ name }) => name) } },
      ...task_list.map((data) => ({ layer: EFlowLayer.TASK, action: EFlowWriteAction.ADD, data }) as const),
      ...affected.write_list,
    ],
    ...(affected.notices ? { notices: affected.notices } : {}),
    errors: affected.errors,
  }
}

/**
 * 首聊返回「是」：流程信息没有分支，还没有流程文件
 *  0. 这个会话里已经确认过、切分支没成功的那一次：聊好的结论直接用，不再聊、不再确认，从第 4 步接着做，见 readConfirmedFirst
 *  1. 没聊全的接着聊，场景是首聊聊过的那几场，结论并进方案
 *  2. 生成分支、档位、需求名，含技术的连项目一起定；和方案一次交给用户确认，确认前不切分支、不建任何文件
 *     - 改方案：接着聊，并进方案后再确认，用户选过的分支、档位保留；换分支、换档位直接按用户说的用，不再确认；不做了中断
 *  3. 目标分支上已经有流程文件：问用户，换了分支再看一次；要接着跑那份流程或者要把结论并进去的中断
 *  4. 切分支、新建流程文件、排正式清单，返回里涉及别的场景的内容放进对应任务，见 createFirstFlow；切失败中断，用户处理完在这个会话里说继续时再切一次
 * @param flow 临时流程信息
 * @param result 首聊的返回
 * @returns 新建流程文件和正式清单的写入、异常信息，或者要求中断
 */
async function handleFirstDiscussSuccess(flow: TRunFlowInfo, result: ISkillResult<IDiscussResult>): Promise<IHandleWriteResult | IHandleInterruptResult> {
  // 这个会话里确认过、切分支没成功的那一次：聊好的结论直接用，再切一次
  const confirmed = readConfirmedFirst(result)
  if (confirmed) return createFirstFlow(flow, confirmed.source, confirmed.basics, confirmed.branch)
  // 没聊全的接着聊
  const scenes = result.data.scenes ?? []
  const settled = await settleSchemes(result, scenes, { schemes: [], other_scene_content: [], extra: [] })
  if ('interrupted' in settled) return settled
  let source = settled
  // 用户选过的分支、档位，改方案后再确认时保留
  const picked: Pick<IFirstConfirmReplyResult, 'branch' | 'rank'> = {}
  let basics = proposeFlowBasics(source.schemes, picked)
  while (true) {
    // 方案和需求名、分支、档位一次交给用户确认
    const reply = await confirmFirstPlan(source.schemes, basics)
    if (reply.quit) return interruptWith('用户不做了')
    // 换分支、换档位：记下，直接按用户说的用
    if (reply.branch) picked.branch = reply.branch
    if (reply.rank) picked.rank = reply.rank
    // 没改方案：用户换的分支、档位换上去，往下
    if (!reply.change) {
      basics = applyPicked(source.schemes, basics, picked)
      break
    }
    // 改方案：接着聊，并进方案后再确认
    const changed = await settleSchemes(await discussFollowUp(reply.change.scenes, reply.change.content), reply.change.scenes, source)
    if ('interrupted' in changed) return changed
    source = changed
    basics = proposeFlowBasics(source.schemes, picked)
  }
  // 目标分支上已经有流程文件：问用户，换了分支再看一次
  let branch = basics.branch_options[0].branch
  while (findFlowFileOnBranch(branch)) {
    const next = await askTakenBranch(branch)
    if (!next)
      return interruptWith(
        `目标分支 ${branch} 上已经有流程文件：要接着跑那份流程，切到 ${branch} 后说「继续」；要把这次的结论并进去，切到 ${branch} 后直接说要改什么`,
      )
    branch = next
  }
  // 切分支、排正式清单、新建流程文件
  return createFirstFlow(flow, source, basics, branch)
}

/**
 * 流程里的一轮返回「是」：流程信息有分支
 *  1. 整理方案：这一场之前的方案从流程信息里取（见 collectFlowSchemes），结论并进那份方案
 *  2. 这一场自己没聊全：给这个讨论任务追加一轮接着聊，场景还是这一场，讨论内容写这一场到目前为止的方案和要接着聊的，这次不往下排
 *  3. 这一场聊完：任务里没有别的没返回的轮次就记完成
 *  4. 聊技术的这一轮聊完、清单里还没有实现任务：技术方案、档位、项目交给用户确认，只确认这一次
 *     - 不做了：中断
 *     - 档位和项目这时就定了，用户换的直接用，简单档项目留空；按定下的档位把其余清单一次排出来，内容按排清单的写法，见 arrangeTasks；简单档的执行测试、一般档的出稿默认不排，要不要排见 judgeOptionalTasks
 *     - 之前说过整个不用测、不用审还管着的：这次排出的执行测试、CR 那一轮直接记已取消，见 cancelDeclinedChecks
 *     - 一般、复杂档用户要改这一场的：给这个讨论任务追加一轮接着聊，讨论内容写这一场到目前为止的方案和要改的，见 buildFollowUpContent；要改别的场景的放进那几场，见 routeChange
 *     - 在排好的清单上找受影响的任务，之后不再确认
 *  5. 其他情况都不停、不确认：一般、复杂档已经排了实现任务的，先按这一场的方案看项目、页面有没有加减，见 checkScope；在清单上找受影响的任务；再把这一场的方案换进用到它的、还没派出的轮次，找影响换进去的留着，见 fillSettledParts；写文档派出过的追加后来才聊完的方案，见 buildDocFills；直接往下
 *  6. 执行测试、CR、写总结、提交推送不在这时加轮次，前面的任务做完时由 addNextRounds 加；例外是和代码改动无关、单独补的用例和要 CR 再审的那处，当场按那一轮做到哪了落，见 writeAffected
 * @param flow 流程信息
 * @param item 这一轮的返回
 * @returns 后续的写入和异常信息，或者要求中断
 */
async function handleFlowDiscussSuccess(flow: IFlowInfo, item: IRoundResultItem): Promise<IHandleWriteResult | IHandleInterruptResult> {
  const result = item.result as ISkillResult<IDiscussResult>
  // 这个任务自己的场景，照这一轮的入参
  const task = flow.tasks.find(({ key }) => key === item.key)
  const round = task?.items.find(({ id }) => id === item.id)
  const scene_param = round?.params?.[0]
  const own_scenes = [scene_param].flat().filter((value): value is EDiscussScene => Object.values<unknown>(EDiscussScene).includes(value))
  // 整理方案：这一场之前的方案从流程信息里取，结论并进去
  const base = collectFlowSchemes(flow, []).filter(({ scene }) => own_scenes.includes(scene))
  const schemes = buildSchemes(result.data, base)
  // 这一场自己没聊全：追加一轮接着聊，带上到目前为止的方案，这次不往下排
  const open = findOpenMatters(result, own_scenes)
  if (open) return { write_list: [buildFollowUpRound(item.key, scene_param, schemes, open)] }
  // 这一场聊完：任务里没有别的没返回的轮次就记完成
  const done_list = buildTaskDoneWrite(flow, item.key, item.id)
  const is_tech = own_scenes.includes(EDiscussScene.TECH)
  const has_implement = flow.tasks.some(({ skill }) => skill === ESkillName.IMPLEMENT)
  const source: IAffectSourceInfo = {
    schemes,
    other_scene_content: result.data.other_scene_content ?? [],
    extra: result.extra === undefined ? [] : [result.extra],
  }
  const from = `${item.key} 的第 ${item.id} 轮`
  // 其他情况都不停、不确认：先看项目、页面有没有加减，在清单上找受影响的任务，再把方案换进用到它的、还没派出的轮次，直接往下
  if (!is_tech || has_implement) {
    const scope = checkScope(flow, formatSchemes(schemes), schemes)
    const added_list = scope.add_list.map(({ data }) => data)
    const affected = affectTasks(scope.preview, added_list, source, [item.key], { flow, rank: flow.rank, from })
    // 找影响已经换进去的留着，这一场的方案和还是代指的部分取最新的
    const filled = [
      ...fillSettledParts(flow, scope.preview, toParts(schemes)),
      ...appendDocResults(scope.preview, added_list, buildDocFills(schemes, flow.rank), flow.rank),
    ]
    const written = withScopeWrites(scope, { ...affected, write_list: [...affected.write_list, ...filled] })
    return { ...written, write_list: [...done_list, ...written.write_list] }
  }
  // 聊技术聊完、清单里还没有实现任务：只确认这一次
  const all = collectFlowSchemes(flow, schemes)
  const proposed = pickProjects(all)
  // 按这时的全部方案重新判档位，带着依据交给用户；和流程信息里原来的不一样，原来的也给用户看
  const judged = judgeRank(all)
  const previous_rank = judged.rank === flow.rank ? undefined : flow.rank
  const reply = await confirmTechPlan(schemes, judged, proposed, previous_rank)
  if (reply.quit) return interruptWith('用户不做了')
  // 档位和项目这时就定了：用户换的直接用，没换的用重新判出来的；简单档项目留空
  const rank = reply.rank ?? judged.rank
  const projects = rank === EFlowRank.SIMPLE ? [] : (reply.projects ?? proposed)
  // 按定下的档位把其余清单一次排出来；一般、复杂档要接着聊的那几场按没做完算
  const reopen = rank === EFlowRank.SIMPLE ? undefined : reply.change?.scenes
  const optional = judgeOptionalTasks(rank, all, projects)
  const add_list = addMissingTasks(flow, arrangeTasks({ rank, branch: flow.branch, schemes: all, projects, reopen, ...optional }))
  const added_list = add_list.map(({ data }) => data)
  const preview = buildPreview(flow.tasks, added_list)
  // 之前说过整个不用测、不用审还管着的：这次排出的那一轮直接取消
  const declined = cancelDeclinedChecks(flow, preview, added_list)
  // 用户要改这一场的：追加一轮接着聊，带上到目前为止的方案，流程文件里留得住这一场聊过的方案
  const own_change = rank !== EFlowRank.SIMPLE && reply.change?.scenes.some((scene) => own_scenes.includes(scene))
  const follow_up =
    reply.change && own_change
      ? [appendPreviewRound(preview, item.key, { params: [scene_param ?? [], buildFollowUpContent(schemes, reply.change.content)] })]
      : []
  const other_scenes = reply.change?.scenes.filter((scene) => !own_change || !own_scenes.includes(scene)) ?? []
  const change = reply.change && other_scenes.length > 0 ? { ...reply.change, scenes: other_scenes } : undefined
  // 在排好的清单上找受影响的任务，用户要改别的场景的放进那几场
  const affected = affectTasks(preview, added_list, { ...source, schemes: all, change }, [item.key], { flow, rank, from })
  return {
    write_list: [
      ...done_list,
      { layer: EFlowLayer.FLOW, action: EFlowWriteAction.UPDATE, data: { rank, projects: projects.map(({ name }) => name) } },
      ...add_list,
      ...declined,
      ...follow_up,
      ...affected.write_list,
    ],
    ...(affected.notices ? { notices: affected.notices } : {}),
    errors: affected.errors,
  }
}

/**
 * 技术确认后排出其余清单时，之前说过整个不用测、不用审还管着的（见 isCheckDeclined）：这次排出的执行测试、CR 那一轮直接记已取消
 *  - 说的时候清单里还没有这个任务，只在未按方案执行里记了一条；这里不再记一遍，不做的原因取那一条里的，带着用户当时的意思，之后只返回这一次的过程记录时也看得到
 *  - 取消之后还管不管，照停在取消的那一轮上看，见 isCheckDeclined
 * @param flow 流程信息
 * @param preview 清单，取消的原地改进去
 * @param added_list 这次排出的任务
 * @returns 取消的写入
 */
function cancelDeclinedChecks(flow: TRunFlowInfo, preview: ITaskItem[], added_list: INewTaskItem[]): TFlowWriteItem[] {
  return (['run_test', 'code_review'] as const)
    .filter((key) => added_list.some((data) => data.key === key) && isCheckDeclined(flow, key))
    .flatMap((key) => {
      const task = preview.find((item) => item.key === key)
      // 不做的原因取当时记的那一条里的；取不到的写一句
      const reason = readDeclineRecordReason(flow, key) ?? formatDeclineReason(['排出来之前说过整个不用做'])
      return task ? task.items.filter(({ status }) => status === ERoundStatus.TODO).flatMap((round) => cancelRound(task, round, reason)) : []
    })
}

/**
 * deep-discuss 返回「是」的处理：流程信息没有分支的是首聊，见 handleFirstDiscussSuccess；有分支的是流程里的一轮，见 handleFlowDiscussSuccess
 * @param flow 流程信息，只读
 * @param item 这一轮的返回
 * @returns 后续的写入和异常信息，或者要求中断
 */
async function handleDiscussSuccess(flow: TRunFlowInfo, item: IRoundResultItem): Promise<IHandleWriteResult | IHandleInterruptResult> {
  // 没有分支：首聊
  if (flow.branch === undefined) return handleFirstDiscussSuccess(flow, item.result as ISkillResult<IDiscussResult>)
  // 有分支：流程里的一轮；有分支的就有流程文件，需求名、档位和分支一起写下了
  return handleFlowDiscussSuccess(flow as IFlowInfo, item)
}

/**
 * deep-discuss 返回的处理，首聊和流程里的一轮共用，流程信息没有分支的就是首聊：
 *  - 成功：见 handleDiscussSuccess
 *  - 失败的原因里带「读取讨论内容异常」的，按读取异常处理；例外是原因里同时带「用户主动要求中断」的，中断优先，按中断处理，不问用户怎么修正
 *  - 其余一律按中断，不逐种识别：用户主动中断、没聊完、话题没定就返回、场景值不认识，没聊完时原因可能为空
 *  - 中断：停下，什么都不写；有流程文件的这一轮保持已派发，下次继续时由接上中断重新调起接着聊；首聊没有流程文件，直接结束
 *  - 已经确认、还没定的内容技能的返回里都有，不另外整理告诉用户
 *  - 有分支的读取异常：入参是从上一段结果整理出来的明文，读不到说明出了问题，直接中断，不问用户
 *  - 首聊读取异常：把原因告诉用户问怎么修正；用户不处理就中断；修正了就重调一次，给了新路径用新路径，没给用这一轮原来的入参。重调的返回成功交给 handleDiscussSuccess，失败一律中断，还是读取异常也不再问
 * @param flow 流程信息，只读；没有分支的是临时流程信息，这一轮就是首聊
 * @param item 这一轮的返回
 * @returns 后续的写入，或者要求中断
 */
export async function handleDeepDiscussResult(flow: TRunFlowInfo, item: IRoundResultItem): Promise<IHandleWriteResult | IHandleInterruptResult> {
  const { result } = item
  // 成功：交给「是」的处理
  if (result.success) return await handleDiscussSuccess(flow, item)
  // 用户主动中断：中断优先，原因里同时有读取异常也不问用户怎么修正
  if (result.reason?.includes(USER_INTERRUPT_MARK)) return interruptWith(result.reason)
  // 不是读取异常：一律按中断
  if (!result.reason?.includes(READ_ERROR_MARK)) return interruptWith(result.reason)
  // 有分支的读取异常：直接中断，不问用户
  if (flow.branch !== undefined) return interruptWith(result.reason)
  // 首聊读取异常：把原因告诉用户，问怎么修正
  const { fixed, path } = await askContentFix(result.reason)
  // 用户不处理：中断
  if (!fixed) return interruptWith(`用户没有修正讨论内容：${result.reason}`)
  // 原来的入参取流程信息里这一轮的；按 deep-discuss 的先后：场景、讨论内容，给了新路径换掉讨论内容，没给照原样
  const round_params = flow.tasks.find(({ key }) => key === item.key)?.items.find(({ id }) => id === item.id)?.params ?? []
  const params = path === undefined ? round_params : [round_params[0] ?? [], path, ...round_params.slice(2)]
  // 主会话重调一次
  const retry = await invokeSkill(ESkillName.DEEP_DISCUSS, buildRoundPrompt(ESkillName.DEEP_DISCUSS, undefined, params))
  // 重调还是失败：一律中断，还是读取异常也不再问
  if (!retry.success) return interruptWith(retry.reason)
  // 重调成功：交给「是」的处理，带上重调的返回
  return handleDiscussSuccess(flow, { ...item, result: retry })
}
