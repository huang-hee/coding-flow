/** 测试技能，按验收标准执行测试用例，返回用例结果和缺陷 */

import { ISkillResult } from '../types/skill'
import { ERuleSource, IRuleItem } from '../types/common'
import {
  ERunTestStatus,
  ETestCaseResult,
  IAcceptanceCoverageItem,
  IAcceptanceItem,
  IBlockerItem,
  IRunTestRecords,
  IRunTestResult,
  ITestCaseItem,
  ITestPlan,
} from '../types/run-test'
import { applyRuleList, generateSkillResult, parseRuleList, resolveFileContent } from './common'

/** 技能默认规则：优先级在「要求」和「测试内容」里带的要求之下、路径、项目、全局规则之上，只有「要求」和「测试内容」里带的要求能覆盖它 */
const DEFAULT_RULE_LIST: IRuleItem[] = [
  {
    source: ERuleSource.SKILL,
    content: '只测不修：业务实现、业务配置或架构设计的问题记为缺陷。只允许新增或修改项目内的测试相关文件及仓库外临时文件。保留已有测试的原断言及其约束，项目内新增或修改的测试文件均记入「项目本地测试文件」',
  },
  { source: ERuleSource.SKILL, content: '不处理分支：在当前工作区测，不检查、不切换分支' },
  {
    source: ERuleSource.SKILL,
    content: '没给性能指标的，性能验证用例记无法验证，不自定阈值；没给设计稿或交互方案的，设计还原用例只测交互，视觉部分记无法验证',
  },
  {
    source: ERuleSource.SKILL,
    content: '不是测试内容里给的、自行提取或自行设计的验收标准和测试用例，来源字段分别标自行提取、自行设计，和外部给的分开',
  },
  {
    source: ERuleSource.SKILL,
    content: '建链后，有主流程时对主流程及其必需前置用例执行冒烟；没有主流程时直接逐项测试。除卡点造成的无法验证和阻塞外，其余冒烟部分全部通过才继续执行剩余用例，否则中断并记录「冒烟未通过」',
  },
]

/** 不计入状态和成功判定的结果 */
const NOT_COUNTED_RESULTS = [ETestCaseResult.NOT_TODO, ETestCaseResult.OUT_OF_PROJECT]

/**
 * 模型行为：把技能默认规则并入规则列表
 *  - 优先级链：「要求」参数 > 「测试内容」里带的要求 > 技能默认规则 > 路径规则 > 项目规则 > 全局规则；冲突时取优先级高的，其余不冲突的照常生效
 *  - 只有「要求」参数和「测试内容」里带的要求能覆盖技能默认规则；路径、项目、全局规则和它冲突时按技能默认规则
 *  - 技能默认规则不记进 errors，它是对默认做法的管束
 *  - 原地并入，之后 applyRuleList 让并入后的列表对整个执行过程持续生效
 * @param rule_list 规则列表，parseRuleList 的结果
 * @param default_rule_list 技能默认规则
 */
declare function mergeSkillDefaultRuleList(rule_list: IRuleItem[], default_rule_list: IRuleItem[]): void

/**
 * 模型执行：没给测试内容或者为空时，从就近上下文和历史对话中提取和这次测试相关的内容，比如刚完成的实现结果、贴过的需求或验收条件、测试方案
 * @returns 提取到的测试内容；没有时为 undefined
 */
declare function findTestContentFromContext(): string | undefined

/**
 * 模型执行：从测试内容中提取测试需要的关键信息：验收标准、测试用例和测试方案
 *  - 内容里没有明确的对应信息，则根据项目信息、附近上下文、对话历史和工作区相对 HEAD 的改动尝试自行提取对应内容，来源记自行提取
 *  - 验收标准和测试用例只填编号、内容和来源；类型、预期、手段、覆盖用例交给补全用例
 *  - 测试方案：怎么跑这些用例，包括环境、命令和工具、前置条件（账号、数据、服务）、测试边界（哪些不跑、不验）
 * @param test_content 测试内容
 * @param rule_list 规则列表，已经包含测试内容里带的要求和技能默认规则
 * @returns - acceptance_list: 验收标准清单，没有时为空数组
 *          - case_list: 测试用例清单，没有时为空数组，补全用例时按验收标准补
 *          - test_plan: 测试方案；没有时不返回
 */
