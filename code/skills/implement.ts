/** 实现技能，按场景编码到自测通过，内部用 while 循环修复自测问题 */

import { rmSync } from 'node:fs'
import { ISkillResult } from '../types/skill'
import {
  EImplementItemType,
  EImplementScene,
  EImplementStatus,
  IDoneItem,
  IImplementResult,
  IResolvableBlockerItem,
  ITaskItem,
  IUndoneItem,
} from '../types/implement'
import { generateSkillResult, getBranchState, getCurrentBranch, listChanged, listUntracked, parseRuleList, resolveFileContent } from './common'
import flowSwitchBranch from './flow-switch-branch'

/**
 * 取流程定的工作分支：上下文里有流程文件 coding-flow/<需求名>/flow.yaml 时取它的 branch
 * @returns 工作分支；单独调用、没有流程时返回 undefined
 */
declare function getWorkBranch(): string | undefined

/**
 * 模型解析：从内容中提取本项目相关的「改动内容条目」和「需求自测点」，再按要求把不做的剔出来；「改动内容条目」按内容里的先后顺序拆，每条能单独完成
 *  - 需求实现：方案里要实现的点
 *  - 联调：要对接的点，带上对方的接口、字段、调用方式
 *  - 测试问题修复：一条条缺陷记录
 *  - CR 项处理：一条条改动项，带改动理由和是不是必改项
 *  - 先只留本项目相关的：不归本项目做的直接丢掉，不记「没做」
 *  - 再在本项目的条目和需求自测点里按要求剔：
 *    - 要求里点名不改的条目：类型是改动类，原因写按要求不改，带上那条要求，标记可接受
 *    - 要求里点名不测的需求自测点：类型是自测类，原因写按要求不测，带上那条要求，标记可接受，标明是自测点
 *    - 和要求冲突的条目：类型是改动类，原因写明和哪条要求冲突，带上那条要求；CR 非必改项标记可接受，CR 必改项和其他场景的冲突不标，由调用者定
 * @param content 要实现的内容
 * @param scene 场景
 * @param rule_list 规则列表
 * @returns - changes: 「改动内容条目」，不含剔出来的；没有时为空数组
 *          - self_test_points: 「需求自测点」，不含剔出来的；没有时为空数组
 *          - excluded_items: 从本项目的条目和需求自测点里按要求剔出来的，记进「没做」；没有时为空数组
 */
declare function parseImplementContent(
  content: string,
  scene: EImplementScene,
  rule_list: string[],
): { changes: string[]; self_test_points: string[]; excluded_items: IUndoneItem[] }

/**
 * 模型解析：从规则列表中提取「实现要求」和「自测要求」
 * @param rule_list 规则列表
 * @returns - implement_rules: 「实现要求」
 *          - self_test_rules: 「自测要求」
 *          - remove_scripts_rule: 「自测要求」里要求测完删掉自测脚本的那条；没要求时不返回
 */
declare function splitImplementRules(rule_list: string[]): { implement_rules: string[]; self_test_rules: string[]; remove_scripts_rule?: string }

/**
 * 模型判断：CR 给出的一条改动项改不改；和要求冲突的在提取时已经剔出去了
 *  - 必改项：没有特殊理由都要改，不改时写清特殊理由
 *  - 非必改项：按改动成本和测试成本判定改不改，不改时给出合理理由
 * @param item 一条改动项，带改动理由和是不是必改项
 * @returns - required: 是不是必改项
 *          - change: 改不改
 *          - reason: 不改的理由；改时不返回
 */
declare function judgeReviewItem(item: string): { required: boolean; change: boolean; reason?: string }

/**
 * 模型判断：一次检测完这次实现、复现和自测要用到的环境：服务、配置、权限、依赖，不等做到哪一步才一个个发现；检测时只记不解决
 *  - 自己能解决的，比如本地服务没起、用项目里的脚本就能启动：带上解决方式记进「可解决卡点」，等第一次用到时再解决
 *  - 自己解决不了的记进「卡点列表」
 * @param scene 场景
 * @param changes 「改动内容条目」
 * @param self_test_points 「需求自测点」
 * @returns - blockers: 「卡点列表」；没有时为空数组
 *          - resolvable_blockers: 「可解决卡点」；没有时为空数组
 */
declare function checkEnvironment(
  scene: EImplementScene,
  changes: string[],
  self_test_points: string[],
): { blockers: string[]; resolvable_blockers: IResolvableBlockerItem[] }

/**
 * 模型判断：两条描述说的是不是同一件事：同一个问题、同一个任务或者同一个自测点；每一轮的修复改法都不同，不算同一件事
 * @param a 一条描述
 * @param b 另一条描述
 * @returns 是同一件事返回 true
 */
declare function isSame(a: string, b: string): boolean

/**
 * 按「可解决卡点」里记的解决方式解决问题，解决后确认问题已经没了才算解决了
 * @param solution 解决方式
 * @returns 解决了返回 true
 */
declare function applySolution(solution: string): boolean

/**
 * 模型判断：问题不在「卡点列表」和「可解决卡点」里时，看项目提供了、能找到的能力能不能自己解决，比如用项目里的脚本起本地服务；能解决就解决，解决后确认问题已经没了才算解决了
 *  - 联调时的对接问题（对方的实际表现和联调内容对不上）不改本项目的代码去迁就对方，算解决不了
 * @param problem 碰到的问题
 * @returns 解决了返回解决方式；解决不了返回 undefined
 */
declare function trySolveProblem(problem: string): string | undefined

/**
 * 处理卡点：复现缺陷和【执行任务】时碰到执行不下去的问题，按卡点处理
 *  - 在「卡点列表」里 → 不再尝试解决
 *  - 同一个任务里解决过、又碰到同一个问题 → 解决了也没用，转进「卡点列表」
 *  - 在「可解决卡点」里 → 按解决方式解决，标记解决过：没解决过的是第一次用到；解决过的是别的任务里解决过、这里又失效了，按没解决过再解决一次；解决不了的转进「卡点列表」
 *  - 都不在 → 自己能解决的，解决后带上解决方式记进「可解决卡点」；解决不了的记进「卡点列表」
 * @param problem 碰到的问题
 * @param blockers 「卡点列表」，转进来的、新记的直接加在里面
 * @param resolvable_blockers 「可解决卡点」，标记解决过的、转走的、新记的直接改在里面
 * @param solved_problems 这个任务里已经解决过的问题，解决了的直接加在里面
 * @returns 解决不了时返回挡住执行的卡点，写进「没做」的原因；解决了返回 undefined，接着执行
 */
