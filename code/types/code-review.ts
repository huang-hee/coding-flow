/**
 * @module 代码审查技能相关类型定义
 */

import type { IImplementResult } from './implement'
import type { IRunTestResult } from './run-test'

/** 审查状态枚举：整轮审查的结果，与技能是否执行成功分开判断 */
export enum ECodeReviewStatus {
  /** 通过：默认要求本轮没有必改意见，上轮原为必改的意见都已解决或已关闭 */
  PASSED = 'passed',
  /** 不通过：默认在本轮有必改意见，或者上轮原为必改的意见仍未解决时判定 */
  FAILED = 'failed',
  /** 中断：参数验证、范围与基线或补全审查项阶段无法继续 */
  INTERRUPTED = 'interrupted',
}

/** 审查维度枚举：写入审查项的维度字段 */
export enum EReviewDimension {
  /** 方案与架构一致 */
  ARCHITECTURE = 'architecture',
  /** 项目规范守约 */
  CONVENTIONS = 'conventions',
  /** 代码质量与可维护性 */
  MAINTAINABILITY = 'maintainability',
  /** 安全与资源隐患 */
  SECURITY_AND_RESOURCES = 'security-and-resources',
  /** 测试资产合规 */
  TEST_ASSETS = 'test-assets',
}

/** 来源枚举：写入审查项的来源字段 */
export enum EReviewItemSource {
  /** 外部给定：CR 方案或技术方案里的代码层审查点 */
  GIVEN = 'given',
  /** 自行提取：项目规范里的适用项 */
  SELF_EXTRACTED = 'self-extracted',
  /** 自行补充：根据范围内的代码和测试改动补入 */
  SELF_SUPPLEMENTED = 'self-supplemented',
}

/** 核查结果枚举：审查项清单里每条审查项一个结果 */
export enum EReviewItemResult {
  /** 通过 */
  PASSED = 'passed',
  /** 不通过：发现问题，写入意见清单并关联意见编号 */
  FAILED = 'failed',
  /** 无法核实：缺少静态核查所需的条件，带原因 */
  UNVERIFIABLE = 'unverifiable',
  /** 不审：审查内容或者要求里明确不审的，原因是依据的那句 */
  NOT_TODO = 'not-todo',
  /** 非本项目：要审的内容不归本项目 */
  OUT_OF_PROJECT = 'out-of-project',
}

/** 审查项：单条代码层核查要求 */
export interface IReviewItem {
  /** 审查项编号，供审查意见引用 */
  id: string
  /** 审查维度 */
  dimension: EReviewDimension
  /** 审查项内容 */
  content: string
  /** 来源 */
  source: EReviewItemSource
  /** 核查结果：尚未核查或判定时不填 */
  result?: EReviewItemResult
  /** 关联意见编号：这条审查项发现的问题对应的审查意见编号；没有时不返回 */
  opinion_ids?: string[]
  /** 原因：不审时写明依据，无法核实时写明缺失的条件；没有时不返回 */
  reason?: string
}

/** 意见分类枚举：写入审查意见的分类字段 */
export enum EReviewOpinionCategory {
  /** 错误：代码缺陷、偏离实现约束、违反硬性规范或安全漏洞，默认必改 */
  ERROR = 'error',
  /** 隐患：按实际触发风险判断是否必改 */
  RISK = 'risk',
  /** 建议：可读性、结构简化或非硬性风格改进，默认不必改 */
  SUGGESTION = 'suggestion',
}

/** 审查意见：本轮发现的代码问题或改进项 */
export interface IReviewOpinion {
  /** 审查意见编号，供审查项和后续复核引用 */
  id: string
  /** 关联审查项编号 */
  review_item_id: string
  /** 位置：改动对应的文件和行 */
  location: { path: string; line: number }
  /** 问题 */
  problem: string
  /** 依据：方案约束、规范条目、静态检查输出或待核实说明 */
  evidence: string
  /** 建议改法 */
  suggestion: string
  /** 意见分类 */
  category: EReviewOpinionCategory
  /** 是否必改 */
  required: boolean
  /** 判定是否必改的理由 */
  reason: string
}

/** 上轮意见核对结果枚举：每条上轮意见一个结果 */
export enum EPreviousReviewResult {
  /** 已解决：对应改动已核查，问题确实消除 */
  RESOLVED = 'resolved',
  /** 已关闭：已核实属误判、明确不做或非本项目，带说明 */
  CLOSED = 'closed',
  /** 未解决：问题仍存在或证据不足，带说明 */
  UNRESOLVED = 'unresolved',
}

/** 返回的上轮意见核对项：按原编号逐项列出 */
export interface IPreviousReviewCheck {
  /** 上轮审查意见编号 */
  id: string
  /** 内容摘要 */
  summary: string
  /** 核对结果 */
  result: EPreviousReviewResult
  /** 核对说明 */
  reason: string
  /** 原必改判定：未解决时保留，供下一轮复核；已解决、已关闭或缺少原判定依据时不返回 */
  required?: boolean
}

