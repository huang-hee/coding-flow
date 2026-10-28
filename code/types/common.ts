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
