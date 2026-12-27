/** @module 流程入口读写流程文件、定位和派发轮次用到的类型 */

import { EFlowRank, EFlowStatus, ERoundStatus, ESkillName, ETaskStatus, IFlowInfo, IRoundItem, ISkillCallInfo, ITaskItem, TRunFlowInfo } from './common'
import { EDiscussScene, IDiscussResult } from './deep-discuss'
import { EImplementScene } from './implement'
import { ISkillResult } from './skill'

/** 流程文件的三层和顶层里的过程记录，每条写入都要点名写的是哪一样 */
export enum EFlowLayer {
  /** 顶层：需求名、流程状态、涉及的项目、档位 */
  FLOW = 'flow',
  /** 任务 */
  TASK = 'task',
  /** 轮次 */
  ROUND = 'round',
  /** 过程记录，顶层的 records */
  RECORD = 'record',
}

/** 写入动作枚举 */
export enum EFlowWriteAction {
  /** 新增 */
  ADD = 'add',
  /** 更新 */
  UPDATE = 'update',
}

/**
 * 新增的一轮，写进去是待派发；序号由写入函数接着任务里最后一轮给，不用传
 *  - 技能（skill）和入参（params）的写法同 ISkillCallInfo：技能和任务上的一样时不写，入参里内容还拿不到的先写代指
 */
export interface INewRoundItem extends ISkillCallInfo {
  /** 这一轮要等哪些任务，写法同 IRoundItem 的 wait；没有要等的就省略 */
  wait?: IRoundItem['wait']
}

/** 新增任务时带的一轮：比追加的轮次多一个状态，写入时就能是已返回；变更聊完给讨论任务追加的那一轮也用它 */
export interface INewTaskRoundItem extends INewRoundItem {
  /** 写入时这一轮已经返回的写 done，比如建流程文件之前就聊完的讨论、变更聊完给讨论任务记的那一轮；省略即待派发 */
  status?: ERoundStatus.DONE
}

/**
 * 新增的一个任务；实例 ID 第一次派出后才有，新增时不传
 *  - 任务名（key）、技能（skill）、角色（agent）、是否后台子任务（background）的写法同 ITaskItem
 */
export interface INewTaskItem extends Omit<ITaskItem, 'status' | 'task_id' | 'items'> {
  /** 写入时这个任务已经完成的写 done，要求每一轮都已返回；出现在建流程文件时（建文件前聊完的那个讨论任务和它的第一轮都已完成，它在清单里不一定排第一，比如先聊的是测试），以及变更聊到清单里没有的场景、当场加的讨论任务；省略时由写入函数按轮次定 */
  status?: ETaskStatus.DONE
  /** 这个任务的每一轮，至少一轮 */
  items: INewTaskRoundItem[]
}

/** 新建流程文件：写在临时流程信息上，状态固定从有效开始，任务另用新增任务写 */
export interface IFlowAddItem {
  /** 写哪一层：顶层 */
  layer: EFlowLayer.FLOW
  /** 动作：新增，也就是新建流程文件 */
  action: EFlowWriteAction.ADD
  /** 需求名、工作分支名、档位；涉及的项目还没定时不传，按空数组写 */
  data: Pick<IFlowInfo, 'name' | 'branch' | 'rank'> & Partial<Pick<IFlowInfo, 'projects'>>
}

/** 更新顶层 */
export interface IFlowUpdateItem {
  /** 写哪一层：顶层 */
  layer: EFlowLayer.FLOW
  /** 动作：更新 */
  action: EFlowWriteAction.UPDATE
  /** 只给要改的字段：流程状态、涉及的项目、档位；需求名建流程文件时写下，之后不改；分支名和流程文件所在目录是绑定的，不能改 */
  data: Partial<Pick<IFlowInfo, 'status' | 'projects' | 'rank'>>
}

/** 新增任务 */
export interface ITaskAddItem {
  /** 写哪一层：任务 */
  layer: EFlowLayer.TASK
  /** 动作：新增 */
  action: EFlowWriteAction.ADD
  /** 新增的任务，带上它的每一轮 */
  data: INewTaskItem
  /** 插在哪个任务前面，写任务名；省略时加在清单最后。清单按流程的先后排，后补进来的任务靠它放到本来的位置 */
  before?: ITaskItem['key']
}

/** 更新任务：记实例 ID、记完成、记连着没通过的次数、记文档停派的原因；执行中的状态由写入函数跟着轮次改，不用传 */
export interface ITaskUpdateItem {
  /** 写哪一层：任务 */
  layer: EFlowLayer.TASK
  /** 动作：更新 */
  action: EFlowWriteAction.UPDATE
  /** 要更新的任务的任务名 */
  key: string
  /** 只给要改的字段：实例 ID 第一次派出后记下；状态只能写 done，表示这个任务已完成；不支持写 doing，执行中的状态由 syncTaskStatus 跟着轮次同步；连着没通过的次数写 0、停派的原因写空串时去掉那个字段 */
  data: { task_id?: ITaskItem['task_id']; status?: ETaskStatus.DONE; fail_count?: number; hold_reason?: string }
}

