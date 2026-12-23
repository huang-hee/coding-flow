/** 实现技能 */

import { ISkillResult } from '../types/skill'
import { ERuleSource, IRuleItem } from '../types/common'
import {
  EImplementScene,
  EImplementStatus,
  EImplementTaskDisposition,
  ESelfTestResult,
  IImplementRecords,
  IImplementResult,
  IImplementResultTaskItem,
  IImplementTaskItem,
  IProjectInfo,
} from '../types/implement'
import {
  applyRuleList,
  generateSkillResult,
  getBranchState,
  getCurrentBranch,
  isGitRepo,
  listChanged,
  listUntracked,
  parseRuleList,
  resolveFileContent,
} from './common'
import flowSwitchBranch from './flow-switch-branch'

/** 技能默认规则：优先级在「要求」和「内容」里带的要求之下、路径、项目、全局规则之上，只有「要求」和「内容」里带的要求能覆盖它 */
const DEFAULT_RULE_LIST: IRuleItem[] = [
  {
    source: ERuleSource.SKILL,
    content:
      '「内容」或者「要求」参数没给 → 从就近上下文和历史对话中提取最近待落地的实现内容和要求（多轮讨论或调整以最新结论为准）作为「内容」和「要求」的对应参数值 → 再进入【准备】阶段读取和验证',
  },
  {
    source: ERuleSource.SKILL,
    content:
      '改动范围：只做任务要求的改动和配套改动。配套改动有两种：不做就无法执行的；原本就有、会让任务要的结果不成立的问题，只改到结果成立为止。配套改动补成任务进任务列表，调整原因写明是在哪一步补的和为什么补。发现的任务以外的问题，原本就有、不是这次改动带出来的、不影响任务要的结果的，不处理，记进原有问题；这次改动带出来的照常处理',
  },
  {
    source: ERuleSource.SKILL,
    content:
      '基线：改动前对要改的文件做基线检查和验证，同一个文件只做一次，前面的任务做过的不重做；项目没定义检查、验证命令时不做基线，基线条件按通过算。每次改动后和改动前的基线比完：这次改动带出的问题处理掉，原有问题里还在的不管，顺带解决掉的从原有问题里去掉',
  },
  {
    source: ERuleSource.SKILL,
    content:
      '对接问题：任务涉及和本项目以外的服务或项目对接时，自测不通过、验证不通过或问题复现出来后，先核对本项目这一侧的改动或者执行过程是否符合任务内容。本项目这一侧不一致 → 是本项目的问题，照常处理；一致、对方的实际表现不符合任务内容 → 不改本项目的代码去迁就对方，不算不通过，原因写清对方哪里和任务内容不一致，验证类任务（联调、BUG修复、CR项处理、其他验证）处置记没做，自测任务结果记没做；对方没就绪（比如：服务没部署、接口不通、服务异常等）也按对接问题处理，原因写明对方没就绪，不按卡点处理',
  },
  {
    source: ERuleSource.SKILL,
    content:
      '切分支：当前分支不是工作分支需要切换时，切换前从规则列表中挑出分支操作相关的规则，以及提取出内容、要求里的文件路径值；调用 flow-switch-branch 时传入分支操作相关的规则，并要求把内容文件和要求文件中有变化或新增的文件列出来并返回；切换成功后，内容文件和要求文件在工作分支上有变化的重新读取，按规则约定重新合成规则列表并生效，没有变化就不处理；读内容、要求时留下的异常，重新读取后还在的：要求的存入异常列表，内容的中断执行：返回失败，原因：读取实现内容异常',
  },
  { source: ERuleSource.SKILL, content: '卡点：同一个卡点最多试 2 次；之前的任务里处理过的先确认还有效，失效的按原办法再处理一次' },
  { source: ERuleSource.SKILL, content: '自测修复最多到最大自测轮次，到了上限剩下的保持不通过，原因写明到了最大自测轮次' },
  { source: ERuleSource.SKILL, content: '明确不做的、不归本项目的不悄悄丢掉，也不顺手做，处置或结果记成不做、非本项目，反馈给调用者' },
]

/**
 * 模型行为：把技能默认规则并入规则列表
 *  - 优先级链：「要求」参数 > 「内容」里带的要求 > 技能默认规则 > 路径规则 > 项目规则 > 全局规则；冲突时取优先级高的，其余不冲突的照常生效
 *  - 只有「要求」参数和「内容」里带的要求能覆盖技能默认规则；路径、项目、全局规则和它冲突时按技能默认规则
 *  - 技能默认规则不记进 matched_rules 和 errors，它是对默认做法的管束
 *  - 原地并入，之后 applyRuleList 让并入后的列表对整个执行过程持续生效
 * @param rule_list 规则列表，parseRuleList 的结果
 * @param default_rule_list 技能默认规则
 */