function handleProblem(problem: string, blockers: string[], resolvable_blockers: IResolvableBlockerItem[], solved_problems: string[]): string | undefined {
  // 在「卡点列表」里 → 不再尝试解决
  for (const blocker of blockers) if (isSame(problem, blocker)) return blocker
  // 同一个任务里解决过、又碰到 → 解决了也没用，从「可解决卡点」转进「卡点列表」
  for (const solved of solved_problems) {
    if (!isSame(problem, solved)) continue
    for (let i = resolvable_blockers.length - 1; i >= 0; i--) if (isSame(problem, resolvable_blockers[i].blocker)) resolvable_blockers.splice(i, 1)
    blockers.push(problem)
    return problem
  }
  // 在「可解决卡点」里 → 按解决方式解决
  for (let i = 0; i < resolvable_blockers.length; i++) {
    const item = resolvable_blockers[i]
    if (!isSame(problem, item.blocker)) continue
    if (applySolution(item.solution)) {
      item.resolved = true
      solved_problems.push(problem)
      return undefined
    }
    // 解决不了的转进「卡点列表」
    resolvable_blockers.splice(i, 1)
    blockers.push(item.blocker)
    return item.blocker
  }
  // 都不在 → 自己能解决的，解决后带上解决方式记进「可解决卡点」；解决不了的记进「卡点列表」
  const solution = trySolveProblem(problem)
  if (solution) {
    resolvable_blockers.push({ blocker: problem, solution, resolved: true })
    solved_problems.push(problem)
    return undefined
  }
  blockers.push(problem)
  return problem
}

/**
 * 模型判断：根据要验证的内容、项目环境提供的能力（如果有）和「自测要求」选择合适的测试方法，自测和复现缺陷都用它
 *  - 不是所有「自测要求」都生效，和要验证的内容无关的不采用
 * @param target 要验证的内容：自测任务的内容，或者一条缺陷记录
 * @param self_test_rules 「自测要求」
 * @returns - method: 选定的测试方法；找不到合适的方法时不返回
 *          - problem: 找不到合适的方法时写清缺什么；选定了方法时不返回
 *          - adopted_rules: 选方法时采用了的要求；没有时为空数组
 */
declare function chooseTestMethod(target: string, self_test_rules: string[]): { method?: string; problem?: string; adopted_rules: string[] }

/**
 * 确定测试方法：找不到合适的方法时按碰到问题处理，解决了再选一次
 * @param target 要验证的内容：自测任务的内容，或者一条缺陷记录
 * @param self_test_rules 「自测要求」
 * @param blockers 「卡点列表」
 * @param resolvable_blockers 「可解决卡点」
 * @param solved_problems 这个任务里已经解决过的问题
 * @returns - method: 选定的测试方法；找不到又解决不了时不返回
 *          - adopted_rules: 选方法时采用了的要求
 *          - blocker: 找不到方法又解决不了时，挡住它的卡点；选定了方法时不返回
 */
function decideTestMethod(
  target: string,
  self_test_rules: string[],
  blockers: string[],
  resolvable_blockers: IResolvableBlockerItem[],
  solved_problems: string[],
): { method?: string; adopted_rules: string[]; blocker?: string } {
  while (true) {
    const { method, problem, adopted_rules } = chooseTestMethod(target, self_test_rules)
    if (method) return { method, adopted_rules }
    const blocker = handleProblem(problem ?? `找不到合适的测试方法：${target}`, blockers, resolvable_blockers, solved_problems)
    if (blocker) return { adopted_rules, blocker }
  }
}

/**
 * 按复现方法复现一条缺陷：照记录里的步骤、数据和环境操作，看会不会出现记录里的表现
 * @param bug 一条缺陷记录
 * @param method 复现方法
 * @returns - reproduced: 复现出来为 true
 *          - process: 复现过程：用了什么方法、做了哪些操作、看到了什么
 *          - problem: 碰到执行不下去的问题；没碰到时不返回
 */
declare function runReproduce(bug: string, method: string): { reproduced: boolean; process: string; problem?: string }

/**
 * 复现一条缺陷：先按缺陷记录和项目环境确定复现方法，再按方法复现；复现中碰到执行不下去的问题按卡点处理，解决了接着复现，解决不了就算复现不了
 * @param bug 一条缺陷记录
 * @param self_test_rules 「自测要求」
 * @param blockers 「卡点列表」
 * @param resolvable_blockers 「可解决卡点」
 * @returns - reproduced: 复现出来为 true
 *          - process: 复现过程，复现不了时写清卡在哪一步
 */
function reproduceBug(
  bug: string,
  self_test_rules: string[],
  blockers: string[],
  resolvable_blockers: IResolvableBlockerItem[],
): { reproduced: boolean; process: string } {
  // 这条缺陷复现时已经解决过的问题，又碰到时说明解决了也没用
  const solved_problems: string[] = []
  const { method, blocker: method_blocker } = decideTestMethod(bug, self_test_rules, blockers, resolvable_blockers, solved_problems)
  if (!method) return { reproduced: false, process: `找不到合适的复现方法，卡在：${method_blocker}` }
  while (true) {
    const { reproduced, process: reproduce_process, problem } = runReproduce(bug, method)
    if (!problem) return { reproduced, process: reproduce_process }
    const blocker = handleProblem(problem, blockers, resolvable_blockers, solved_problems)
    if (blocker) return { reproduced: false, process: `${reproduce_process}；卡在：${blocker}` }
  }
}

/**
 * 模型生成：按改动任务的内容把改动做进项目里，落实相关的「实现要求」；和这个任务无关的要求不采用
 * @param task 改动任务：第 0 轮是「改动内容条目」，之后是修复任务
 * @param task_list 本轮的「任务列表」
 * @param implement_rules 「实现要求」
 * @returns - content: 改了哪些代码、配置、文档；没做完时不返回
 *          - changed_files: 改动的文件，相对仓库根目录；没改时为空数组
 *          - affected_points: 按改动推出来、受这次改动影响的自测点，包括这条改动本身要验证的点，缺陷修复就是按复现步骤复测这条缺陷；只返回不在「任务列表」里的，没有时为空数组
 *          - adopted_rules: 采用了的要求；没有时为空数组
 *          - failed_reason: 卡点以外的原因做不了时写清原因；做完时不返回
 *          - problem: 碰到执行不下去的问题；没碰到时不返回
 */
declare function completeChange(
  task: ITaskItem,
  task_list: ITaskItem[],
  implement_rules: string[],
): { content?: string; changed_files: string[]; affected_points: string[]; adopted_rules: string[]; failed_reason?: string; problem?: string }

