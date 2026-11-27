/**
 * @module 技能函数需要用得到通用能力
 */

import { dirname } from 'node:path'
import { accessSync, existsSync, PathLike, readFileSync, statSync, writeFileSync, constants } from 'node:fs'
import { IRuleItem } from '../types/common'
import { ISkillResult } from '../types/skill'
import { IBranchStateInfo } from '../types/operate-git'

/**
 * 读取文件内容函数
 * @param file_path 文件路径
 * @param encoding 编码
 * @returns 文件内容
 * @throws 会抛出文件路径不存在，无读取权限等异常
 */
export const readFileContent = (file_path: PathLike, encoding: BufferEncoding = 'utf8'): string => {
  return readFileSync(file_path, encoding)
}

/**
 * 写入文件内容函数，直接覆盖写回原文件，不删掉再新建，也不新建临时文件顶替它
 * @param file_path 文件路径
 * @param content 文件内容
 * @param encoding 编码
 * @throws 会抛出无写入权限、磁盘已满等异常
 */
export const writeFileContent = (file_path: PathLike, content: string, encoding: BufferEncoding = 'utf8'): void => {
  writeFileSync(file_path, content, encoding)
}

/**
 * 判断给的文件路径内容是不是合法路径值：按当前系统的命名规则逐段校验写法，可以是目录或者文件也可能是一段文本；不看存不存在、能不能写
 *  - 先看值是不是在表达一个路径（文件或目录），而不是内容本身；是内容（比如一段正文、一句描述）直接返回 false
 *  - 所有系统：不能是空串或只有空白，不能是空字符
 *  - Windows 再看根（盘符、UNC 前缀）之后的每一段，. 和 .. 跳过：
 *    - 不能含 <>:"|?* 和 1~31 的控制字符；/ 和 \ 是分隔符，拆段后不会留在段里
 *    - 不能是保留设备名 CON、PRN、AUX、NUL、COM1~9、LPT1~9，COM、LPT 后接 ¹²³ 也算，带扩展名同样不行，比如 NUL.txt
 *    - 不能以空格或点结尾
 *  - 段长和总长的上限跟文件系统走
 * @param value 文件路径字符串
 * @returns 有效路径返回 true，不传或者传的不是有效路径则返回false
 */
export declare function isLegalFilePath(value: string): boolean

/**
 * 判断文件可不可写，只检查，不读内容也不写入
 *  - 路径不存在：向上找到最近的存在的目录，最多到根目录，找不到或没有写权限都不可写
 *  - 路径存在且是文件：看文件有没有写权限
 *  - 路径存在且是目录：看目录有没有写权限
 * @param value 文件路径
 * @returns 返回是否可写：true可写，false不可写
 */
export function canWrite(value: string): boolean {
  // 路径不存在就向上找最近的存在的目录，dirname 到根目录时返回自身，说明到顶了还没找到
  let target = value
  while (!existsSync(target)) {
    const parent = dirname(target)
    if (parent === target) return false
    target = parent
  }
  try {
    if (target !== value && !statSync(target).isDirectory()) return false
    accessSync(target, target === value ? constants.W_OK : constants.W_OK | constants.X_OK)
    return true
  } catch {
    return false
  }
}

interface IResolveFileContentOptions {
  /** 只接受非空的普通文件，并返回实际读到的文件路径 */
  strict_file?: true
}

/**
 * 读取传入参数，参数可能是路径或者文件内容，也可能是两者的列表
 * 是路径就读文件内容；路径不存在、不是文件、没有读权限、内容为空，都按没给处理返回 undefined；不是路径就当作内容本身
 * @param file 文件路径或文件内容参数，可传递单个，也可传递列表
 * @param options 启用严格文件读取时，不是普通文件或内容为空都会记录异常，并返回成功读取的文件路径
 * @returns 文件内容和过程产生的异常信息
 */