declare function mergeSkillDefaultRuleList(rule_list: IRuleItem[], default_rule_list: IRuleItem[]): void

/**
 * 模型判断：从已生效的规则列表里挑出和分支操作相关的（比如从哪个分支切、有未提交改动时怎么处理、能不能新建分支），切分支时传给 flow-switch-branch
 * @param rule_list 规则列表
 * @returns 分支操作相关的规则内容，没有时为空数组
 */
declare function pickBranchRules(rule_list: IRuleItem[]): string[]

/**
 * 从内容或要求参数里提取出文件路径形式的值，内容本身的跳过
 * @param values 内容或要求参数，文件路径或内容，可以是列表
 * @returns 文件路径列表，没有时为空数组
 */
declare function pickFilePaths(values?: string | string[]): string[]

/**
 * 分支检查和切换
 * - 不是git仓库就跳过
 * - 在工作分支上就继续执行
 * - 需求实现：不在工作分支上，调 flow-switch-branch 切过去或新建；切换失败按环境问题中断返回
 * - 其他类型：
 *  - 不在工作分支上并且有未提交改动不自己切回去，中断返回，原因写清当前分支和工作区里没提交的文件，由调用者问用户
 *   （没提交的改动跟着工作目录走，自动切回会把用户在别的分支上没提交的改动一起带过来）
 *  - 不在工作分支上但没有未提交改动：
 *    - 本地或远端有工作分支 → 调 flow-switch-branch 切过去，切换失败按环境问题中断返回；
 *    - 本地和远端都没有（包括远端连不上）→ 中断返回，原因写清是分支不存在还是远端连不上，不新建
 * - 切分支时传入分支操作相关的规则，并要求 flow-switch-branch 把内容文件和要求文件里有变化或新增的列出来返回，它们落在返回结果的补充（extra）里
 * @mark 这里说明一下，代码逻辑是体现一个事件的执行逻辑，真实的agent模型的思考、调用和执行的方式会有所不同，正文中应该是从代码的逻辑中总结出的符合模型执行逻辑的内容，而不是照搬逻辑
 * @param type 场景类型：需求实现、联调、问题修复、CR 项处理
 * @param work_branch 工作分支：git 仓库没给时默认取当前分支（游离 HEAD 中断）；如果当前分支不是工作分支，按场景不同处理
 * @param content 实现内容参数，用来提取内容文件路径
 * @param rules 要求参数，用来提取要求文件路径
 * @param rule_list 已生效的规则列表，切分支时把其中分支操作相关的传给 flow-switch-branch
 * @returns 返回是否执行成功；
 *          - success: true → 执行成功，false → 执行失败，按环境问题中断
 *          - errors: 执行失败的原因列表,执行成功时可能有一些不阻塞的异常信息，返回给调用者参考
 *          - uncommitted_files: 执行切换分支（不论是否成功）时原分支中未提交的文件
 *          - changed_contents: 切换分支后有变化或新增的实现内容文件路径；没有时不返回
 *          - changed_rules: 切换分支后有变化或新增的要求文件路径；没有时不返回
 */