/** 新增轮次：追加在任务的最后，是待派发；变更聊完，给讨论任务追加的那一轮写入时就是已返回 */
export interface IRoundAddItem {
  /** 写哪一层：轮次 */
  layer: EFlowLayer.ROUND
  /** 动作：新增 */
  action: EFlowWriteAction.ADD
  /** 追加到哪个任务，写任务名 */
  key: string
  /** 新增的这一轮；只有变更聊完、给讨论任务追加的那一轮带已返回，其余不带状态 */
  data: INewTaskRoundItem
}

/** 更新轮次 */
export interface IRoundUpdateItem {
  /** 写哪一层：轮次 */
  layer: EFlowLayer.ROUND
  /** 动作：更新 */
  action: EFlowWriteAction.UPDATE
  /** 这一轮所在任务的任务名 */
  key: string
  /** 要更新的轮次序号 */
  id: number
  /** 只给要改的字段：入参和等谁只有待派发的轮次能改，正在跑的轮次有变更的例外，见 changing；状态一次只往前走一步，写 doing 是派出、写 done 是返回；没派出就不做了的，从待派发直接写 canceled，同时给不做的原因；写 todo 是回退，只有没提交上的提交推送、没写成的写文档用，入参原样保留 */
  data: {
    status?: ERoundStatus.DOING | ERoundStatus.DONE | ERoundStatus.CANCELED | ERoundStatus.TODO
    params?: IRoundItem['params']
    wait?: IRoundItem['wait']
    skip_reason?: IRoundItem['skip_reason']
    /** 正在跑的轮次有变更、要给那个实例发消息时为 true：只能和入参一起写，入参是明文，轮次的状态不变 */
    changing?: true
  }
}

/** 新增过程记录：记进这次进入流程的那一项，还没有那一项的在 records 最后加一项；那一项里已经有的同一条不重复记 */
export interface IRecordAddItem {
  /** 写哪一样：过程记录 */
  layer: EFlowLayer.RECORD
  /** 动作：新增 */
  action: EFlowWriteAction.ADD
  /** 记成哪一样 */
  kind: EFlowRecordKind
  /** 要记的内容，一条一项，写清是什么、为什么 */
  items: string[]
}

/** 更新过程记录的完成标记：和流程状态写成完成、没提交上改回进行中同一批写 */
export interface IRecordUpdateItem {
  /** 写哪一样：过程记录 */
  layer: EFlowLayer.RECORD
  /** 动作：更新 */
  action: EFlowWriteAction.UPDATE
  /** 写 true 给所有没有标记的项打上，写 false 把这次打上的撤掉 */
  data: { flow_finished: boolean }
}

/** 一条写入：点名哪一样、新增还是更新 */
export type TFlowWriteItem =
  IFlowAddItem | IFlowUpdateItem | ITaskAddItem | ITaskUpdateItem | IRoundAddItem | IRoundUpdateItem | IRecordAddItem | IRecordUpdateItem

/**
 * 当下能派的一轮，带上派出要用的信息
 *  - 技能（skill）：轮次上写了用轮次的，没写用任务上的；入参（params）：这一轮的入参，可能还带着代指
 *  - 任务名（key）、角色（agent）、是否后台子任务（background）、实例 ID（task_id）取自这一轮所在的任务
 */
export interface IRunnableRoundItem extends ISkillCallInfo, Pick<ITaskItem, 'key' | 'agent' | 'background' | 'task_id'> {
  /** 轮次序号 */
  id: number
  /** 入参里还带着代指，派出前要先换成明文；没有代指时不返回 */
  has_ref?: true
}

/** 待派发、当下也不能派的一轮 */
export interface IBlockedRoundItem {
  /** 这一轮所在任务的任务名 */
  key: string
  /** 轮次序号 */
  id: number
  /** 不能派的原因，一条一个：同一个任务有一轮在跑、等的任务还没完成、排在前面的主任务还没完成、主会话正在做别的主任务 */
  reasons: string[]
}

/** 定位结果 */
export interface IFlowLocateResult {
  /** 当下能派的轮次，按派出的先后排：后台子任务在前、按清单里的先后，主任务最多一轮、排在最后 */
  runnable_list: IRunnableRoundItem[]
  /** 已派发还没返回的轮次：任务名、轮次序号、是否后台子任务、实例 ID */
  doing_list: Pick<IRunnableRoundItem, 'key' | 'id' | 'background' | 'task_id'>[]
  /** 待派发、当下也不能派的轮次 */
  blocked_list: IBlockedRoundItem[]
  /** 清单里的任务都已完成时才返回 */
  all_done?: true
}

/** 这次派出去的一轮 */
export interface IDispatchedRoundItem extends Pick<ITaskItem, 'key' | 'background'> {
  /** 轮次序号 */
  id: number
  /** 接这一轮的实例 ID；主任务由主会话自己做，没有 */
  task_id?: ITaskItem['task_id']
}