/**
 * 按测试方法执行自测任务，结果按点记
 *  - 只有改本项目的代码能修好的才算代码逻辑问题；环境问题、联调时对方的实际表现和联调内容对不上（对接问题），都是执行不下去的问题
 *  - 要写自测脚本时落实相关的「自测要求」，写进项目里：可以新建文件，也可以按项目惯例往已有的测试文件里加用例；要求测完删脚本时，只往已经提交、没有未提交改动的测试文件里加，不然新建文件，免得清理时把别的改动一起撤掉
 * @param task 自测任务
 * @param method 测试方法
 * @param self_test_rules 「自测要求」
 * @param skip_points 这个任务里已经测过或者被卡住的点，不再测；碰到问题后接着测时才有
 * @returns - results: 测到的每个点的结果：point 是自测点，passed 通过为 true、有代码逻辑问题为 false，result 写清结果或者问题
 *          - untested_points: 碰到问题停下时还没测的点，包括碰到问题的那个点；测完时为空数组
 *          - problem_point: 碰到问题时正在测的点；没碰到问题、问题不出在某个点上时不返回
 *          - new_scripts: 新建的自测脚本，相对仓库根目录；没有时为空数组
 *          - edited_test_files: 加了自测用例的已有测试文件，相对仓库根目录；没有时为空数组
 *          - adopted_rules: 写脚本时采用了的要求；没有时为空数组
 *          - problem: 碰到执行不下去的问题；没碰到时不返回
 */
declare function runSelfTest(
  task: ITaskItem,
  method: string,
  self_test_rules: string[],
  skip_points: string[],
): {
  results: { point: string; passed: boolean; result: string }[]
  untested_points: string[]
  problem_point?: string
  new_scripts: string[]
  edited_test_files: string[]
  adopted_rules: string[]
  problem?: string
}

/**
 * 模型判断：一个自测点会不会被这个卡点挡住：测这个点要经过卡点挡住的地方，比如测发短信要用到没开通的短信网关
 * @param point 自测点
 * @param blocker 卡点
 * @returns 会被挡住返回 true
 */
declare function isBlockedBy(point: string, blocker: string): boolean

/**
 * 执行任务：所有任务按同一种方式执行，带自测标记的就是自测任务
 *  - 改动任务，落实相关的「实现要求」：做完 → 记进「做了」，改动影响到的自测点不在「任务列表」里的，作为自测任务放进「下轮事项」；卡点以外的原因做不了 → 记进「没做」（类型：改动类）
 *  - 自测任务，先确定测试方法，再按方法执行，结果按点记：通过 → 记进「做了」；有代码逻辑问题 → 修复和复测两个任务放进「下轮事项」
 *  - 执行中碰到执行不下去的问题按卡点处理：解决了接着执行；解决不了的，改动任务记进「没做」（类型：卡点类），自测任务里碰到问题的点和同样被这个卡点挡住的点记进「没做」（类型：卡点类），其余的点接着测
 *  - 没做成的改动，做到一半改过的文件挂在那条「没做」上，不算进改动的文件
 *  - 「做了」的项上带上采用了的要求
 * @param task 要执行的任务
 * @param task_list 本轮的「任务列表」
 * @param implement_rules 「实现要求」
 * @param self_test_rules 「自测要求」
 * @param blockers 「卡点列表」
 * @param resolvable_blockers 「可解决卡点」
 * @returns - done_items: 这个任务的「做了」
 *          - undone_items: 这个任务的「没做」
 *          - next_items: 这个任务的「下轮事项」
 *          - issue_points: 有代码逻辑问题的自测点；没有时为空数组
 *          - changed_files: 做完的改动改过的文件；没做成时为空数组
 *          - new_scripts: 新建的自测脚本
 *          - edited_test_files: 加了自测用例的已有测试文件
 */
function executeTask(
  task: ITaskItem,
  task_list: ITaskItem[],
  implement_rules: string[],
  self_test_rules: string[],
  blockers: string[],
  resolvable_blockers: IResolvableBlockerItem[],
): {
  done_items: IDoneItem[]
  undone_items: IUndoneItem[]
  next_items: ITaskItem[]
  issue_points: string[]
  changed_files: string[]
  new_scripts: string[]
  edited_test_files: string[]
} {
  const done_items: IDoneItem[] = []
  const undone_items: IUndoneItem[] = []
  const next_items: ITaskItem[] = []
  const issue_points: string[] = []
  const changed_files: string[] = []
  const new_scripts: string[] = []
  const edited_test_files: string[] = []
  // 这个任务里已经解决过的问题，又碰到时说明解决了也没用
  const solved_problems: string[] = []

  // 改动任务：碰到执行不下去的问题，解决了接着改，解决不了记进「没做」（类型：卡点类）
  if (!task.self_test) {
    // 这个任务改过的文件：做完时算进改动的文件；没做成时是做到一半的改动，挂在那条「没做」上
    const task_files = new Set<string>()
    while (true) {
      const change = completeChange(task, task_list, implement_rules)
      for (const file of change.changed_files) task_files.add(file)
      let undone_item: IUndoneItem | undefined
      if (change.problem) {
        const blocker = handleProblem(change.problem, blockers, resolvable_blockers, solved_problems)
        if (!blocker) continue
        undone_item = { type: EImplementItemType.BLOCKER, content: task.content, reason: blocker }
      } else if (change.failed_reason) {
        // 卡点以外的原因做不了 → 记进「没做」（类型：改动类）
        undone_item = { type: EImplementItemType.CHANGE, content: task.content, reason: change.failed_reason }
      }
      if (undone_item) {
        if (task_files.size) undone_item.changed_files = [...task_files]
        undone_items.push(undone_item)
        return { done_items, undone_items, next_items, issue_points, changed_files, new_scripts, edited_test_files }
      }
      // 做完 → 记进「做了」，带上采用了的要求；改动影响到的自测点不在「任务列表」里的，作为自测任务放进「下轮事项」
      const item: IDoneItem = { type: EImplementItemType.CHANGE, content: change.content ?? task.content }
      if (change.affected_points.length) item.affected_points = change.affected_points
      if (change.adopted_rules.length) item.adopted_rules = change.adopted_rules
      done_items.push(item)
      changed_files.push(...task_files)
      for (const point of change.affected_points) next_items.push({ content: point, self_test: true })
      return { done_items, undone_items, next_items, issue_points, changed_files, new_scripts, edited_test_files }
    }
  }

  // 自测任务：先确定测试方法，找不到又解决不了的，整个任务记进「没做」（类型：卡点类）
  const {
    method,
    adopted_rules: method_rules,
    blocker: method_blocker,
  } = decideTestMethod(task.content, self_test_rules, blockers, resolvable_blockers, solved_problems)
  if (!method) {
    undone_items.push({
      type: EImplementItemType.BLOCKER,
      content: task.content,
      reason: method_blocker ?? `找不到合适的测试方法：${task.content}`,
      self_test: true,
    })
    return { done_items, undone_items, next_items, issue_points, changed_files, new_scripts, edited_test_files }
  }
  // 按方法执行，结果按点记；已经测过或者被卡住的点，接着测时跳过
  const skip_points: string[] = []
  while (true) {
    const result = runSelfTest(task, method, self_test_rules, skip_points)
    new_scripts.push(...result.new_scripts)
    edited_test_files.push(...result.edited_test_files)
    for (const { point, passed, result: point_result } of result.results) {
      skip_points.push(point)
      if (!passed) {
        // 有代码逻辑问题 → 修复和复测两个任务放进「下轮事项」，两个都带上同一个问题，靠它认出是一对
        next_items.push(
          { content: `修复「${point}」的代码逻辑问题：${point_result}`, issue: point_result },
          { content: point, self_test: true, issue: point_result },
        )
        issue_points.push(point)
        continue
      }
      // 通过 → 记进「做了」，带上测试方法和采用了的要求
      const item: IDoneItem = { type: EImplementItemType.SELF_TEST, content: point, method, result: point_result }
      const adopted_rules = [...new Set([...method_rules, ...result.adopted_rules])]
      if (adopted_rules.length) item.adopted_rules = adopted_rules
      done_items.push(item)
    }
    if (!result.problem) break
    // 碰到执行不下去的问题：解决了接着测剩下的点
    const blocker = handleProblem(result.problem, blockers, resolvable_blockers, solved_problems)
    if (!blocker) continue
    // 解决不了：碰到问题的点，和剩下没测的点里同样被这个卡点挡住的，记进「没做」（类型：卡点类）；其余的点和这个卡点无关，接着测
    const rest_points: string[] = []
    for (const point of result.untested_points) {
      if (point !== result.problem_point && !isBlockedBy(point, blocker)) {
        rest_points.push(point)
        continue
      }
      undone_items.push({ type: EImplementItemType.BLOCKER, content: point, reason: blocker, self_test: true })
      skip_points.push(point)
    }
    // 一个点都没挡住，说明问题不出在具体的点上，剩下的点都测不了
    if (rest_points.length === result.untested_points.length) {
      for (const point of rest_points) undone_items.push({ type: EImplementItemType.BLOCKER, content: point, reason: blocker, self_test: true })
      break
    }
    if (!rest_points.length) break
  }
  return { done_items, undone_items, next_items, issue_points, changed_files, new_scripts, edited_test_files }
}