async function checkAndSwitchBranch(
  type: EImplementScene,
  work_branch: string,
  content: string | string[],
  rules: string | string[] | undefined,
  rule_list: IRuleItem[],
): Promise<{ success: boolean; errors?: string[]; uncommitted_files?: string[]; changed_contents?: string[]; changed_rules?: string[] }> {
  // 不是git仓库就跳过
  if (!isGitRepo()) return { success: true }
  // 获取当前分支
  const current_branch = getCurrentBranch()
  if (current_branch === work_branch) return { success: true }
  // 当前分支不是工作分支
  if (type !== EImplementScene.REQ) {
    // 非需求实现类型：不在工作分支上并且有未提交改动不自己切回去，中断返回，原因写清当前分支和工作区里没提交的文件，返回给调用者
    const uncommitted_files = [...new Set([...listChanged(), ...listUntracked()])]
    if (uncommitted_files.length) {
      return {
        success: false,
        errors: [
          '工作区里存在尚未提交的文件',
          `当前分支${current_branch || '（detached HEAD）'}不是工作分支${work_branch}，没有自动切回，请确认后切到工作分支再继续`,
        ],
        uncommitted_files,
      }
    }
    // 查找本地和远端分支状态：都没有（包括远端连不上）→ 执行失败，返回异常写清是分支不存在还是远端连不上
    const { local, remote, unreachable } = getBranchState(work_branch)
    if (!local && !remote) {
      return {
        success: false,
        errors: [unreachable ? `远端连不上，无法确认工作分支${work_branch}是否存在` : `无法切换到工作分支：本地和远端都没有工作分支${work_branch}`],
      }
    }
  }
  // 需求实现，或者本地或远端有工作分支 → 调 flow-switch-branch 切过去：传入分支操作相关的规则，并要求返回内容文件和要求文件里有变化或新增的
  const content_paths = pickFilePaths(content)
  const rule_paths = pickFilePaths(rules)
  const switch_rules = [...pickBranchRules(rule_list)]
  if (content_paths.length || rule_paths.length) {
    switch_rules.push(
      `切换成功后，把这些文件里和切换之前比有变化的、以及切换之前没有切换之后有的，以列表形式放进补充里返回：实现内容文件 ${content_paths.join('、')} 对应字段 changed_contents，要求文件 ${rule_paths.join('、')} 对应字段 changed_rules`,
    )
  }
  const { success, data, reason, extra } = await flowSwitchBranch(work_branch, undefined, switch_rules)
  const errors: string[] = []
  if (reason) errors.push(reason)
  if (!success && !reason) errors.push('切到工作分支失败，按环境问题中断')
  // 有变化的文件从补充里取；切换失败时没有
  const changed = (success ? (extra as { changed_contents?: string[]; changed_rules?: string[] } | undefined) : undefined) || {}
  return {
    success,
    errors: errors.length ? errors : undefined,
    uncommitted_files: data?.uncommitted_files,
    changed_contents: changed.changed_contents?.length ? changed.changed_contents : undefined,
    changed_rules: changed.changed_rules?.length ? changed.changed_rules : undefined,
  }
}

/**
 * 模型处理：切换分支后，按有变化的实现内容文件和要求文件重新编排实现内容和规则列表
 *  - 实现内容有变化：重新读 changed_contents 里的文件，去掉这些文件原来的读取异常，替换或补充原内容里对应的部分；读取时新的异常存入 new_content_errors
 *    - 新内容里带的要求按「规则约定」的优先级并入：和原规则冲突的替换，不冲突的追加，原来来自这些文件、新内容里已经没有的去掉；规则异常存入 new_rule_errors
 *  - 要求有变化：重新读 changed_rules 里的文件，去掉这些文件原来的读取异常，替换原规则里对应的条目；读取时新的异常存入 new_rule_errors
 *  - 某一项没有变化时，直接沿用原来的内容、规则和异常，不重构
 * @param content 原实现内容（切换分支前读到的）；切换前没读到时不传
 * @param rule_list 原规则列表（切换分支前的）
 * @param changed_contents 切换分支后有变化或新增的实现内容文件路径；没有变化时不传
 * @param changed_rules 切换分支后有变化或新增的要求文件路径；没有变化时不传
 * @param content_errors 重构前已有的实现内容读取异常
 * @param rule_errors 重构前已有的要求读取异常
 * @returns - new_content: 重构后的实现内容；还是读不到时为 undefined
 *          - new_rule_list: 重构后的规则列表
 *          - new_content_errors: 重构后还在的实现内容读取异常；没有时为空数组
 *          - new_rule_errors: 重构后还在的要求读取异常；没有时为空数组
 */
declare function rebuildImplementContentAndRuleList(
  content: string | undefined,
  rule_list: IRuleItem[],
  changed_contents: string[] | undefined,
  changed_rules: string[] | undefined,
  content_errors: string[],
  rule_errors: string[],
): { new_content?: string; new_rule_list: IRuleItem[]; new_content_errors: string[]; new_rule_errors: string[] }

/**
 * 模型执行：从实现内容里提取任务，非自测的进任务列表，自测点进自测任务列表；类型分别为改动、联调、BUG修复、CR项处理、自测、其他验证，定义见 EImplementTaskType，不同类型的处理在处理任务函数里写明
 *  - 每条任务带编号、类型、内容、可跳过标记和匹配规则（对这条任务生效、和默认做法不一致的规则，没有时为空数组）
 *  - 内容或者要求里明确不做的，进对应的列表，处置或结果记不做，原因是依据的那句，供调用者确认
 *  - 不归本项目、超出项目边界的，进对应的列表，处置或结果记非本项目，供调用者确认；一条只记一种，先看明确不做，再看归不归本项目、最后看是否可跳过
 *  - 自测这一步只取内容里写明的自测点，改动后的影响点在执行时作为自测任务加入；只做提取和记录，不执行自测
 *  - 可跳过标记：可以跳过或者本次可以不执行的标记为可跳过，其余标记为必须做
 * @param implement_content 要实现的内容
 * @param rule_list 规则列表，已经包含实现内容里带的要求和技能默认规则
 * @returns - task_items: 按内容里的先后顺序提取出的非自测任务，没有时为空数组；此时每一项的 depend_ids 和 test_ids 为空数组，等执行时再处理
 *          - self_test_items: 内容里写明的自测任务，没有时为空数组
 */