declare function extractTestInfo(
  test_content: string,
  rule_list: IRuleItem[],
): { acceptance_list: IAcceptanceItem[]; case_list: ITestCaseItem[]; test_plan?: ITestPlan }

/**
 * 模型执行：测试内容里没给测试方案时，从项目脚本、工程配置、README 里找到运行方式，作为项目默认方案
 * @returns 项目默认方案，is_default 为 true
 */
declare function getDefaultTestPlan(): ITestPlan

/**
 * 模型执行：补全用例，原地改记录里的验收标准清单和测试用例清单
 *  - 建立验收标准和测试用例的关联，把被这条验收标准覆盖到的测试用例编号写进它的 case_ids
 *  - 复用已有用例覆盖不全验收标准的，按没覆盖的部分补充测试用例，来源记自行设计，写进测试用例清单，并把编号写进 case_ids
 *  - 给每条测试用例补全类型、预期和手段，给每条验收标准补全类型；类型的取值和说明见 ETestCaseType、EAcceptanceType；手段没写明的按 ETestMeans 和项目本地文件、临时文件的定义判断
 *  - 测试内容或者要求里明确不测的 → 结果记不测，原因写依据的那句；不归本项目的 → 结果记非本项目
 * @param records 执行中维护的记录，原地改
 * @param test_content 测试内容
 */
declare function completeCases(records: IRunTestRecords, test_content: string): void

/**
 * 模型执行：测试内容里写明是误报并给了原因的问题，对照验收标准和判定依据核对这个原因，原地改测试用例清单
 *  - 成立 → 对应用例里这部分预期按依据改正，用例的 reason 写明按误报处理及依据；改正后的预期照常执行，这部分不再写进缺陷清单
 *  - 不成立 → 预期不变，照常执行，问题还在的照常写进缺陷清单
 * @param records 执行中维护的记录，原地改测试用例的预期和原因
 * @param test_content 测试内容
 */
declare function checkMisreports(records: IRunTestRecords, test_content: string): void

/**
 * 模型判断：建立链路。链路是用户完成一件事的连续操作，比如创建 → 列表里看到 → 编辑 → 删除
 *  - 从验收标准和用例内容里识别用户要完成的一件事，把相关用例按业务先后串成一条链；链上后一条用例以前一条的结果为前置，前一条就是它的前置用例
 *  - 一条用例可以在多条链上；不在任何链上的是独立用例，不进链路
 * @param records 执行中维护的记录
 * @returns 链路列表，每条是按业务先后排好的用例编号；没有时为空数组
 */
declare function buildChains(records: IRunTestRecords): string[][]

/**
 * 模型判断：给测试用例清单排执行顺序，返回排好的清单
 *  - 按照用户操作链路排列；用例类型为业务功能、回归验证和设计还原（非场景边界的）的按照链路顺序排
 *  - 场景边界、设计还原（场景边界的）、安全验证、性能验证和兼容性验证按链路和 ETestCaseType 的优先级排到清单最后
 *  - 测试内容里给了缺陷记录和修复结果时，复测缺陷的用例排在最前
 * @param records 执行中维护的记录
 * @param test_content 测试内容
 * @returns 排好执行顺序的测试用例清单
 */
declare function sortCases(records: IRunTestRecords, test_content: string): ITestCaseItem[]

/**
 * 模型判断：从已排序的用例清单中选出主流程用例及其所需前置，按生效规则调整冒烟范围
 * @param records 执行记录，包含已排序的用例清单和链路
 * @param rule_list 已生效的规则列表
 * @returns - case_ids: 冒烟用例编号，明确跳过冒烟或没有主流程用例时为空集合
 *          - continue_condition: 规则明确改变了冒烟后继续测试的条件时返回该条件，沿用默认规则时不返回
 */
declare function planSmokeTest(records: IRunTestRecords, rule_list: IRuleItem[]): { case_ids: Set<string>; continue_condition?: string }

/**
 * 模型判断：根据用例原因、卡点记录和实际依赖的前置部分，判断无法验证或阻塞的部分是否都由卡点引起
 * @param test_case 当前冒烟用例
 * @param records 执行记录，包含卡点、链路和前置用例结果
 * @returns 这些部分均由卡点引起时返回 true，仅缺少判定依据时返回 false
 */
