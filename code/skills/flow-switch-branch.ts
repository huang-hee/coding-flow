/** 流程切换分支技能，切换到新分支，存在直接切换，不存在切换+创建 */

import { EFlowBranchSwitchStatus, IBranchStateInfo, IFlowBranchSwitchResult } from '../types/operate-git'
import { ISkillResult } from '../types/skill'
import {
  applyRuleList,
  generateSkillResult,
  getBranchState,
  getCurrentBranch,
  getDefaultBranch,
  getRemoteUrl,
  getRepoRoot,
  isGitRepo,
  isUnbornBranch,
  listChanged,
  listUntracked,
  parseRuleList,
  switchBranch,
} from './common'

// 查分支或标签、fetch、算领先落后、新建的起点，引用都写全名 refs/heads/<分支>、refs/remotes/origin/<分支>、refs/tags/<标签>；git switch 和跟随相关的命令只写分支名
// 仓库检查时取得根目录，列文件的每条 Git 命令都使用 git -C <根>，根路径原样传入、不存成 shell 变量
// 同一步内互不依赖的命令合进一次工具调用，用 ; 和 echo 分隔；依赖前一条成功的用 && 串在同一次里：ls-remote → fetch → rev-list，switch → set-upstream → 列带过去的文件
// 命令里不用 $?、变量（B=<分支> 先赋值再引用也算）、$(…)、子 shell、xargs：allowed-tools 只放行 git，这些写法会被权限拦下，拦了就得重试多一轮；要看一条命令成没成功，接 && echo 成功 || echo 失败
// 切换或新建成功后不再跑 status、branch --show-current 之类的核对命令，返回按记下的结果写；步骤里没写的查询不跑：核对多一轮，结果不会变

/** 没传源分支、也取不到远端默认分支时，按顺序看有没有这几个分支 */
const FALLBACK_DEFAULT_BRANCHES = ['main', 'master']

/**
 * 取本地分支跟随的远端分支：git rev-parse --abbrev-ref <分支>@{upstream}，没设跟随时命令报错
 * @param branch 分支名称
 * @returns 跟随的远端分支，比如 origin/feat/order；没设跟随时返回 undefined
 */
declare function getUpstream(branch: string): string | undefined

/**
 * 让本地分支跟随 origin 上的同名分支：git branch --set-upstream-to=origin/<分支> <分支>
 *  - 要求本地已有 origin/<分支>：getBranchState 查到远端有这个分支时已经 fetch 过；远端没有这个分支时设不上，git 报上游分支不存在
 *  - 设置不成功时，记录异常信息
 * @param branch 分支名称
 * @returns 设置结果
 *            - success:true 设置成功；false 设置失败
 *            - errors: 设置过程产生的异常信息
 */
declare function setUpstream(branch: string): { success: boolean; errors?: string[] }

/**
 * 只查分支在远端 origin 的状态，本地肯定没有这个分支时用：git ls-remote --heads origin refs/heads/<分支>，远端有就 git fetch origin refs/heads/<分支> 更新 origin/<分支>
 *  - 调用方已确认有 origin；写全名只认 origin 上同名的分支，短名按尾部匹配会把 xx/<分支> 也算成有
 * @param branch 分支名称
 * @returns - remote: 远端有没有这个分支；连不上时为 false
 *          - unreachable: 连不上时才返回
 */
declare function getRemoteBranchState(branch: string): { remote: boolean; unreachable?: true }

/**
 * 取标签在本地和远端 origin 的状态，源分支找不到同名分支时用：
 *  - 本地：git show-ref --verify --quiet "refs/tags/<标签>"，退出码为 0 表示标签存在
 *  - 远端：没有 origin（git remote get-url origin 报错）时不查；有 origin 就 git ls-remote --tags origin refs/tags/<标签>，连不上时 unreachable 为 true
 *  - 本地没有、远端有时 git fetch origin refs/tags/<标签>:refs/tags/<标签>，把标签拉到本地
 * @param tag 标签名
 * @returns 标签状态
 *          - local: 本地有没有，包括刚从远端拉下来的
 *          - remote: 远端 origin 有没有；没有 origin 或连不上时为 false
 *          - unreachable: 有 origin 但连不上时才返回
 */
