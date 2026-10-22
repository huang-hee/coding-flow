/** 流程提交技能，按文件范围把改动提交到目标分支，提交信息由技能汇总 */
import { ESkillName } from '../types/flow'
import type { ISkillResultInfo } from '../types/skill'
import { getModelInfo } from '../utils/skill'

/** 流程提交入参 */
export interface IFlowCommitParamsInfo {
  /** 文件范围：路径列表，没给时用当前全部改动 */
  files?: string[]
  /** 目标分支：要提交的分支，没给时用当前分支 */
  branch?: string
}

/** 提交状态枚举 */
export enum EFlowCommitStatus {
  /** 已提交 */
  COMMITTED = 'committed',
  /** 未提交 */
  NOT_COMMITTED = 'not-committed',
}

/** 流程提交返回 */
export interface IFlowCommitResultInfo extends ISkillResultInfo<EFlowCommitStatus> {
  /** 提交时的完整提交信息，未提交时不返回 */
  message?: string
  /** 提交生成的 commit_id，未提交时不返回 */
  commitId?: string
}

/** 提交类型枚举 */
export enum ECommitType {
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

/** 取当前分支：git branch --show-current，处于 detached HEAD 时取到空 */
declare function getCurrentBranch(): Promise<string>

/** 清空暂存区：git reset，只把文件从暂存区拿出来，工作区内容一个字不动；失败时抛错 */
declare function resetStaged(): Promise<void>

/**
 * 取当前全部有改动的文件，展开到具体文件：git -c core.quotepath=false status --porcelain -uall
 * core.quotepath=false 让非 ASCII 路径原样输出，默认会转成八进制转义并加引号，跟范围比对时对不上；-uall 让未跟踪的目录展开到文件，默认只给一行目录名
 */
declare function listChanged(): Promise<string[]>

/**
 * 文件范围与改动清单求交集
 * 范围里的每一条按两个条件匹配，命中其一即可：路径完全相等，或者以它为前缀；不以 / 结尾的先补上 / 再当前缀。
 * 补斜杠是为了卡住边界：范围 src/order 不补的话，src/orderList.js、src/orders.js 会一起被卷进来
 */
declare function matchScope(changed: string[], scope: string[]): string[]

/** 读清单里每个文件相对基线的改动：git diff HEAD -- <清单>；diff 里没有输出的直接读文件内容，未跟踪的新文件不在 HEAD 里，任何 diff 都看不见它 */
declare function readChanges(list: string[]): Promise<IFileChangeItem[]>

/** 从分支名定类型：按 / 切，第一段在类型表里就返回它，否则返回 undefined */
declare function typeFromBranch(branch: string): ECommitType | undefined

/** 模型判断：按改动内容判提交类型，判不出或判出多个时返回 undefined */
declare function judgeCommitType(changes: IFileChangeItem[]): Promise<ECommitType | undefined>

/** 模型判断：汇总提交信息；清单里是几件不相干的改动时不拆成多次提交，在正文里分条列出每件是什么、做了什么 */
declare function summarizeCommit(changes: IFileChangeItem[]): Promise<ICommitSummaryInfo>

/** 拼出完整提交信息：首行 <类型>: <简述>，正文可选，最后两行 Committed-by: ${GIT用户名}<${GIT用户邮箱}>、Summarized-by: ${模型信息} */
declare function buildMessage(type: ECommitType, summary: ICommitSummaryInfo, model: string): Promise<string>

/** 暂存：一次性批量 add 清单里的路径，不逐条 add，逐条会在中途失败时留下一个半暂存的仓库；失败时抛错 */
declare function stageFiles(list: string[]): Promise<void>

/** 提交，返回 commit_id；失败时抛错 */
declare function commit(message: string): Promise<string>

// 未提交时的返回
const notCommitted = (reason: string): IFlowCommitResultInfo => ({ status: EFlowCommitStatus.NOT_COMMITTED, reason })

/** 流程提交 */
const flowCommit = async ({ files, branch }: IFlowCommitParamsInfo): Promise<IFlowCommitResultInfo> => {
  // 1. 确认分支：取到空是 detached HEAD，提交出来的东西不在任何分支上；和目标分支不一致不自行切换，切分支会动工作区，还会把上游的问题盖掉
  const current = await getCurrentBranch()
  if (!current) return notCommitted('确认分支：处于 detached HEAD')
  if (branch && branch !== current) return notCommitted(`确认分支：当前分支 ${current} 与目标分支 ${branch} 不一致`)

  // 2. 清空暂存区：之后再 add 清单，暂存区里就恰好是清单里的东西，不用逐条核对
  try {
    await resetStaged()
  } catch (e) {
    return notCommitted(`清空暂存区：${(e as Error).message}`)
  }

  // 3. 定出这次要提交的文件清单，后面几步都用这份清单，不另取
  const changed = await listChanged()
  const list = files ? matchScope(changed, files) : changed
  if (!list.length) return notCommitted('定出文件清单：清单为空')

  // 4. 汇总提交信息：类型只定一个，分支名第一段优先，其次按改动内容判，判不出或判出多个都用 feat
  const changes = await readChanges(list)
  const type = typeFromBranch(current) ?? (await judgeCommitType(changes)) ?? ECommitType.FEAT
  const model = getModelInfo(ESkillName.FLOW_COMMIT)
  const message = await buildMessage(type, await summarizeCommit(changes), model)

  // 5. 暂存、6. 提交：失败时不扩大范围、不重试、不回退其他文件，返回当前准确状态
  try {
    await stageFiles(list)
  } catch (e) {
    return notCommitted(`暂存：${(e as Error).message}`)
  }
  try {
    const commitId = await commit(message)
    // 提交完就停：不推送、合并、发 MR 或发布
    return { status: EFlowCommitStatus.COMMITTED, message, commitId, model }
  } catch (e) {
    return notCommitted(`提交：${(e as Error).message}`)
  }
}

export default flowCommit