declare function isUnverifiedDueToBlocker(test_case: ITestCaseItem, records: IRunTestRecords): boolean

/**
 * 按默认冒烟规则判断当前用例是否允许继续测试
 * @param test_case 当前冒烟用例
 * @param records 执行中维护的记录
 * @returns 排除卡点造成的无法验证和阻塞后，其余部分全部通过时返回 true
 */
function isSmokeCaseAccepted(test_case: ITestCaseItem, records: IRunTestRecords): boolean {
  // 已测部分全部通过时，还要核对同一用例中无法验证的部分
  if (test_case.result === ETestCaseResult.PASSED) return !test_case.unverifiable_part || isUnverifiedDueToBlocker(test_case, records)
  // 整条无法验证或被前置阻塞时，按原因判断能否排除
  if (test_case.result === ETestCaseResult.UNVERIFIABLE || test_case.result === ETestCaseResult.BLOCKED) return isUnverifiedDueToBlocker(test_case, records)
  // 部分通过、不通过或尚无结果都不能放行
  return false
}

/**
 * 模型判断：按生效规则给出的继续条件核对本次冒烟结果
 * @param continue_condition 规则明确指定的继续条件
 * @param smoke_cases 已执行或已判定结果的冒烟用例
 * @param records 执行记录，包含用例所依赖的前置结果和卡点原因
 * @returns 满足指定条件时返回 true
 */
declare function isSmokeConditionMet(continue_condition: string, smoke_cases: ITestCaseItem[], records: IRunTestRecords): boolean

/**
 * 模型判断：找出挡住这条用例执行的卡点，执行前和执行中碰到的都算
 *  - 卡点是环境问题：服务没起、依赖没装、工具拿不到、数据缺失或造不出来、缺少测试账号、场景无法复现或缺少前置数据等
 *  - 前置用例的结果是不测或非本项目时，这条用例缺少的前置条件也算卡点
 *  - 记录里已有的卡点用同一条内容，后面复用它的处理办法
 * @param test_case 当前用例
 * @param test_plan 测试方案
 * @param records 执行中维护的记录
 * @returns 卡点内容列表；没有时为空数组
 */
declare function findBlockers(test_case: ITestCaseItem, test_plan: ITestPlan, records: IRunTestRecords): string[]

/**
 * 模型判断：之前处理成功过的卡点，确认它的处理办法现在还有没有效，比如起过的本地服务还在不在
 * @param blocker 卡点
 * @returns 还有效返回 true
 */
declare function isSolutionValid(blocker: IBlockerItem): boolean

/**
 * 模型执行：从测试方案、项目信息和读到的代码里找卡点的处理办法，比如起本地服务、跑前置脚本、装依赖、模拟数据、造数据、MOCK
 * @param blocker 卡点
 * @returns 处理办法；找不到时为 undefined
 */
declare function findSolution(blocker: IBlockerItem): string | undefined

/**
 * 工具执行：按处理办法处理卡点，比如执行启动服务、安装依赖、造数据的命令；造出来的文件按临时文件处理
 * @param blocker 卡点，solution 已经有值
 * @returns 处理成功返回 true
 */
declare function applySolution(blocker: IBlockerItem): boolean

/**
 * 处理一个卡点：之前的用例里处理成功了的先确认是否还有效，失效的按原办法再处理一次；否则找办法处理，同一个卡点最多尝试 2 次
 * @param content 卡点内容
 * @param records 执行中维护的记录，原地改
 * @returns 处理成功返回 true
 */
function resolveBlocker(content: string, records: IRunTestRecords): boolean {
  // 记录里有就复用，没有就新建一条
  let blocker = records.blockers.find((item) => item.content === content)
  if (!blocker) {
    blocker = { content, solved: false, tries: 0 }
    records.blockers.push(blocker)
  }
  // 之前处理成功过的先确认还有没有效，有效直接用；失效的按原办法再处理一次
  if (blocker.solved) {
    if (isSolutionValid(blocker)) return true
    blocker.solved = applySolution(blocker)
    return blocker.solved
  }
  // 没处理成功过的，找办法处理，同一个卡点最多尝试 2 次
  while (!blocker.solved && blocker.tries < 2) {
    blocker.tries++
    blocker.solution = findSolution(blocker) || blocker.solution
    if (!blocker.solution) break
    blocker.solved = applySolution(blocker)
  }
  return blocker.solved
}