declare function getTagState(tag: string): { local: boolean; remote: boolean; unreachable?: true }

/**
 * 从起点新建目标分支并切过去：git switch --quiet --no-overwrite-ignore --recurse-submodules --no-track -c <分支> [<起点>]
 *  - --quiet 抑制切换反馈，错误仍返回；后续列文件只消费查询结果
 *  - 起点写全名：本地分支 refs/heads/<分支>，远端分支 refs/remotes/origin/<分支>，标签 refs/tags/<标签>；有同名的分支和标签时，只写名字 git 报对象名有歧义
 *  - 起点是远端分支时 git 默认让新分支跟随它，--no-track 不跟随，新分支的跟随等第一次 push -u 时再建
 *  - 没给起点时在当前位置新建，只用在当前分支一个提交都没有的空仓库；这时给了起点 git 会报 invalid reference
 *  - 工作区和暂存区的改动跟着带过去；带过去的改动和起点冲突时 git 拒绝切换，原样留在当前分支，也不会建出新分支
 *  - --no-overwrite-ignore：本地被 .gitignore 忽略的文件（比如 .env）在起点上被提交过时，git 默认用起点里的内容静默覆盖，加了改成拒绝切换
 *  - --recurse-submodules：起点固定的 submodule 提交和当前不同时，把 submodule 检出到起点固定的提交，不然切完 submodule 显示成一项改动；submodule 里有没提交的改动时拒绝切换，没初始化的 submodule 跳过
 *  - 新建或切换不成功时，记录异常信息
 * @param branch 要新建的分支
 * @param start_point 起点全名，不给时在当前位置新建
 * @returns 新建结果
 *            - success:true 新建并切换成功；false 失败
 *            - errors: 过程中产生的异常信息
 */
declare function createBranch(branch: string, start_point?: string): { success: boolean; errors?: string[] }

/**
 * 说明源分支本地和远端不同步的情况：本地和远端都有、能比较时才有领先落后数，远端没有或连不上时比较不了
 * @param branch 源分支
 * @param state 源分支在本地和远端的状态
 * @returns 不同步的说明；同步或比较不了时返回 undefined
 */
function describeUnsynced(branch: string, state: IBranchStateInfo): string | undefined {
  const { ahead = 0, behind = 0 } = state
  if (ahead && behind) return `源分支${branch}本地落后远端 ${behind} 个提交，同时领先 ${ahead} 个，已经分叉，新分支按本地的${branch}建`
  if (behind) return `源分支${branch}本地落后远端 ${behind} 个提交，新分支按本地的${branch}建`
  if (ahead) return `源分支${branch}本地领先远端 ${ahead} 个提交，新分支按本地的${branch}建`
  return undefined
}

/**
 * 定出新建目标分支的起点，只在本地和远端都没有目标分支时调用；起点写全名
 *  - 传的源分支就是还没有提交的当前分支（新建的空仓库、clone 下来的空仓库）：它的引用要第一次提交才建出来，本地分支和同名标签都查不到，不查；没有 origin 在当前位置新建；有 origin 只查远端，远端有用远端的，没有或连不上在当前位置新建
 *  - 传了其他源分支：先按分支找，本地有用本地的，本地没有、远端有用远端的；分支都没有再按标签找，本地有或者从远端拉下来了就用它；分支和标签都没有确定不了起点
 *  - 没传：源分支取远端默认分支，取不到再按顺序看 main、master；本地有用本地的，本地没有、远端有用远端的
 *  - 没传且都找不到：当前分支一个提交都没有（新建的空仓库）时在当前位置新建，否则确定不了起点
 *  - 用本地的源分支、远端也有同名分支且两边不同步时，带上不同步的说明
 * @param from 源分支
 * @param current_branch 当前分支，detached HEAD 时为空
 * @param unborn 当前分支还没有提交，检查仓库时和当前分支一起查的
 * @param has_origin 有没有 origin
 * @returns - start_point: 新建的起点；在当前位置新建时不返回
 *          - error: 确定不了起点的原因，有它时不新建
 *          - unsynced: 源分支本地和远端不同步的说明
 */
