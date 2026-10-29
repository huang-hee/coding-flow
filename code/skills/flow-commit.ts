/** 流程提交技能，按文件范围把改动提交到目标分支，提交信息由技能汇总 */
import { ISkillResult } from '../types/skill'
import { EImplementType } from '../types/common'
import { EFlowCommitStatus, IBranchStateInfo, ICommitSummaryInfo, IFileChangeItem, IFlowCommitResult } from '../types/operate-git'
import { generateSkillResult, resolveFileContent } from './common'

// 下面列文件的命令输出的都是相对仓库根目录的路径；都加 -z 按 NUL 分隔，配合 core.quotepath=false 让非 ASCII 路径原样输出，文件名里有空格、引号、换行也不会被转义或拆错
// 暂存、提交、读改动都在仓库根目录执行（git -C <仓库根>），清单按独立参数逐个传，不拼成一个字符串

/**
 * 判断当前目录在不在 git 仓库里：git rev-parse --is-inside-work-tree，不在仓库里命令报错，返回false
 * @returns 返回结果，true 在git仓库里 false 不在git仓库里
 * */
declare function isGitRepo(): boolean

/**
 * 取当前分支：git branch --show-current，
 * 处于 detached HEAD 时取到空
 * @returns 当前仓库所在分支
 */
declare function getCurrentBranch(): string

/**
 * 判断当前分支是不是尚无提交：git rev-parse --verify --quiet HEAD 没有输出
 *  - 新仓库、克隆的空仓库、--orphan 建的分支都是：HEAD 指向的分支引用要第一次提交才建出来
 *  - 从其他分支拉出来的新分支已经指向起点提交，不算
 * @returns true 当前分支尚无提交
 */
declare function isUnbornBranch(): boolean

/**
 * 取分支在本地和远端 origin 的状态：
 *  - 本地：git rev-parse --verify --quiet refs/heads/<分支>
 *  - 远端：没有 origin（git remote get-url origin 报错）时不查；有 origin 就 git ls-remote --heads origin <分支>，连不上时 unreachable 为 true
 *  - 远端有这个分支时 git fetch origin <分支>，更新远端跟踪分支，只动 refs/remotes，不动工作区；本地没有的，git switch 靠它认出远端分支、自动建跟踪分支
 *  - 两边都有时 git rev-list --left-right --count <分支>...origin/<分支>，左边是本地领先数，右边是本地落后数
 * @param branch 分支名称
 * @returns 分支状态
 */
declare function getBranchState(branch: string): IBranchStateInfo

/**
 * 取已跟踪文件相对 HEAD 的净改动，包括修改、删除、只改权限、重命名、暂存了的新文件：git --literal-pathspecs -c core.quotepath=false diff HEAD --name-only --no-renames -z [-- <范围>]
 *  - 工作区直接和 HEAD 比，改了又改回去的不在结果里，不管中间有没有暂存过；未跟踪的新文件不在结果里，见 listUntracked
 *  - --no-renames 关掉重命名检测：默认只输出重命名后的新路径，旧路径的删除会漏掉，提交后新旧两份文件同时留在 HEAD 里
 *  - 给了范围才带 -- <范围>，按 git 路径规格匹配：相对当前目录，./ 前缀照样认，目录匹配下面所有文件，src/order 不会匹配 src/orderList.js；--literal-pathspecs 按字面匹配，* ? [] 不当通配符
 *  - 当前分支尚无提交时改用 git -c core.quotepath=false ls-files --cached --full-name -z [-- <范围>]，已跟踪的全部算新增
 * @param scope 文件范围，不给就取全部
 * @returns 相对仓库根目录的路径列表
 */
declare function listChanged(scope?: string[]): string[]

/**
 * 取未跟踪的新文件，展开到具体文件：git --literal-pathspecs -c core.quotepath=false ls-files --others --exclude-standard --full-name -z [-- <范围>]
 *  - --full-name 让子目录里跑也输出相对仓库根目录的路径；--exclude-standard 跳过 .gitignore 里忽略的
 *  - 范围的匹配规则同 listChanged
 * @param scope 文件范围，不给就取全部
 * @returns 相对仓库根目录的路径列表
 */