export function resolveFileContent(file?: string | string[], options?: IResolveFileContentOptions): { content?: string; errors: string[]; paths?: string[] } {
  // 把参数解析成数组统一处理
  const values = Array.isArray(file) ? file : [file]
  const contents: string[] = []
  const errors: string[] = []
  const paths: string[] = []
  // 这里在for里try catch 是为了把所有数据都处理完，来获取完整的异常信息
  if (values.length > 0) {
    // 存在则获取内容
    for (const value of values) {
      if (value && (!options?.strict_file || value.trim())) {
        try {
          // 如果是文件路径，则读取文件内容，否则直接使用
          const is_path = isLegalFilePath(value)
          if (is_path && options?.strict_file && !statSync(value).isFile()) {
            throw new Error(`不是文件：${value}`)
          }
          const file_content = is_path ? readFileContent(value) : value
          if (is_path && options?.strict_file) {
            if (!file_content.trim()) throw new Error(`文件内容为空：${value}`)
            paths.push(value)
          }
          // 获取到内容则放进内容列表，最后按换行拼接，第一段前面不加换行
          if (file_content) contents.push(file_content)
        } catch (err) {
          errors.push((err as unknown as { message: string }).message)
        }
      }
    }
  }
  // 返回参数，没有内容按没给处理
  return { content: contents.join('\n') || undefined, errors, ...(paths.length > 0 ? { paths } : {}) }
}

/**
 * 判断异常是不是写入中途被打断，比如用户中断执行、进程被终止，由宿主环境给出
 * @param err 捕获到的异常
 * @returns 是写入中途被打断返回 true
 */
export declare function isInterrupted(err: unknown): boolean

/**
 * 模型解析：得到本次要遵循的规则列表，每条标上来源；
 * 由上下文里已加载的规则文件（全局、项目、路径加载）、传入的rules参数里的内容、content里带的要求中和这次执行相关的部分合并得到；和这次执行无关的不并入也不记录，不算无法判断；
 * 存在冲突时按以下优先级覆盖，只返回生效的：rules参数内容>content里带的要求>路径加载规则>项目规则>全局规则
 *     - 规则文件已在上下文里，不用再读取；路径规则在读写匹配的文件时才加载进来
 *     - 传了规则时，先调用resolveFileContent读取到规则内容，再解析得到要求列表，解析过程不能因为产生异常就把已经解析的规则丢失
 *     - 传了content时，从中提取它带的要求：只提取对执行事项的约束和要求，比如格式、风格、命名、字段顺序、改动范围、遵循规范、验证|测试要求这类怎么做的限制；执行事项本身不作为要求
 *       - 执行事项：内容中提到的要执行的事情本身
 *       - 内容里明确不做、或者可以不做的部分（比如：可以[不做|省略|不写|不展示|不改|不验证|不CR|不测试]），也作为要求提取
 *     - 没传、没有内容或者读取文件内容失败时只用已加载规则文件里的相关要求，不阻断执行；读取传入规则时的异常记进 errors
 * @param rules 规则文件路径或文件内容参数，可传递单个，也可传递列表
 * @param content 已读取的内容，从中提取它带的要求；内容本身就是要写进文件的正文时不传
 * @param options 传给 resolveFileContent 的文件读取选项
 * @returns - rule_list: 生效的规则列表，每条带上来源
 *          - errors: 读取传入规则时产生的异常信息
 */
export declare function parseRuleList(
  rules?: string | string[],
  content?: string,
  options?: IResolveFileContentOptions,
): { rule_list: IRuleItem[]; errors: string[] }

/**
 * 模型行为：让规则列表在当前技能的整个执行生命过程中持续生效，从解析完成到执行结束每一步都按这份列表来，执行完后失效；执行中新加载进上下文的规则（比如读写文件时按路径加载的）按同一条优先级链并入。
 * 技能里写的做法都是没有任何规则和要求时的默认做法，规则可以覆盖：
 *  - 与默认做法一致 → 照常执行，不做处理
 *  - 与默认做法不一致 → 以规则为准，并往 errors 记一条：以下规则与默认做法不一致，已按规则执行：<冲突的规则>
 *  - 无法判断是否一致、是否适用、适用范围模糊、描述不清晰 → 按默认做法执行，并往 errors 记一条：以下规则无法确定是否适用，已按默认做法执行：<无法判断的规则>
 *  - 只在规则明确要求时才改变做法，规则没有明确说到的照默认做法执行；哪些做法不能被顺带改掉，由各技能写明
 *  - 上面两类记录记在哪可以由各技能写明，没写明的往 errors 记
 * @param rule_list 规则列表，parseRuleList 的结果
 * @param errors 异常列表，技能没写明记在哪的记录往里写
 */
