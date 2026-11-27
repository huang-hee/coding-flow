/** 按方案、项目规范和指定范围审查代码改动 */

import { isAbsolute, relative, resolve, sep } from 'node:path'
import { ERuleSource, IRuleItem } from '../types/common'
import { ISkillResult } from '../types/skill'
import {
  ECodeReviewStatus,
  EPreviousReviewResult,
  EReviewBaseline,
  EReviewItemResult,
  EReviewTargetType,
  ICodeReviewInfo,
  ICodeReviewRecords,
  ICodeReviewResult,
  IPreviousReviewOpinion,
  IReviewItem,
  IReviewScopeItem,
  IReviewSnapshotItem,
} from '../types/code-review'
import { applyRuleList, generateSkillResult, getRepoRoot, isGitRepo, parseRuleList, resolveFileContent } from './common'

/** 技能默认规则，只有「要求」和「审查内容」里的要求能覆盖 */
const DEFAULT_RULE_LIST: IRuleItem[] = [
  {
    source: ERuleSource.SKILL,
    content: '只审不改：仅做静态代码审查，不新建、不修改、不删除仓库内外文件，不起本地服务，只读代码或运行项目既有的只读静态检查命令',
  },
  { source: ERuleSource.SKILL, content: '不处理分支：在当前工作区审查，不检查、不切换分支' },
  { source: ERuleSource.SKILL, content: '作为技术方案、CR 方案等依据的文档只有明确指定为审查对象时才纳入范围并记录快照' },
  { source: ERuleSource.SKILL, content: '只审范围内改动，范围外代码和未改动存量代码只用来理解改动语义，不对范围外原有问题提意见' },
  {
    source: ERuleSource.SKILL,
    content: '有上轮审查结果时只核对上轮意见、审本轮新改动及补提此前遗漏的错误类问题，不重复生成上轮已核查且对应代码未变的审查项',
  },
  { source: ERuleSource.SKILL, content: '没有找到规范不自己编造，按通用工程规范审查' },
]

const NOT_EXECUTABLE_RESULTS = [EReviewItemResult.NOT_TODO, EReviewItemResult.OUT_OF_PROJECT]

/**
 * 模型行为：把技能默认规则原地并入规则列表
 *  - 优先级链：「要求」参数 > 审查内容里的要求 > 技能默认规则 > 路径规则 > 项目规则 > 全局规则
 *  - 只合并与本次审查相关的约束，冲突时取优先级高的，解析异常不丢弃已解析的规则
 *  - 技能默认规则不记进异常列表；并入后用 applyRuleList 让这份规则对整个执行过程持续生效
 * @param rule_list parseRuleList 提取的规则列表，原地更新
 * @param default_rule_list 技能默认规则
 */
declare function mergeSkillDefaultRuleList(rule_list: IRuleItem[], default_rule_list: IRuleItem[]): void

/**
 * 模型执行：从就近上下文和历史对话提取待审的范围、方案、实现结果、测试结果及上轮审查结果，同一事项多轮调整时取最新结论
 * @returns 提取到的审查内容；没有时为 undefined
 */
declare function findReviewContentFromContext(): string | undefined

/**
 * 模型执行：从审查内容中提取明确给出的文件范围、技术方案、CR 方案、实现结果、测试结果和上轮审查结果
 *  - 区分作为依据的文档和明确指定为审查对象的文件，模块解析为目录，文件路径相对项目根或为绝对路径
 *  - 提取上轮提出的新意见及上轮仍未解决的旧意见，保留原编号，结合有依据的记录补齐定位、证据和原必改判定
 * @param review_content 审查内容；没有时为 undefined
 * @param source_files 读取审查内容时取得的文件路径，供识别文件用途
 * @param rule_list 生效的规则列表
 * @returns 提取到的审查信息，有哪些填哪些
 */
declare function extractReviewInfo(review_content: string | undefined, source_files: string[], rule_list: IRuleItem[]): ICodeReviewInfo