declare function listUntracked(scope?: string[]): string[]

/**
 * 取已暂存删除（git status 显示为 D 的）、磁盘上还在的文件：先取已暂存的删除 git --literal-pathspecs -c core.quotepath=false diff --cached --name-only --diff-filter=D --no-renames -z，再在仓库根目录逐个看磁盘上还在不在
 *  - 这些是 git rm --cached 取消跟踪的，或者 git rm 之后又建了同名文件；写进了 .gitignore 的同样算，不在未跟踪文件里，所以不能从未跟踪文件里挑
 *  - --no-renames 同 listChanged：暂存了内容相同的新文件时，删除会被认成重命名而漏掉
 *  - 当前分支尚无提交时暂存区里不会有删除，返回空
 * @returns 相对仓库根目录的路径列表
 */
declare function listUnIndexed(): string[]

/**
 * 切到目标分支：git switch <分支>:
 *  - 工作区和暂存区的改动跟着带过去；
 *  - 本地没有、远端有时自动建跟踪 origin/<分支> 的本地分支；
 *  - 切换不成功时，记录异常信息
 * @param branch 需要切换到哪个分支
 * @returns 返回切换结果
 *            - success:true 切换成功；false 切换失败
 *            - errors: 切换过程产生的异常信息
 */
declare function switchBranch(branch: string): { success: boolean; errors?: string[] }

/**
 * 读清单里每个文件相对基线的改动：在仓库根目录 git diff HEAD -- <清单>
 *  - diff 里没有输出的直接读文件内容：未跟踪的新文件不在 HEAD 里，任何 diff 都看不见它
 *  - 当前分支尚无提交时没有 HEAD 可比，git diff HEAD 会报错，都直接读文件内容；带路径提交按工作区提交，读到的就是要提交的内容
 * @param list 文件清单
 * @returns 每个文件的改动
 */
declare function readChanges(list: string[]): IFileChangeItem[]

/**
 * 模型判断：按改动内容判提交类型
 * @param changes 每个文件的改动
 * @returns 提交类型；判不出或判出多个时返回 undefined
 */
declare function judgeCommitType(changes: IFileChangeItem[]): EImplementType | undefined

/**
 * 模型判断：按改动内容汇总提交信息
 *  - 简述不超过 64 个字符，不含类型前缀
 *  - 清单里是几件不相干的改动时不拆成多次提交，在正文里分条列出每件是什么、做了什么
 * @param changes 每个文件的改动
 * @returns 提交信息的简述和正文
 */
declare function summarizeCommit(changes: IFileChangeItem[]): ICommitSummaryInfo

/**
 * 模型判断：从给定的提交信息里整理出类型、简述和正文，不看分支名和改动内容
 *  - 简述不超过 64 个字符，不含类型前缀；放不下的内容进正文
 * @param message 提交信息内容
 * @returns 类型，以及提交信息的简述和正文
 */
declare function parseCommitMessage(message: string): { type: EImplementType } & ICommitSummaryInfo

/**
 * 取提交人：git config user.name、git config user.email
 * @returns 返回提交人
 *            - name: 提交人名字
 *            - email: 提交人邮箱
 */
declare function getGitUser(): { name: string; email: string }

/**
 * 暂存未跟踪的新文件：在仓库根目录 git --literal-pathspecs add -- <文件>:
 *  - 一次性批量 add，不逐条 add：逐条会在中途失败时留下一个半暂存的仓库；
 *  - 只 add 新文件：已经 git rm 掉的文件既不在暂存区也不在磁盘上，add 它会报「路径规格未匹配任何文件」；
 *  - 暂存不成功时，记录异常信息
 * @param list 未跟踪的新文件
 * @returns 返回暂存结果
 *            - success:true 暂存成功；false 暂存失败
 *            - errors: 暂存过程产生的异常信息
 */