export declare function applyRuleList(rule_list: IRuleItem[], errors: string[]): void

/**
 * 生成技能调用执行后的额外数据
 * @param skill_execution_context 技能执行过程上下文，上下文是agent执行中能拿到的数据，不需要额外逻辑获取，类型我不清楚
 * @returns 不在返回数据中的其他数据，对用户或者后续agent运行有帮助的数据
 */
export declare function getSkillExecutedExtraData(skill_execution_context: unknown): unknown

/**
 * 函数执行上下文，这里仅仅作为一个变量代表，实际上是agent调用skill过程产生的数据
 */
export let skill_execution_context: unknown = undefined

/**
 * 生成skill函数执行结果数据
 * @param success 是否执行成功，可以作为唯一凭证，
 * @param data 执行结果
 * @param reason 执行过程异常数据，一般在执行失败返回，偶尔执行成功也会返回过程中的非阻塞异常数据
 * @returns 统一格式的结果数据，后续任务需要时根据data类型获取自己需要的数据
 */
export function generateSkillResult<T>(data: T, success: boolean, reason?: string): ISkillResult<T> {
  return { success, data, reason, extra: getSkillExecutedExtraData(skill_execution_context) }
}

/**
 * 判断当前目录在不在 git 仓库里：git rev-parse --is-inside-work-tree，不在仓库里命令报错，返回false
 * @returns 返回结果，true 在git仓库里 false 不在git仓库里
 * */
export declare function isGitRepo(): boolean

/**
 * 取当前分支：git branch --show-current，
 * 处于 detached HEAD 时取到空
 * @returns 当前仓库所在分支
 */
export declare function getCurrentBranch(): string

/** 取得当前工作树根目录：git rev-parse --show-toplevel */
export declare function getRepoRoot(): string

/**
 * 判断当前分支是不是尚无提交：git rev-parse --verify --quiet HEAD 没有输出
 *  - 新仓库、克隆的空仓库、--orphan 建的分支都是：HEAD 指向的分支引用要第一次提交才建出来
 *  - 从其他分支拉出来的新分支已经指向起点提交，不算
 * @returns true 当前分支尚无提交
 */
export declare function isUnbornBranch(): boolean

/**
 * 切到已有的目标分支：
 *  - 本地有这个分支：git switch <分支>
 *  - 本地没有、origin 上有：git switch --track origin/<分支>，从 origin/<分支> 建本地分支并跟随它；写明 origin，不让 git 按同名远端分支自己猜，有多个远端都有同名分支时 git 猜不出会失败
 *  - 本地没有时要求本地已有 origin/<分支>：getBranchState 查到远端有这个分支时已经 fetch 过
 *  - 工作区和暂存区的改动跟着带过去；带过去的改动和目标分支冲突时 git 拒绝切换，原样留在当前分支
 *  - 给了 protect_ignored 时上面两条命令都加 --no-overwrite-ignore：本地被 .gitignore 忽略的文件（比如 .env）在目标分支上被提交过时，git 默认用分支里的内容静默覆盖，加了改成拒绝切换，什么都不动
 *  - 给了 recurse_submodules 时上面两条命令都加 --recurse-submodules：两个分支固定的 submodule 提交不同时，git 默认不动 submodule，切完 submodule 还停在原来的提交、显示成一项改动；加了会把 submodule 检出到目标分支固定的提交，submodule 里有没提交的改动时拒绝切换，没初始化的 submodule 跳过
 *  - 切换不成功时，记录异常信息
 * @param branch 需要切换到哪个分支
 * @param protect_ignored 不覆盖本地被忽略的文件；不给时按 git 默认
 * @param recurse_submodules submodule 跟着切到目标分支固定的提交；不给时按 git 默认
 * @param quiet 加 --quiet 抑制切换反馈，避免其中的文件列表混入后续查询结果；错误仍返回
 * @returns 返回切换结果
 *            - success:true 切换成功；false 切换失败
 *            - errors: 切换过程产生的异常信息
 */
export declare function switchBranch(branch: string, protect_ignored?: true, recurse_submodules?: true, quiet?: true): { success: boolean; errors?: string[] }

