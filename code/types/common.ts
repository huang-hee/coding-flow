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

/** 流程文件 coding-flow/<需求名>/flow.yaml 的结构，字段说明见 docs/flow-schema.md */
export interface IFlowInfo {
  /** 流程文件格式版本号，当前版本未生效 */
  schema: 1
  /** 需求名，和目录名一致 */
  name: string
  /** 工作分支名 */
  branch: string
  /** 整条流程的状态 */
  status: EFlowStatus
  /** 需求涉及的项目属性 */
  projects: EProjectType[]
  /** 节点数组，串行执行 */
  nodes: IFlowNodeItem[]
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

/** 流程涉及到的项目类型枚举 */
export enum EProjectType {
  /** 前端 */
  FRONTEND = 'frontend',
  /** 服务端 */
  BACKEND = 'backend',
  /** 全栈 */
  FULLSTACK = 'fullstack',
}

/** 流程节点类型 */
export interface IFlowNodeItem {
  /** 节点名，流程内唯一 */
  node: string
  /** 前台任务按顺序执行，后台任务到节点即启动 */
  tasks: ITaskItem[]
}

/** 流程任务类型 */
export interface ITaskItem {
  /** 任务名，节点内唯一 */
  task: string
  /** 哪个角色的人做 */
  agent: EAgentPositionType
  /** 为 true 时不阻塞流程；省略即前台任务 */
  background?: true
  /** 卡口：done 后要用户确认才往后走；只能标在前台任务上 */
  confirm?: true
  /** 运行时字段，由执行者写 */
  status: ETaskStatus
  /** 调用技能前的提示词，传文本，比如按专业审查补全内容；没有就省略 */
  pre_prompt?: string
  /** 按顺序执行；没有就省略 */
  skills?: ISkillCallInfo[]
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

/** 任务状态枚举 */
export enum ETaskStatus {
  /** 待执行 */
  TODO = 'todo',
  /** 等待中，有依赖任务未完成 */
  WAITING = 'waiting',
  /** 执行中 */
  DOING = 'doing',
  /** 确认中，卡口执行确认中 */
  CONFIRMING = 'confirming',
  /** 验收中，线上资产需要验收比如UI设计 */
  ACCEPTING = 'accepting',
  /** 已完成 */
  DONE = 'done',
  /** 执行失败 */
  FAILED = 'failed',
}

/** 技能执行类型 */
export interface ISkillCallInfo {
  /** 插件 skills/<name>/SKILL.md 的 name */
  skill: ESkillName
  /** 结构由该技能的 SKILL.md 定义；没有就省略 */
  params?: Record<string, TParamValue>
}

/** 技能名枚举 */
export enum ESkillName {
  /** 深度探讨，把一件事聊清楚，参数限定场景 */
  DEEP_DISCUSS = 'deep-discuss',
  /** 编排流程，按聊清楚的方案编排后续节点，写进流程文件 */
  DRAW_FLOW = 'draw-flow',
  /** 任务分发，把任务派给角色 */
  TASK_DISPATCH = 'task-dispatch',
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
  REVIEW_CODE = 'review-code',
  /** 测试返修循环：测试、修复、回归到通过 */
  TEST_FIX_LOOP = 'test-fix-loop',
  /** CR 测试返修循环：审查、修改、回归到通过 */
  REVIEW_CODE_TEST_LOOP = 'review-code-test-loop',
  /** 通用循环，给条件就循环到满足，供其他技能递归自身 */
  SKILL_LOOP = 'skill-loop',
  /** 流程提交，按文件范围和提交信息提交 */
  FLOW_COMMIT = 'flow-commit',
}

/** 参数值，数组和对象可以嵌套 */
export type TParamValue = string | number | boolean | TRef | TParamValue[] | { [key: string]: TParamValue }

/**
 * 引用某次执行的返回；目标未 done 时任务等待
 *  - `$ref[节点.任务]`：该任务最后一个技能调用的返回
 *  - `$ref[节点.任务.技能]`：该任务里指定那次技能调用的返回
 *  - `$ref[节点.任务.技能.字段]`：指定那次技能调用返回数据（data）里的字段，多级字段接着用 `.` 往下取，比如 `$ref[docs.spec-tech.write-file.path]`
 */
export type TRef = `$ref[${string}]`

/** 规则来源枚举，按优先级从高到低排列，冲突时排在前面的覆盖后面的 */
export enum ERuleSource {
  /** 「要求」参数传入的 */
  PARAM = 'param',
  /** 技能自带的默认规则：只有 PARAM 能覆盖它，和其余来源冲突时按它；目前只有 deep-discuss 有 */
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