declare function parseTaskList(implement_content: string, rule_list: IRuleItem[]): { task_items: IImplementTaskItem[]; self_test_items: IImplementTaskItem[] }

/**
 * 模型根据任务列表提取项目信息，调整任务列表并排出初始顺序；这些信息在上下文记忆中有则提取，没有则在项目中提取：
 * - 基本信息：技术栈、环境依赖、目录结构、框架、架构、工程化、检查测试验证工具等；
 * - 并根据任务列表的定位在项目中的相关模块分布；
 * - 根据获取到的信息和任务列表数据，判断是否需要做调整；
 *   - 内容里没提到、不做就无法执行的配套改动，作为改动任务加进列表，
 *     - 可跳过标记跟着依赖它的原任务（原任务必须做则必须做，原任务可跳过则可跳过）；
 *     - 多个任务依赖它时，有一个必须做就它必须做，只有全部原任务都可跳过时才标记为可跳过；
 *     - 补充任务只做保证原任务能执行的最小配套改动，不顺带扩大改动范围；
 *   - 根据信息识别是否存在需要拆分或合并的任务（如一个任务横跨多个模块、或多个任务落在同一处），按项目的模块分布拆分或合并任务，并写明调整原因：
 *     - 拆分出来的任务继承原任务的类型和可跳过标记；
 *     - 只合并类型相同的任务，避免验证、自测和改动的处理方式混淆；合并后的任务只要其中任一原任务是必须做的，就标记为必须做，并记录提升原因；
 * - 排出任务列表的初始顺序：
 *   - 先按内容里的先后和只看模块分布就能确定的先后调整（比如加字段的改动排在用到这个字段的任务之前）；
 *   - 补充的任务排在依赖它的原任务之前，拆分出来的放原任务的位置，合并的放第一个被合并的任务位置，同一模块的任务尽量相邻；
 * - 这一步不构建依赖列表、测试列表，也不做可跳过标记的提升，这些在每条任务动手前读完代码后再做；
 * - 过程产生的异常不阻塞执行，存入异常列表最后返回；
 * - 这一步不执行任务命令和改任何文件
 * @param task_items 第6步提取得到的非自测任务
 * @returns project_info 项目信息，包含技术栈、环境依赖、目录结构、框架、架构、工程化、检查测试验证工具和命令、任务对应的模块分布；
 *          task_list 按项目实际情况调整、排好初始顺序的任务列表，补充、拆分、合并的任务写明调整原因，没有调整时与传入的任务列表一致；依赖列表和测试列表为空数组
 *          errors 过程中产生的不阻塞执行的异常信息，没有时不返回
 */
declare function parseProjectDataByTasks(task_items: IImplementTaskItem[]): { project_info?: IProjectInfo; task_list: IImplementTaskItem[]; errors?: string[] }