/**
 * 取远端地址：git remote get-url origin
 * @returns 远端地址；没有 origin 时返回 undefined
 */
export declare function getRemoteUrl(): string | undefined

/**
 * 取远端 origin 的默认分支：git ls-remote --symref origin HEAD，第一行 ref: refs/heads/<分支> 里的分支名
 * @returns 默认分支名；取不到时返回 undefined
 */
export declare function getDefaultBranch(): string | undefined

/**
 * 取分支在本地和远端 origin 的状态：
 *  - 本地：git rev-parse --verify --quiet refs/heads/<分支>
 *  - 远端：没有 origin（git remote get-url origin 报错）时不查；有 origin 就 git ls-remote --heads origin refs/heads/<分支>，连不上时 unreachable 为 true；写全名只认 origin 上同名的分支，短名按尾部匹配，会把 xx/<分支> 也算成有
 *  - 远端有这个分支时 git fetch origin refs/heads/<分支>，更新远端跟踪分支 origin/<分支>，只动 refs/remotes，不动工作区；本地没有的，switchBranch 靠它从 origin/<分支> 建本地分支
 *  - 两边都有时 git rev-list --left-right --count refs/heads/<分支>...refs/remotes/origin/<分支>，左边是本地领先数，右边是本地落后数
 *  - fetch 和 rev-list 都写全名：远端或本地有和分支同名的 tag 时，只写分支名 git 会取到 tag，fetch 拉的是 tag、跟踪分支不更新，rev-list 报引用有歧义
 * @param branch 分支名称
 * @param has_origin 已检查过 origin 时传入结果，省略时查询 origin 地址
 * @returns 分支状态
 */
export declare function getBranchState(branch: string, has_origin?: boolean): IBranchStateInfo

// 下面列文件的命令输出的都是相对仓库根目录的路径；都加 -z 按 NUL 分隔，配合 core.quotepath=false 让非 ASCII 路径原样输出，文件名里有空格、引号、换行也不会被转义或拆错

/**
 * 取已跟踪文件相对 HEAD 的净改动，包括修改、删除、只改权限、重命名、暂存了的新文件：git --literal-pathspecs -c core.quotepath=false diff HEAD --name-only --no-renames -z [-- <范围>]
 *  - 工作区直接和 HEAD 比，改了又改回去的不在结果里，不管中间有没有暂存过；未跟踪的新文件不在结果里，见 listUntracked
 *  - --no-renames 关掉重命名检测：默认只输出重命名后的新路径，旧路径的删除会漏掉，提交后新旧两份文件同时留在 HEAD 里
 *  - 给了范围才带 -- <范围>，按 git 路径规格匹配：相对当前目录，./ 前缀照样认，目录匹配下面所有文件，src/order 不会匹配 src/orderList.js；--literal-pathspecs 按字面匹配，* ? [] 不当通配符
 *  - 当前分支尚无提交时改用 git -c core.quotepath=false ls-files --cached --full-name -z [-- <范围>]，已跟踪的全部算新增
 * @param scope 文件范围，不给就取全部
 * @param repo_root 列文件的仓库根，传入时使用 git -C <根>，不给时沿用调用上下文
 * @returns 相对仓库根目录的路径列表
 */
export declare function listChanged(scope?: string[], repo_root?: string): string[]

/**
 * 取未跟踪的新文件，展开到具体文件：git --literal-pathspecs -c core.quotepath=false ls-files --others --exclude-standard --full-name -z [-- <范围>]
 *  - --full-name 让子目录里跑也输出相对仓库根目录的路径；--exclude-standard 跳过 .gitignore 里忽略的
 *  - 范围的匹配规则同 listChanged
 * @param scope 文件范围，不给就取全部
 * @param repo_root 列文件的仓库根，传入时使用 git -C <根>，不给时沿用调用上下文
 * @returns 相对仓库根目录的路径列表
 */
export declare function listUntracked(scope?: string[], repo_root?: string): string[]

// TODO 聊完需求后，定分支名，分支名确定周，切换调用前，判断是否在默认分支上，不是则询问用户是从当前分支切换还是默认分支切换或其他可输入选择，本地有改动则询问是否携带到新分支，不携带则贮藏，携带则不处理