/**
 * 模型判断：任务依不依赖某个点或者某项改动：被依赖的没做成或者有代码逻辑问题时，这个任务也做不了或者测不出真实结果
 * @param task 一个任务
 * @param depended 被依赖的点或者改动
 * @returns 依赖返回 true
 */
declare function isDependentOn(task: ITaskItem, depended: string): boolean

/**
 * 从本轮剩下的任务里取出依赖它的任务，间接依赖它的也一起取出
 *  - 修复和复测是一对：复测带着和修复同一个问题，修复没做成时直接取出，不用再判断依不依赖
 * @param depended 被依赖的：没做成的改动任务，或者没做成、有代码逻辑问题的点
 * @param remaining_tasks 本轮还没执行的任务，取出的直接从里面去掉
 * @returns 依赖它的任务；没有时为空数组
 */
function pickDependentTasks(depended: { content: string; issue?: string }, remaining_tasks: ITaskItem[]): ITaskItem[] {
  const picked: ITaskItem[] = []
  // 被依赖的：先是它自己，取出来的任务接着当被依赖的往下找，间接依赖的也就取出来了
  const depended_list = [depended]
  for (let i = 0; i < depended_list.length; i++) {
    const { content, issue } = depended_list[i]
    // 倒着遍历，取出来的直接去掉，不影响还没看的任务
    for (let j = remaining_tasks.length - 1; j >= 0; j--) {
      const candidate = remaining_tasks[j]
      // 修复和配对的复测带着同一个问题，修复没做成，复测直接跟着
      const paired = issue !== undefined && candidate.self_test === true && candidate.issue === issue
      if (!paired && !isDependentOn(candidate, content)) continue
      remaining_tasks.splice(j, 1)
      picked.push(candidate)
      depended_list.push(candidate)
    }
  }
  return picked
}

/**
 * 模型判断：自测点和改动相不相关：改动会不会影响到这个点
 * @param point 自测点
 * @param change 改动：做了的改动内容，或者没做的改动
 * @returns 相关返回 true
 */
declare function isRelated(point: string, change: string): boolean

/**
 * 从「需求自测点」里取出和本轮「做了」的改动相关、和「没做」的改动都不相关的
 *  - 和「没做」的改动相关的点不测，留在「需求自测点」里，收尾时跟着那项改动记
 * @param done_items 本轮的「做了」
 * @param undone_items 「没做」
 * @param self_test_points 「需求自测点」，取出的直接从里面去掉
 * @returns 取出的需求自测点；没有时为空数组
 */
function pickRelatedSelfTestPoints(done_items: IDoneItem[], undone_items: IUndoneItem[], self_test_points: string[]): string[] {
  const picked: string[] = []
  // 倒着遍历，取出的直接去掉，不影响还没看的点
  for (let i = self_test_points.length - 1; i >= 0; i--) {
    const point = self_test_points[i]
    // 和「没做」的改动相关的不测；只看没做的改动，自测点不看
    let undone_related = false
    for (const { content, self_test } of undone_items) {
      if (self_test || !isRelated(point, content)) continue
      undone_related = true
      break
    }
    if (undone_related) continue
    // 和本轮「做了」的改动相关的取出来；只看改动，需求自测点要在和它相关的改动做完后测
    for (const { type, content } of done_items) {
      if (type !== EImplementItemType.CHANGE || !isRelated(point, content)) continue
      picked.unshift(...self_test_points.splice(i, 1))
      break
    }
  }
  return picked
}

/**
 * 模型判断：要求里有没有点名这一项不做：不改或者不测
 * @param content 一项改动或者一个自测点
 * @param rules 要求
 * @returns 点名不做时返回那条要求；没有时返回 undefined
 */
declare function findSkipRule(content: string, rules: string[]): string | undefined

/**
 * 任务列表里有没有和这条描述说的是同一件事的任务
 * @param tasks 任务列表
 * @param content 一条描述
 * @returns 有返回 true
 */
function hasSameTask(tasks: ITaskItem[], content: string): boolean {
  for (const task of tasks) if (isSame(task.content, content)) return true
  return false
}

/**
 * 本轮执行完，按顺序整理「下轮任务」：需求自测点在提取时已经按要求筛过，执行中产生的要测的点（改动影响到的点、依赖项）都会进「下轮任务」，在这里拦
 *  1. 去重
 *  2. 在「没做」里、有可接受标记或者是卡点类的点，从「下轮任务」里删掉
 *  3. 「自测要求」里点名不测的点，从「下轮任务」里删掉，记进「没做」：类型是自测类，原因写按要求不测，带上那条要求，标记可接受
 *  4. 「做了」里在「下轮任务」里的，从「做了」里删掉
 *  5. 「没做」里在「下轮任务」里的，从「没做」里删掉
 * @param next_tasks 「下轮任务」
 * @param done_items 「做了」，要删的直接从里面删掉
 * @param undone_items 「没做」，要删的直接从里面删掉，点名不测的直接记在里面
 * @param self_test_rules 「自测要求」
 * @returns 整理后的「下轮任务」
 */