/**
 * 模型执行：处理一条处置为空的非自测任务，改动后的自测不在这里做，所有任务处理完后统一做，见 runSelfTests：
 * 1、读代码：读这条任务涉及的模块和代码，任务列表里同一模块还没做的任务一起看，读到的结果记在对应任务的 read_notes 上。读完发现这条任务不归本项目 → 处置记非本项目，不再处理；只有一部分不归本项目 → 那部分另记一条处置为非本项目的任务，本任务只留本项目的部分接着处理，调整原因写明去掉了哪部分
 * 2、可跳过评估：标了可跳过的，按项目信息、读到的代码和要先做的前置评估执行成本，评估下来不做 → 处置记跳过，不再处理
 * 3、前置依赖：看这条任务要先做完哪些改动才能做，只算改动性的，环境、本地服务、依赖安装、验证脚本这类看第4步。有前置时先不做当前任务：
 *    - 前置在任务列表里 → 先做它；不在 → 在当前任务之前补一条前置任务并先做，可跳过标记和当前任务一致，调整原因写明是执行时补充的
 *    - 依赖的是处置为不做的 → 不补任务，当前任务处置记没做，原因写清依赖的是哪一项
 *    - 依赖的是处置为非本项目的 → 不补任务，本项目这一侧能按内容里的约定写的照常做，写不下去的处置记没做
 *    - 依赖的任务编号记进当前任务的 depend_ids
 *    - 依赖链上最后一个必须做的任务，它前面的任务都保持必须做：有可跳过的去掉可跳过标记、记下提升原因，已跳过的清掉处置，放到当前任务之前重做
 *    - 先做的前置最后记了没做 → 当前任务处置记没做，原因写清依赖的是哪一项；前置记了跳过 → 当前任务也可跳过时处置记跳过，必须做时记没做，均写清依赖的是哪一项
 * 4、卡点（挡住任务执行的环境问题；要先做的改动按第3步，对接问题不算卡点）：动手前看有没有挡住这条任务的，从项目信息和读到的代码里找处理办法（起本地服务、跑前置脚本、装依赖、开 debug 等）。找不到办法 → 处置记没做，不再处理；有办法的处理，处理失败 → 没做。要用哪些工具按这条任务的类型看
 * 5、按任务类型处理：
 *    - 改动任务：读到的代码已经实现了这条任务的 → 不改，记下依据，处置按处置规则定；否则改动前根据第1步读到的结果，对要改的文件做基线检查和验证，原本就存在的问题记进原有问题，不修，后续验证自测时留作参考
 *    - 联调任务：核对任务内容和相关模块、代码的状态，已经被其他任务实现或者无需改动的，按处置规则记处置，否则按改动任务处理；不通过的先判断是不是对接问题
 *    - BUG修复任务：根据第1步读到的信息，尝试按照提供的工具复现问题，要用的工具按第4步处理
 *      - 复现出来了，复现过程没问题、问题确实在 → 按改动任务处理
 *      - 无法复现（有工具，工具执行没问题）：先看记录里的问题是不是已经解决了。已经解决的，看是不是被某次任务处理了，是就记下依据，不是就记：已解决，依据未知；处置按处置规则定。没解决、但对照记录（报错信息、复现步骤、表现描述）读代码，能直接确定记录里的问题出在本项目代码的哪里的 → 按改动任务处理，只改记录里的问题。都不是的处置记没做
 *    - CR项处理任务：根据任务信息，找到意见对应位置的代码，核查意见指出的问题本身是否属实
 *      - 意见指的问题被这次执行里的其他任务改好了 → 不改，处置记已完成，原因写清依据
 *      - 问题在【执行任务】之前就不存在（CR 误判：例如代码实际已按安全或规范方式实现，与意见指控的前提不符）→ 整条意见作废、判为误判并拒绝执行；不得改动已有正常代码，也不得为迎合误判意见去修改任何文件，处置记没做，原因写清依据
 *      - 问题属实且尚未解决 → 判为成立，按改动任务处理
 *      - 要用的工具按第4步处理；工具跑了但验证不出意见指的问题的，参考 BUG修复任务的无法复现
 *    - 其他验证任务：按内容验证，通过的按处置规则记处置，不通过的按改动任务处理
 * 6、按任务内容执行（仅第5步判定需要改的才执行代码改动；已判定不改、已完成或 CR 误判记没做的，跳过第6、7步）；改过的文件记进 changed_files
 * 7、改了文件之后：和改动前的基线比。到自测任务列表里找和这次改动相关的，编号记进这条任务的 test_ids；没覆盖完这次改动的影响范围 → 新建自测任务进自测任务列表，编号记进 test_ids
 * 处置的取值见 EImplementTaskDisposition
 * @mark 这里说明一下，代码逻辑是体现一个事件的执行逻辑，真实的agent模型的思考、调用和执行的方式会有所不同，正文中应该是从代码的逻辑中总结出的符合模型执行逻辑的内容，而不是照搬逻辑
 * @param task 当前任务
 * @param project_info 项目信息
 * @param records 执行中维护的记录，原地改
 * @returns 这次处理过的任务编号：当前任务，以及第3步里先做掉的前置任务
 */
declare function processTask(task: IImplementTaskItem, project_info: IProjectInfo | undefined, records: IImplementRecords): string[]

