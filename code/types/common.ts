/** 功能实现类型枚举 */
export enum EImplementType {
  /** 功能开发 */
  FEAT = 'feat',
  /** 缺陷修复 */
  FIX = 'fix',
  /** 只动文档 */
  DOCS = 'docs',
  /** 重构，外部行为不变 */
  REFACTOR = 'refactor',
  /** 只动测试 */
  TEST = 'test',
  /** 构建、依赖、工程配置 */
  BUILD = 'build',
  /** 以上都不是的杂项治理 */
  CHORE = 'chore',
}

/** 流程文件 .coding-flow/<分支名>/state.yaml 的结构，字段说明见 docs/flow-schema.md */
export interface IFlowInfo {
  /** 需求名 */
  name: string
  /** 工作分支名，和流程文件所在目录一致 */
  branch: string
  /** 整条流程的状态 */
  status: EFlowStatus
  /** 需求涉及的项目名，每个项目一个实现任务；还没定时为空数组，定了补上 */
  projects: string[]
  /** 档位 */
  rank: EFlowRank
  /** 任务清单，平铺；清单里的先后就是流程的先后 */
  tasks: ITaskItem[]
  /** 过程记录，每次进入流程到返回算一次流程，一次流程一个记录项，按先后排；没有记录项的不写 */
  records?: IFlowRecordItem[]
}

/** 过程记录的记录项，流程文件顶层 records 数组里一次流程（进入到返回）一个；本流程没产生的那一样不写 */
export interface IFlowRecordItem {
  /** 决策：主会话自行做出的决定，和子任务对方案的调整 */
  decisions?: string[]
  /** 未按方案执行的内容和原因 */
  unexecuted?: string[]
  /** 误报的缺陷和判定原因 */
  false_defects?: string[]
  /** 用户确认跳过、没修的缺陷 */
  skipped_defects?: string[]
  /** 用户确认跳过、没解决的审查意见 */
  skipped_opinions?: string[]
  /** 停派的文档和原因 */
  held_docs?: string[]
  /** 这个记录项随流程完成返回的标记；还没随流程完成返回的不写 */
  flow_finished?: true
}

/**
 * 往下执行时拿着的流程信息：从流程文件读出来的，或者临时流程信息
 *  - 临时流程信息在首聊的结果处理完之前用，还没有分支、需求名、档位，只在对象上改，不写文件
 *  - 有分支的就有流程文件，需求名、档位在新建流程文件时和分支一起写下
 *  - 过程记录写到哪几项只在对象上记，不写进流程文件，见 IRunRecordInfo
 */
export type TRunFlowInfo = Omit<IFlowInfo, 'name' | 'branch' | 'rank'> & Partial<Pick<IFlowInfo, 'name' | 'branch' | 'rank'>> & { run_record?: IRunRecordInfo }

/** 这次进入流程后，过程记录写到了 records 的哪几项，都是下标 */
export interface IRunRecordInfo {
  /** 这次进入流程记的那一项；这次还没记过的没有 */
  current?: number
  /** 这次流程写成完成时打上 flow_finished 的那几项；没写成完成、没提交上撤掉了的没有 */
  marked?: number[]
}

/** 流程状态枚举 */
export enum EFlowStatus {
  /** 有效 */
  ACTIVE = 'active',
  /** 完成 */
  FINISHED = 'finished',
  /** 终止 */
  ABANDONED = 'abandoned',
}

/** 流程档位枚举，讨论分几段、文档怎么写、测试返修几轮都看它 */
export enum EFlowRank {
  /** 简单 */
  SIMPLE = 'simple',
  /** 一般 */
  NORMAL = 'normal',
  /** 复杂 */
  COMPLEX = 'complex',
}