function tidyNextTasks(next_tasks: ITaskItem[], done_items: IDoneItem[], undone_items: IUndoneItem[], self_test_rules: string[]): ITaskItem[] {
  // 1、去重
  const unique_tasks: ITaskItem[] = []
  for (const task of next_tasks) if (!hasSameTask(unique_tasks, task.content)) unique_tasks.push(task)
  // 2、在「没做」里、有可接受标记或者是卡点类的点，从「下轮任务」里删掉
  const kept_tasks: ITaskItem[] = []
  for (const task of unique_tasks) {
    let skipped = false
    for (const { type, content, acceptable } of undone_items) {
      if (!acceptable && type !== EImplementItemType.BLOCKER) continue
      if (!isSame(task.content, content)) continue
      skipped = true
      break
    }
    if (!skipped) kept_tasks.push(task)
  }
  // 3、「自测要求」里点名不测的点，从「下轮任务」里删掉，记进「没做」；放在第 2 步后面，已经记过没做的点不重复记
  const tasks: ITaskItem[] = []
  for (const task of kept_tasks) {
    const skip_rule = task.self_test ? findSkipRule(task.content, self_test_rules) : undefined
    if (!skip_rule) {
      tasks.push(task)
      continue
    }
    undone_items.push({
      type: EImplementItemType.SELF_TEST,
      content: task.content,
      reason: '按要求不测',
      adopted_rules: [skip_rule],
      acceptable: true,
      self_test: true,
    })
  }
  // 4、「做了」里在「下轮任务」里的，从「做了」里删掉；倒着遍历，删了不影响还没看的项
  for (let i = done_items.length - 1; i >= 0; i--) if (hasSameTask(tasks, done_items[i].content)) done_items.splice(i, 1)
  // 5、「没做」里在「下轮任务」里的，从「没做」里删掉
  for (let i = undone_items.length - 1; i >= 0; i--) if (hasSameTask(tasks, undone_items[i].content)) undone_items.splice(i, 1)
  return tasks
}

/**
 * 模型判断：排自测任务的先后，能一次测完的几个点合成一个自测任务
 *  - 复测和被依赖的排前，依赖它们的排后，其余按相关性排先后顺序
 * @param self_test_tasks 自测任务
 * @returns 排好、合好的自测任务
 */
declare function arrangeSelfTests(self_test_tasks: ITaskItem[]): ITaskItem[]

/**
 * 把整理后的「下轮任务」排成下一轮的「任务列表」：先改完所有代码再执行自测，修复任务排前面，自测任务排后面
 * @param next_tasks 整理后的「下轮任务」
 * @returns 下一轮的「任务列表」
 */
function sortNextTasks(next_tasks: ITaskItem[]): ITaskItem[] {
  const fix_tasks: ITaskItem[] = []
  const self_test_tasks: ITaskItem[] = []
  for (const task of next_tasks) {
    if (task.self_test) self_test_tasks.push(task)
    else fix_tasks.push(task)
  }
  return [...fix_tasks, ...arrangeSelfTests(self_test_tasks)]
}

/**
 * 把一个已有的测试文件恢复到 HEAD，撤掉自测时加的用例：git restore --source=HEAD --staged --worktree -- <文件>
 *  - 路径里只要有一个没被 git 跟踪的文件，整条命令就报错、一个都不恢复，所以一次只恢复一个文件；新建的自测脚本不用它，直接删
 * @param file 文件，相对仓库根目录
 * @returns - success: 恢复成功为 true
 *          - error: 恢复失败时的异常；成功时不返回
 */
declare function restoreFile(file: string): { success: boolean; error?: string }

/**
 * 清理自测脚本：新建的自测脚本删掉，加了自测用例的已有测试文件恢复到 HEAD；逐个处理，清理不掉的记下异常，不影响其他文件
 *  - 往已有测试文件里加用例前，这个文件没有未提交的改动（见 runSelfTest），恢复到 HEAD 只撤掉自测加的用例
 * @param new_scripts 新建的自测脚本，相对仓库根目录
 * @param edited_test_files 加了自测用例的已有测试文件，相对仓库根目录
 * @returns - cleaned: 清理掉的文件
 *          - errors: 清理过程产生的异常信息
 */
function cleanSelfTestFiles(new_scripts: string[], edited_test_files: string[]): { cleaned: string[]; errors: string[] } {
  const cleaned: string[] = []
  const errors: string[] = []
  // 这里在for里try catch 是为了把所有文件都处理完，来获取完整的异常信息
  for (const file of new_scripts) {
    try {
      rmSync(file)
      cleaned.push(file)
    } catch (err) {
      errors.push(`${file}：${(err as unknown as { message: string }).message}`)
    }
  }
  for (const file of edited_test_files) {
    const { success, error } = restoreFile(file)
    if (success) cleaned.push(file)
    else errors.push(`${file}：${error}`)
  }
  return { cleaned, errors }
}

/**
 * 模型生成：汇总改动内容简介和自测结果简介
 * @param done_items 「做了」
 * @param undone_items 「没做」
 * @returns - summary: 改动内容简介；没有改动时不返回
 *          - self_test_summary: 自测结果简介；没自测时不返回
 */
declare function summarizeResult(done_items: IDoneItem[], undone_items: IUndoneItem[]): { summary?: string; self_test_summary?: string }

