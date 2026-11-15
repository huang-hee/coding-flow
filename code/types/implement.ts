/**
 * @module 实现技能相关类型定义
 */

import { IRuleItem } from './common'

/** 实现场景枚举：只决定分支策略，任务怎么处理跟内容走 */
export enum EImplementScene {
  /** 需求逻辑实现 */
  REQ = 'requirement',
  /** 问题修复 */
  BUG_FIX = 'bug-fix',
  /** 联调 */
  JOINT = 'joint',
  /** CR项处理 */
  REVIEW_ITEMS_HANDLE = 'review-items-handle',
}

/** 实现状态枚举 */
export enum EImplementStatus {
  /** 完成：任务列表里必须做的任务都是已完成，并且自测任务列表里必须做的自测都是通过；两份列表分别排除处置或结果为不做、非本项目、跳过的项 */
  COMPLETED = 'completed',
  /** 部分完成：执行完了，有必须做的任务不是已完成，或者必须做的自测不是通过 */
  PARTIAL = 'partial',
  /** 中断：参数缺失、分支检查不通过、读取内容异常、内容为空、没有要做的任务 */
  INTERRUPTED = 'interrupted',
}

/** 任务类型枚举 */
export enum EImplementTaskType {
  /** 改动：需要对文件进行改写的操作 */
  CHANGE = 'change',
  /** BUG修复：先复现，再根据结果做对应改动或者操作 */
  BUG_FIX = 'bug-fix',
  /** 联调：先核实项目当前状态，再根据结果做对应改动或者操作 */
  JOINT = 'joint',
  /** CR项处理：先核对意见，再根据结果做对应改动或者操作 */
  REVIEW_ITEMS_HANDLE = 'review-items-handle',
  /** 自测：内容里写明的自测点，改动后的影响点也作为这一类加入 */
  SELF_TEST = 'self-test',
  /** 其他验证类：先验证，再根据验证结果做对应改动或者操作 */
  VERIFY = 'verify',
}

/** 处置枚举：任务列表里每条非自测任务一个处置 */
export enum EImplementTaskDisposition {
  /** 已完成：执行完并且关联的自测任务里要做的都通过（结果为不做、跳过的不算要做）；没有关联自测的，基线验证通过就是已完成；按任务类型不改、记了依据的也算 */
  DONE = 'done',
  /** 部分完成：执行完了，关联的自测里要做的有通过的也有没通过的 */
  PARTIAL = 'partial',
  /** 未通过：执行完了，关联的自测里要做的没有一个通过 */
  FAILED = 'failed',
  /** 不做：内容或者要求里明确不做的，原因是依据的那句 */
  NOT_TODO = 'not-todo',
  /** 非本项目：不归本项目、超出项目边界的，整条或者从任务里切出去的那部分 */
  OUT_OF_PROJECT = 'out-of-project',
  /** 跳过：可跳过评估后不做的，带原因 */
  SKIPPED = 'skipped',
  /** 没做：前置没做成、卡点处理不了、复现不出来、CR 意见不符合、对接问题这些原因没做的，带原因 */
  UNDONE = 'undone',
}

/** 自测结果枚举：自测任务列表里每条自测任务一个结果 */
export enum ESelfTestResult {
  /** 通过 */
  PASSED = 'passed',
  /** 不通过：带不通过的点和原因 */
  FAILED = 'failed',
  /** 没做：工具或环境处理不了、要测的改动全都没做或被跳过、对接问题，带原因 */
  NOT_DONE = 'not-done',
  /** 跳过：可跳过评估后不做的，带原因 */
  SKIPPED = 'skipped',
  /** 非本项目：要测的内容不归本项目的 */
  OUT_OF_PROJECT = 'out-of-project',
  /** 不做：内容或者要求里明确不测的，原因是依据的那句 */
  NOT_TODO = 'not-todo',
}

/** 任务项 */
export interface IImplementTaskItem {
  /** 任务编号，供依赖列表、测试列表引用 */
  id: string
  /** 任务类型 */
  type: EImplementTaskType
  /** 任务内容 */
  content: string
  /** 可跳过标记：true 为可跳过，表示可以跳过或者本次可以不执行；false 为必须做 */
  skippable: boolean
  /** 匹配规则：对这条任务生效、和默认做法不一致的规则；没有时为空数组 */
  matched_rules: IRuleItem[]
  /** 处置：任务列表里的非自测任务才有；为空表示还没处理或者还在处理 */
  disposition?: EImplementTaskDisposition
  /** 自测结果：自测任务列表里的自测任务才有；为空表示还没测 */
  self_test_result?: ESelfTestResult
  /** 不通过的点：自测结果为不通过时带，轮次按它修 */
  failed_points?: string[]
  /** 原因：处置或结果为不做、非本项目、跳过、没做、不通过时写明，不改记了依据的写依据；没有时不返回 */
  reason?: string
  /** 去除可跳过标记的原因：被必须做的任务依赖，或者合并时有原任务必须做；没有去除时不返回 */
  promote_reason?: string
  /** 调整原因：摸清项目后补充、拆分或合并出来的任务，写明怎么调整的、为什么调整、来自哪些原任务编号；补充的写明是在哪一步补的和为什么补；执行时去掉不归本项目的部分的写明去掉了哪部分；没有调整过的任务不返回 */
  adjust_reason?: string
  /** 依赖列表：要先执行的任务编号；没有时为空数组 */
  depend_ids: string[]
  /** 测试列表：结果会影响这个任务的自测任务编号；没有时为空数组 */
  test_ids: string[]
  /** 读代码时记在这条任务上的结果：涉及的模块、代码位置、读到的情况；动手前才有 */
  read_notes?: string
}

