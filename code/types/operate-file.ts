/**
 * @module 文件操作相关类型定义
 */
import { IRuleItem } from './common'

/** 更新状态枚举 */
export enum EUpdateFileStatus {
  /** 已更新 */
  UPDATED = 'updated',
  /** 未更新 */
  NOT_UPDATED = 'not-updated',
  /** 被中断，写入中途被打断 */
  INTERRUPTED = 'interrupted',
}

/** 改动动作枚举，按优先级从高到低排：同一处内容只执行一次，按优先级最高的动作处理 */
export enum EChangeAction {
  /** 替换：把定位到的内容换成对应内容 */
  REPLACE = 'replace',
  /** 新增：在定位到的内容之前或之后插入对应内容 */
  INSERT = 'insert',
  /** 删除：把定位到的内容删掉 */
  DELETE = 'delete',
}

/** 新增位置枚举 */
export enum EInsertPosition {
  /** 插在定位到的内容之前 */
  BEFORE = 'before',
  /** 插在定位到的内容之后 */
  AFTER = 'after',
}

/** 改动条目 */
export interface IChangeItem {
  /** 动作 */
  action: EChangeAction
  /** 定位：要动的是哪处内容 */
  locator: string
  /** 对应内容：替换成什么、插入什么；删除时没有 */
  content?: string
  /** 新增时插在哪 */
  position?: EInsertPosition
}

/** 改动条目定位得到的类型数据，按优先级从高到低排 */
export enum ELocatedType {
  /** 命中改动条目 */
  HIT = 'hit',
  /** 和条目有关联  */
  RELATED = 'related',
  /** 不确定  */
  UNSURE = 'unsure',
}

/** 已经定位到并且制定好规则的改动条目 */
export interface ILocatedChangeItem extends IChangeItem {
  /** 改变了这条条目对应内容、动作或插入位置的规则，取自规则列表，在执行阶段生成 */
  rules: IRuleItem[]
  /**改动在目标文件内容中的位置，[start, end)区间，在执行阶段生成 */
  range: [number, number]
  /** 定位到内容和改动条目的关联类型 */
  related_type: ELocatedType
}

/** 已经处理了的条目 */
export interface IHandledChangeItem extends ILocatedChangeItem {
  /** 已改 / 未改 */
  changed: boolean
  /** 未改的原因 */
  reason?: string
}

/** 更新改动文件结果数据类型 */
export interface IUpdateFileResult {
  /** 改动状态 */
  status: EUpdateFileStatus
  /** 冲突处理后的各处改动：已改的落到了文件上，未改的带原因；没走到定位就不返回 */
  resolved_items?: IHandledChangeItem[]
  /** 一处都没定位到的改动条目；没走到定位就不返回 */
  unlocated_items?: IChangeItem[]
  /** 判不准和改动条目是什么关系、没有改的位置；没走到定位就不返回 */
  unsure_items?: ILocatedChangeItem[]
  /** 没能构成改动条目的原文，没有就不返回 */
  un_change_list?: string[]
}

/** 写入状态枚举 */
export enum EWriteFileStatus {
  /** 已写入 */
  WRITTEN = 'written',
  /** 未写入 */
  NOT_WRITTEN = 'not-written',
  /** 被中断，写入中途被打断 */
  INTERRUPTED = 'interrupted',
}

/** 写入路径的类型枚举 */
export enum EWritePathType {
  /** 没给产物落点，按项目目录结构推导出的路径 */
  DERIVED_PATH = 'derived-path',
  /** 覆盖已有文件 */
  OVERWRITE = 'overwrite',
  /** 新建文件 */
  CREATE = 'create',
}

/** 模板信息里的一个分区 */
export interface ITemplateSection {
  /** 分区里的要求：对怎么写的约束，不管模板里标的是要求、说明还是文档约定 */
  rules: string[]
  /** 标题或段落说明 */
  description?: string
  /** 示例 */
  examples: string[]
  /** 子分区 */
  children?: TTemplateStructure
}

/** 模板结构结构：以分区标题为 key 的嵌套 Map数据 */
export type TTemplateStructure = Map<string, ITemplateSection>

/** 解析后的参考模板 */
export interface IParsedTemplateData {
  /** 模板结构 */
  structure?: TTemplateStructure
  /** 只保留纯粹骨架的参考模板 */
  skeleton?: string
}

/** 写入文件结果数据类型 */
export interface IWriteFileResult {
  /** 写入状态 */
  status: EWriteFileStatus
  /** 实际写入文件的绝对路径，没写入就不返回 */
  path?: string
  /** 生效的模板有最末级分区时，返回 filled_leaves/total_leaf_count */
  structure_rate?: string
  /** 采用的内容骨架 */
  skeleton?: string
  /** 写入文件的性质：推导目录、覆盖、新建；没写入就不返回 */
  write_path_type?: EWritePathType
}