/**
 * 模型执行：所有非自测任务处理完后统一自测，再按轮次修复，返回执行到第几轮
 * 8、执行自测任务：自测任务列表里结果为空的逐条执行
 *    - 要测的内容不归本项目的，结果记非本项目，只有一部分是本项目的同 processTask 第1步
 *    - 要测的改动全都没做或被跳过的，不执行，结果记没做
 *    - 标了可跳过的按 processTask 第2步评估，评估下来不做的结果记跳过
 *    - 有没做或被跳过的，只测和已做改动有关的部分，其余部分不测并在原因里写明
 *    - 要用的工具和环境按 processTask 第4步处理，处理不了的结果记没做
 *    - 按任务内容和读到的信息做，做法见下面的自测定义；结果记通过或不通过，不通过的带上 failed_points；不通过的先判断是不是对接问题，是对接问题的结果记没做
 * 9、自测轮次：第8步算第一轮，从第二轮起处理自测任务列表里结果为不通过的，最多到 max_self_test_rounds。每轮：把要处理的自测任务的结果清掉 → 修改 → 定影响范围、补自测任务、更新 test_ids 的引用 → 重测这些自测任务和影响范围里的 → 记结果。没有不通过的就提前结束
 * 自测定义：开发对这次改动做的自我验证，目的是确认改动按预期跑通、没弄坏改动碰到的地方，达到能交给测试的质量；不按需求和验收标准设计和执行用例，不给是否通过的结论
 *  - 测什么：内容里写明的自测点（比如方案里的自测项、缺陷记录的复现步骤），以及改动本身的逻辑验证和改动对应的调用方验证
 *  - 怎么测：给改动写或补单测并跑到通过；把改动跑起来验证（调接口、跑脚本、建MOCK数据、写SQL查结果、模拟请求、打开浏览器操作等）；联调按约定和对方接口跑通；BUG修复按缺陷记录的复现步骤确认问题不再出现
 *  - 环境：能拿到的就用（本地、开发环境、沙箱等），拿不到的结果记没做并写清原因；测的范围不因为环境能用就扩大
 *  - 不测什么：系统的边界、异常、兼容、性能测试，跨模块的端到端场景，这些写了没测到的，交给测试
 *  - 结果：自测任务记通过或不通过，不通过的带上不通过的点和原因，没做、跳过、非本项目、不做的见 ESelfTestResult；不通过的按第9步的轮次修完再测；返回按自测总结组装为自测列表（按原编号逐项列出，每条留编号、内容、结果、合并了不通过的点和没测原因的 reason）与自测过程的改动文件（脚本、MOCK数据、SQL文件等）写进 self_test_summary
 * @param project_info 项目信息
 * @param records 执行中维护的记录，原地改
 * @param max_self_test_rounds 最大自测轮次
 * @returns rounds 执行到第几轮；self_test_summary 自测总结
 */
declare function runSelfTests(
  project_info: IProjectInfo | undefined,
  records: IImplementRecords,
  max_self_test_rounds: number,
): { rounds: number; self_test_summary: IImplementResult['self_test_summary'] }

/**
 * 工具执行：按返回表把任务列表精简成返回的任务列表，按原编号逐项列出：每条留编号、内容、处置、原因（合并了原因、不改依据、调整原因和提升原因）；处置不是已完成的，把 test_ids 里影响到的自测任务编号记进 affected_by；类型、可跳过标记、匹配规则、依赖列表、测试列表是执行用的，不返回
 * @param records 执行中维护的记录
 * @returns 返回用的任务列表
 */
declare function toResultTaskList(records: IImplementRecords): IImplementResultTaskItem[]

/**
 * 模型执行：10、对这次改过的全部文件再跑一次基线检查和验证，和改动前的基线比
 * @param project_info 项目信息
 * @param records 执行中维护的记录，原地改
 */
declare function verifyBaselineForChangedFiles(project_info: IProjectInfo | undefined, records: IImplementRecords): void

/**
 * 模型执行：11、按处置规则，根据关联自测的结果记任务列表里每条任务的处置；处置的定义见 EImplementTaskDisposition
 * @param records 执行中维护的记录，原地改
 */
declare function updateTaskDisposition(records: IImplementRecords): void

/** 默认规则 1：从就近上下文和历史对话提取缺省的内容或要求，多轮调整以最新结论为准。 */
declare function resolveDefaultParamsFromContext(
  content?: string | string[],
  rules?: string | string[],
): { content?: string | string[]; rules?: string | string[] }