function resolveStartPoint(
  from: string | undefined,
  current_branch: string,
  unborn: boolean,
  has_origin: boolean,
): { start_point?: string; error?: string; unsynced?: string } {
  // 源分支就是还没有提交的当前分支：本地分支和同名标签都不会有，只看远端；远端有就从远端建，不然在当前位置新建
  if (from && from === current_branch && unborn) {
    if (has_origin && getRemoteBranchState(from).remote) return { start_point: `refs/remotes/origin/${from}` }
    return {}
  }
  const source_branch = from || getDefaultBranch()
  for (const name of source_branch ? [source_branch] : FALLBACK_DEFAULT_BRANCHES) {
    const state = getBranchState(name)
    if (state.local) return { start_point: `refs/heads/${name}`, unsynced: describeUnsynced(name, state) }
    if (state.remote) return { start_point: `refs/remotes/origin/${name}` }
    // 只有显式给定的来源才回退到同名标签
    if (!from) continue
    const tag_state = getTagState(from)
    if (tag_state.local) return { start_point: `refs/tags/${from}` }
    if (tag_state.remote) return { error: `无法获取来源分支信息：远端有${from}标签，拉取到本地失败` }
    const unreachable = state.unreachable || tag_state.unreachable
    return { error: unreachable ? `无法获取来源分支信息：本地没有${from}分支或标签，远端没连上` : `无法获取来源分支信息：本地和远端都没有${from}分支或标签` }
  }
  // 都找不到：空仓库没有能当起点的提交，在当前位置新建
  if (unborn) return {}
  return { error: '未提供来源分支也无法获取默认分支信息' }
}

/**
 * 流程切换分支技能，切换到新分支，存在直接切换，不存在切换+创建
 * - 规则约定，对整个执行过程持续生效：读 rules 得到规则（路径就读文件，读取异常记进异常信息，不阻断），和上下文里已加载的全局、项目、路径规则中与这次切分支相关的部分合并，冲突时按 rules>路径规则>项目规则>全局规则取优先级高的；下面每一步都是默认做法，规则与默认一致照常执行，不一致以规则为准并记进异常信息，无法判断的按默认执行并记进异常信息
 * - 先判断是否是git 仓库，不是则报错直接返回
 * - 判断切换的分支是否传入，不传入则报错返回
 * - 当前分支就是目标时，记已切换和无需切换的原因，直接返回。分支不同时才查目标的本地和远端状态
 * - 目标已有时切换到该分支，仅在本地与远端都有且缺少跟随时补设 upstream
 * - 本地无目标且远端无目标或不可达时，按 resolveStartPoint 确定起点并新建
 * - 实际切换或新建成功后才列带过去的文件。失败时结果数据只保留状态与已知目标
 * - 只按字段给，不另写执行过程。补充最多一两句，没有就省略
 * @mark 这里说明一下，代码逻辑是体现一个事件的执行逻辑，真实的agent模型的思考、调用和执行的方式会有所不同，正文中应该是从代码的逻辑中总结出的符合模型执行逻辑的内容，而不是照搬逻辑
 * @param to 切换的新分支。必传，不传报错
 * @param from 切换的源分支，可以写分支或标签，同名时按分支；只在本地和远端都没有目标分支、需要新建时用到；默认当前仓库默认分支，没有默认分支，则判断是否是main｜master
 * @param rules 对这次切分支的要求，文件路径或内容，可以给多个；没有传入则只有上下文里已加载的规则参与
 * @returns 返回是否执行成功；结果数据里有切换状态、新建用的起点、目标分支、带过去的没提交的文件、切换前目标分支在本地和远端的状态
 */