declare function stageFiles(list: string[]): { success: boolean; errors?: string[] }

/**
 * 只提交清单里的文件：在仓库根目录 git --literal-pathspecs commit -F - -- <清单>:
 *  - 带路径提交按这些路径在工作区的当前状态提交：已跟踪文件的修改、删除不用先暂存；
 *  - 暂存区里清单之外的文件不会进这次提交，原样留在暂存区；暂存了一半的文件也是整份提交；
 *  - 提交不成功时，记录异常信息
 * @param message 完整提交信息
 * @param list 文件清单
 * @returns 返回提交结果
 *            - commit_id: 提交生成的 commit_id，提交失败时没有
 *            - errors: 提交过程产生的异常信息
 */
declare function commit(message: string, list: string[]): { commit_id?: string; errors?: string[] }

/**
 * 模型交互：把提交结果告诉用户，问要不要推送到远端；在子 agent 里问不了用户时按不推送处理
 *  - 没有 origin、远端连不上时不调用，直接按不推送处理
 * @param message 完整提交信息
 * @param commit_id 提交生成的 commit_id
 * @returns 用户选择推送返回 true，否则返回 false
 */
declare function askPush(message: string, commit_id: string): boolean

/**
 * 推送到远端：git push -u origin <分支>:
 *  - 远端没有这个分支时自动新建，并设好上游；
 *  - 调用者没强调则不加 --no-verify，被 pre-push hook 拦下也算推送不成功；
 *  - 推送不成功时，记录异常信息
 * @param branch 需要推送的分支
 * @returns 返回推送结果
 *            - success:true 推送成功；false 推送失败
 *            - errors: 推送过程产生的异常信息
 */
declare function push(branch: string): { success: boolean; errors?: string[] }

/**
 * 取远端地址：git remote get-url origin
 * @returns 远端地址；没有 origin 时返回 undefined
 */
declare function getRemoteUrl(): string | undefined

/**
 * 取远端 origin 的默认分支：git ls-remote --symref origin HEAD，第一行 ref: refs/heads/<分支> 里的分支名
 * @returns 默认分支名；取不到时返回 undefined
 */
declare function getDefaultBranch(): string | undefined

/**
 * 从分支名定类型：按 / 切，第一段在类型表里就返回它
 * @param branch 分支名称
 * @returns 提交类型；第一段不在类型表里时返回 undefined
 */
function typeFromBranch(branch: string): EImplementType | undefined {
  const head = branch.split('/')[0]
  return (Object.values(EImplementType) as string[]).includes(head) ? (head as EImplementType) : undefined
}

/**
 * 拼出完整提交信息：首行 <类型>: <简述>，正文可选，最后一行 Committed-by: ${GIT用户名}<${GIT用户邮箱}>
 * @param type 提交类型
 * @param summary 提交信息的简述和正文
 * @returns 完整提交信息
 */
function buildMessage(type: EImplementType, summary: ICommitSummaryInfo): string {
  const { name, email } = getGitUser()
  // 最后一行署名，署名之后不再加任何内容，包括模型身份信息这类署名
  const trailers = `Committed-by: ${name}<${email}>`
  return [`${type}: ${summary.summary}`, summary.body, trailers].filter(Boolean).join('\n\n')
}

/**
 * 把远端地址换成网页地址：scp 写法 git@host:owner/repo.git 和 URL 写法 https://host/owner/repo.git、ssh://git@host:22/owner/repo.git 都换成 https://host/owner/repo
 *  - 地址里带的账号、令牌不进网页地址
 *  - ssh 的端口不是网页端口，丢掉
 * @param remote 远端地址
 * @returns 网页地址；认不出地址写法时返回 undefined
 */
function toWebUrl(remote: string): string | undefined {
  // scp 写法
  const scp = remote.match(/^[^@/]+@([^:/]+):(.+?)(?:\.git)?\/?$/)
  if (scp) return `https://${scp[1]}/${scp[2]}`
  // URL 写法
  try {
    const url = new URL(remote)
    const host = url.protocol.startsWith('http') ? url.host : url.hostname
    return `https://${host}${url.pathname.replace(/\/$/, '').replace(/\.git$/, '')}`
  } catch {
    return undefined
  }
}