/**
 * 模型判断：卡点处理不了时，判断卡点是不是影响整个用例
 * @param test_case 当前用例
 * @param blockers 处理不了的卡点
 * @returns 只挡住一部分时返回被挡住的那部分的说明；影响整个用例时返回 undefined
 */
declare function pickBlockedPart(test_case: ITestCaseItem, blockers: string[]): string | undefined

/**
 * 模型执行：按测试方案和用例的手段执行用例，只执行没被卡点挡住的部分，对比执行结果和预期
 *  - 既有命令：项目里已有的检查、测试命令照跑；测试内容里带的自测留在项目里的测试文件、单测也按既有命令重跑，自测结论只作参考，不当作用例结果
 *  - 新增测试：按项目已有的测试目录和规范新增用例或扩充现有测试，再运行。将本次新增或修改的项目内测试文件以相对路径记进 records.local_test_files
 *  - tmp 脚本：写到仓库外的临时目录再跑，记进 records.tmp_files；仅用于某个部分的文件注明该部分结果，共用文件保留各处用途
 *  - 手动实跑：实际操作，记下用了什么工具、做了什么、得到什么结果
 *  - 对比结果：一致 → 通过；部分一致 → 部分通过；不一致 → 不通过；不符合预期的部分写成缺陷记进 records.defect_list，带用例编号、复现步骤、期望表现、实际表现和异常信息
 *  - 缺少性能指标时记无法验证并说明原因；缺设计稿时标明无法验证的视觉部分，交互仍按实际结果判定
 * @param test_case 当前用例
 * @param test_plan 测试方案
 * @param records 执行中维护的记录，原地改
 * @param blocked_part 被卡点挡住的那部分，不执行；整条都能执行时不传
 * @returns 执行部分的结果；整条缺少判定依据时返回无法验证
 */
declare function runCase(
  test_case: ITestCaseItem,
  test_plan: ITestPlan,
  records: IRunTestRecords,
  blocked_part?: string,
): ETestCaseResult.PASSED | ETestCaseResult.PARTIAL | ETestCaseResult.FAILED | ETestCaseResult.UNVERIFIABLE

/**
 * 模型判断：后续用例依赖的是前置用例的哪部分，那部分成不成立
 *  - 依赖的那部分通过了 → 成立
 *  - 依赖的那部分不通过、部分通过、无法验证或阻塞 → 不成立；组合结果按后续用例依赖的是被挡住的部分还是执行了的部分来看
 * @param next_case 后续用例
 * @param pre_case 前置用例，已经有结果
 * @returns 依赖的那部分成立返回 true
 */
declare function isDependencyMet(next_case: ITestCaseItem, pre_case: ITestCaseItem): boolean

/**
 * 看以当前用例为前置用例的后续用例：后续用例依赖的那部分不成立 → 后续用例结果记阻塞，不再执行，原因写挡住它的前置用例编号和那条用例的结果；依赖的那部分成立 → 照常执行
 *  - 被记成阻塞的后续用例，它的后续用例接着按同样的方式看
 *  - 前置用例是不测或非本项目的，不在这里处理，执行后续用例时按卡点处理
 * @param test_case 已经有结果的当前用例
 * @param records 执行中维护的记录，原地改
 */
function blockNextCases(test_case: ITestCaseItem, records: IRunTestRecords): void {
  // 前置用例尚无结果、明确不测或不归本项目时，留到后续用例执行时检查前置条件
  if (!test_case.result || NOT_COUNTED_RESULTS.includes(test_case.result)) return
  // 同一用例可能在多条链上，逐链检查紧接它的后续用例
  for (const chain of records.chains) {
    const index = chain.indexOf(test_case.id)
    if (index < 0 || index === chain.length - 1) continue
    const next_case = records.case_list.find((item) => item.id === chain[index + 1])
    // 后续用例已有结果，或依赖的部分已经通过，沿用当前记录
    if (!next_case || next_case.result) continue
    if (isDependencyMet(next_case, test_case)) continue
    // 写明阻塞来自哪条前置用例，再沿链检查下一条
    const pre_result = test_case.unverifiable_part ? `${ETestCaseResult.UNVERIFIABLE} + ${test_case.result}` : test_case.result
    next_case.result = ETestCaseResult.BLOCKED
    next_case.reason = `前置用例 ${test_case.id} 的结果为 ${pre_result}，依赖的那部分不成立`
    blockNextCases(next_case, records)
  }
}