export default async function flowSwitchBranch(to: string, from?: string, rules?: string | string[]): Promise<ISkillResult<IFlowBranchSwitchResult>> {
  const res: IFlowBranchSwitchResult = { status: EFlowBranchSwitchStatus.NOT_SWITCHED }
  // 所有不阻塞的异常信息
  const all_errors: string[] = []
  // 规则约定：定出规则列表并让它对后面的整个过程持续生效，读取异常不阻断
  const { rule_list, errors: rule_errors } = parseRuleList(rules)
  if (rule_errors.length) all_errors.push(...rule_errors)
  applyRuleList(rule_list, all_errors)

  // 1、不在 git 仓库里没有分支可切
  if (!isGitRepo()) return generateSkillResult(res, false, ['当前仓库不是git仓库，无法切换分支', ...all_errors].join('\n'))
  const repo_root = getRepoRoot()
  // 2、没给目标分支
  if (!to) return generateSkillResult(res, false, ['请提供要切换到哪个分支', ...all_errors].join('\n'))
  res.to = to
  // 3、已在目标分支时直接返回；同一次查当前分支有没有提交，新建起点时用
  const current_branch = getCurrentBranch()
  const unborn = isUnbornBranch()
  if (current_branch === to) {
    res.status = EFlowBranchSwitchStatus.SWITCHED
    return generateSkillResult(res, true, ['当前处于目标分支上，无需切换', ...all_errors].join('\n'))
  }
  // 4、查目标分支在切换前的状态
  const remote_url = getRemoteUrl()
  const state = getBranchState(to)
  if (!remote_url) all_errors.push('没有远端 origin，只按本地处理')
  else if (state.unreachable) all_errors.push('远端连不上，只按本地处理')

  if (state.local || state.remote) {
    // 5、目标分支已经有了，用不到源分支：本地有就切过去，本地没有就从 origin/<分支> 建本地分支并跟随它；不覆盖本地被忽略的文件，submodule 跟着切
    const { success, errors = [] } = switchBranch(to, true, true, true)
    if (!success) return generateSkillResult(res, false, [`切换到${to}分支失败`, ...errors, ...all_errors].join('\n'))
    res.status = EFlowBranchSwitchStatus.SWITCHED
    // 本地已有的分支，远端也有同名分支、还没设跟随时补上；设不上不阻塞
    if (state.local && state.remote && !getUpstream(to)) {
      const { success: tracked, errors: track_errors = [] } = setUpstream(to)
      if (!tracked) all_errors.push(`${to}分支跟随 origin/${to} 失败`, ...track_errors)
    }
  } else {
    // 6、本地和远端都没有（远端连不上也算），先定出源分支，再从源分支新建
    const { start_point, error, unsynced } = resolveStartPoint(from, current_branch, unborn, Boolean(remote_url))
    if (error) return generateSkillResult(res, false, [error, ...all_errors].join('\n'))
    if (unsynced) all_errors.push(unsynced)
    const { success, errors = [] } = createBranch(to, start_point)
    if (!success) return generateSkillResult(res, false, [`新建并切换到${to}分支失败`, ...errors, ...all_errors].join('\n'))
    res.status = EFlowBranchSwitchStatus.CREATED
    if (start_point) res.from = start_point
  }

  // 7、切换成功后，新分支上没提交的文件都是跟着带过来的：按新分支的 .gitignore 判断
  const uncommitted_files = [...new Set([...listChanged(undefined, repo_root), ...listUntracked(undefined, repo_root)])]
  if (uncommitted_files.length) res.uncommitted_files = uncommitted_files
  // 8、有 origin 时带上切换前查到的目标分支状态
  if (remote_url) res.remote_state = state
  return generateSkillResult(res, true, all_errors.join('\n') || undefined)
}
