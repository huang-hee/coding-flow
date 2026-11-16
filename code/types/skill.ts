/**
 * @module 技能的公共类型，各技能的入参、返回写在各自的技能文件里
 */

/** 通用技能结果数据类型 */
export interface ISkillResult<T> {
  /**是否执行成功，false表示失败，阻碍依赖该结果的任务后续执行 */
  success: boolean
  /** 执行结果数据 */
  data: T
  /** 执行失败原因 */
  reason?: string
  /** 模型信息：${Agent模型名}<${Effort值}><${技能名@插件名}>：尝试从执行这次技能的会话或运行时元数据获取实际模型名与 effort 档位；确认无法获取的段才可省略  */
  model?: string
  /** 额外需要补充的信息，没有就不返回 */
  extra?: unknown
}