/**
 * 工具执行：只读列出暂存、未暂存和未跟踪的改动，重命名按旧路径删除和新路径新增记录
 *  - 默认使用 git --no-optional-locks -C <项目根> status --porcelain=v1 --untracked-files=all --no-renames -z，不查询分支或更新索引
 * @param project_root 仓库根目录
 * @returns 相对仓库根目录的改动文件路径
 */
declare function listUncommittedReviewFiles(project_root: string): string[]

type TReviewFileState = { state: 'exists'; hash: string } | { state: 'missing' } | { state: 'unknown' }

/**
 * 工具执行：读取文件的当前状态和内容哈希
 * @param path 文件路径，相对项目根目录
 * @param project_root 项目根目录
 * @returns 存在且读到内容时返回 exists 和哈希；确认不存在时返回 missing；无法读取或无法确认时返回 unknown
 */
declare function readReviewFileState(path: string, project_root: string): TReviewFileState

/**
 * 模型执行：从方案、项目规范及改动代码提取检查点，分别标外部给定、自行提取、自行补充，保留各条编号和维度
 *  - 无方案依据时不设方案匹配度检查项；明确不审的标不审并引用依据，不归本项目的标非本项目
 *  - 上轮已查且相关代码未变的项不重复生成，找不到项目规范时按通用工程规范审查
 * @param info 从审查内容提取的关键信息
 * @param scope 本次审查范围
 * @param rule_list 生效的规则列表
 * @returns 审查项清单，尚未核查的项不填结果
 */
declare function completeReviewItems(info: ICodeReviewInfo, scope: IReviewScopeItem[], rule_list: IRuleItem[]): IReviewItem[]

/**
 * 模型执行：逐条核对 info.previous_opinions，保留原编号、摘要、核对结果及理由，写入 records.previous_review_check
 *  - 对应代码已修改且经核查问题确实消除才记已解决，核实属误判、明确不做或非本项目才记已关闭，其余记未解决并写明原因
 * @param info 审查信息，包含已汇总的待核对意见
 * @param records 执行记录，原地写入上轮意见核对，旧意见不混入本轮意见清单
 * @param rule_list 生效的规则列表
 */
declare function checkPreviousReviewOpinions(info: ICodeReviewInfo, records: ICodeReviewRecords, rule_list: IRuleItem[]): void

/**
 * 模型执行：核查单条审查项，必要时读调用方或运行项目既有的只读静态检查命令，命令因环境问题跑不了时记录异常并根据代码判断
 *  - 符合时标通过，发现问题时标不通过，记录意见及关联的编号，编号避开仍在核对的旧意见
 *  - 错误默认必改，建议默认不必改，隐患按触发风险判断；缺少静态证据时标无法核实并说明缺少的条件
 * @param item 当前审查项，原地改核查结果、原因和关联意见编号
 * @param records 执行记录，原地记入新意见、实际审到的文件及其哈希和执行异常
 * @param rule_list 生效的规则列表
 */
declare function checkReviewItem(item: IReviewItem, records: ICodeReviewRecords, rule_list: IRuleItem[]): void

/**
 * 模型执行：通读范围内的改动，明确指定的存量文件按全文审，为清单以外的新问题补充审查项和意见并相互关联
 *  - 有上轮结果时，对本轮未改动的内容只补提此前遗漏的错误；意见编号避开仍在核对的旧意见
 * @param info 审查信息，包含上轮审查结果
 * @param records 执行记录，原地补入审查项、新意见和范围内实际审过的文件版本
 * @param rule_list 生效的规则列表
 */
declare function scanReviewChanges(info: ICodeReviewInfo, records: ICodeReviewRecords, rule_list: IRuleItem[]): void

/**
 * 根据改动来源、上轮快照及指定文件范围确定默认审查范围
 * @param info 审查信息，包含提供的文件范围、实现和测试结果以及上轮快照
 * @param project_root 项目根目录
 * @param is_git_repo 当前工作区是否为 Git 仓库
 * @returns 分基线列出的文件范围，以及上轮快照中已确认删除的文件
 */