/**
 * 多场景（需求实现、联调、问题修复、CR 项处理）实现函数：
 * 1、验证参数，不符合则中断返回
 * 2、读取要实现的内容和要求：文件可能要切到工作分支才读得到，读取异常先记下，第5步之后还读不到才中断返回
 * 3、获取规则列表（包含实现内容里带的要求），并入技能默认规则，让它对后面的整个过程持续生效，切分支也在内
 * 4、检测分支信息和切换分支，不成功则中断返回
 * 5、切换分支后实现内容文件或要求文件有变化的，按切换后的内容重新编排实现内容和规则列表并重新生效；内容还有读取异常或者为空则中断返回
 * 6、从实现内容里提取任务，非自测的进任务列表，自测点进自测任务列表，并打上可跳过标记；任务列表和自测任务列表都为空则中断返回
 * 7、获取项目信息和相关命令，必要时调整任务列表并排出初始顺序，这一步不执行任务和命令；依赖和关联在每条任务动手前读完代码再构建
 * 8、按初始顺序逐条处理任务列表里处置为空的任务，见 processTask；处理过程里补进来的前置任务跟着处理
 * 9、所有任务处理完后统一自测，再按轮次修复，见 runSelfTests
 * 10、对改过的全部文件再跑一次基线检查和验证
 * 11、按处置规则记各任务的处置，组装结果：任务列表里必须做的任务都是已完成，并且自测任务列表里必须做的自测都是通过，才为完成，否则部分完成；两份列表分别排除处置或结果为不做、非本项目、跳过的项
 * @mark 这里说明一下，代码逻辑是体现一个事件的执行逻辑，真实的agent模型的思考、调用和执行的方式会有所不同，文档中应该是从代码的逻辑中总结出的符合模型执行逻辑的内容，而不是照搬逻辑
 * @param type 场景类型：需求实现、联调、问题修复、CR 项处理，默认需求实现；只决定分支策略，任务怎么处理跟内容走
 * @param content 场景下需要完成的实现内容：方案、缺陷记录、联调内容或 CR 结果，可以是文件路径或内容本身；未传时按默认规则1从就近上下文和历史对话提取
 * @param work_branch 工作分支：如果当前分支不是工作分支，按场景不同处理；git 仓库里没给默认取当前分支（detached HEAD 时中断），非 git 仓库不处理
 * @param rules 对实现内容的要求；可以是文件路径或者内容列表；未传时按默认规则1从上下文提取。缺省时仍合并默认规则、实现内容里的要求和相关路径、项目、全局规则
 * @param max_self_test_rounds 最大自测轮次：第一轮为首次自测，之后每轮处理结果为不通过的自测任务；不大于 0 或者没传都按 3
 * @returns 返回是否执行成功；状态为完成时成功，部分完成、中断时失败，带原因反馈给调用者
 */