/** 一轮的执行结果：主任务的执行结果，或者后台子任务做完的交回；是哪个任务、哪一轮、哪个技能都从上下文带上 */
export interface IRoundResultItem extends IDispatchedRoundItem {
  /** 这一轮调的技能，结果处理按它走对应的处理 */
  skill: ESkillName
  /** 技能的返回结果，交给结果处理 */
  result: ISkillResult<unknown>
}

/** 后台子任务做到一半交回来的：没有「成功」，等主会话答复后接着做；是哪个任务、哪一轮、哪个技能都从上下文带上 */
export interface IHandBackItem extends IDispatchedRoundItem {
  /** 这一轮调的技能，按它找答复的处理 */
  skill: ESkillName
  /** 交回的内容原样放这里：稿子位置、截图、要定的问题 */
  hand_back: string
}

/**
 * 一个技能中途交回的答复：要问用户的问完、要审的审完，给出答复；流程文件不动，这一轮保持已派发
 * @param flow 流程信息，只读
 * @param item 交回的内容
 * @returns 答复，发给原来的实例
 */
export type THandBackReplyHandler = (flow: TRunFlowInfo, item: IHandBackItem) => Promise<string>

/** 主会话逐条定交回的问题的结果 */
export interface IQuestionDecideResult {
  /** 主会话定下的，一条一项，写明问题和怎么定的 */
  decided: string[]
  /** 主会话定不了的问题，一条一项 */
  open: string[]
}

/** 问题都定下来的结果 */
export interface IQuestionSettleResult {
  /** 每个问题怎么定的，写明哪些是用户定的；用户说不做了时是用户的原话 */
  decided: string
  /** 用户说不做了为 true */
  quit?: true
}

/** 出稿途中交回的是什么 */
export enum EHandBackKind {
  /** 拟定清单：主会话批准，或者改了再批 */
  DRAFT = 'draft',
  /** 定方向：问用户选哪个 */
  DIRECTION = 'direction',
  /** 代表页：主会话审，行了把代表页信息发给用户 */
  REPRESENTATIVE = 'representative',
  /** 其余页面：主会话审，不单独发给用户 */
  PAGES = 'pages',
  /** 工具用不了：问用户换工具还是停 */
  TOOL = 'tool',
}

/** 模型读出来的一次出稿交回 */
export interface IDesignHandBackInfo {
  /** 交回的是什么 */
  kind: EHandBackKind
  /** 夹着的需求问题，一条一项；没有时给空数组 */
  requirement_questions: string[]
}

/** 主会话审稿的结果 */
export interface IPageReviewResult {
  /** 页面状态齐、和方案对得上、照选定的方向做了为 true */
  pass: boolean
  /** 答复：通过的写确认，不行的写要调整的地方 */
  reply: string
}

/** 代表页信息，审过以后在对话里发给用户 */
export interface IRepresentativeInfo {
  /** 代表页 */
  page: string
  /** 稿子的完整路径 */
  design_path: string
  /** 整张截图的完整路径 */
  screenshot_path: string
  /** 方向 */
  direction: string
  /** 有哪些页面状态 */
  page_states: string[]
  /** 需求里没写、出稿时加的内容；没有时给空数组 */
  additions: string[]
}

/** 派发结果 */
export interface IFlowDispatchResult {
  /** 能派的都派出去并回写了为 true；有一轮没派成或者没记上为 false，按中断处理 */
  success: boolean
  /** 派发前的定位结果：没有能派的时候，靠它判断是等后台返回、清单都已完成，还是卡住了 */
  locate: IFlowLocateResult
  /** 这次派出去的后台子任务轮次，按派出的先后排；失败时也列出失败之前已经派出去的 */
  dispatched_list: IDispatchedRoundItem[]
  /** 主任务这一轮的执行结果；这次没有能派的主任务轮次时不返回 */
  main_round?: IRoundResultItem
  /** 确认提交时用户没确认的答复：说先不提交、说要改，或者停派的文档处理好了；确认了的、这次没有提交推送轮次的不返回 */
  commit_reply?: Omit<ICommitConfirmReplyResult, 'files'>
  /** 没派成、没记上的原因，成功时不返回 */
  errors?: string[]
}

/** 接上中断轮次的结果 */
export interface IFlowResumeResult {
  /** 已派发还没返回的轮次都接上了为 true；有一轮新开不成或者没记上为 false，按中断处理 */
  success: boolean
  /** 上下文里找到返回、文件里还没记已返回的轮次，带着返回结果交给结果处理：交回了还没来得及处理的，处理了但没记上的（没有对应的处理、写不进去）；处理要求中断的那份返回不算，这一轮照没有返回接上 */
  returned_list: IRoundResultItem[]
  /** 续派给原实例接着做的后台子任务轮次，断在交回还没答复、答复发给原实例的也在里面 */
  resumed_list: IDispatchedRoundItem[]
  /** 原实例续不上、新开实例接着做的后台子任务轮次，带新的实例 ID；失败时也列出失败之前已经新开的 */
  restarted_list: IDispatchedRoundItem[]
  /** 主会话重新调起技能后，主任务这一轮的执行结果；没有中断的主任务轮次，或者它的返回已经放进 returned_list 时不返回 */
  main_round?: IRoundResultItem
  /** 新开不成、没记上的原因，成功时不返回 */
  errors?: string[]
}