/**
 * 实现函数：不管什么场景，实现完都要自测；自测没问题就完成，代码有问题就修完再测，循环到没问题或者达到最大轮次
 * - 自测由实现者依据本次改动内容来做，改动内容根据场景会有所不同，分为：需求实现内容、联调内容、测试问题修复内容、CR 项处理内容，这里统称为改动内容。
 * - 执行结果只分「做了」和「没做」，只记结局，改动和自测点分开记；
 * - 「做了」的分2类，写明白做的内容，项上带上采用的要求：
 *   - 改动类：改了哪些代码、配置、文档，改动影响到的自测点。
 *   - 自测类：自测的功能点、测试方法和结果。
 * - 「没做」的分三类，都要写清原因：
 *   - 卡点类：被「卡点列表」里的问题挡住、做不了的改动和自测点
 *   - 自测类：所有轮次都执行完后仍有代码逻辑问题、来不及测，或者按要求不测的自测点
 *   - 改动类：按要求不改、和要求冲突的改动，判定不改的 CR 改动项，以及卡点以外的原因做不了的改动
 *   - 每项标明是改动还是自测点；没做成的改动带上做到一半改过的文件，这些文件不算进改动的文件列表
 * - 「没做」里调用者认可或者自己要求的标记可接受，定状态时剔除，比如按要求不改、不测的，理由合理不改的 CR 非必改项
 * - 卡点是执行不下去的问题，前置发现和执行中发现的都算，分两处存，碰到时按 handleProblem 处理：
 *   - 「卡点列表」：自己解决不了的问题，碰到时不再尝试解决：解决不了的环境问题、复现不了的缺陷、联调时的对接问题（对方的实际表现和联调内容对不上，不改本项目的代码去迁就对方）
 *   - 「可解决卡点」：自己能解决的问题，比如本地服务没起、用项目里的脚本就能启动；存卡点信息、解决方式和是否解决过，第一次碰到时解决，之后复用
 * - 开工前检查当前分支是不是流程定的工作分支，拿不到工作分支（单独调用、没有流程）时跳过
 *   - 在工作分支上就继续执行
 *   - 需求实现：不在工作分支上，调 flow-switch-branch 切过去或新建；切换失败按环境问题中断返回
 *   - 其他场景：
 *    - 不在工作分支上并且有未提交改动不自己切回去，中断返回，原因写清当前分支和工作区里没提交的文件，由调用者问用户
 *     （没提交的改动跟着工作目录走，自动切回会把用户在别的分支上没提交的改动一起带过来）
 *    - 不在工作分支上但没有未提交改动：
 *      - 本地或远端有工作分支 → 调 flow-switch-branch 切过去，切换失败按环境问题中断返回；
 *      - 本地和远端都没有（包括远端连不上）→ 中断返回，原因写清是分支不存在还是远端连不上，不新建
 * - 读取要实现的内容，读取过程中有任何异常则中断返回结果
 * - 传了要求时读取要求内容，读取失败按默认规则执行，不阻断执行；从要求内容中提取「实现要求」和「自测要求」
 * - 从内容中提取本项目相关的「改动内容条目」和「需求自测点」，再在本项目的条目和需求自测点里按要求把点名不改、点名不测的和与要求冲突的剔出来记进「没做」（parseImplementContent）；什么改动内容都提取不到时中断返回
 * - 前置发现，开工前一次做完：
 *   - 检测实现、复现和自测要用到的环境（checkEnvironment）
 *   - 测试问题修复：每条缺陷先复现（reproduceBug）；复现不了的记进「卡点列表」，带上复现过程，这条缺陷记进「没做」（类型：卡点类）
 *   - CR 项处理：逐条判定改不改（judgeReviewItem），不改的记进「没做」（类型：改动类），非必改项标记可接受
 * - 「改动内容条目」作为第 0 轮的改动任务放进「任务列表」；需求实现按方案内容实现，联调按内容把本项目这一侧对接上，测试问题修复时去掉复现不了的缺陷，CR 项处理时去掉判定不改的改动项，剩下的按内容改完
 * - while 循环「任务列表」，轮次从 0 开始，第 0 轮是场景改动的实现，第 r 轮是第 r 次自测，最多到第 max_rounds 轮：
 *   - 按先后顺序逐个调用【执行任务】（executeTask），返回的「做了」「没做」推进对应的地方，「下轮事项」存进本轮的「下轮任务」
 *   - 任务里有没做成的改动或者点、有代码逻辑问题的点时，按这些改动和点从本轮剩下的任务里取出依赖它的任务（pickDependentTasks）；修复和复测是一对，修复没做成，复测直接跟着：
 *     - 依赖没做成的 → 记进「没做」，类型和原因跟着被依赖的那项
 *     - 依赖有代码逻辑问题的点的 → 存进「下轮任务」，记下依赖的点，等修复后和复测一起测
 *   - 本轮执行完：从「需求自测点」里取出和本轮「做了」的改动相关、和「没做」的改动都不相关的，作为自测任务存进「下轮任务」（pickRelatedSelfTestPoints）；再按顺序整理「下轮任务」（tidyNextTasks）
 *   - 不是最后一轮，「下轮任务」排成下一轮的「任务列表」（sortNextTasks）
 *   - 最后一轮，「下轮任务」不再排成「任务列表」，全部记进「没做」（类型：自测类）：修复和复测那一对按一个自测点记，原因是仍有代码逻辑问题；因为依赖被挪过来的，原因是依赖的点仍有代码逻辑问题、来不及测；其余的原因是来不及测
 *   - 「任务列表」为空 → 结束循环；第 0 轮一个都没做成时没有要测的点，第 1 轮的「任务列表」就是空的
 * - 循环结束后：
 *   - 「需求自测点」里剩下的记进「没做」，类型和可接受标记跟着相关的改动走，找不到相关的改动时按来不及测记
 *   - 要求删自测脚本时一次清理：新建的删掉，加了自测用例的已有测试文件恢复到 HEAD；清理掉的记进「做了」（类型：改动类，附上采用的要求），清理不掉的记进「没做」（类型：改动类），带上原因；没要求删时默认保留
 * - 定状态只看「做了」和「没做」，不看场景；「没做」的先剔除有可接受标记的：
 *   - 「做了」为空：
 *     - 剔除后的「没做」也为空 → 完成；
 *     - 否则 → 中断
 *   - 「做了」不为空：
 *     - 剔除后的「没做」为空 → 完成；
 *     - 只有自测类 → 没通过；
 *     - 有卡点类或改动类 → 部分完成
 * - 过程中汇总记录：「做了」的改动和「自测点」（带采用的要求）、「没做」的改动和「自测点」（带类型、原因和依据的要求）、做完的改动改过的文件列表、自测脚本列表、执行轮次、改动内容简介、自测结果简介、异常信息
 * @mark 这里说明一下，代码逻辑是体现一个事件的的执行逻辑，真实的agent模型的思考、调用和执行的方式会有所不同，文档中应该是从代码的逻辑中总结出的符合模型执行逻辑的内容，而不是照搬逻辑
 * @param scene 场景：需求实现、联调、测试问题修复、CR 项处理；自测问题修复是循环里第 1 轮起固定做的事
 * @param content 场景下需要完成的实现内容：方案、缺陷记录、联调内容或 CR 结果，可以是文件路径或内容本身
 * @param rules 对实现内容的要求；可以是文件路径或者内容列表；默认取上下文里已加载的规则文件（全局或项目）中的相关要求，传入的要求和它冲突时，以传入的为准
 * @param max_rounds 最大自测轮数，默认5轮；第 0 轮的实现不算
 * @returns 返回是否执行成功，完成时成功，部分完成、没通过和中断时失败；结果数据里的状态区分四种结局，并带上汇总记录
 *          - 完成：剔除有可接受标记项后没有「没做」的，反馈给调用者
 *          - 部分完成：有「做了」的，「没做」的里有卡点类或改动类；能做的做完了，带原因，剩下的由调用者反馈
 *          - 没通过：有「做了」的，「没做」的只有自测类：到最后一轮仍有代码逻辑问题、或者来不及测的自测点；带原因，反馈给调用者
 *          - 中断：不在工作分支上、切换分支失败、读取内容异常、内容为空、什么改动内容都提取不到、「做了」为空且「没做」剔除可接受标记项后不为空，带原因，反馈给调用者
 */