function buildReviewScope(info: ICodeReviewInfo, project_root: string, is_git_repo: boolean): { scope: IReviewScopeItem[]; deleted_files: Set<string> } {
  const toProjectPath = (path: string) => relative(project_root, resolve(project_root, path))
  const reported_files = [...(info.implement_result?.changed_files ?? []), ...(info.test_result?.local_test_files ?? [])]
  const current_files = new Set(reported_files.map(toProjectPath))
  const previous_snapshot = info.previous_review?.snapshot
  const candidate_baseline = previous_snapshot
    ? EReviewBaseline.SNAPSHOT
    : current_files.size > 0
      ? EReviewBaseline.CHANGED_FILES
      : EReviewBaseline.UNCOMMITTED_CHANGES

  if (current_files.size === 0 && is_git_repo) {
    for (const path of listUncommittedReviewFiles(project_root)) current_files.add(toProjectPath(path))
  }

  const deleted_files = new Set<string>()
  if (previous_snapshot) {
    for (const { path, hash } of previous_snapshot) {
      const file = toProjectPath(path)
      const state = readReviewFileState(file, project_root)
      if (state.state === 'missing') {
        deleted_files.add(file)
        current_files.add(file)
      } else if (state.state === 'exists' && state.hash === hash) {
        current_files.delete(file)
      }
    }
  }

  const targets = info.file_targets ?? []
  const supporting_files = new Set((info.supporting_files ?? []).map(toProjectPath))
  const explicit_files = new Set(targets.filter(({ type }) => type === EReviewTargetType.FILE).map(({ path }) => toProjectPath(path)))
  const target_directories = targets.filter(({ type }) => type === EReviewTargetType.DIRECTORY).map(({ path }) => resolve(project_root, path))
  const candidates = [...current_files].filter((file) => {
    if (explicit_files.has(file)) return true
    if (supporting_files.has(file)) return false
    if (targets.length === 0) return true
    return target_directories.some((directory) => {
      const from_directory = relative(directory, resolve(project_root, file))
      return from_directory !== '' && from_directory !== '..' && !from_directory.startsWith(`..${sep}`) && !isAbsolute(from_directory)
    })
  })
  const existing_files = [...explicit_files].filter((file) => !current_files.has(file) && readReviewFileState(file, project_root).state === 'exists')
  const scope: IReviewScopeItem[] = []
  if (candidates.length > 0) scope.push({ baseline: candidate_baseline, files: candidates })
  if (existing_files.length > 0) scope.push({ baseline: EReviewBaseline.EXPLICIT_FILES, files: existing_files })
  return { scope, deleted_files }
}

/**
 * 从完整上轮结果恢复仍需核对的意见，保留原编号和必改判定
 * @param info 审查信息，含上轮未解决的意见和这次提取到的补充信息
 * @returns 按原编号汇总的待核对意见
 */
function getPreviousReviewOpinions(info: ICodeReviewInfo): IPreviousReviewOpinion[] {
  const opinions = new Map<string, IPreviousReviewOpinion>()
  for (const { id, summary, result, required } of info.previous_review?.previous_review_check ?? []) {
    if (result !== EPreviousReviewResult.UNRESOLVED) continue
    opinions.set(id, { id, summary, required })
  }
  for (const { id, problem, required, location, evidence } of info.previous_review?.opinion_list ?? []) {
    opinions.set(id, { id, summary: problem, required, location, evidence })
  }
  for (const opinion of info.previous_opinions ?? []) {
    const existing = opinions.get(opinion.id)
    opinions.set(opinion.id, { ...existing, ...opinion, required: existing?.required ?? opinion.required })
  }
  return [...opinions.values()]
}

/**
 * 将旧意见逐条按原编号归档，未解决时保留原必改判定，供下一轮继续复核
 * @param opinions 待核对意见，含原编号、摘要和必改判定
 * @param records 执行记录，原地补齐上轮意见核对和缺少判定依据的异常
 */