/** 处理要求停下：什么都不写，按中断返回 */
export interface IHandleInterruptResult {
  /** 固定为 true，和后续写入区分开 */
  interrupted: true
  /** 停下的原因 */
  reason: string
}

/** 正在跑的一轮有变更：写入之后给那个实例发的消息 */
export interface IChangeNoticeItem {
  /** 任务名 */
  key: string
  /** 正在跑的那一轮 */
  id: number
  /** 这次变了什么，一条一项，写法见 IChangeItem */
  content: string[]
  /** 消息发不出去时按已返回处理的写入，见 buildFallback；CR 撤掉的那处、整轮不用做了的、没有页面了的不处理，为空数组 */
  fallback: TFlowWriteItem[]
}

/** 处理给出的后续写入，以及不中断、要让用户看到的异常 */
export interface IHandleWriteResult {
  /** 后续的写入，没有时给空数组 */
  write_list: TFlowWriteItem[]
  /** 写入之后要给正在跑的实例发的变更消息，见 IChangeNoticeItem；没有就不返回 */
  notices?: IChangeNoticeItem[]
  /** 成功时需要说明的异常：从哪来的、什么内容、为什么没有任务接；没有就不返回 */
  errors?: string[]
  /** 写入之后往下执行停下、start-flow 返回的原因，流程保持写入后的状态，下次继续时接着派；不停的不返回 */
  stop?: string
}

/**
 * 一个技能这一轮返回的处理：按返回定后续的写入，要问用户的问完再给；要停下的给出中断和原因
 *  - 给出的写入里不用带这一轮记已返回，由结果处理一起写在最前面
 *  - 给出中断时什么都不写：这一轮保持已派发，有流程文件的下次继续时由接上中断重新调起
 * @param flow 流程信息，只读；没有分支的是临时流程信息，这一轮就是首聊
 * @param item 这一轮的返回
 * @returns 后续的写入和异常；要停下时给出中断和原因
 */
export type TRoundResultHandler = (flow: TRunFlowInfo, item: IRoundResultItem) => Promise<IHandleWriteResult | IHandleInterruptResult>

/** 一轮返回的处理结果 */
export interface IFlowHandleResult {
  /** 这一轮记了已返回、后续写入也都写上了为 true；没有对应的处理、处理要求中断或者写不进去为 false，按中断处理 */
  success: boolean
  /** 处理不了、要求中断、写不进去的原因，写不进去时带上这一轮处理带出的异常、要停下的原因和提交推送没提交上的原因；成功时是需要说明的异常，没有就不返回 */
  errors?: string[]
  /** 都写上了、但往下执行要停下的原因，见 IHandleWriteResult；不停的不返回 */
  stop?: string
}

/** 入口从「内容」识别出的意图，可能不止一种，见 IEntryIntentResult；无不和别的一起出现 */
export enum EEntryIntent {
  /** 新需求：要做一件新的事，和当前分支上已有的流程不是同一个需求 */
  NEW = 'new',
  /** 继续：接着做已经开始的需求，没有提出新的内容 */
  CONTINUE = 'continue',
  /** 变更：已经开始的需求变了，或者其中某一部分要重新做；流程结束后又要修改也算，如提交后评审要求修改 */
  CHANGE = 'change',
  /** 暂停：先不做、先停一下，之后还要接着做 */
  PAUSE = 'pause',
  /** 终止或结束：要求停下当前流程，不再往下做 */
  STOP = 'stop',
  /** 无：内容或者历史对话和上下文都识别不出，如全新会话无内容输入 */
  NONE = 'none',
}

/** 入口识别意图的结果 */
export interface IEntryIntentResult {
  /** 识别出的意图，一种一项；识别不出时只有无 */
  intents: EEntryIntent[]
  /** 新需求和终止或结束一起说时，属于新需求的那部分内容；别的情况不返回 */
  new_content?: string
}

/** 往下执行从哪个入口进，按意图拿流程信息 */
export enum EFlowEntry {
  /** 变更：读当前分支的流程文件，先写变更再往下执行；当前分支没有流程文件的，问用户切分支还是开新流程，答了别的内容的回到识别意图再走一遍 */
  CHANGE = 'change',
  /** 新需求：建临时流程信息，不读当前分支的流程文件，从首聊开始往下执行 */
  NEW = 'new',
  /** 继续：用户明确说了接着做；这个会话里首聊确认后切分支没成功的，由入口带上那一次的返回、用聊好的结论再切一次；其余读当前分支的流程文件往下执行，暂停、接着执行当前流程也借这个入口进来、不重切，已终止的不问、直接改回进行中；当前分支没有流程文件的，问用户切分支还是开新流程，答了别的内容的回到识别意图再走一遍；文件在但读不了、结构不对的停下，流程进度写读不了 */
  CONTINUE = 'continue',
  /** 无：没带内容进来、也识别不出意图，当前分支有流程文件时从这里进；已终止的先问用户是否继续，其余和继续一样。没有流程文件的不从这里进，入口先问这次要做什么，按回复重新识别意图 */
  NONE = 'none',
}