/**
 * 工具执行：删除文件，删不掉的记进 errors
 * @param paths 文件路径
 * @param errors 异常列表
 */
declare function removeFiles(paths: string[], errors: string[]): void

/**
 * 按排好的顺序执行测试用例清单中尚无结果的用例：
 * 1、按 resolveBlocker 处理卡点，记录仍无法验证的部分和原因。整个用例被卡住时直接处理后续用例
 * 2、用 runCase 判定可执行部分的结果，与无法验证的部分组合，将不符合预期的部分写进缺陷清单
 * 3、看以当前用例为前置用例的后续用例，见 blockNextCases
 * @mark 这里说明一下，代码逻辑是体现一个事件的执行逻辑，真实的agent模型的思考、调用和执行的方式会有所不同，正文中应该是从代码的逻辑中总结出的符合模型执行逻辑的内容，而不是照搬逻辑
 * @param cases 本阶段的用例，引用同一测试用例清单中的记录
 * @param test_plan 测试方案
 * @param records 执行中维护的记录，原地改
 */
function executeCases(cases: ITestCaseItem[], test_plan: ITestPlan, records: IRunTestRecords): void {
  for (const test_case of cases) {
    // 包括已执行的冒烟用例和已由前置判定阻塞的用例
    if (test_case.result) continue
    // 1、卡点：处理不了的判断是不是影响整个用例
    const unsolved = findBlockers(test_case, test_plan, records).filter((content) => !resolveBlocker(content, records))
    let blocked_part: string | undefined
    if (unsolved.length) {
      test_case.reason = `无法验证：${unsolved.join('；')}`
      blocked_part = pickBlockedPart(test_case, unsolved)
      // 影响整个用例：结果记无法验证，直接看后续用例
      if (!blocked_part) {
        test_case.result = ETestCaseResult.UNVERIFIABLE
        blockNextCases(test_case, records)
        continue
      }
      test_case.unverifiable_part = blocked_part
    }
    // 2、执行没被挡住的部分，对比预期标记结果；有被挡住的部分时和无法验证组合
    test_case.result = runCase(test_case, test_plan, records, blocked_part)
    // 3、看以当前用例为前置用例的后续用例
    blockNextCases(test_case, records)
  }
}

/**
 * 全部用例都有结果后，清理仅用于已通过部分的临时文件
 * @param records 执行记录，包含用例的实际结果和每个临时文件的用途
 * @param errors 异常列表，文件删除失败时追加原因
 */
function cleanPassedTempFiles(records: IRunTestRecords, errors: string[]): void {
  // 找出整条通过的用例，供没有单独标注部分结果的脚本判断
  const passed_case_ids = new Set<string>()
  for (const test_case of records.case_list) {
    if (test_case.result === ETestCaseResult.PASSED && !test_case.unverifiable_part) passed_case_ids.add(test_case.id)
  }
  // 逐项核对用途，同一路径只要有一处未通过就保留
  const tmp_paths = new Set<string>()
  const retained_paths = new Set<string>()
  for (const { path, case_id, part_result } of records.tmp_files) {
    tmp_paths.add(path)
    const is_passed = part_result === undefined ? passed_case_ids.has(case_id) : part_result === ETestCaseResult.PASSED
    if (!is_passed) retained_paths.add(path)
  }
  // 每个只用于通过部分的路径删除一次
  const paths_to_remove = [...tmp_paths].filter((path) => !retained_paths.has(path))
  removeFiles(paths_to_remove, errors)
}

/**
 * 执行结果判定：一次遍历算出状态和成功
 *  - 状态：不计结果为不测、非本项目的用例
 *    - 通过：计入的用例全部通过，带无法验证的组合结果不算通过
 *    - 部分通过：有通过或部分通过的，但没有全部通过；组合结果里执行的部分是通过或部分通过的也算
 *    - 不通过：一条都没有通过
 *  - 成功：除了结果为不测、非本项目的，所有用例都有结果并且没有阻塞；无法验证算执行过
 * @param case_list 测试用例清单
 * @returns - status: 计入的用例全部通过、部分通过或不通过
 *          - success: 计入的用例均有结果且没有阻塞时为 true
 */
