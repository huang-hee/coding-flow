/**
 * @module 测试技能相关类型定义
 */

/** 测试状态枚举：整个测试用例清单的执行结果，不计结果为不测、非本项目的用例 */
export enum ERunTestStatus {
  /** 通过：计入的用例全部通过，带无法验证的组合结果不算通过 */
  PASSED = 'passed',
  /** 部分通过：有通过或部分通过的，但没有全部通过 */
  PARTIAL = 'partial',
  /** 不通过：一条都没有通过 */
  FAILED = 'failed',
  /** 中断：准备阶段中断，或冒烟阶段提前结束本次测试 */
  INTERRUPTED = 'interrupted',
}

/** 验收类型枚举：写入验收标准的类型字段 */
export enum EAcceptanceType {
  /** 功能实现：正常业务需求实现相关的，比如功能实现、页面交互、设计还原、请求异常、场景边界、数据流转 */
  FUNCTION = 'function',
  /** 数据对接：有明确字段和约定的数据类型、对接协议，比如接口请求协议、数据操作边界、权限配置、出入参数字段类型 */
  DATA_CONTRACT = 'data-contract',
  /** 安全：有明确约束的安全要求，比如越权访问、非法输入校验、敏感数据暴露、鉴权与会话 */
  SECURITY = 'security',
  /** 性能：有明确指标的性能要求，比如请求响应速度、并发处理、队列处理时间、页面大数据渲染速度 */
  PERFORMANCE = 'performance',
  /** 兼容：有明确兼容维度的要求，比如不同系统、浏览器、设备、角色 */
  COMPATIBILITY = 'compatibility',
}

/** 用例类型枚举：写入测试用例的类型字段，按执行优先级从高到低排 */
export enum ETestCaseType {
  /** 业务功能：功能实现、页面交互、数据存储、副作用 */
  BUSINESS = 'business',
  /** 回归验证：原有逻辑、实现结果中涉及到的影响范围、修复后的回归 */
  REGRESSION = 'regression',
  /** 设计还原：页面呈现的布局、样式、各状态下的展示差异 */
  DESIGN = 'design',
  /** 场景边界：空值或无数据、上下限、重复提交、并发、外部依赖失败或超时、权限不足或中途变化；权限这里测没有权限时页面和接口怎么表现 */
  BOUNDARY = 'boundary',
  /** 安全验证：越权访问、非法输入、敏感数据暴露、鉴权与会话；权限这里测能不能绕过权限访问或操作 */
  SECURITY = 'security',
  /** 性能验证：有明确指标的性能要求 */
  PERFORMANCE = 'performance',
  /** 兼容性验证：有明确兼容维度的要求 */
  COMPATIBILITY = 'compatibility',
}

/** 手段枚举：用例的执行手段，四选一 */
export enum ETestMeans {
  /** 既有命令：项目里已有的检查、测试命令；自测留在项目里的测试文件、单测也按它重跑 */
  EXISTING_COMMAND = 'existing-command',
  /** 新增测试：按项目规范新增用例或扩充已有测试文件后运行 */
  NEW_TEST = 'new-test',
  /** tmp 脚本：写到仓库外的临时目录再跑，是临时文件 */
  TMP_SCRIPT = 'tmp-script',
  /** 手动实跑：实际操作，记下用了什么工具、做了什么、得到什么结果 */
  MANUAL = 'manual',
}

/** 用例结果枚举：测试用例清单里每条用例一个结果 */
export enum ETestCaseResult {
  /** 通过 */
  PASSED = 'passed',
  /** 部分通过：预期只有一部分符合，不符合的部分写进缺陷清单 */
  PARTIAL = 'partial',
  /** 不通过：预期都不符合，写进缺陷清单 */
  FAILED = 'failed',
  /** 无法验证：卡点处理不了，或者缺判定依据（没有性能指标、没有设计稿）；只挡住一部分时，和通过、部分通过、不通过组合，见 ITestCaseItem.unverifiable_part */
  UNVERIFIABLE = 'unverifiable',
  /** 阻塞：前置用例执行了，但这条依赖的那部分不成立，没有执行；原因写前置用例编号和它的结果 */
  BLOCKED = 'blocked',
  /** 不测：测试内容或者要求里明确不测的，原因是依据的那句 */
  NOT_TODO = 'not-todo',
  /** 非本项目：要测的内容不归本项目 */
  OUT_OF_PROJECT = 'out-of-project',
  /** 未执行：冒烟中断时没执行到的用例，原因写冒烟未通过 */
  NOT_RUN = 'not-run',
}

/** 来源枚举：验收标准和测试用例是外部给的还是本技能整理出来的 */
export enum ETestSource {
  /** 测试内容里给的 */
  GIVEN = 'given',
  /** 自行提取：测试内容里没有明确的，从项目信息、上下文、对话历史、工作区改动里提取的 */
  SELF_EXTRACTED = 'self-extracted',
  /** 自行设计：已有用例覆盖不全验收标准时，按没覆盖的部分补充设计的 */
  SELF_DESIGNED = 'self-designed',
}