/** 当前分支没有流程文件时，用户选的去处；三个字段都没给是用户不做了 */
export interface INoFlowReplyResult {
  /** 切到哪个分支接着做那个分支上的流程：用户选切分支时给 */
  branch?: string
  /** 开新流程为 true */
  new_flow?: true
  /** 用户答的是别的内容时原样给：作为「内容」回到入口重新识别意图 */
  other?: string
}

/** 过程记录的六样，取值是 IFlowRecordItem 里的字段名 */
export enum EFlowRecordKind {
  /** 模型自己做的决策：子任务返回里对方案的调整（写文档的只记采用了的）、主会话答复中途交回时自己定的、主会话对卡点的处理、对非必改意见的取舍、对未提交原因的处理、测试自行拟定的判定依据 */
  DECISION = 'decisions',
  /** 未按方案执行的内容和原因：非本项目、跳过、不做的任务，用户确认不处理的卡点，跳过的测试或 CR，没验证的用例 */
  UNEXECUTED = 'unexecuted',
  /** 误报的缺陷和判定原因：执行测试核对后按误报处理的 */
  FALSE_DEFECT = 'false_defects',
  /** 用户确认跳过、没修的缺陷 */
  SKIPPED_DEFECT = 'skipped_defects',
  /** 用户确认跳过、没解决的 CR 意见 */
  SKIPPED_OPINION = 'skipped_opinions',
  /** 一般、复杂档停派的文档和原因，处理好了的也记一条 */
  HELD_DOC = 'held_docs',
}

/** 几项过程记录合起来的：同一条只有一次，没有内容的那几样不带 */
export type TFlowRecordSummary = Partial<Record<EFlowRecordKind, string[]>>

/** 流程的总结：过程记录带哪几项见 readReturnRecords；提交信息取 flow-commit 的返回 */
export type TFlowSummaryInfo = TFlowRecordSummary & {
  /** 提交信息：提交说明、提交号、合并请求链接；提交了、没推上去的 unpushed 为 true；没提交上时不返回 */
  commit?: { message: string; commit_id: string; pr_link?: string; unpushed?: true }
}

/** 执行过的一个任务和它的结果 */
export interface IExecutedTaskItem extends Pick<ITaskItem, 'key'> {
  /** 做了什么、结果如何；做到一半的写明还剩什么，每一轮都已取消的写不做的原因 */
  result: string
}

/** 流程进度：流程到了哪、整条清单里哪些任务执行过、哪些没执行，之前的会话里做的也算 */
export interface IFlowProgressInfo {
  /** 流程状态：进行中、已完成、已终止；none 是当前分支没有流程文件，unreadable 是流程文件在但读不了、结构不对，这两种没有下面两项 */
  status: EFlowStatus | 'none' | 'unreadable'
  /** 执行过的任务，按清单的顺序；有派出过的轮次的，和每一轮都已取消的；没有就不返回 */
  executed_list?: IExecutedTaskItem[]
  /** 没执行的任务名，按清单的顺序：一轮都没派出过的；没有就不返回 */
  unexecuted_list?: string[]
}

/** 入口的最终回复：任务和各类去重后的过程记录逐条分行，核对条数和内容后写全，提交确认时展示过的也要写 */
export interface IFlowRunResult {
  /** 流程进度，返回时最新的，见 IFlowProgressInfo */
  progress: IFlowProgressInfo
  /** 停下的原因在前，卡住时带上每一轮不能派的原因；往下执行时各轮处理带出的异常在后，流程完成时也带上；都没有就不返回 */
  errors?: string[]
  /** 总结：不管停在哪，有过程记录或者提交信息就返回，都没有时不返回，见 TFlowSummaryInfo */
  summary?: TFlowSummaryInfo
  /** 返回时流程是进行中的才有，写在返回的最后：告诉用户之后要接着做或者要提交，说「继续」重新进入流程 */
  resume_hint?: string
}

/** 等后台交回时等来的用户的话 */
export interface IUserMessageItem {
  /** 用户的原话 */
  user_message: string
}

/** 流程执行中用户的话是什么意思 */
export enum EUserMessageKind {
  /** 要改：走变更处理，处理完接着往下派 */
  CHANGE = 'change',
  /** 只是问问题、提新需求：回答完、告诉用户为什么现在不开新需求后接着跑，不动清单 */
  QUESTION = 'question',
  /** 暂停：先不做、先停一下、先停止流程这类；等在跑的后台轮次做完、返回照常处理，不再派出新的轮次，流程保持进行中 */
  PAUSE = 'pause',
  /** 终止或结束：结束任务，在跑的后台实例马上停掉，流程记终止 */
  STOP = 'stop',
  /** 停派的文档用户处理好了：解除停派，积压的轮次接着派 */
  DOCS_FIXED = 'docs-fixed',
}