function completePreviousReviewChecks(opinions: IPreviousReviewOpinion[], records: ICodeReviewRecords): void {
  const checks_by_id = new Map(records.previous_review_check.map((check) => [check.id, check]))
  records.previous_review_check = opinions.map(({ id, summary, required }) => {
    const check = checks_by_id.get(id) ?? { id, summary, result: EPreviousReviewResult.UNRESOLVED, reason: '缺少核对结果。' }
    if (check.result !== EPreviousReviewResult.UNRESOLVED) return check
    if (required === undefined) {
      records.errors.push(`上轮意见 ${id} 缺少原必改判定的依据，已核对意见，未计入必改判定。`)
      return check
    }
    return { ...check, required }
  })
}

/**
 * 移除已确认删除的文件，仅合入范围内实际审到的文件版本
 * @param previous_snapshot 上轮快照；没有时为 undefined
 * @param records 执行记录，含审查范围和本轮实际审到的文件版本
 * @param deleted_files 上轮快照里已确认删除的文件
 * @param project_root 项目根目录
 * @returns 本轮可交给后续审查作为基线的快照
 */
function buildReviewSnapshot(
  previous_snapshot: IReviewSnapshotItem[] | undefined,
  records: ICodeReviewRecords,
  deleted_files: Set<string>,
  project_root: string,
): IReviewSnapshotItem[] {
  const toProjectPath = (path: string) => relative(project_root, resolve(project_root, path))
  const snapshot = new Map<string, string>()
  for (const { path, hash } of previous_snapshot ?? []) {
    const file = toProjectPath(path)
    if (!deleted_files.has(file)) snapshot.set(file, hash)
  }
  const scope_files = new Set(records.scope.flatMap(({ files }) => files.map(toProjectPath)))
  for (const { path, hash } of records.reviewed_files) {
    const file = toProjectPath(path)
    if (scope_files.has(file)) snapshot.set(file, hash)
  }
  return [...snapshot].map(([path, hash]) => ({ path, hash }))
}

/**
 * 默认按本轮必改意见和上轮必改意见的核对结果判定状态
 * @param records 执行记录，含本轮意见和上轮意见核对清单
 * @param previous_opinions 上轮待核对的意见，含原必改判定
 * @returns 有本轮必改或上轮仍未解决的必改意见时不通过，其余为通过
 */
function judgeReviewStatus(records: ICodeReviewRecords, previous_opinions: IPreviousReviewOpinion[]): ECodeReviewStatus {
  const unresolved_ids = new Set(records.previous_review_check.filter(({ result }) => result === EPreviousReviewResult.UNRESOLVED).map(({ id }) => id))
  const has_previous_required = previous_opinions.some(({ id, required }) => required && unresolved_ids.has(id))
  const has_new_required = records.opinion_list.some(({ required }) => required)
  return has_previous_required || has_new_required ? ECodeReviewStatus.FAILED : ECodeReviewStatus.PASSED
}

/**
 * 代码审查函数：在当前工作区审查代码，返回审查状态、范围、覆盖、意见和快照
 * 1、读取审查内容，没给或为空时从就近上下文提取
 * 2、读取要求，和正文里的要求、上下文规则及技能默认规则统一合并并生效；审查内容有路径读取异常时默认中断
 * 3、提取审查依据和上轮意见，缺少方案依据时记录异常
 * 4、根据实现和测试改动、工作区、上轮快照及指定范围确定这次的审查范围
 * 5、在范围内补全审查项，没有可执行的审查项也没有待复核的上轮意见时中断
 * 6、核对上轮意见，逐条核查尚无结果的审查项，再读范围内的改动查漏
 * 7、合并快照，按意见判定状态并组装结果
 * @mark 这里说明一下，代码逻辑是体现一个事件的执行逻辑，真实的agent模型的思考、调用和执行的方式会有所不同，文档中应该是从代码的逻辑中总结出的符合模型执行逻辑的内容，而不是照搬逻辑
 * @param content 审查内容，文件路径或文本，可给多个；没给或为空时从上下文提取
 * @param rules 审查要求，文件路径或文本，可给多个；不提供时沿用其他生效规则
 * @returns 通过和不通过均为执行成功；中断时，结果数据只有状态，原因说明中断步骤
 */