export default async function implement(
  type: EImplementScene | string = EImplementScene.REQ,
  content?: string | string[],
  work_branch?: string,
  rules?: string | string[],
  max_self_test_rounds = 3,
): Promise<ISkillResult<IImplementResult>> {
  const res: IImplementResult = { status: EImplementStatus.INTERRUPTED }
  const is_git_repo = isGitRepo()
  // 1、默认规则1提取缺省参数值，严格验证场景类型、内容和工作分支
  const resolved_scene = (type || EImplementScene.REQ) as EImplementScene
  if (!Object.values(EImplementScene).includes(resolved_scene)) {
    return generateSkillResult(res, false, `不认识的场景类型：${type}`)
  }
  const hasParam = (value?: string | string[]): value is string | string[] =>
    Boolean(value && (Array.isArray(value) ? value.some((item) => item.trim().length > 0) : value.trim().length > 0))
  const defaulted = !hasParam(content) || !hasParam(rules) ? resolveDefaultParamsFromContext(content, rules) : { content, rules }
  const raw_content = hasParam(content) ? content : defaulted.content
  const raw_rules = hasParam(rules) ? rules : defaulted.rules
  if (!hasParam(raw_content)) return generateSkillResult(res, false, '请提供实现内容')
  const current_branch = is_git_repo ? getCurrentBranch() : undefined
  const resolved_work_branch = is_git_repo ? work_branch || current_branch : undefined
  if (is_git_repo && !resolved_work_branch) return generateSkillResult(res, false, '当前处于 detached HEAD，无法取到当前分支，请指定工作分支')
  const rounds_limit = max_self_test_rounds > 0 ? max_self_test_rounds : 3

  // 所有不阻塞的异常信息
  const all_errors: string[] = []

  // 2、读取要实现的内容：文件可能要切到工作分支才读得到，读取异常先记下，不切分支时立即中断
  let { content: implement_content, errors: content_errors } = resolveFileContent(raw_content)
  if ((!is_git_repo || current_branch === resolved_work_branch) && content_errors.length > 0) {
    return generateSkillResult(res, false, ['读取实现内容异常', ...content_errors, ...all_errors].join('\n'))
  }
  // 3、拿到规则列表，实现内容里带的要求一起提取，并入技能默认规则，让它对后面的整个过程持续生效，切分支也在内；要求的读取异常与规则提示暂存，切分支重建后再合入 all_errors
  let { rule_list, errors: rule_errors } = parseRuleList(raw_rules, implement_content)
  let rule_apply_errors: string[] = []
  mergeSkillDefaultRuleList(rule_list, DEFAULT_RULE_LIST)
  applyRuleList(rule_list, rule_apply_errors)

  // 4、检测分支信息和切换分支，不成功则中断返回
  const {
    success: branch_check_success,
    errors: branch_check_errors,
    uncommitted_files,
    changed_contents,
    changed_rules,
  } = await checkAndSwitchBranch(resolved_scene, resolved_work_branch!, raw_content, raw_rules, rule_list)
  if (uncommitted_files?.length) res.uncommitted_files = uncommitted_files
  if (!branch_check_success) return generateSkillResult(res, false, [...(branch_check_errors || []), ...all_errors].join('\n'))
  if (branch_check_errors?.length) all_errors.push(...branch_check_errors)

  // 5、切换后实现内容文件或要求文件有变化的，按切换后的内容重新编排，规则列表重新生效
  if (changed_contents || changed_rules) {
    const rebuilt = rebuildImplementContentAndRuleList(implement_content, rule_list, changed_contents, changed_rules, content_errors, rule_errors)
    implement_content = rebuilt.new_content
    rule_list = rebuilt.new_rule_list.filter((item) => item.source !== ERuleSource.SKILL)
    content_errors = rebuilt.new_content_errors
    rule_errors = rebuilt.new_rule_errors
    rule_apply_errors = []
    mergeSkillDefaultRuleList(rule_list, DEFAULT_RULE_LIST)
    applyRuleList(rule_list, rule_apply_errors)
  }
  all_errors.push(...rule_apply_errors)
  // 内容还有读取异常（没切分支的、切了分支重新读后还在的）→ 中断；一个值都没有 → 中断；要求读不到不阻断
  if (content_errors.length > 0) return generateSkillResult(res, false, ['读取实现内容异常', ...content_errors, ...all_errors].join('\n'))
  if (!implement_content) return generateSkillResult(res, false, ['没有要实现的内容', ...all_errors].join('\n'))
  if (rule_errors.length > 0) all_errors.push(...rule_errors)

  // 6、从实现内容里提取任务，非自测的进任务列表，自测点进自测任务列表，并打上可跳过标记
  const { task_items, self_test_items } = parseTaskList(implement_content, rule_list)
  if (task_items.length === 0 && self_test_items.length === 0) {
    // 没有解析出任何任务项，说明实现内容无法转化为可执行任务，中断返回
    return generateSkillResult(res, false, ['没有解析出可执行的任务项', ...all_errors].join('\n'))
  }

  // 7、根据任务识别项目信息，必要时补充、拆分、合并任务并排出初始顺序
  const { task_list, project_info, errors: project_errors } = parseProjectDataByTasks(task_items)
  if (project_errors?.length) all_errors.push(...project_errors)
  const records: IImplementRecords = { task_list, self_test_list: self_test_items, existing_issues: [], changed_files: [] }

  // 8、按初始顺序逐条处理任务列表里处置为空、还没处理过的任务；前置任务在处理当前任务时先做掉，补进来的排在当前任务之前，所以处理完按当前任务的新位置接着往下
  const handled_ids = new Set<string>()
  for (let index = 0; index < records.task_list.length; index++) {
    const task = records.task_list[index]
    if (task.disposition || handled_ids.has(task.id)) continue
    processTask(task, project_info, records).forEach((id) => handled_ids.add(id))
    index = records.task_list.indexOf(task)
  }

  // 9、所有任务处理完后统一自测，再按轮次修复
  const { rounds, self_test_summary } = runSelfTests(project_info, records, rounds_limit)
  // 10、对改过的全部文件再跑一次基线检查和验证
  verifyBaselineForChangedFiles(project_info, records)
  // 11、按处置规则记各任务的处置，组装结果
  updateTaskDisposition(records)
  const not_required = [EImplementTaskDisposition.NOT_TODO, EImplementTaskDisposition.OUT_OF_PROJECT, EImplementTaskDisposition.SKIPPED]
  const must_do_tasks = records.task_list.filter((task) => !not_required.includes(task.disposition!))
  const self_test_not_required = [ESelfTestResult.NOT_TODO, ESelfTestResult.OUT_OF_PROJECT, ESelfTestResult.SKIPPED]
  const must_do_self_tests = records.self_test_list.filter((task) => !self_test_not_required.includes(task.self_test_result!))
  const all_tasks_done = must_do_tasks.every((task) => task.disposition === EImplementTaskDisposition.DONE)
  const all_self_tests_passed = must_do_self_tests.every((task) => task.self_test_result === ESelfTestResult.PASSED)
  // 返回前对照两张返回表与执行记录补齐字段；任务列表与自测总结均按原编号逐项列出，无内容字段不返回
  res.status = all_tasks_done && all_self_tests_passed ? EImplementStatus.COMPLETED : EImplementStatus.PARTIAL
  res.rounds = rounds
  const result_task_list = toResultTaskList(records)
  if (result_task_list.length > 0) res.task_list = result_task_list
  if (self_test_summary && (self_test_summary.list.length > 0 || self_test_summary.changed)) res.self_test_summary = self_test_summary
  if (records.changed_files.length > 0) res.changed_files = records.changed_files
  if (records.existing_issues.length > 0) res.existing_issues = records.existing_issues
  return generateSkillResult(res, res.status === EImplementStatus.COMPLETED, all_errors.join('\n') || undefined)
}