/** 读出来的用户的话 */
export interface IUserMessageResult {
  /** 是什么意思；暂停和别的意图一起说的，这里是别的意图，暂停写在 pause 上 */
  kind: EUserMessageKind
  /** 要改的是变更内容，终止的是原因；只是问问题、提新需求、暂停、文档处理好了的不返回 */
  content?: string
  /** 别的意图之外还要暂停为 true：先处理别的意图，再暂停 */
  pause?: true
}

/** 没做完的那部分按原因分开：实现部分完成时没完成的任务，执行测试里无法验证的用例 */
export interface IUnfinishedSortResult {
  /** 卡点主会话解决了的：一条写卡点怎么解决的、接着做或者接着测哪几条 */
  solved: string[]
  /** 卡点主会话解决不了、要问用户的，一条一项 */
  blocked: string[]
  /** 剩下要问用户怎么办的，一条一项：实现是自测没通过、别的原因没做的；测试是缺判定依据、拟定不了的。不含用户确认过不处理的卡点、实现判为误报的缺陷、判为误判的 CR 意见 */
  open: string[]
  /** 多个项目时，原因是对方项目的问题：对接时对方的实际表现和约定不一致，一条一项，写清对方哪里不一致；不问用户，给对方项目改。没有时省略 */
  other_project?: string[]
}

/** 用户对解决不了的卡点的答复 */
export interface IBlockerReplyResult {
  /** 用户给了办法的：一条写卡点怎么解决的、接着做或者接着测哪几条 */
  solved: string[]
  /** 用户说不处理的，一条一项 */
  declined: string[]
}

/** 实现没完成的项，用户选怎么办 */
export enum EUndoneOption {
  /** 继续自测修复：给实现追加一轮，只写没通过的那部分 */
  RETRY = 'retry',
  /** 先不管：按完成往下 */
  IGNORE = 'ignore',
  /** 改方案：走变更 */
  CHANGE = 'change',
}

/** 用户对实现没完成项的答复 */
export interface IUndoneOptionReplyResult {
  /** 选了哪一个 */
  option: EUndoneOption
  /** 改方案时要改的内容 */
  change?: string
}

/** 非必改意见改不改：主会话定的和用户定的合在一起 */
export interface IOpinionDecideResult {
  /** 要改的意见，一条一项，写法同给实现的意见 */
  fix: string[]
  /** 不改的意见和不改的原因，一条一项 */
  keep: string[]
  /** 主会话定不了、要问用户的意见，一条一项；问完用户的结果里为空数组 */
  open: string[]
}

/** 用户对「提交并推送」的答复；都没给是确认，按汇总的文件范围提交 */
export interface ICommitConfirmReplyResult {
  /** 用户去掉一些项目文件之后的文件范围，流程目录也是流程产物、不去掉，被忽略了的除外；没去掉时不返回 */
  files?: string[]
  /** 用户说先不提交为 true */
  declined?: true
  /** 用户说要改：要改的内容 */
  change?: string
  /** 明确要求改完后暂停，等变更和相应的回归、审查完成；单说先别提交不算 */
  pause_after_change?: true
  /** 停派的文档用户先处理好了为 true：解除停派，积压的轮次派完再回到确认提交 */
  docs_fixed?: true
}

/** 写文档没写成，主会话核对出来的问题在哪 */
export enum EDocFailureKind {
  /** 问题在环境上：落点不可写、没有写权限、写入出错 */
  ENVIRONMENT = 'environment',
  /** 给的内容错了：读不到、是空的、解析不出结构 */
  CONTENT = 'content',
  /** 文档本来就是最新的，没有要改的 */
  LATEST = 'latest',
}

/** 写文档没写成的核对结果 */
export interface IDocFailureJudgeResult {
  /** 问题在哪 */
  kind: EDocFailureKind
  /** 内容给错了的：改好的这一轮的内容，一份一项 */
  content?: string[]
}

/** 写文档返回里的调整采用不采用 */
export interface IAdjustDecideResult {
  /** 采用的，一条一项 */
  accepted: string[]
  /** 不采用的：写清改回方案原来的哪种写法，一条一项 */
  rejected: string[]
}

/** 给一个项目的实现任务的内容 */
export interface IProjectContentItem {
  /** 实现任务的任务名 */
  key: string
  /** 给它的内容，一条一项 */
  content: string[]
}

/** 变更内容分出来的两部分 */
export interface IChangeSplitResult {
  /** 已经说清楚的，一条一项 */
  settled: string[]
  /** 还没定的：属于哪几场、要聊什么 */
  open: IFollowUpItem[]
}

/** 已经分好、不用再聊的变更：写进清单用；简单档进行中的流程两样都有时分两次写，先写说清楚的，聊完写聊定的 */
export interface IChattedChangeInfo {
  /** 不用聊、已经说清楚的，一条一项；没有或者已经写过的为空数组 */
  settled: string[]
  /** 聊定的，一场一项；没聊、还没聊的为空数组 */
  schemes: ISchemeItem[]
}