export default async function implement(
  scene: EImplementScene,
  content: string | string[],
  rules?: string | string[],
  max_rounds: number = 5,
): Promise<ISkillResult<IImplementResult>> {
  const res: IImplementResult = { status: EImplementStatus.INTERRUPTED }
  // 所有不阻塞的异常信息
  const all_errors: string[] = []

  // 1、开工前检查当前分支是不是流程定的工作分支，拿不到工作分支（单独调用、没有流程）时跳过
  const work_branch = getWorkBranch()
  const current_branch = work_branch && getCurrentBranch()
  if (work_branch && current_branch !== work_branch) {
    if (scene !== EImplementScene.REQ) {
      const uncommitted_files = [...new Set([...listChanged(), ...listUntracked()])]
      if (uncommitted_files.length) {
        // 存在未提交改动不自己切回去，中断返回，原因写清当前分支不是工作分支和工作区里存在没提交的文件
        all_errors.push(`工作区里没提交的文件：${uncommitted_files.join('、')}`)
        const reasons = [`当前分支${current_branch || '（detached HEAD）'}不是工作分支${work_branch}，没有自动切回，请确认后切到工作分支再继续`, ...all_errors]
        return generateSkillResult(res, false, reasons.join('\n'))
      } else {
        // 本地和远端都没有（包括远端连不上）→ 中断返回，原因写清是分支不存在还是远端连不上，不新建
        const { local, remote, unreachable } = getBranchState(work_branch)
        if (!local && !remote) {
          const reason = unreachable ? `远端连不上，无法确认工作分支${work_branch}是否存在` : `本地和远端都没有工作分支${work_branch}`
          return generateSkillResult(res, false, [reason, ...all_errors].join('\n'))
        }
      }
    }
    // 本地或远端有工作分支 → 调 flow-switch-branch 切过去，切换失败按环境问题中断返回；
    const { success, data, reason } = await flowSwitchBranch(work_branch)
    if (!success) return generateSkillResult(res, false, [`切到工作分支${work_branch}失败，按环境问题中断`, reason].filter(Boolean).join('\n'))
    if (reason) all_errors.push(reason)
    if (data.uncommitted_files?.length) all_errors.push(`切到工作分支时带过来的没提交的文件：${data.uncommitted_files.join('、')}`)
  }

  // 2、读取要实现的内容，读取过程中有任何异常则中断返回结果
  const { content: implement_content, errors: content_errors } = resolveFileContent(content)
  if (content_errors.length > 0) return generateSkillResult(res, false, [...content_errors, ...all_errors].join('\n'))
  if (!implement_content) return generateSkillResult(res, false, ['没有要实现的内容', ...all_errors].join('\n'))

  // 3、传了要求时读取要求内容，读取失败按默认规则执行，不阻断执行
  const { rule_list, errors: rule_errors } = parseRuleList(rules)
  if (rule_errors.length > 0) all_errors.push(...rule_errors)

  // 4、提取本项目相关的「改动内容条目」和「需求自测点」，按要求把点名不改、点名不测的和与要求冲突的剔出来记进「没做」；什么改动内容都提取不到时中断返回
  const { changes, self_test_points, excluded_items } = parseImplementContent(implement_content, scene, rule_list)
  // 剔出来的里有改动，也算提取到了改动内容；只剔出了自测点不算
  let has_excluded_change = false
  for (const { self_test } of excluded_items) {
    if (self_test) continue
    has_excluded_change = true
    break
  }
  if (!changes.length && !has_excluded_change) return generateSkillResult(res, false, ['内容里没有要改动的内容', ...all_errors].join('\n'))
  const { implement_rules, self_test_rules, remove_scripts_rule } = splitImplementRules(rule_list)
  const done_items: IDoneItem[] = []
  const undone_items: IUndoneItem[] = [...excluded_items]

  // 5、前置发现，开工前一次做完；「改动内容条目」作为第 0 轮的改动任务放进「任务列表」
  const { blockers, resolvable_blockers } = checkEnvironment(scene, changes, self_test_points)
  let task_list: ITaskItem[] = []
  for (const item of changes) {
    if (scene === EImplementScene.TEST_BUG_FIX) {
      // 测试问题修复：复现不了的记进「卡点列表」，这条缺陷记进「没做」（类型：卡点类），不放进「任务列表」
      const { reproduced, process: reproduce_process } = reproduceBug(item, self_test_rules, blockers, resolvable_blockers)
      if (!reproduced) {
        const blocker = `复现不了的缺陷：${item}；复现过程：${reproduce_process}`
        blockers.push(blocker)
        undone_items.push({ type: EImplementItemType.BLOCKER, content: item, reason: blocker })
        continue
      }
    } else if (scene === EImplementScene.REVIEW_ITEMS_HANDLE) {
      // CR 项处理：判定不改的记进「没做」（类型：改动类），非必改项标记可接受，不放进「任务列表」
      const { required, change, reason = '' } = judgeReviewItem(item)
      if (!change) {
        const undone_item: IUndoneItem = { type: EImplementItemType.CHANGE, content: item, reason }
        if (!required) undone_item.acceptable = true
        undone_items.push(undone_item)
        continue
      }
    }
    task_list.push({ content: item })
  }

  // 6、while 循环「任务列表」，轮次从 0 开始，第 0 轮是场景改动的实现，第 r 轮是第 r 次自测，最多到第 max_rounds 轮；「任务列表」为空时结束
  const changed_files = new Set<string>()
  // 新建的自测脚本和加了自测用例的已有测试文件，要求删脚本时分开清理
  const new_scripts = new Set<string>()
  const edited_test_files = new Set<string>()
  let round = 0
  while (task_list.length) {
    res.rounds = round
    // 「下轮任务」：本轮每个任务返回的「下轮事项」都存进来
    const next_tasks: ITaskItem[] = []
    // 本轮的「做了」，本轮执行完取相关的需求自测点时用
    const round_done_items: IDoneItem[] = []
    // 按先后顺序逐个调用【执行任务】；本轮剩下的任务里，依赖没做或者有代码逻辑问题的任务会被取走
    const remaining_tasks = [...task_list]
    let task = remaining_tasks.shift()
    while (task) {
      const result = executeTask(task, task_list, implement_rules, self_test_rules, blockers, resolvable_blockers)
      done_items.push(...result.done_items)
      round_done_items.push(...result.done_items)
      undone_items.push(...result.undone_items)
      next_tasks.push(...result.next_items)
      for (const file of result.changed_files) changed_files.add(file)
      for (const script of result.new_scripts) new_scripts.add(script)
      for (const file of result.edited_test_files) edited_test_files.add(file)
      // 依赖没做成的 → 记进「没做」，类型和原因跟着被依赖的那项；改动任务没做成时被依赖的是任务本身，带着问题，修复能配上它的复测
      for (const undone of result.undone_items) {
        const depended = task.self_test ? { content: undone.content } : task
        for (const dependent of pickDependentTasks(depended, remaining_tasks)) {
          const dependent_item: IUndoneItem = { type: undone.type, content: dependent.content, reason: `依赖的「${undone.content}」没做：${undone.reason}` }
          if (dependent.self_test) dependent_item.self_test = true
          undone_items.push(dependent_item)
        }
      }
      // 依赖有代码逻辑问题的点的 → 存进「下轮任务」，记下依赖的点，等修复后和复测一起测
      for (const point of result.issue_points)
        for (const dependent of pickDependentTasks({ content: point }, remaining_tasks)) next_tasks.push({ ...dependent, deferred_by: point })
      task = remaining_tasks.shift()
    }
    // 本轮执行完：从「需求自测点」里取出和本轮「做了」相关的，作为自测任务存进「下轮任务」，并从「需求自测点」里去掉
    for (const point of pickRelatedSelfTestPoints(round_done_items, undone_items, self_test_points)) next_tasks.push({ content: point, self_test: true })
    // 按顺序整理「下轮任务」
    const tidied_tasks = tidyNextTasks(next_tasks, done_items, undone_items, self_test_rules)
    // 最后一轮，「下轮任务」不再排成「任务列表」，全部记进「没做」（类型：自测类）
    if (round === max_rounds) {
      for (const { content, self_test, issue, deferred_by } of tidied_tasks) {
        // 修复和复测那一对按一个自测点记：跳过修复任务，复测任务的原因是仍有代码逻辑问题；因为依赖被挪过来的，原因是依赖的点仍有代码逻辑问题、来不及测；其余的原因是来不及测
        if (!self_test) continue
        let reason = '来不及测'
        if (deferred_by) reason = `来不及测：依赖的「${deferred_by}」仍有代码逻辑问题`
        else if (issue) reason = `仍有代码逻辑问题：${issue}`
        undone_items.push({ type: EImplementItemType.SELF_TEST, content, reason, self_test: true })
      }
      break
    }
    // 不是最后一轮，「下轮任务」排成下一轮的「任务列表」
    task_list = sortNextTasks(tidied_tasks)
    round++
  }

  // 7、循环结束后：「需求自测点」里剩下的记进「没做」，类型和可接受标记跟着相关的改动走
  const left_items: IUndoneItem[] = []
  for (const point of self_test_points) {
    // 找不到相关的改动时按来不及测记
    let left_item: IUndoneItem = { type: EImplementItemType.SELF_TEST, content: point, reason: '来不及测', self_test: true }
    for (const { type, content, reason, acceptable, self_test } of undone_items) {
      // 只看没做的改动，自测点不看
      if (self_test || !isRelated(point, content)) continue
      left_item = { type, content: point, reason: `相关的改动「${content}」没做：${reason}`, self_test: true }
      if (acceptable) left_item.acceptable = true
      break
    }
    left_items.push(left_item)
  }
  undone_items.push(...left_items)
  // 要求删自测脚本时一次清理：新建的删掉，加了自测用例的已有测试文件恢复到 HEAD；清理掉的记进「做了」（类型：改动类，附上采用的要求），清理不掉的记进「没做」（类型：改动类），带上原因；没要求删时默认保留
  if (remove_scripts_rule && (new_scripts.size || edited_test_files.size)) {
    const { cleaned, errors } = cleanSelfTestFiles([...new_scripts], [...edited_test_files])
    for (const file of cleaned) {
      new_scripts.delete(file)
      edited_test_files.delete(file)
    }
    if (cleaned.length)
      done_items.push({ type: EImplementItemType.CHANGE, content: `清理自测脚本：${cleaned.join('、')}`, adopted_rules: [remove_scripts_rule] })
    if (errors.length)
      undone_items.push({
        type: EImplementItemType.CHANGE,
        content: `清理自测脚本：${[...new_scripts, ...edited_test_files].join('、')}`,
        reason: errors.join('\n'),
      })
  }

  // 8、定状态只看「做了」和「没做」，不看场景；「没做」的先剔除有可接受标记的，一次遍历算完
  // 剔除后还有没做的
  let has_undone = false
  // 有卡点类或改动类的：碰到一个就能定是部分完成，不用再往下看；只碰到自测类的要接着看
  let has_blocker_or_change = false
  for (const { type, acceptable } of undone_items) {
    if (acceptable) continue
    has_undone = true
    if (type !== EImplementItemType.SELF_TEST) {
      has_blocker_or_change = true
      break
    }
  }
  if (!has_undone) res.status = EImplementStatus.COMPLETED
  else if (!done_items.length) res.status = EImplementStatus.INTERRUPTED
  else res.status = has_blocker_or_change ? EImplementStatus.PARTIAL : EImplementStatus.NOT_PASSED

  // 9、汇总记录：「做了」「没做」、做完的改动改过的文件列表、自测脚本列表、执行轮次、改动内容简介、自测结果简介、异常信息
  if (done_items.length) res.done_items = done_items
  if (undone_items.length) res.undone_items = undone_items
  if (changed_files.size) res.changed_files = [...changed_files]
  const left_scripts = [...new_scripts, ...edited_test_files]
  if (left_scripts.length) res.self_test_scripts = left_scripts
  const { summary, self_test_summary } = summarizeResult(done_items, undone_items)
  if (summary) res.summary = summary
  if (self_test_summary) res.self_test_summary = self_test_summary
  // 完成时成功，异常信息不阻塞也一并返回；其余状态失败，带上原因，详细的在「没做」里
  if (res.status === EImplementStatus.COMPLETED) return generateSkillResult(res, true, all_errors.join('\n') || undefined)
  let status_reason = '一个改动都没做成，原因见「没做」'
  if (res.status === EImplementStatus.PARTIAL) status_reason = '有被卡点挡住、或者没做成的改动和自测点，能做的做完了，原因见「没做」'
  else if (res.status === EImplementStatus.NOT_PASSED) status_reason = '到最后一轮仍有代码逻辑问题或者来不及测的自测点，见「没做」'
  return generateSkillResult(res, false, [status_reason, ...all_errors].join('\n'))
}