export default async function codeReview(content?: string | string[], rules?: string | string[]): Promise<ISkillResult<ICodeReviewResult>> {
  const errors: string[] = []
  const interrupt = (reason: string) => generateSkillResult<ICodeReviewResult>({ status: ECodeReviewStatus.INTERRUPTED }, false, [reason, ...errors].join('\n'))

  // 1、读取审查内容，没给或为空时从上下文提取
  const { content: read_content, errors: content_errors, paths = [] } = resolveFileContent(content, { strict_file: true })
  errors.push(...content_errors)
  const review_content = read_content ?? (content_errors.length === 0 ? findReviewContentFromContext() : undefined)

  // 2、读取要求，连同正文要求和上下文规则一起解析，并入技能默认规则后生效；要求读不到记异常，审查内容读不到默认中断
  const { rule_list, errors: rule_errors } = parseRuleList(rules, review_content, { strict_file: true })
  errors.push(...rule_errors)
  mergeSkillDefaultRuleList(rule_list, DEFAULT_RULE_LIST)
  applyRuleList(rule_list, errors)
  if (content_errors.length > 0) return interrupt('参数验证：读取审查内容异常')

  // 3、提取审查依据和上轮意见，缺少方案时记录相应异常
  const info = extractReviewInfo(review_content, paths, rule_list)
  const previous_opinions = getPreviousReviewOpinions(info)
  info.previous_opinions = previous_opinions
  if (!info.review_plan) errors.push('没有 CR 方案，已按项目规范和默认规则审查')
  if (!info.technical_plan && !info.implement_result?.task_list?.length) errors.push('没有方案依据，未判方案匹配度')

  // 4、计算范围和基线，没定出范围时仍允许复核上轮意见
  const is_git_repo = isGitRepo()
  const project_root = is_git_repo ? getRepoRoot() : process.cwd()
  const { scope, deleted_files } = buildReviewScope(info, project_root, is_git_repo)
  if (scope.length === 0 && previous_opinions.length === 0) return interrupt('范围与基线：确定不了审查范围')

  // 5、有范围时补全审查项，没有范围时只复核上轮意见
  const review_coverage = scope.length > 0 ? completeReviewItems(info, scope, rule_list) : []
  const has_executable_item = review_coverage.some(({ result }) => !result || !NOT_EXECUTABLE_RESULTS.includes(result))
  if (!has_executable_item && previous_opinions.length === 0) return interrupt('补全审查项：没有可执行的审查项')

  // 6、先复核上轮意见，再逐条核查尚无结果的项，最后通读范围内的改动查漏
  const records: ICodeReviewRecords = { scope, review_coverage, previous_review_check: [], opinion_list: [], reviewed_files: [], errors }
  if (previous_opinions.length > 0) {
    checkPreviousReviewOpinions(info, records, rule_list)
    completePreviousReviewChecks(previous_opinions, records)
  }
  for (const item of review_coverage) {
    if (!item.result) checkReviewItem(item, records, rule_list)
  }
  if (scope.length > 0) scanReviewChanges(info, records, rule_list)

  // 7、合并快照、判定状态并组装结果，保留各清单原编号，省略没有内容的字段
  const snapshot = buildReviewSnapshot(info.previous_review?.snapshot, records, deleted_files, project_root)
  const res: ICodeReviewResult = { status: judgeReviewStatus(records, previous_opinions) }
  if (scope.length > 0) res.review_scope = scope
  if (review_coverage.length > 0) res.review_coverage = review_coverage
  if (records.previous_review_check.length > 0) res.previous_review_check = records.previous_review_check
  if (records.opinion_list.length > 0) res.opinion_list = records.opinion_list
  if (snapshot.length > 0) res.snapshot = snapshot
  return generateSkillResult(res, true, errors.join('\n') || undefined)
}