/** 提取出的待核对意见，保留原意见是否必改和能用于定位核实的线索 */
export interface IPreviousReviewOpinion {
  /** 上轮审查意见编号 */
  id: string
  /** 内容摘要 */
  summary: string
  /** 原必改判定：可以从原审查结果或上下文确定时填写 */
  required?: boolean
  /** 位置：能定位文件和行时填写 */
  location?: IReviewOpinion['location']
  /** 依据：能从上轮结果或上下文提取时填写 */
  evidence?: string
}

/** 快照项：已审文件的路径和内容哈希，供下一轮计算增量 */
export interface IReviewSnapshotItem {
  /** 文件路径 */
  path: string
  /** 已审文件的内容哈希 */
  hash: string
}

/** 指定范围类型枚举 */
export enum EReviewTargetType {
  /** 文件：明确指定的单个文件 */
  FILE = 'file',
  /** 目录或模块：只审范围内的候选改动文件 */
  DIRECTORY = 'directory',
}

/** 指定的文件范围项 */
export interface IReviewTarget {
  /** 范围类型 */
  type: EReviewTargetType
  /** 文件或目录路径 */
  path: string
}

/** 审查基线枚举：每组审查文件对应一种基线 */
export enum EReviewBaseline {
  /** 上轮快照 */
  SNAPSHOT = 'snapshot',
  /** 工作区未提交改动 */
  UNCOMMITTED_CHANGES = 'uncommitted-changes',
  /** 指定文件 */
  EXPLICIT_FILES = 'explicit-files',
  /** 改动文件列表：实现改动与项目内测试改动 */
  CHANGED_FILES = 'changed-files',
}

/** 审查范围项：使用的基线和对应的实际审查文件 */
export interface IReviewScopeItem {
  /** 基线 */
  baseline: EReviewBaseline
  /** 这个基线对应的实际审查文件 */
  files: string[]
}

/** 审查内容中提取的关键信息，能识别出的字段才填 */
export interface ICodeReviewInfo {
  /** 指定的文件范围：明确给出的文件、目录或模块 */
  file_targets?: IReviewTarget[]
  /** 作为方案等依据的文档路径；明确指定文件本身时按审查对象处理 */
  supporting_files?: string[]
  /** 技术方案 */
  technical_plan?: string
  /** CR 方案 */
  review_plan?: string
  /** 实现结果：任务列表和改动文件 */
  implement_result?: Pick<IImplementResult, 'task_list' | 'changed_files'>
  /** 测试结果：项目内新增或修改的测试相关文件 */
  test_result?: Pick<IRunTestResult, 'local_test_files'>
  /** 上轮审查结果：审查覆盖、上轮意见核对、意见清单和快照 */
  previous_review?: Pick<ICodeReviewResult, 'review_coverage' | 'previous_review_check' | 'opinion_list' | 'snapshot'>
  /** 待核对的上轮意见：从上轮结果及原始证据提取，保留原编号和必改判定 */
  previous_opinions?: IPreviousReviewOpinion[]
}

/** 执行中维护的记录 */
export interface ICodeReviewRecords {
  /** 审查范围：基线和对应的实际审查文件 */
  scope: IReviewScopeItem[]
  /** 审查项清单，写入各项的核查结果 */
  review_coverage: IReviewItem[]
  /** 上轮意见核对，保留上轮意见编号 */
  previous_review_check: IPreviousReviewCheck[]
  /** 意见清单：本轮新发现的审查意见 */
  opinion_list: IReviewOpinion[]
  /** 已审文件：记录实际审到的文件路径和内容哈希 */
  reviewed_files: IReviewSnapshotItem[]
  /** 异常列表 */
  errors: string[]
}

/** 审查结果数据 */
export interface ICodeReviewResult {
  /** 审查状态 */
  status: ECodeReviewStatus
  /** 审查范围：按使用的基线列出实际审查文件；中断或没有时不返回 */
  review_scope?: IReviewScopeItem[]
  /** 审查覆盖：按审查项原编号逐项列出；中断或没有时不返回 */
  review_coverage?: IReviewItem[]
  /** 上轮意见核对：按上轮意见原编号逐项列出；中断或没有时不返回 */
  previous_review_check?: IPreviousReviewCheck[]
  /** 意见清单：按本轮意见原编号逐项列出；中断或没有时不返回 */
  opinion_list?: IReviewOpinion[]
  /** 快照：已审文件路径和内容哈希，有上轮快照时保留其中未删除、未更新的条目；中断或没有时不返回 */
  snapshot?: IReviewSnapshotItem[]
}
