/** @module UI 设计稿技能的出稿信息、设计稿清单、确认答复与返回类型 */

/** 出稿方式，在【准备】里按「内容」确定 */
export enum EDesignMode {
  /** 新出：「内容」里没有带已有设计稿的位置和要改的地方 */
  NEW = 'new',
  /** 改稿：「内容」里带了已有设计稿的位置和要改的地方 */
  REVISE = 'revise',
}

/** 设计稿清单里每个页面的确认情况 */
export enum EDesignStatus {
  /** 未出：还没出稿 */
  NOT_STARTED = 'not-started',
  /** 待确认：已出稿，调用者还没确认 */
  PENDING = 'pending',
  /** 已确认：调用者明确确认可用 */
  CONFIRMED = 'confirmed',
  /** 不出：调用者决定不出 */
  DROPPED = 'dropped',
}

/** 要出的一个页面，以及这个页面要出的页面状态 */
export interface IDesignPageItem {
  /** 页面 */
  page: string
  /** 要出的页面状态，比如默认、空数据、加载中、加载失败、无权限、长文本或极值、禁用、操作中 */
  page_states: string[]
}

/** 出稿前定下的五项出稿信息 */
export interface IDesignInfo {
  /** 工具和交付方式：用什么出稿，设计稿以什么形式交付 */
  tool: string
  /** 页面和状态：要出哪些页面，每个页面出哪些页面状态；改稿时只有受影响的页面 */
  pages: IDesignPageItem[]
  /** 参考页：这次沿用哪个现有页面的风格；改稿时是已有设计稿；项目里没有可参考的页面时为 null，表示无 */
  reference_page: string | null
  /** 代表页：先出哪一页定方向；改稿时不定 */
  representative_page?: string
  /** 位置：设计稿放哪；设计稿不是本地文件时不定 */
  location?: string
}

/** 拟定清单里的一项：取不到、按拟定做法定出来、等调用者批准的出稿信息 */
export interface IDraftItem<K extends keyof IDesignInfo = keyof IDesignInfo> {
  /** 是哪一项出稿信息 */
  key: K
  /** 拟定的值，调用者改了按改后的值 */
  value: IDesignInfo[K]
  /** 拟定的原因；代表页必须写明选它的原因 */
  reason?: string
}

/** 设计稿清单里的一条，这次要出的页面每个一条；返回时按页面、页面状态、位置、确认情况的顺序列成表格 */
export interface IDesignItem extends IDesignPageItem {
  /** 位置：设计稿的文件路径或链接，出稿后才有 */
  location?: string
  /** 确认情况 */
  status: EDesignStatus
}

/** 超出调整列表里的一条：调用者看稿时提出、设计稿表达不全的调整 */
export interface IOutOfScopeAdjustmentItem {
  /** 页面 */
  page: string
  /** 原来怎么定；「内容」里没有的新增项写「无」 */
  before: string
  /** 现在怎么定 */
  after: string
}

/**
 * 调用者对一批设计稿的回复里，一条明确的表态；一条回复可以有多条
 *  - confirm：明确确认可用
 *  - adjust：对某个页面提了调整
 *  - hand_back：确认的同时，把某个页面的某些内容交回来定；本身算确认，这一批记已确认，定下的内容要改稿的这一页改回待确认
 *  - drop_rest：剩下的页面不用出
 *  - drop：某个页面不用出
 *  - stop：不做了，或者要求直接返回
 * 回复没有明确表态（「继续」「嗯」）或者没有回答时，没有任何一条
 */
export type TConfirmReplyItem =
  | { kind: 'confirm' }
  | { kind: 'adjust'; page: string; content: string }
  | { kind: 'hand_back'; page: string; content: string }
  | { kind: 'drop_rest' }
  | { kind: 'drop'; page: string }
  | { kind: 'stop' }

/** 工具用不了时调用者的选择：换一种工具（没指定就用 HTML 页面），或者停下 */
export type TToolUnavailableReply = { action: 'switch'; tool?: string } | { action: 'stop' }

/** 返回的结果数据；没有内容的字段不返回，【准备】或【定出稿信息】阶段中断时为空对象 */
export interface IDesignUiResult {
  /** 实际用的工具和设计稿的交付形式 */
  tool_and_delivery?: string
  /** 设计稿清单，表头依次为页面、页面状态、位置、确认情况；位置写文件路径或链接 */
  design_list?: IDesignItem[]
  /** 超出内容的调整，表头依次为页面、原来怎么定、现在怎么定；没有时不返回 */
  out_of_scope_adjustment_list?: IOutOfScopeAdjustmentItem[]
}
