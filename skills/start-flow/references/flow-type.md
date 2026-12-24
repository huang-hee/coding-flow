# 流程信息结构

```ts
/** 流程状态 */
enum EFlowStatus {
  /** 进行中 */
  ACTIVE = 'active',
  /** 已完成 */
  FINISHED = 'finished',
  /** 已终止 */
  ABANDONED = 'abandoned',
}

/** 流程档位，讨论分几段、文档怎么写、测试返修几轮都看它 */
enum EFlowRank {
  /** 简单 */
  SIMPLE = 'simple',
  /** 一般 */
  NORMAL = 'normal',
  /** 复杂 */
  COMPLEX = 'complex',
}

/** 任务状态，表示这个任务完成没有；每一轮不是已返回就是已取消时才能记已完成 */
enum ETaskStatus {
  /** 还没开始 */
  TODO = 'todo',
  /** 还没完成，有轮次在做或者要做 */
  DOING = 'doing',
  /** 已完成 */
  DONE = 'done',
}

/** 轮次状态，只表示这一轮派出和返回，不表示任务完成 */
enum ERoundStatus {
  /** 待派发 */
  TODO = 'todo',
  /** 已派发，还没返回 */
  DOING = 'doing',
  /** 已返回 */
  DONE = 'done',
  /** 已取消：没派出就不做了，原因写在 skip_reason；只有待派发的轮次能取消，不算做过 */
  CANCELED = 'canceled',
}

/** 角色，任务派给谁 */
enum EAgentPositionType {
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

/** 技能，一轮调起哪个 */
enum ESkillName {
  /** 深度讨论 */
  DEEP_DISCUSS = 'deep-discuss',
  /** 出设计稿 */
  DESIGN_UI = 'design-ui',
  /** 新建文档 */
  WRITE_FILE = 'write-file',
  /** 修改已有文档 */
  UPDATE_FILE = 'update-file',
  /** 实现 */
  IMPLEMENT = 'implement',
  /** 执行测试 */
  RUN_TEST = 'run-test',
  /** 代码审查 */
  CODE_REVIEW = 'code-review',
  /** 提交、推送 */
  FLOW_COMMIT = 'flow-commit',
}

/** 顶层字段，这次流程的事实，建文件时写入 */
interface IFlowBaseInfo {
  /** 需求名 */
  name: string
  /** 工作分支名，影响流程文件的存储路径 */
  branch: string
  /** 整条流程状态，默认为 ACTIVE */
  status: EFlowStatus
  /** 涉及的项目名，默认为空数组 */
  projects: string[]
  /** 档位，默认为 NORMAL */
  rank: EFlowRank
}

/**
 * 参数值的代指：写入时内容还拿不到的先写代指，内容有了换成明文，派出的轮次里不留代指
 *  - `$prompt`：这一轮的输入，按当时的情况整理出来
 */
type TRef = '$prompt'

/** 参数值，数组和对象可以嵌套；多行内容用 YAML 的 | 块原样写 */
type TParamValue = string | number | boolean | TRef | TParamValue[] | { [key: string]: TParamValue }

/** 轮次，任务的一次执行；同一个任务同一时间只有一轮在跑 */
interface IRoundItem {
  /** 轮次序号，从1开始，追加时接着上一轮加 1，给出后不变 */
  id: number
  /** 轮次状态，默认为 todo */
  status: ERoundStatus
  /** 调起的技能，没有则使用任务上的技能 */
  skill?: ESkillName
  /** 技能的入参，一项一个值，顺序是该技能入参的顺序；只写在轮次上，没有就省略 */
  params?: TParamValue[]
  /** 这一轮要等哪些任务：写 `$<任务名>`，等那个任务完成；只等一个也写成数组，没有要等的就省略 */
  wait?: `$${string}`[]
  /** 不做的原因，轮次记已取消时必须同时写 */
  skip_reason?: string
}

/** 任务项，任务清单里固定的一项；返修、变更、分段做都是在原任务下追加轮次 */
interface ITaskItem {
  /** 任务名，清单内唯一；别的任务等它时用这个名字 */
  key: string
  /** 各轮一样的技能；轮次上没写技能时用它 */
  skill?: ESkillName
  /** 任务状态，默认为 todo */
  status: ETaskStatus
  /** 执行后台子任务的子智能体；省略时用默认子智能体，主任务不写 */
  agent?: EAgentPositionType
  /** 为 true 时表示后台子任务，派到后台对话执行；非true或省略即表示主任务 */
  background?: true
  /** 实例 ID，第一次派出后才回写，这个任务后面的轮次都接着派给这个实例 */
  task_id?: string | number
  /** 执行测试、代码审查连着没通过的次数；没有就是 0，清零时去掉 */
  fail_count?: number
  /** 写文档、写总结停派的原因；有它时写同一份文档的轮次都不派出，处理好了去掉 */
  hold_reason?: string
  /** 任务轮次，至少一轮，新的轮次追加在最后 */
  items: IRoundItem[]
}

/** 过程记录的记录项，一次流程（进入到返回）一个；本流程没产生的那一样不写 */
interface IFlowRecordItem {
  /** 决策：主会话自行做出的决定，和子任务对方案的调整 */
  decisions?: string[]
  /** 未按方案执行的内容和原因 */
  unexecuted?: string[]
  /** 误报的缺陷和判定原因 */
  false_defects?: string[]
  /** 调用者确认跳过、没修的缺陷 */
  skipped_defects?: string[]
  /** 调用者确认跳过、没解决的意见 */
  skipped_opinions?: string[]
  /** 停派的文档和原因 */
  held_docs?: string[]
  /** 这个记录项随流程完成返回的标记；还没随流程完成返回的不写 */
  flow_finished?: true
}

/** 流程信息结构 */
interface IFlowInfo extends IFlowBaseInfo {
  /** 任务清单，平铺；清单里的先后就是流程的先后 */
  tasks: ITaskItem[]
  /** 过程记录，一次流程一个记录项，按先后追加；没有记录项的不写 */
  records?: IFlowRecordItem[]
}
```