/** 返回的自测项：自测任务按返回表精简后的一条 */
export interface IImplementResultSelfTestItem {
  /** 自测任务编号，供任务的影响引用 */
  id: string
  /** 自测内容 */
  content: string
  /** 自测结果 */
  result: ESelfTestResult
  /** 不通过的点：结果为不通过时带 */
  failed_points?: string[]
  /** 原因：结果为不通过、没做、跳过、不做时写明；没有时不返回 */
  reason?: string
}

/** 自测总结 */
export interface ISelfTestSummary {
  /** 自测了什么、结果怎样：自测任务列表按返回表精简后的列表 */
  list: IImplementResultSelfTestItem[]
  /** 改了什么：脚本、MOCK数据、SQL文件等自测过程对项目文件的改写；没有时不返回 */
  changed?: string
  /** 哪些没测到，带原因；没有时不返回 */
  untested?: string
}

/** 返回的任务项：任务列表按返回表精简后的一条 */
export interface IImplementResultTaskItem {
  /** 任务编号 */
  id: string
  /** 任务内容 */
  content: string
  /** 处置 */
  disposition: EImplementTaskDisposition
  /** 原因：处置为不做、非本项目、跳过、没做时写明，不改记了依据的写依据；没有时不返回 */
  reason?: string
  /** 去除可跳过标记的原因：被必须做的任务依赖，或者合并时有原任务必须做；没有去除时不返回 */
  promote_reason?: string
  /** 调整原因：补充、拆分、合并、去掉不归本项目的部分，写明怎么调整的、为什么；没有调整过的任务不返回 */
  adjust_reason?: string
  /** 影响：处置不是已完成时，影响到这条任务的、结果不是通过的自测任务编号；没有时不返回 */
  affected_by?: string[]
}

/** 执行中维护的记录 */
export interface IImplementRecords {
  /** 任务列表：非自测任务，每条带处置 */
  task_list: IImplementTaskItem[]
  /** 自测任务列表：自测任务，每条带结果；结果为不通过的就是轮次要处理的 */
  self_test_list: IImplementTaskItem[]
  /** 原有问题：基线里原本就有、不在任务列表里的问题，以及执行中发现的任务以外的问题 */
  existing_issues: string[]
  /** 改动的文件，相对仓库根目录 */
  changed_files: string[]
}

/** 模块项 */
export interface IProjectModuleItem {
  /** 模块名 */
  name: string
  /** 模块所在目录 */
  path: string
  /** 涉及这个模块的任务编号 */
  task_ids: string[]
}

/** 项目信息：摸清项目时识别出来的，供跑基线和自测使用 */
export interface IProjectInfo {
  /** 基本信息：技术栈（语言、框架、包管理、构建和工程化工具）、目录结构和架构、环境依赖（跑检查和测试需要的依赖、服务、环境变量，以及项目里准备它们的办法） */
  base_info: string[]
  /** 任务涉及的模块 */
  modules: IProjectModuleItem[]
  /** 检查命令：类型检查、lint；项目没有定义时为空数组 */
  check_commands: string[]
  /** 验证命令：构建、校验这类项目自己定义的验证；项目没有定义时为空数组 */
  verify_commands: string[]
  /** 测试命令：能按模块跑时写按模块跑的命令；项目没有定义时为空数组 */
  test_commands: string[]
}

/** 实现结果数据 */
export interface IImplementResult {
  /** 实现状态 */
  status: EImplementStatus
  /** 执行轮次：自测执行到第几轮，第一轮是首次自测；没执行到自测就中断的不返回 */
  rounds?: number
  /** 切分支时尚未提交的文件：切换分支时（不论成功与否）原分支上没提交的文件，相对仓库根目录；没有时不返回 */
  uncommitted_files?: string[]
  /** 改动的文件：这次改过的文件，相对仓库根目录，留给后续任务用；没有时不返回 */
  changed_files?: string[]
  /** 原有问题：基线里原本就有、不在任务列表里的问题，以及执行中发现的任务以外的问题，不修，也不算在这次改动上，供调用者参考；没有时不返回 */
  existing_issues?: string[]
  /** 任务列表：每条任务的编号、内容、处置、原因、调整原因、提升原因，处置不是已完成的带影响，见 IImplementResultTaskItem；中断时不返回 */
  task_list?: IImplementResultTaskItem[]
  /** 自测总结：每条自测任务的编号、内容、结果、不通过的点、原因，以及改了什么、哪些没测到；没执行到自测就中断的不返回 */
  self_test_summary?: ISelfTestSummary
}