function judgeResult(case_list: ITestCaseItem[]): { status: ERunTestStatus; success: boolean } {
  // 分别累计用例是否通过，以及任务是否执行完毕
  let all_passed = true
  let any_passed = false
  let success = true
  for (const test_case of case_list) {
    const result = test_case.result
    // 明确不测或非本项目的用例跳过，未出结果或被阻塞的用例影响执行成功
    if (result && NOT_COUNTED_RESULTS.includes(result)) continue
    if (!result || result === ETestCaseResult.BLOCKED) success = false
    // 带无法验证的组合结果不能算整条通过，已测部分仍参与汇总
    if (result !== ETestCaseResult.PASSED || test_case.unverifiable_part) all_passed = false
    if (result === ETestCaseResult.PASSED || result === ETestCaseResult.PARTIAL) any_passed = true
  }
  // 先判全部通过，再看是否至少有一部分通过
  if (all_passed) return { status: ERunTestStatus.PASSED, success }
  return { status: any_passed ? ERunTestStatus.PARTIAL : ERunTestStatus.FAILED, success }
}

/**
 * 按验收标准组装验收覆盖：每条验收标准的编号、内容、类型、来源、覆盖它的用例编号和这些用例的结果，不单独判状态
 * @param records 执行中维护的记录
 * @returns 验收覆盖列表
 */
function buildAcceptanceCoverage(records: IRunTestRecords): IAcceptanceCoverageItem[] {
  // 每条验收标准保留原有的用例关联，已判定结果的用例带上实际结果
  return records.acceptance_list.map(({ id, content, type, source, case_ids }) => ({
    id,
    content,
    type,
    source,
    cases: case_ids.map((case_id) => {
      const test_case = records.case_list.find((item) => item.id === case_id)
      // 找不到用例或仍无结果时只返回关联编号，冒烟中断没执行到的用例此前已记未执行
      if (!test_case?.result) return { id: case_id }
      // 只有组合结果才带无法验证的部分
      const { result, unverifiable_part } = test_case
      if (unverifiable_part) return { id: case_id, result, unverifiable_part }
      return { id: case_id, result }
    }),
  }))
}

/**
 * 测试函数：按验收标准执行测试用例，返回用例结果和缺陷：
 * 1、读取测试内容和要求；测试内容有文件路径读取异常则中断；没给或为空时从就近上下文和历史对话中提取，还没有则中断
 * 2、获取规则列表（包含测试内容里带的要求），并入技能默认规则，让它对后面的整个过程持续生效
 * 3、提取验收标准、测试用例和测试方案；验收标准为空则中断，测试方案为空用项目默认方案
 * 4、补全用例并核对测试内容里写明的误报，再建立链路并排序；除了不测、非本项目的没有能执行的用例则中断
 * 5、在同一份清单上先执行主流程冒烟，按生效的放行条件决定是否执行剩余用例
 * 6、冒烟中断保留已得结果，没执行到的用例记未执行，其余情况汇总全部用例
 * @mark 这里说明一下，代码逻辑是体现一个事件的执行逻辑，真实的agent模型的思考、调用和执行的方式会有所不同，文档中应该是从代码的逻辑中总结出的符合模型执行逻辑的内容，而不是照搬逻辑
 * @param content 测试内容：测试方案或用例、需求或验收条件、回归测试内容、实现结果、自测内容等，可以是文件路径或内容本身，可以给多个；没给时从上下文提取
 * @param rules 对测试的要求；可以是文件路径或者内容列表；没有传入则只有技能默认规则、上下文里已加载的规则和测试内容里带的要求参与
 * @returns 返回是否执行成功；除了不测、非本项目的用例都有结果并且没有阻塞时成功，有阻塞或者中断时失败
 */
