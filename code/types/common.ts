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

/** 流程涉及到的项目类型枚举 */
export enum EProjectType {
  /** 前端 */
  FRONTEND = 'frontend',
  /** 服务端 */
  BACKEND = 'backend',
  /** 全栈 */
  FULLSTACK = 'fullstack',
}

/** 流程任务类型，任务清单里固定的一格；返修、变更、分段做都是在原任务下追加轮次 */
export interface ITaskItem extends ISkillCallInfo {
  /** 任务名，清单内唯一；别的任务等它、引用它的结果时用这个名字 */
  key: string
  /** 这个任务达成没有 */
  status: ETaskStatus
  /** 派给哪个角色的人做；省略即主会话自己做 */
  agent?: EAgentPositionType
  /** 为 true 时派到后台；省略即前台任务 */
  background?: true
  /** 实例 ID，第一次派出后记下，这个任务后面的每一轮都接着派给这个实例 */
  task_id?: string | number
  /** 这个任务的每一轮，新的轮次追加在最后 */
  items: IRoundItem[]
}

/** 任务轮次类型，任务的一次执行；同一个任务同一时间只有一轮在跑 */
export interface IRoundItem extends ISkillCallInfo {
  /** 从 1 起的序号，追加时接着上一轮加 1，给出后不变 */
  id: number
  /** 这一轮派出没有、返回没有 */
  status: ERoundStatus
  /** 这一轮要等哪些任务达成，每项写 `$<任务名>`，只等一个也写成数组；没有要等的就省略 */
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

/** 任务状态枚举，表示这个任务达成没有 */
export enum ETaskStatus {
  /** 还没开始 */
  TODO = 'todo',
  /** 还没达成，有轮次在做或者要做 */
  DOING = 'doing',
  /** 已达成 */
  DONE = 'done',
  /** 没达成，也不再追加轮次，等用户决定 */
  FAILED = 'failed',
}

/** 轮次状态枚举，只表示这一轮派出和返回，不表示任务达成 */
export enum ERoundStatus {
  /** 还没派出 */
  TODO = 'todo',
  /** 已派出，还没返回 */
  DOING = 'doing',
  /** 已返回 */
  DONE = 'done',
}

/** 技能调用信息，任务和轮次上都可以写：各轮一样的写在任务上，轮次上写了就用轮次自己的 */
export interface ISkillCallInfo {
  /** 插件 skills/<name>/SKILL.md 的 name */
  skill?: ESkillName
  /** 技能的入参，一项一个值，顺序是该技能入参的顺序；没有就省略 */
  params?: TParamValue[]
}

/** 技能名枚举 */
export enum ESkillName {
  /** 流程入口，主导会话、识别进度；读写流程文件，把任务带上参数派给角色，同一件事的后续任务接着派给原来的实例；按各技能的返回结果决定下一步，流程结束后释放 */
  START_FLOW = 'start-flow',
  /** 深度探讨，把一件事聊清楚，参数限定场景 */
  DEEP_DISCUSS = 'deep-discuss',
  /** 写文档，按模板把内容写成文档 */
  WRITE_FILE = 'write-file',
  /** 更新文档 */
  UPDATE_FILE = 'update-file',
  /** UI 设计，出设计稿 */
  DESIGN_UI = 'design-ui',
  /** 实现，编码到自测通过，内部循环 */
  IMPLEMENT = 'implement',
  /** 测试，按用例执行测试 */
  RUN_TEST = 'run-test',
  /** 代码 CR，按规范和方案审代码 */
  CODE_REVIEW = 'code-review',
  /** 流程提交，按文件范围和提交信息提交 */
  FLOW_COMMIT = 'flow-commit',
}

/** 参数值，数组和对象可以嵌套 */
export type TParamValue = string | number | boolean | TRef | TParamValue[] | { [key: string]: TParamValue }

/**
 * 参数值的代指：写入时内容还拿不到的先写代指，内容有了换成明文，派出的轮次里不留代指
 *  - `$prompt`：这一轮的输入，按当时的情况整理出来
 *  - `$<任务名>.<轮次>.$result`：那个任务指定那一轮返回的内容
 *  - `$<任务名>.$result`：那个任务达成时各轮合在一起的结果
 */
export type TRef = '$prompt' | `$${string}.$result`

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