/** 用户对出稿返回里调整的答复；都认可时两个字段都不返回 */
export interface IAdjustConfirmReplyResult {
  /** 不做了为 true */
  quit?: true
  /** 有要改的：要改的内容，以及用户认可的那些调整 */
  change?: { content: string; approved: string[] }
}

/** 一个场景的方案：deep-discuss 的结论按场景整理出来，不增删、不发散、不扩展 */
export interface ISchemeItem {
  /** 场景 */
  scene: EDiscussScene
  /** 方案内容；用户确认过处理办法、事实还没查到的，按那个办法写并注明待补；明确本期不做的，写进不做的范围 */
  content: string
}

/** 要接着聊的：改到哪几场、改什么 */
export interface IFollowUpItem {
  /** 改到的场景 */
  scenes: EDiscussScene[]
  /** 流程里来的变更才给：这次变了什么，按类型一条一项；首聊确认时改方案不给 */
  changes?: IChangeItem[]
  /** 要接着聊的内容；已经拍板的也写上，deep-discuss 把拍板的直接记成结论、不重问 */
  content: string
}

/** 变更内容的类型，写在每一条的开头 */
export enum EChangeType {
  /** 方案变动：<哪里>，<原来> → <改成> */
  MODIFY = '方案变动',
  /** 新增功能：<功能名>，换行写这个功能的完整方案，不带别的功能 */
  ADD = '新增功能',
  /** 删除功能：<功能名>，<去掉哪些内容> */
  REMOVE = '删除功能',
}

/** 变更内容的一条：开头的类型由代码写成「<类型>：」 */
export interface IChangeItem {
  /** 类型 */
  type: EChangeType
  /** 类型后面的内容，按类型的写法 */
  content: string
}

/** 需求涉及的一个项目 */
export interface IProjectItem {
  /** 项目名，实现任务名是 implement_<项目名> */
  name: string
  /** 有没有页面：有页面的实现在逻辑之外再排交互一轮，清单里排了出稿的再排样式和布局一轮 */
  has_page: boolean
}

/** 按分支规则给出的一个分支选项 */
export interface IBranchOptionItem {
  /** 分支名 */
  branch: string
  /** 沿用、新建还是切到已有的，以及会带过去的内容 */
  note: string
}

/** 判出来的档位和判断依据 */
export interface IRankJudgeResult {
  /** 档位 */
  rank: EFlowRank
  /** 一句判断依据，确认档位时给用户看，比如「动了业务逻辑，待办、清单、主题 3 个从零做的模块，所以是复杂」；流程文件不存 */
  basis: string
}

/** 首聊交给用户确认的需求名、分支、档位和项目 */
export interface IFlowBasicsInfo {
  /** 需求名 */
  name: string
  /** 分支选项：一般一个；起的名字被占用时两个，切到已有的和新建 -vN，由用户确认时选 */
  branch_options: IBranchOptionItem[]
  /** 档位 */
  rank: EFlowRank
  /** 档位的判断依据，见 IRankJudgeResult */
  rank_basis: string
  /** 涉及的项目，首聊含技术、档位不是简单时才有，其余为空数组 */
  projects: IProjectItem[]
}

/** 用户对首聊方案和需求名、分支、档位的答复 */
export interface IFirstConfirmReplyResult {
  /** 不做了为 true */
  quit?: true
  /** 改方案：要接着聊的场景和内容；没改方案时不返回 */
  change?: IFollowUpItem
  /** 用户选的或者自己填的分支；没提时不返回 */
  branch?: string
  /** 用户换的档位；没提时不返回 */
  rank?: EFlowRank
}

/** 用户对技术方案、档位和项目的答复，只确认这一次；这时不提供换分支 */
export interface ITechConfirmReplyResult {
  /** 不做了为 true */
  quit?: true
  /** 要改的方案：改到哪几场、改什么；没改方案时不返回 */
  change?: IFollowUpItem
  /** 用户换的档位；没提时不返回 */
  rank?: EFlowRank
  /** 用户改后的项目；没改时不返回 */
  projects?: IProjectItem[]
}

/** 影响的来源：受影响的任务都从这几样里找 */
export interface IAffectSourceInfo {
  /** 这次的方案 */
  schemes: ISchemeItem[]
  /** 返回里的「其他场景内容」 */
  other_scene_content: NonNullable<IDiscussResult['other_scene_content']>
  /** 返回里的「补充」，一次返回一项 */
  extra: unknown[]
  /** 用户确认时要改的方案；没有时不给 */
  change?: IFollowUpItem
}

/** 写入受影响任务时要用的信息 */
export interface IAffectContextInfo {
  /** 流程信息：取已经定了的部分时用，见 collectSettledParts */
  flow: TRunFlowInfo
  /** 档位 */
  rank: EFlowRank
  /** 给实现追加的轮次的场景类型：缺陷 bug-fix、CR 意见 review-items-handle、联调 joint；变更、讨论、改稿带出来的不传，按 requirement */
  scene_type?: EImplementScene
  /** 从哪来的，写进异常信息「<来源>带出的内容没有任务能接」：哪一场返回的，或者变更 */
  from: string
  /** 这次变更当场加的讨论任务：里面只有这次聊定的变更，当场建执行测试、CR 取方案时不算聊过；没有时不传 */
  new_discuss_keys?: string[]
}