/** 流程任务类型，任务清单里固定的一格；返修、变更、分段做都是在原任务下追加轮次 */
export interface ITaskItem {
  /** 任务名，清单内唯一；别的任务等它时用这个名字 */
  key: string
  /** 各轮一样的技能；轮次上没写技能时用它 */
  skill?: ESkillName
  /** 任务状态，默认为 todo */
  status: ETaskStatus
  /** 后台子任务派给哪个角色；省略时用默认子智能体，主任务不写 */
  agent?: EAgentPositionType
  /** 为 true 时是后台子任务，派到后台执行；省略即主任务，由主会话自己做 */
  background?: true
  /** 实例 ID，第一次派出后记下，这个任务后面的每一轮都接着派给这个实例 */
  task_id?: string | number
  /** 执行测试、CR 用：连着没通过几次；没有就是 0，清零时去掉 */
  fail_count?: number
  /** 写文档、写总结用：没写成、问题在环境上，或者写到一半被打断，这份文档停派的原因；有它时写同一份文档的轮次都不派出，也不卡别的任务，用户处理好了去掉 */
  hold_reason?: string
  /** 为 true 时这个任务可以被替换：只出现在临时流程信息里，首聊完成后替换成正式任务；不写进流程文件 */
  replaceable?: true
  /** 任务轮次，至少一轮，新的轮次追加在最后 */
  items: IRoundItem[]
}

/** 任务轮次类型，任务的一次执行；同一个任务同一时间只有一轮在跑 */
export interface IRoundItem extends ISkillCallInfo {
  /** 从 1 起的序号，追加时接着上一轮加 1，给出后不变 */
  id: number
  /** 轮次状态，默认为 todo */
  status: ERoundStatus
  /** 不做的原因：没派出就不做了，和已取消一起写；入参原样留着，里面有代指也不算错 */
  skip_reason?: string
  /** 这一轮要等哪些任务：写 `$<任务名>`，等那个任务完成；只等一个也写成数组，没有要等的就省略 */
  wait?: `$${string}`[]
}

/** agent代理枚举 */
export enum EAgentPositionType {
  /** 技术负责人 */
  TECH_LEADER = 'tech-leader',
  /** 产品助手 */
  PD_ASSISTANT = 'pd-assistant',
  /** UI */
  UI = 'ui',
  /** 工程师 */
  ENGINEER = 'engineer',
  /** 测试 */
  TESTER = 'tester',
  /** 评审 */
  REVIEWER = 'reviewer',
}

/** 专业枚举 */
export enum EAgentMajor {
  /** 项目管理 */
  PM = 'pm',
  /** 产品设计 */
  PD = 'pd',
  /** 技术方案｜架构设计 */
  TECH_ARCH = 'tech-arch',
  /** UI 设计 */
  UI = 'ui',
  /** 前端开发 */
  FRONTEND = 'frontend',
  /** 服务端开发 */
  BACKEND = 'backend',
  /** 全栈开发 */
  FULLSTACK = 'fullstack',
  /** 性能优化 */
  PERFORMANCE = 'performance',
  /** 数据库 */
  DATABASE = 'database',
  /** 运维部署，服务器操作 */
  OPS_DEPLOY = 'ops-deploy',
  /** 测试 */
  TEST = 'test',
  /** 代码评审 */
  CODE_REVIEW = 'code-review',
}

/** 专业熟练度等级 */
export enum EMajorLevel {
  /** 基础，能处理常见问题 */
  BASIC = 'basic',
  /** 熟练，能独立完成 */
  PROFICIENT = 'proficient',
  /** 精通，能做方案和把关 */
  EXPERT = 'expert',
}

/** 专业信息 */
export interface IMajorLevelInfo {
  /** 专业名称 */
  name: EAgentMajor
  /** 专业熟练度 */
  level: EMajorLevel
  /** 专业和熟练度描述 */
  description: string
}

/** agent 代理信息 */
export interface IAgentInfo {
  /** 代理类型 */
  type: EAgentPositionType
  /** 代理描述 */
  description: string
  /** 代理专业 */
  majors: IMajorLevelInfo[]
}