export default async function runTest(content?: string | string[], rules?: string | string[]): Promise<ISkillResult<IRunTestResult>> {
  // 准备阶段中断时，结果数据只有状态
  const res: IRunTestResult = { status: ERunTestStatus.INTERRUPTED }
  // 所有不阻塞的异常信息
  const all_errors: string[] = []

  // 1、读取测试内容：有文件路径读取异常则中断；没给或为空时从上下文提取，还没有则中断
  const { content: read_content, errors: content_errors } = resolveFileContent(content)
  if (content_errors.length > 0) return generateSkillResult(res, false, ['参数验证：读取测试内容异常', ...content_errors].join('\n'))
  const test_content = read_content || findTestContentFromContext()
  if (!test_content) return generateSkillResult(res, false, '参数验证：请提供测试内容')

  // 2、拿到规则列表，测试内容里带的要求一起提取，并入技能默认规则，让它对后面的整个过程持续生效；要求读不到不阻断
  const { rule_list, errors: rule_errors } = parseRuleList(rules, test_content)
  if (rule_errors.length > 0) all_errors.push(...rule_errors)
  mergeSkillDefaultRuleList(rule_list, DEFAULT_RULE_LIST)
  applyRuleList(rule_list, all_errors)

  // 3、提取验收标准、测试用例和测试方案
  const { acceptance_list, case_list, test_plan: given_plan } = extractTestInfo(test_content, rule_list)
  if (acceptance_list.length === 0) return generateSkillResult(res, false, ['提取信息：没有验收标准，无法测试', ...all_errors].join('\n'))
  let test_plan = given_plan
  if (!test_plan) {
    all_errors.push('无测试方案，按照项目默认方案执行')
    test_plan = getDefaultTestPlan()
  }

  // 4、补全用例，核对写明的误报，误报成立的改正预期后再建链和排序
  const records: IRunTestRecords = { acceptance_list, case_list, chains: [], defect_list: [], blockers: [], local_test_files: [], tmp_files: [] }
  completeCases(records, test_content)
  checkMisreports(records, test_content)
  records.chains = buildChains(records)
  records.case_list = sortCases(records, test_content)
  // 明确不测或非本项目的用例只保留在结果清单中
  const executable_cases = records.case_list.filter(({ result }) => !result || !NOT_COUNTED_RESULTS.includes(result))
  if (executable_cases.length === 0) return generateSkillResult(res, false, ['补全用例和建立链路：没有可执行的用例', ...all_errors].join('\n'))

  // 5、按原清单的顺序执行主流程冒烟，和后续用例共用执行记录
  const { case_ids, continue_condition } = planSmokeTest(records, rule_list)
  const smoke_cases = executable_cases.filter((item) => case_ids.has(item.id))
  executeCases(smoke_cases, test_plan, records)
  // 有明确的继续条件时按条件判断，否则逐条核对默认冒烟规则
  const can_continue = continue_condition
    ? isSmokeConditionMet(continue_condition, smoke_cases, records)
    : smoke_cases.every((item) => isSmokeCaseAccepted(item, records))
  if (can_continue) executeCases(executable_cases, test_plan, records)

  // 6、全部用例都有结果后才清理临时文件
  if (records.case_list.every((item) => item.result)) cleanPassedTempFiles(records, all_errors)
  // 冒烟中断时，没执行到的用例照常列出，结果记未执行，原因写冒烟未通过
  if (!can_continue) {
    for (const test_case of records.case_list) {
      if (test_case.result) continue
      test_case.result = ETestCaseResult.NOT_RUN
      test_case.reason = '冒烟未通过'
    }
  }
  // 收集实际取得的结果
  const reported_cases = records.case_list.filter((item) => item.result)
  if (reported_cases.length > 0) res.case_list = reported_cases
  res.acceptance_coverage = buildAcceptanceCoverage(records)
  if (records.defect_list.length > 0) res.defect_list = records.defect_list
  if (records.local_test_files.length > 0) res.local_test_files = records.local_test_files
  // 冒烟中断时带上已测明细，原因首行写明中断原因
  if (!can_continue) {
    all_errors.unshift('冒烟未通过')
    return generateSkillResult(res, false, all_errors.join('\n'))
  }
  // 正常结束时按整份用例清单判定状态和成功
  const { status, success } = judgeResult(records.case_list)
  res.status = status
  return generateSkillResult(res, success, all_errors.join('\n') || undefined)
}