/** 没有任务能接的一份内容 */
export interface IUnplacedItem {
  /** 什么内容 */
  content: string
  /** 为什么没有任务接，比如清单里没有聊 UI 的任务 */
  reason: string
}

/** 找受影响任务的结果 */
export interface IAffectFindResult {
  /** 受影响的任务和要给它的内容 */
  affected: IAffectedTaskItem[]
  /** 没有任务能接的内容 */
  unplaced: IUnplacedItem[]
}

/** 受影响的一个任务，以及要给它的内容 */
export interface IAffectedTaskItem {
  /** 任务名 */
  key: string
  /** 用到这次改的那一部分的是哪一轮：给实现的必须写，逻辑、交互、样式和布局排清单时的那一轮；还没派出、正在跑、做过的都给，怎么落由代码看那一轮做到哪了，见 writeAffected；别的任务省略时看排清单时的那一轮。给实现的一律写排清单时的那一轮：再改一次、改回去的，原来那条变更写在后来追加的哪一轮里另外找，按那一轮自己的状态落，见 locateAffected */
  id?: number
  /** 要给这个任务的内容，写这次改了什么：变更按类型一条一项，见 IChangeItem；补的用例、出稿要改的地方、缺陷、CR 意见这类不分类型的写文本 */
  content: string | (string | IChangeItem)[]
  /** 给执行测试、CR 的，补的用例、要审的那处，或者测试方案、CR 方案里的某一条又说不要了为 true，要改代码的不算：id 写它写在哪一轮里，几轮都写着的写最后一轮，写在方案里、有一轮正在跑的写正在跑的那一轮；怎么落见 locateAffected */
  dropped?: true
  /** 给执行测试、CR 的，用户说这次整个不用测、不用审为 true：不写 id，内容写用户的意思，怎么落见 declineCheck */
  declined?: true
}

/** 写文档派出过之后才定的一样结果：复杂档聊完的 CR 方案给写技术文档、出稿的稿子给写 UI 文档；一般档只有一个写文档任务，后来才聊完的哪一场方案、后来才出的稿子都给它 */
export interface IDocFillItem {
  /** 写文档任务的任务名 */
  key: string
  /** 是哪一部分，看之前给过它没有 */
  kind: TContentPartKind
  /** 之前没给过它时追加的一轮的内容，比如「新增：设计稿」 */
  added: string
  /** 之前给过它时追加的一轮的内容：这一次的变更；由找受影响的任务给的不传 */
  changes?: IChangeItem[]
}

/** 一轮内容里的一部分是什么：某一场的方案写场景，设计稿清单写 design，某个项目的实现结果写它的实现任务名 */
export type TContentPartKind = EDiscussScene | 'design' | `implement${string}`

/** 一轮内容里定了的一部分 */
export interface IContentPartItem {
  /** 哪一部分 */
  kind: TContentPartKind
  /** 最新的完整内容，不带开头的标记 */
  content: string
}

/** 看范围变没变的结果：项目、页面加减之后清单要补的、要取消的；范围没变时只有找影响用的清单，其余为空 */
export interface IScopeChangeResult {
  /** 找影响用的清单：已有的任务带上这次补的任务、追加的轮次、取消的轮次和重算的等待 */
  preview: ITaskItem[]
  /** 补进清单的任务，位置按排清单时的先后 */
  add_list: ITaskAddItem[]
  /** 项目名单、追加的轮次、取消的轮次、重算的等待的写入，写在补的任务后面 */
  write_list: TFlowWriteItem[]
  /** 砍掉的项目、页面有轮次正在跑的：写入之后给那个实例发的消息，见 IChangeNoticeItem；没有就不返回 */
  notices?: IChangeNoticeItem[]
}

/** 排清单要用的信息 */
export interface ITaskArrangeInfo {
  /** 档位 */
  rank: EFlowRank
  /** 工作分支名，写进文档路径、实现和提交的入参 */
  branch: string
  /** 已经聊出来的各场景方案，聊过的场景排成已完成的讨论任务 */
  schemes: ISchemeItem[]
  /** 涉及的项目；简单档和还没聊技术时为空数组 */
  projects: IProjectItem[]
  /** 为 true 时只排到聊技术为止：一般、复杂档在技术聊完之前 */
  until_tech?: true
  /** 这一批里要接着聊的场景：聊过的也按没做完算，等它的轮次写代指；没有时不传 */
  reopen?: EDiscussScene[]
  /** 简单档要排执行测试为 true：动了业务逻辑，或者调用者主动要求测，见 isTestNeeded；默认不排，聊过测试方案的不看它、一定排；一般、复杂档不看它 */
  needs_test?: true
  /** 一般档要排出稿为 true：调用者提到要出稿，见 isDesignNeeded；默认不排；复杂档有页面就排，不看它 */
  needs_design?: true
}