/** 任务状态枚举，表示这个任务完成没有 */
export enum ETaskStatus {
  /** 还没开始 */
  TODO = 'todo',
  /** 还没完成，有轮次在做或者要做 */
  DOING = 'doing',
  /** 已完成 */
  DONE = 'done',
}

/** 轮次状态枚举，只表示这一轮派出和返回，不表示任务完成；任务里每一轮不是已返回就是已取消时，任务才能记已完成 */
export enum ERoundStatus {
  /** 待派发 */
  TODO = 'todo',
  /** 已派发，还没返回 */
  DOING = 'doing',
  /** 已返回 */
  DONE = 'done',
  /** 已取消：只有待派发的轮次能取消，撤掉之后没有内容要做的、整轮都不做的，原因写在 skip_reason，不派出；不算做过，别的任务等它所在的任务时不被它卡住 */
  CANCELED = 'canceled',
}

/** 技能调用信息，写在轮次上；各轮技能一样的，技能可以写在任务上，轮次上写了就用轮次自己的 */
export interface ISkillCallInfo {
  /** 插件 skills/<name>/SKILL.md 的 name */
  skill?: ESkillName
  /** 技能的入参，一项一个值，顺序是该技能入参的顺序；只写在轮次上，没有就省略 */
  params?: TParamValue[]
}

/** 技能名枚举 */
export enum ESkillName {
  /** 流程入口，主导会话、识别进度；读写流程文件，把任务带上参数派给角色，同一件事的后续任务接着派给原来的实例；按各技能的返回结果决定下一步，流程结束后释放 */
  START_FLOW = 'start-flow',
  /** 深度探讨，把一件事聊清楚，参数限定场景 */
  DEEP_DISCUSS = 'deep-discuss',
  /** 出设计稿，按内容和项目现有页面的风格出稿，确认到可用 */
  DESIGN_UI = 'design-ui',
  /** 写文档，按模板把内容写成文档 */
  WRITE_FILE = 'write-file',
  /** 更新文档 */
  UPDATE_FILE = 'update-file',
  /** 实现，编码到自测通过，内部循环 */
  IMPLEMENT = 'implement',
  /** 测试，按用例执行测试 */
  RUN_TEST = 'run-test',
  /** 代码 CR，按规范和方案审代码 */
  CODE_REVIEW = 'code-review',
  /** 流程提交，按文件范围和提交信息提交 */
  FLOW_COMMIT = 'flow-commit',
  /** 切分支，分支本地或远端已有就切过去，都没有就从源分支新建 */
  FLOW_SWITCH_BRANCH = 'flow-switch-branch',
}

/** 参数值，数组和对象可以嵌套 */
export type TParamValue = string | number | boolean | TRef | TParamValue[] | { [key: string]: TParamValue }

/**
 * 参数值的代指：写入时内容还拿不到的先写代指，内容有了换成明文，派出的轮次里不留代指
 *  - `$prompt`：这一轮的输入，按当时的情况整理出来
 */
export type TRef = '$prompt'

/** 规则来源枚举，按通常的优先级从高到低排列。各技能单独定义技能默认规则与其他来源之间的优先级 */
export enum ERuleSource {
  /** 「要求」参数传入的 */
  PARAM = 'param',
  /** 技能自带的默认规则：由各技能的规则约定决定哪些来源可以覆盖 */
  SKILL = 'skill',
  /** 参考模板里的要求：对怎么写的约束，不管模板里标的是要求、说明还是文档约定；和 CONTENT 不会在同一个技能里同时出现 */
  TEMPLATE = 'template',
  /** 内容里带的：从实现内容、改动内容里提取的对执行方式的约束 */
  CONTENT = 'content',
  /** 读写文件时按路径加载进来的规则 */
  PATH = 'path',
  /** 项目规则 */
  PROJECT = 'project',
  /** 全局规则 */
  GLOBAL = 'global',
}

/** 规则项 */
export interface IRuleItem {
  /** 规则内容 */
  content: string
  /** 规则来源 */
  source: ERuleSource
}