/**
 * 取发起合并请求的链接：按远端地址认托管平台
 *  - GitHub 拼 /compare/<分支>?expand=1，GitLab 拼 /-/merge_requests/new?merge_request[source_branch]=<分支>
 *  - 自建的按域名里带 github、gitlab 认
 *  - 分支名按 URL 片段编码（encodeURIComponent），/ # + & % 都编：feat/order-export → feat%2Forder-export，fix#12 → fix%2312；# 不编会被当成锚点截断，+、& 不编在查询参数里会被解成空格、截断参数
 *  - 推送的是远端默认分支时不给：合并请求是把别的分支合进默认分支，默认分支自己没有可发起的合并请求
 * @param branch 分支
 * @returns 合并请求链接；没有远端、认不出平台、推送的是远端默认分支时返回 undefined
 */
function getPullRequestLink(branch: string): string | undefined {
  if (branch === getDefaultBranch()) return undefined
  const remote = getRemoteUrl()
  const web = remote && toWebUrl(remote)
  if (!web) return undefined
  const host = new URL(web).hostname
  const name = encodeURIComponent(branch)
  if (host.includes('github')) return `${web}/compare/${name}?expand=1`
  if (host.includes('gitlab')) return `${web}/-/merge_requests/new?merge_request[source_branch]=${name}`
  return undefined
}

/**
 * coding-flow 流程提交和推送GIT代码到仓库：
 *  - 判断是否是git仓库，不是则直接返回结果：未提交，当前仓库不是git仓库，无法提交
 *  - 判断分支是否可操作，当前分支和需要操作的分支一致，则继续，不一致则判断：
 *    - 判断目标分支在本地和远端的状态，切不切分支都判断：
 *      - 本地和远端都没有，直接返回结果：未提交，分支不存在，请先创建分支
 *      - 目标分支是当前分支、且尚无提交（新仓库、克隆的空仓库、--orphan 建的分支），本地查不到不算不存在，第一次提交时建出分支；远端已有这个分支则直接返回结果：未提交，请先手动同步远端；照常提交会和远端各起一段历史，推送被拒
 *      - 本地没有、远端有，切分支时从远端建本地分支
 *      - 只落后，直接返回结果：未提交，请先手动同步远端；照常提交的话推送会被远端拒绝
 *      - 已经分叉，直接返回结果：未提交，请先手动合并远端；合并可能冲突，冲突要看内容来解决，不自动处理
 *      - 有远端但连不上不阻塞，提交是本地操作，异常信息里提示无法获取远端分支状态；没有远端的纯本地仓库不查远端
 *    - 传递了files参数，判断files之外是否还有其他文件改动：
 *      - 有，不允许切换分支操作，返回结果：未提交，当前分支存在其他待提交文件，请先提交当前分支相关的改动后切换到branch分支；
 *      - 没有，切换分支后，执行提交
 *    - files为空并且当前分支不是操作分支时，不允许切换分支操作，返回结果：未提交，当前分支与要操作的分支不一致，请先手动提交当前分支相关的改动后切换到branch分支；
 *    - 切换分支出现任何异常，都不继续处理，而是直接返回异常信息
 *  - 获取改动的文件列表：
 *    - files为空，则获取所有文件改动
 *    - 从files 列表中 获取 在暂存区和改动文件区的文件，如果files传入的是目录而非文件，则匹配在暂存区和改动文件区里匹配目录下的所有文件
 *    - 得到的最终文件列表中去除没有发生改动的文件，只保留有改动，新增、删除的文件
 *    - 已暂存删除、磁盘上还在的文件（git rm --cached 取消跟踪的，或 git rm 后又建了同名文件，写进了 .gitignore 的也算）不提交，原样留着，异常信息里提示；带路径提交会把它们重新加回仓库
 *  - 定类型和提交message，约定如下：
 *    - 没给提交信息时，类型只会有一个，是EImplementType枚举中的一员，如果能根据分支名拿到则用分支上的类型，不能则根据改动内容推导，推导多个类型则以feat为准
 *    - 提交信息首行：`<类型>: <简述>`，简介不超过 64 个字符，64字符限制不包括`<类型>`文本
 *    - 正文可选，为本次改动做了什么
 *    - 给了提交信息（文件路径或内容）就从它整理出类型、简述和正文，不看分支名和改动；读不到按没给处理
 *  - 暂存要提交的未跟踪新文件，一次性暂存，不逐条add；已跟踪文件的修改、删除，带路径提交时直接按工作区提交，不用先暂存
 *  - 提交并返回结果，询问是否推送和提供PR链接
 *      - 没有 origin、远端连不上时不询问，按不推送处理
 *      - 如果选择确认，则推送，推送成功之后才生成PR链接，不提前生成
 *      - 如果选择否，则直接返回结果信息
 *  - 返回结果信息：完整的提交信息、状态、提交ID、异常信息、PR链接
 *
 * @param files 需要提交的文件路径列表 没有传入则以当前目录下所有的改动的文件作为参数
 * @param branch 需要提交的分支 没有传入则以当前分支作为提交的分支
 * @param message 提交信息，文件路径或内容；没有传入则按改动内容汇总
 * @returns 返回是否执行成功；结果数据里有完整的提交信息、状态、提交ID、异常信息、PR链接、以及过程中的异常信息
 */
