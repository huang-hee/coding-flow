/**
 * @module 实现技能相关类型定义
 */

/** 实现场景枚举 */
export enum EImplementScene {
  /** 需求逻辑实现 */
  REQ = 'requirement',
  /** 测试问题修复 */
  TEST_BUG_FIX = 'test-bug-fix',
  /** 联调 */
  JOINT = 'joint',
  /** CR项处理 */
  REVIEW_ITEMS_HANDLE = 'review-items-handle',
}

/** 实现状态枚举，只看「做了」和「没做」，不看场景；「没做」先剔除有可接受标记的 */
export enum EImplementStatus {
  /** 完成：剔除后的「没做」为空 */
  COMPLETED = 'completed',
  /** 部分完成：有「做了」的，「没做」里有卡点类或改动类；能做的做完了，剩下的由调用者反馈 */
  PARTIAL = 'partial',
  /** 没通过：有「做了」的，「没做」里只有自测类：到最后一轮仍有代码逻辑问题、或者来不及测的自测点 */
  NOT_PASSED = 'not-passed',
  /** 中断：不在工作分支上、切换分支失败、读取内容异常、内容为空、什么改动内容都提取不到，或者「做了」为空且剔除后的「没做」不为空 */
  INTERRUPTED = 'interrupted',
}

/** 「做了」「没做」条目的类型枚举 */
export enum EImplementItemType {
  /** 改动类 */
  CHANGE = 'change',
  /** 自测类 */
  SELF_TEST = 'self-test',
  /** 卡点类：只用在「没做」里，被「卡点列表」里的问题挡住、做不了的改动和自测点 */
  BLOCKER = 'blocker',
}

/** 「任务列表」「下轮事项」「下轮任务」里的一个任务 */
export interface ITaskItem {
  /** 任务内容：改动任务写要改什么；自测任务写要测的点，能一次测完的几个点合成一个任务时逐个列出 */
  content: string
  /** 自测标记，自测任务才有 */
  self_test?: true
  /** 代码逻辑问题：修复任务和配对的复测任务才有，写清哪个点出了什么问题；两个任务带同一个问题，靠它认出是一对 */
  issue?: string
  /** 因为依赖的点有代码逻辑问题被挪到下一轮时，依赖的那个点；最后一轮记「没做」的原因时用；没被挪过时不返回 */
  deferred_by?: string
}

/** 「做了」里的一项 */
export interface IDoneItem {
  /** 类型：改动类或自测类 */
  type: EImplementItemType.CHANGE | EImplementItemType.SELF_TEST
  /** 做了什么：改动类写改了哪些代码、配置、文档；自测类写自测的功能点 */
  content: string
  /** 改动影响到、不在本轮任务列表里、排到下一轮测的自测点，改动类才有；没有时不返回 */
  affected_points?: string[]
  /** 测试方法，自测类才有 */
  method?: string
  /** 自测结果，自测类才有 */
  result?: string
  /** 采用了的要求；没有时不返回 */
  adopted_rules?: string[]
}

/** 「没做」里的一项 */
export interface IUndoneItem {
  /** 类型：卡点类、自测类或改动类 */
  type: EImplementItemType
  /** 没做的改动或自测点 */
  content: string
  /** 没做的原因：卡点类写挡住它的卡点，复现不了的缺陷带上复现过程；自测类写仍有什么代码逻辑问题、来不及测或者按要求不测；改动类写按要求不改、和哪条要求冲突，或者不改、做不了的理由 */
  reason: string
  /** 自测点标记：没做的是自测点时为 true，是改动时不返回 */
  self_test?: true
  /** 可接受标记：调用者认可或者自己要求的「没做」：要求里点名不改的改动、点名不测的自测点；和要求冲突的 CR 非必改项，按改动成本和测试成本判定不改的 CR 非必改项；以及这些改动对应的需求自测点；定状态时剔除；没有时不返回 */
  acceptable?: true
  /** 按要求不改、不测，或者和要求冲突时，依据的那条要求；没有时不返回 */
  adopted_rules?: string[]
  /** 没做成的改动做到一半改过的文件，相对仓库根目录；不算进结果里的改动的文件；没改过、是自测点时不返回 */
  changed_files?: string[]
}

/** 「可解决卡点」里的一项 */
export interface IResolvableBlockerItem {
  /** 卡点信息：碰到了什么问题 */
  blocker: string
  /** 解决方式 */
  solution: string
  /** 解决过时为 true；没解决过时不返回 */
  resolved?: true
}

/** 实现结果数据 */
export interface IImplementResult {
  /** 实现状态 */
  status: EImplementStatus
  /** 执行到第几轮，第 0 轮是改动实现；没进循环时不返回 */
  rounds?: number
  /** 「做了」；没有时不返回 */
  done_items?: IDoneItem[]
  /** 「没做」；没有时不返回 */
  undone_items?: IUndoneItem[]
  /** 做完的改动改过的文件，相对仓库根目录；没做成的改动改过的文件挂在那条「没做」上，不在这里；没有就不返回 */
  changed_files?: string[]
  /** 留在项目里的自测脚本：新建的自测脚本，以及加了自测用例的已有测试文件，相对仓库根目录；都清理了或者没写时不返回 */
  self_test_scripts?: string[]
  /** 改动内容简介；没有改动就不返回 */
  summary?: string
  /** 自测结果简介；没自测就不返回 */
  self_test_summary?: string
}
