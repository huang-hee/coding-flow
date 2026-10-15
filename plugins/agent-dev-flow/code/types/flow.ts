/** 流程文件 ai-workflow/<需求名>/flow.yaml 的结构，字段说明见 docs/flow-schema.md */
export interface Flow {
	/** 流程文件格式版本号，当前版本未生效 */
	schema: 1
	/** 需求名，和目录名一致 */
	name: string
	/** 工作分支名 */
	branch: string
	/** 整条流程的状态 */
	status: FlowStatus
	/** 需求涉及的项目属性 */
	projects: Project[]
	/** 节点数组，串行执行 */
	nodes: FlowNode[]
}

export type FlowStatus = 'active' | 'finished' | 'abandoned'

export type Project = 'frontend' | 'backend' | 'fullstack'

export interface FlowNode {
	/** 节点名，流程内唯一 */
	node: string
	/** 前台任务按顺序执行，后台任务到节点即启动 */
	tasks: Task[]
}

export interface Task {
	/** 任务名，节点内唯一 */
	task: string
	/** 谁做 */
	agent: Agent
	/** 为 true 时不阻塞流程；省略即前台任务 */
	background?: true
	/** 卡口：done 后要用户确认才往后走；只能标在前台任务上 */
	confirm?: true
	/** 运行时字段，由执行者写 */
	status: TaskStatus
	/** 按顺序执行；没有就省略 */
	skills?: SkillCall[]
}

export type Agent = 'tech-leader' | 'pd-assistant' | 'ui' | 'engineer' | 'tester' | 'reviewer'

export type TaskStatus = 'todo' | 'waiting' | 'doing' | 'confirming' | 'accepting' | 'done' | 'failed'

export interface SkillCall {
	/** 插件 skills/<name>/SKILL.md 的 name */
	skill: SkillName
	/** 结构由该技能的 SKILL.md 定义；没有就省略 */
	params?: Params
}

export type SkillName =
	| 'deep-discuss'
	| 'draw-flow'
	| 'task-dispatch'
	| 'write-file'
	| 'update-file'
	| 'design-ui'
	| 'implement'
	| 'run-test'
	| 'review-code'
	| 'test-fix-loop'
	| 'review-code-test-loop'
	| 'skill-loop'
	| 'flow-commit'

export type Params = Record<string, ParamValue>

export type ParamValue = string | number | boolean | Ref | ParamValue[] | { [key: string]: ParamValue }

/** 引用某次执行的返回：`节点.任务` 或 `节点.任务.技能`；目标未 done 时任务等待 */
export interface Ref {
	ref: string
}

/** 检查类技能和内部循环技能的返回都带这个字段 */
export interface Passed {
	passed: boolean
}