export default async function flowCommit(files?: string[], branch?: string, message?: string): Promise<ISkillResult<IFlowCommitResult>> {
  const res: IFlowCommitResult = { status: EFlowCommitStatus.NOT_COMMITTED }
  // 1、不在 git 仓库里没有可提交的地方
  if (!isGitRepo()) return generateSkillResult(res, false, '当前仓库不是git仓库，无法提交')

  // 2、获取全部改动：已跟踪文件的净改动，加上未跟踪的新文件
  const untracked = listUntracked()
  const all_changed = [...new Set([...listChanged(), ...untracked])]
  // 已暂存删除、磁盘上还在的文件
  const un_indexed = listUnIndexed()

  // 3、定出要提交的文件清单，后面几步都用这份清单：没给范围用全部改动，给了范围交给 git 匹配
  const scope = files ?? []
  const has_scope = scope.length > 0
  const scoped = has_scope ? [...new Set([...listChanged(scope), ...listUntracked(scope)])] : all_changed
  const list = scoped.filter((file) => !un_indexed.includes(file))
  // 所有异常信息
  const all_errors: string[] = []
  // 已暂存删除、磁盘上还在的不提交，原样留着
  const skipped = scoped.filter((file) => un_indexed.includes(file))
  if (skipped.length) all_errors.push(`以下文件已暂存删除、但还在磁盘上，带路径提交会把它们重新加回仓库，这次没提交，原样留着：${skipped.join('、')}`)
  // 范围里匹配不到任何改动的路径
  const unmatched = scope.filter((item) => !listChanged([item]).length && !listUntracked([item]).length)
  if (unmatched.length) all_errors.push(`以下文件没有改动，已跳过：${unmatched.join('、')}`)
  if (!list.length) return generateSkillResult(res, false, ['没有要提交的改动', ...all_errors].join('\n'))

  // 4、确认分支：没给目标分支就提交到当前分支
  const current = getCurrentBranch()
  if (!current) return generateSkillResult(res, false, '当前分支不存在（处于 detached HEAD），请先创建分支')
  const target = branch || current

  // 5、判断目标分支在本地和远端的状态，切不切分支都要判断
  const state = getBranchState(target)
  // 当前分支尚无提交：分支引用要第一次提交才建出来，本地查不到不算分支不存在
  const unborn = target === current && isUnbornBranch()
  // 远端已有这个分支，照常提交会和远端各起一段历史，推送被拒
  if (unborn && state.remote) return generateSkillResult(res, false, `本地${target}分支尚无提交，远端已有这个分支，请先手动同步远端`)
  if (!unborn && !state.local && !state.remote) {
    // 本地和远端都没有，不自动新建
    const reason = state.unreachable ? `本地没有${target}分支，远端没连上，确认不了远端有没有` : `${target}分支不存在，请先创建分支`
    return generateSkillResult(res, false, reason)
  }
  if (state.behind) {
    // 已经分叉，合并可能冲突，冲突要看内容来解决，不自动处理
    if (state.ahead)
      return generateSkillResult(res, false, `本地${target}分支落后远端 ${state.behind} 个提交，同时领先 ${state.ahead} 个，已经分叉，请先手动合并远端`)
    // 只落后，照常提交的话推送会被远端拒绝
    return generateSkillResult(res, false, `本地${target}分支落后远端 ${state.behind} 个提交，请先手动同步远端`)
  }
  // 远端没连上不阻塞，提交是本地操作
  if (state.unreachable) all_errors.push('远端没连上，无法获取远端分支状态')

  // 6、目标分支不是当前分支时切过去
  if (target !== current) {
    // 没给范围不切分支，全部改动都会被带过去
    if (!has_scope) return generateSkillResult(res, false, `当前分支与要操作的分支不一致，请先手动提交当前分支相关的改动后切换到${target}分支`)
    // 范围之外还有改动不切分支，切过去会一起带走
    if (all_changed.some((file) => !list.includes(file)))
      return generateSkillResult(res, false, `当前分支存在其他待提交文件，请先提交当前分支相关的改动后切换到${target}分支`)
    // 切换出任何异常都直接返回
    const { success: switched, errors: switch_errors = [] } = switchBranch(target)
    if (!switched) return generateSkillResult(res, false, [`切换到${target}分支失败`, ...switch_errors].join('\n'))
  }

  // 7、汇总提交信息：给了提交信息就从它整理类型、简述和正文，读不到按没给处理；没给时类型按分支名第一段、其次按改动内容判，都判不出用 feat，简述和正文按改动汇总
  const { content: given_message, errors: message_errors } = resolveFileContent(message)
  if (message_errors.length) all_errors.push(...message_errors)
  let commit_message: string
  if (given_message) {
    const { type, ...summary } = parseCommitMessage(given_message)
    commit_message = buildMessage(type, summary)
  } else {
    const changes = readChanges(list)
    const type = typeFromBranch(target) ?? judgeCommitType(changes) ?? EImplementType.FEAT
    commit_message = buildMessage(type, summarizeCommit(changes))
  }

  // 8、暂存未跟踪的新文件，已跟踪的修改、删除带路径提交时直接提交
  const new_files = list.filter((file) => untracked.includes(file))
  if (new_files.length) {
    const { success: staged, errors: stage_errors = [] } = stageFiles(new_files)
    if (!staged) return generateSkillResult(res, false, ['暂存失败', ...stage_errors, ...all_errors].join('\n'))
  }

  // 9、只提交清单里的文件，失败时不扩大范围、不重试、不回退
  const { commit_id, errors: commit_errors = [] } = commit(commit_message, list)
  if (!commit_id) return generateSkillResult(res, false, ['提交失败', ...commit_errors, ...all_errors].join('\n'))
  // 组装结果数据
  res.status = EFlowCommitStatus.COMMITTED
  res.message = commit_message
  res.commit_id = commit_id

  // 10、问用户要不要推送：没有 origin、远端连不上时不问；推送成功带上合并请求链接，推送失败不影响已经完成的提交
  if (getRemoteUrl() && !state.unreachable && askPush(commit_message, commit_id)) {
    const { success: pushed, errors: push_errors = [] } = push(target)
    if (pushed) {
      res.status = EFlowCommitStatus.PUSHED
      const pr_link = getPullRequestLink(target)
      if (pr_link) res.pr_link = pr_link
    } else all_errors.push('推送失败', ...push_errors)
  }
  return generateSkillResult(res, true, all_errors.join('\n') || undefined)
}
