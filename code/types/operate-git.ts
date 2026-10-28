/**
 * @module GIT操作相关类型定义
 */

/** 提交状态枚举 */
export enum EFlowCommitStatus {
  /** 已提交 */
  COMMITTED = 'committed',
  /** 未提交 */
  NOT_COMMITTED = 'not-committed',
  /** 已推送 */
  PUSHED = 'pushed',
}

/** 流程提交的结果数据 */
export interface IFlowCommitResult {
  /** 提交状态 */
  status: EFlowCommitStatus
  /** 提交时的完整提交信息，未提交时不返回 */
  message?: string
  /** 提交生成的 commit_id，未提交时不返回 */
  commit_id?: string
  /** 发起合并请求的链接，推送成功后才返回；没有远端、认不出托管平台、推送的是远端默认分支时也不返回 */
  pr_link?: string
}

/** 分支在本地和远端 origin 的状态 */
export interface IBranchStateInfo {
  /** 本地有没有这个分支 */
  local: boolean
  /** 远端 origin 有没有这个分支；没有 origin 或没连上远端时为 false */
  remote: boolean
  /** 有 origin 但没连上、查不到远端状态时才返回；没有 origin 的纯本地仓库不返回 */
  unreachable?: true
  /** 本地比远端多出的提交数，本地和远端都有时才返回 */
  ahead?: number
  /** 本地比远端少的提交数，本地和远端都有时才返回 */
  behind?: number
}

/** 单个文件相对基线的改动 */
export interface IFileChangeItem {
  /** 文件路径 */
  file: string
  /** git diff 的输出；未跟踪的新文件没有 diff，放文件内容 */
  diff: string
}

/** 提交信息的简述和正文 */
export interface ICommitSummaryInfo {
  /** 简述，不超过 64 个字符，不含类型前缀 */
  summary: string
  /** 正文，说清这次做了什么；没有就省略 */
  body?: string
}