/** 测试用例：执行一次测试操作及其预期结果 */
export interface ITestCaseItem {
  /** 用例编号，供验收标准的覆盖用例、缺陷的用例编号引用 */
  id: string
  /** 用例内容 */
  content: string
  /** 用例类型：提取时不填，补全用例时补 */
  type?: ETestCaseType
  /** 预期：提取时不填，补全用例时补 */
  expected?: string
  /** 手段：提取时不填，补全用例时补；没写明的按手段和对应操作判断 */
  means?: ETestMeans
  /** 用例已有的结果，尚未执行或判定时不填。只验证了一部分时记录已测部分的结果（通过、部分通过、不通过） */
  result?: ETestCaseResult
  /** 部分无法验证的内容，原因见 reason，与已测部分的 result 组合。整条都能验证或整条无法验证时不返回 */
  unverifiable_part?: string
  /** 原因：不通过、无法验证、阻塞、不测、非本项目、未执行时写明，按误报处理的写明误报和依据；没有时不返回 */
  reason?: string
  /** 来源 */
  source: ETestSource
}

/** 验收标准：用例执行是否成功的判断依据，一个标准可以对多个用例生效 */
export interface IAcceptanceItem {
  /** 验收标准编号 */
  id: string
  /** 验收标准内容 */
  content: string
  /** 验收类型：提取时不填，补全用例时补 */
  type?: EAcceptanceType
  /** 来源：给的或自行提取 */
  source: ETestSource
  /** 覆盖用例：被这条验收标准覆盖到的测试用例编号；没有时为空数组 */
  case_ids: string[]
}

/** 缺陷：不符合预期的内容 */
export interface IDefectItem {
  /** 缺陷编号 */
  id: string
  /** 用例编号 */
  case_id: string
  /** 复现步骤 */
  steps: string
  /** 期望表现 */
  expected: string
  /** 实际表现 */
  actual: string
  /** 异常信息：报错、日志等；没有时不返回 */
  error_info?: string
}

/** 测试方案：怎么跑这些用例 */
export interface ITestPlan {
  /** 环境：本地、开发环境、沙箱等，以及怎么起 */
  environment: string[]
  /** 命令和工具 */
  commands: string[]
  /** 前置条件：账号、数据、服务 */
  preconditions: string[]
  /** 测试边界：哪些不跑、不验；没有时为空数组 */
  boundaries: string[]
  /** 测试内容未给方案、改用项目默认方案时为 true，采用传入方案时不填 */
  is_default?: true
}

/** 卡点：挡住用例执行的环境问题，执行中维护，后面的用例复用处理办法 */
export interface IBlockerItem {
  /** 卡点内容，比如本地服务没起、缺少测试账号 */
  content: string
  /** 处理办法：找到办法时写明；没找到时不写 */
  solution?: string
  /** 是否处理成功过 */
  solved: boolean
  /** 已经试过的次数，同一个卡点最多 2 次 */
  tries: number
}

/** 临时文件项 */
export interface ITmpFileItem {
  /** 文件路径，在仓库外的临时目录里 */
  path: string
  /** 产生它的用例编号 */
  case_id: string
  /** 仅用于用例的一部分时记录该部分的实测结果。供整条用例使用时不填，清理时按整条结果判断 */
  part_result?: ETestCaseResult
}

/** 执行中维护的记录 */
export interface IRunTestRecords {
  /** 验收标准清单 */
  acceptance_list: IAcceptanceItem[]
  /** 测试用例清单，排好执行顺序 */
  case_list: ITestCaseItem[]
  /** 链路：每条是按业务先后排好的用例编号，前一条是后一条的前置用例；不在任何链上的是独立用例，不进这里；只在执行中用，不返回 */
  chains: string[][]
  /** 缺陷清单 */
  defect_list: IDefectItem[]
  /** 卡点：执行中碰到的，后面的用例先确认它还有没有效 */
  blockers: IBlockerItem[]
  /** 本次新增或修改的项目内测试相关文件，相对仓库根目录 */
  local_test_files: string[]
  /** 这次写到仓库外临时目录的文件 */
  tmp_files: ITmpFileItem[]
}

/** 返回的验收覆盖项：每条验收标准一行 */
export interface IAcceptanceCoverageItem {
  /** 验收标准编号 */
  id: string
  /** 验收标准内容 */
  content: string
  /** 验收类型，标准尚未确定类型时不返回 */
  type?: EAcceptanceType
  /** 来源 */
  source: ETestSource
  /** 覆盖用例的编号和实际结果，冒烟中断时没执行到的用例结果为未执行 */
  cases: Pick<ITestCaseItem, 'id' | 'result' | 'unverifiable_part'>[]
}

/** 测试结果数据 */
export interface IRunTestResult {
  /** 测试状态 */
  status: ERunTestStatus
  /** 已有结果的用例，冒烟中断时保留已取得的明细，没执行到的用例结果记未执行；没有结果时不返回 */
  case_list?: ITestCaseItem[]
  /** 缺陷清单；没有时不返回 */
  defect_list?: IDefectItem[]
  /** 每条验收标准关联的用例及其实际结果，冒烟中断时保留已知关联，准备阶段中断时不返回 */
  acceptance_coverage?: IAcceptanceCoverageItem[]
  /** 项目本地测试文件：本次新增或修改的项目内测试相关文件，相对仓库根目录，留给后续任务用；没有时不返回 */
  local_test_files?: string[]
}
