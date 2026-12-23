#!/usr/bin/env node
// 检查单插件市场仓库的一致性，只依赖 Node 和 git，不依赖任何 agent 平台。
// 本仓库是单插件市场：市场只有一个条目，source 为 "./"，插件清单 .claude-plugin/plugin.json 就在仓库根。
// AGENTS.md 写规则，这里把其中能机械判断的部分做成检查，避免只靠 agent 自觉遵守。
// 只读不写：发现问题全部列出后以退出码 1 结束，全部通过时退出码 0。平台自己的清单校验见 validate-*.sh。
// 两个仓库共用同一份本文件：哪项检查生效由仓库里有没有对应文件决定（没有 bin/ 就不查 bin），不在代码里区分仓库。
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// 仓库根：本脚本在 .scripts/ 下，往上一级。不用 process.cwd()，从任何目录执行结果都一样
const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
// 把相对仓库根的路径拼成绝对路径
const at = (rel) => join(repo, rel)
// 命名正则
const kebab = /^[a-z0-9]+(-[a-z0-9]+)*$/
// 版本号正则
const semver = /^\d+\.\d+\.\d+$/
// logo、图标支持的图片格式
const imageFile = /\.(png|svg|jpe?g|webp)$/i
// 先收集所有问题再统一报告，一次运行就能看到全部错误
const errors = []

// 仓库文件清单 = 已跟踪 + 未忽略的新文件，和别人 clone 下来拿到的口径一致，本地被 .gitignore 忽略的文件不算。
// -z 让 git 用 \0 分隔文件名，中文、空格路径都不会被转义或拆开；再过滤掉工作区里已删除、只剩索引记录的路径
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: repo, encoding: 'utf8' })
  .split('\0')
  .filter((f) => {
    try {
      return f && statSync(at(f)).isFile()
    } catch {
      return false
    }
  })
// 某个路径是仓库里的文件，或者是仓库里某个文件所在的目录
const inRepo = (rel) => files.includes(rel) || files.some((f) => f.startsWith(rel + '/'))

// 解析失败时记一条错误并返回 undefined，调用方用 ?. 跳过后续检查
const readJson = (rel) => {
  try {
    return JSON.parse(readFileSync(at(rel), 'utf8'))
  } catch (e) {
    errors.push(`${rel}:${e.message}`)
  }
}

// ---------- 各节共用的判断 ----------
// 清单字段可以写单个值也可以写数组，统一成数组；没写时是空数组
const list = (value) => (value === undefined ? [] : [value].flat())
// 清单里写的仓库内路径：不是字符串、为空、以 / 开头或带 .. 时返回 undefined，否则返回去掉开头 ./ 的相对路径。
// 这里只看写法；路径在不在仓库里由调用方接着查，因为有的字段要求是文件，有的文件和目录都行
const repoPath = (value) =>
  typeof value !== 'string' || value === '' || value.startsWith('/') || value.split('/').includes('..') ? undefined : value.replace(/^\.\//, '')
// 平台清单里的组件路径：必须以 ./ 开头，指向仓库里的文件或目录。有效时返回去掉 ./ 和结尾 / 的相对路径，否则返回 undefined
const componentPath = (value) => {
  const rel = typeof value === 'string' && value.startsWith('./') ? repoPath(value)?.replace(/\/$/, '') : undefined
  return rel !== undefined && inRepo(rel) ? rel : undefined
}
// 清单里的示例提示词：1 到 3 条非空字符串；singleLine 为 true 时每条还不能换行
const validPrompts = (prompts, singleLine = false) =>
  Array.isArray(prompts) &&
  prompts.length > 0 &&
  prompts.length <= 3 &&
  prompts.every((p) => typeof p === 'string' && p.trim() && !(singleLine && /[\r\n]/.test(p)))

// ---------- 1. 清单结构 ----------
// 读取市场配置
const market = readJson('.claude-plugin/marketplace.json')
// 读取插件配置
const plugin = readJson('.claude-plugin/plugin.json')

// 单插件市场的市场清单：只有一个条目，条目指向仓库根、不写版本、名字和插件一致。各平台自己的市场清单也按这几条查
const checkMarket = (rel, manifest) => {
  // 获取市场里的条目配置
  const entries = manifest.plugins ?? []
  if (entries.length !== 1) errors.push(`${rel}：应只有一个插件条目，现在有${entries.length}个`)
  // 获取条目信息
  const [entry] = entries
  if (!entry) return
  if (entry.source !== './') errors.push(`${rel}：条目 source 应为 "./"，现在是 ${JSON.stringify(entry.source)}`)
  if ('version' in entry) errors.push(`${rel}：条目里不写 version，以 plugin.json 为准`)
  if (plugin && entry.name !== plugin.name) errors.push(`${rel}：条目 name "${entry.name}" 与 plugin.json 的 "${plugin.name}" 不一致`)
}
// 各平台自己的插件清单，name、version 都要和共享的 .claude-plugin/plugin.json 一致
const checkIdentity = (label, manifest) => {
  if (manifest.name !== plugin?.name || manifest.version !== plugin?.version) errors.push(`${label} 清单的 name、version 必须与共享插件一致`)
}

// 验证市场和条目配置
if (market) checkMarket('.claude-plugin/marketplace.json', market)
// 验证插件信息
if (plugin) {
  if (!kebab.test(plugin.name ?? '')) errors.push(`plugin.json：name "${plugin.name}" 不是 kebab-case`)
  if (!semver.test(plugin.version ?? '')) errors.push(`plugin.json：version 必须是 x.y.z，现在是 ${JSON.stringify(plugin.version)}`)
}

// ---------- 2. 技能与角色：name 与路径一致，description 必填 ----------
const checkFrontmatter = (rel, name, source) => {
  const fm = readFileSync(at(rel), 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1]
  if (!fm) {
    errors.push(`${rel}：缺少 frontmatter`)
    return
  }
  const field = (key) =>
    fm
      .match(new RegExp(`^${key}:[ \\t]*(.*)$`, 'm'))?.[1]
      .trim()
      .replace(/^['"]|['"]$/g, '')
      .trim()
  if (field('name') !== name) errors.push(`${rel}：frontmatter 的 name "${field('name')}" 与${source} "${name}" 不一致`)
  if (!field('description')) errors.push(`${rel}：description 不能为空`)
}

// 从文件清单里取 skills/<名>/... 的第二段作为技能名，Set 去重后转回数组
const skillRoots = ['skills']
const skillDirs = skillRoots.flatMap((root) => [
  ...new Set(files.filter((f) => f.startsWith(root + '/')).map((f) => `${root}/${f.slice(root.length + 1).split('/')[0]}`)),
])
const skills = skillDirs.map((dir) => dir.split('/').at(-1))
for (const dir of skillDirs) {
  const name = dir.split('/').at(-1)
  const rel = `${dir}/SKILL.md`
  if (!files.includes(rel)) {
    errors.push(`${rel}：文件不存在`)
    continue
  }
  checkFrontmatter(rel, name, '目录名')
}

// Antigravity 会自动注册仓库根 agents/ 中的角色，共享定义统一放 roles/。
if (existsSync(at('agents'))) errors.push('仓库根不得保留 agents/，共享角色须放在 roles/')
const expectedRolePaths = new Set()
for (const rel of new Set(files.filter((file) => file.startsWith('roles/')))) {
  if (!/^roles\/[^/]+\.md$/.test(rel)) {
    errors.push(`${rel}：角色文件须为 roles/ 下的单层 .md 文件`)
    continue
  }
  expectedRolePaths.add(`./${rel}`)
  checkFrontmatter(rel, rel.slice('roles/'.length, -'.md'.length), '文件名')
}
if (plugin && (expectedRolePaths.size > 0 || plugin.agents !== undefined)) {
  for (const path of list(plugin.agents)) {
    if (!expectedRolePaths.delete(path)) errors.push(`.claude-plugin/plugin.json：agents 路径无效或重复：${JSON.stringify(path)}`)
  }
  for (const path of expectedRolePaths) errors.push(`.claude-plugin/plugin.json：agents 漏列 ${path}`)
}

// ---------- 3. README 的「## 技能」一节要列全所有技能，增删技能时容易漏改 ----------
const readme = files.includes('README.md') ? readFileSync(at('README.md'), 'utf8') : ''
// 只取「## 技能」标题到下一个二级标题之间的内容：README 别处提到技能名不算列进索引。
// (?=…) 是前瞻，遇到「下一个 ## 」或全文末尾就停，但不把它吞进结果。
// m 标志让 ^ 匹配每行开头；它也会让 $ 匹配每行结尾，所以全文末尾要写成 $(?![\s\S])：后面再没有任何字符
const index = readme.match(/^## 技能\n([\s\S]*?)(?=^## |$(?![\s\S]))/m)?.[1]
if (!index) errors.push('README.md：缺少「## 技能」一节')
for (const name of skills) {
  // 用反引号包住的写法 `name` 判断，避免 skill 名是另一个名字的一部分时误判已列出
  if (index && !index.includes(`\`${name}\``)) errors.push(`README.md：「## 技能」漏列 ${name}`)
}

// ---------- 4. hooks 与 MCP 配置：插件内路径必须存在，user_config 必须声明 ----------
// validate 不查引用的文件是否存在，也不查 hooks 里的 user_config；MCP 配置里的 user_config 它会查，这里重复检查不影响
// 递归收集 JSON 里的所有字符串：字符串直接返回；对象和数组取所有值再递归，flatMap 把多层结果摊平成一维
const strings = (value) => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : [])
// 配置里引用插件内文件的三种写法，同样适用于 commandWindows。每种写法一段正则，各带一个捕获组取出相对插件根的路径，
// 拼成一条后三个捕获组的顺序就是下面数组的顺序
const rootReferences = new RegExp(
  [
    // shell 里的插件根变量：$PLUGIN_ROOT/…、${CLAUDE_PLUGIN_ROOT}/…
    /\$(?:\{(?:CLAUDE_)?PLUGIN_ROOT\}|(?:CLAUDE_)?PLUGIN_ROOT)\/([^"'\s]+)/,
    // Node 入口里拼出来的路径：process.env.PLUGIN_ROOT + '/…'
    /process\.env\.(?:CLAUDE_)?PLUGIN_ROOT\s*\+\s*['"]\/([^"'\r\n]+)/,
    // Antigravity 的相对路径：./…
    /(?:^|[\s"'=])\.\/([^"'\s]+)/,
  ]
    .map((part) => part.source)
    .join('|'),
  'g',
)
const checkLocalReferences = (configFile, value) => {
  for (const [, variablePath, envPath, relativePath] of value.matchAll(rootReferences)) {
    const relative = variablePath ?? envPath ?? relativePath
    if (!inRepo(relative)) errors.push(`${configFile}：引用的 ${relative} 不存在`)
    if (relative.startsWith('.scripts/')) errors.push(`${configFile}：不得把 .scripts/ 开发脚本注册为插件 hook`)
  }
}
// 读一份 hooks / MCP 配置，逐个字符串检查它引用的本地路径。label 是报错时显示的文件名，rel 是相对仓库根的路径；
// extra 用来对同一个字符串追加别的检查
const checkConfig = (label, rel, extra = () => {}) => {
  for (const value of strings(readJson(rel))) {
    checkLocalReferences(label, value)
    extra(value)
  }
}
// plugin.json 里声明过的 userConfig 键名
const declared = new Set(Object.keys(plugin?.userConfig ?? {}))
// 配置文件除了默认位置的 hooks/hooks.json、.mcp.json，还有 plugin.json 里 hooks、mcpServers 写成 .json 路径的那些。
// 这两个字段可以是单个值也可以是数组，[value].flat() 统一成数组；路径以 ./ 开头，去掉后才能和文件清单比对
const configPaths = ['hooks', 'mcpServers']
  .flatMap((key) => [plugin?.[key]].flat())
  .filter((p) => typeof p === 'string' && p.endsWith('.json'))
  .map((p) => p.replace(/^\.\//, ''))
const defaultConfigPaths = ['hooks/hooks.json', '.mcp.json'].filter((f) => files.includes(f))
for (const rel of new Set([...defaultConfigPaths, ...configPaths])) {
  if (!files.includes(rel)) {
    errors.push(`plugin.json：引用的 ${rel} 不存在`)
    continue
  }
  checkConfig(rel, rel, (s) => {
    for (const [, key] of s.matchAll(/\$\{user_config\.([A-Za-z0-9_]+)\}/g)) {
      if (!declared.has(key)) errors.push(`${rel}：user_config.${key} 没有在 plugin.json 的 userConfig 里声明`)
    }
  })
}

// ---------- 5. bin/ 下的命令会被直接执行，必须有可执行位和 shebang ----------
for (const rel of files.filter((f) => /^bin\/[^/]+$/.test(f))) {
  // mode 是文件权限位；0o111 是 owner、group、others 三个「可执行」位，按位与结果为 0 说明一个都没有
  if (!(statSync(at(rel)).mode & 0o111)) errors.push(`${rel}：没有可执行位，需要 chmod +x`)
  if (!readFileSync(at(rel), 'utf8').startsWith('#!')) errors.push(`${rel}：第一行需要 shebang`)
}

// ---------- 6. 版本号以 package.json 为准，npm run version 会同步进 plugin.json，两处必须一致 ----------
// 直接跑 npx changeset version 或手改其中一处都会让两边不一致：tag 按 package.json 打，Claude Code 却按 plugin.json 判断更新
// package.json 只读一次：这里比对版本号，第 8 节 DeepSeek Harness 的声明也从它取
const pkg = files.includes('package.json') ? readJson('package.json') : undefined
if (pkg && plugin && pkg.version !== plugin.version) {
  errors.push(`package.json 的 version "${pkg.version}" 与 plugin.json 的 "${plugin.version}" 不一致：升版本只用 npm run version，它会同步 plugin.json`)
}

// Codex 只保留必要的平台清单，所有组件直接引用源目录，市场由两端共用。
const codex = readJson('.codex-plugin/plugin.json')
if (codex) {
  checkIdentity('Codex', codex)
  const hookPaths = list(codex.hooks)
  const paths = [...[codex.skills].flat(), ...hookPaths, ...[codex.extensions?.['com.openai']?.onboardingSkill].filter((path) => path !== undefined)]
  for (const path of paths) {
    if (componentPath(path) === undefined) errors.push(`Codex 清单引用的组件路径无效：${JSON.stringify(path)}`)
  }
  for (const path of hookPaths.filter((p) => typeof p === 'string')) checkConfig(path, path.replace(/^\.\//, ''))
  // defaultPrompt 可以写单个字符串，也可以写数组
  const defaultPrompt = codex.interface?.defaultPrompt
  if (defaultPrompt !== undefined && !validPrompts(typeof defaultPrompt === 'string' ? [defaultPrompt] : defaultPrompt, true)) {
    errors.push('.codex-plugin/plugin.json：interface.defaultPrompt 须为非空单行字符串或最多 3 条单行字符串数组')
  }
}
// Codex 会把仓库里的 .agents/plugins/marketplace.json 当本地市场，和共用的 .claude-plugin 市场冲突；同目录下 Antigravity 的工作区插件不受限
if (existsSync(at('.agents/plugins/marketplace.json'))) errors.push('两端共用 .claude-plugin 市场，不保留 .agents/plugins/marketplace.json 生成的本地市场')

// ---------- 7. Antigravity 清单：不能放仓库根 plugin.json（会被 Codex 优先加载），组件直接复用共享目录 ----------
if (existsSync(at('plugin.json'))) {
  errors.push(
    '仓库根不得放置 plugin.json：Codex 会优先加载根 plugin.json 而跳过 .codex-plugin/plugin.json，Antigravity 清单请放在 .antigravity-plugin/plugin.json',
  )
}
if (files.includes('.antigravity-plugin/plugin.json')) {
  const agy = readJson('.antigravity-plugin/plugin.json')
  if (agy) {
    checkIdentity('Antigravity', agy)
    // logo 只能是仓库里的图片，不能写外部地址
    const logo = agy.logo
    if (logo !== undefined) {
      const rel = repoPath(logo)
      if (rel === undefined || /^[a-zA-Z]+:\/\//.test(logo) || !imageFile.test(logo) || !inRepo(rel)) {
        errors.push(`.antigravity-plugin/plugin.json：logo 路径无效或文件不存在：${JSON.stringify(logo)}`)
      }
    }
    if (agy.suggestedPrompts !== undefined && !validPrompts(agy.suggestedPrompts)) {
      errors.push('.antigravity-plugin/plugin.json：suggestedPrompts 须为最多 3 条非空字符串数组')
    }
  }
} else {
  errors.push('.antigravity-plugin/plugin.json：文件不存在')
}
// Antigravity 原生插件若配置根 hooks.json，检查其引用的本地脚本路径，禁止注册 .scripts/ 开发脚本
if (files.includes('hooks.json')) checkConfig('hooks.json', 'hooks.json')

// ---------- 8. DeepSeek Harness：bundle 清单与显示资源 ----------
const checkDshFile = (label, value) => {
  const rel = repoPath(value)
  if (rel === undefined) {
    errors.push(`${label} 必须是仓库内的相对路径：${JSON.stringify(value)}`)
    return
  }
  if (!files.includes(rel)) errors.push(`${label} 引用的 ${rel} 不存在`)
  return rel
}
// package.json 声明了 dsh 字段才查，没接 DeepSeek Harness 的仓库跳过
if (pkg?.dsh) {
  if (pkg.dsh?.manifestVersion !== 1) errors.push('package.json：dsh.manifestVersion 应为 1')
  if (typeof pkg.engines?.dsh !== 'string' || pkg.engines.dsh.trim() === '') {
    errors.push('package.json：缺少 engines.dsh，DSH 安装时会当作无兼容范围声明')
  }

  const patch = pkg.dsh?.bundle?.patch
  if (patch === undefined) {
    errors.push('package.json：缺少 dsh.bundle.patch，DSH 不会把它当作插件组合包')
  } else {
    // 按文本找插件行，不解析 YAML：本脚本不依赖 node_modules，刚 clone 还没装依赖的仓库也要能跑
    const name = pkg.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const row = new RegExp(`^\\s*(?:-\\s+)?name:\\s*(['"]?)${name}\\1\\s*(?:#.*)?$`, 'mu')
    for (const value of [patch].flat()) {
      const rel = checkDshFile('package.json dsh.bundle.patch', value)
      if (!rel || !files.includes(rel)) continue
      if (!row.test(readFileSync(at(rel), 'utf8'))) {
        errors.push(`${rel}：缺少 name 为 "${pkg.name}" 的 DSH 插件行`)
      }
    }
  }

  const exports = pkg.exports ?? {}
  checkDshFile('package.json exports["."]', exports?.['.'])
  if (exports?.['./locale/*.json'] === undefined) errors.push('package.json：exports 需要导出 "./locale/*.json"')
  if (exports?.['./package.json'] !== './package.json') {
    errors.push('package.json：exports 需要保留 "./package.json"，DSH 显示元数据会读取它')
  }
  for (const language of ['en', 'zh']) {
    const rel = `locale/${language}.json`
    if (!files.includes(rel)) {
      errors.push(`${rel}：文件不存在`)
      continue
    }
    const locale = readJson(rel)
    if (!locale?.meta?.title || !locale?.meta?.description) errors.push(`${rel}：meta.title 与 meta.description 必填`)
  }
  const icon = checkDshFile('package.json exports["./icon"]', exports?.['./icon'])
  if (icon !== undefined && files.includes(icon)) {
    if (!imageFile.test(icon)) errors.push(`package.json exports["./icon"]：${icon} 不是受支持的图片格式`)
    if (statSync(at(icon)).size > 256 * 1024) errors.push(`${icon}：DSH 插件图标不得超过 256 KiB`)
  }
}

// ---------- 9. Cursor、Grok 与 Copilot：各自目录下的插件清单与市场清单 ----------
// Grok 的清单目录是整目录优先：仓库里有 .grok-plugin/ 就不再读 .claude-plugin/，只放插件清单会让它找不到市场；
// Cursor、Copilot 按文件逐个回退，少一份时会悄悄用回 .claude-plugin/ 的那份。所以两份清单要么都有，要么都没有。
for (const { label, dir, agentsAsDir } of [
  { label: 'Cursor', dir: '.cursor-plugin' },
  // Grok 把 agents 的每一项当目录扫：写成角色文件时它自带的校验照样通过，但一个角色都加载不出来
  { label: 'Grok', dir: '.grok-plugin', agentsAsDir: true },
  // Copilot 的命令行和桌面端读这里的两份；VS Code 只从这里读市场清单，插件清单仍读 .claude-plugin/plugin.json
  { label: 'Copilot', dir: '.github/plugin' },
]) {
  const manifestRel = `${dir}/plugin.json`
  const marketRel = `${dir}/marketplace.json`
  const present = [manifestRel, marketRel].filter((rel) => files.includes(rel))
  if (present.length === 0) continue
  if (present.length === 1) errors.push(`${dir}/：plugin.json 与 marketplace.json 须成对存在，现在只有 ${present[0]}`)

  const manifest = files.includes(manifestRel) ? readJson(manifestRel) : undefined
  if (manifest) {
    checkIdentity(label, manifest)
    for (const key of ['skills', 'agents']) {
      for (const path of list(manifest[key])) {
        const rel = componentPath(path)
        if (rel === undefined) errors.push(`${manifestRel}：${key} 引用的路径无效：${JSON.stringify(path)}`)
        else if (agentsAsDir && key === 'agents' && files.includes(rel)) errors.push(`${manifestRel}：agents 须写目录，不能写角色文件：${JSON.stringify(path)}`)
      }
    }
    // logo 可以写仓库内的相对路径，也可以写完整地址；相对路径指向的文件要在仓库里
    const logo = manifest.logo
    if (logo !== undefined && !/^https?:\/\//.test(logo) && !files.includes(repoPath(logo) ?? '')) {
      errors.push(`${manifestRel}：logo 指向的文件不存在：${JSON.stringify(logo)}`)
    }
  }

  const platformMarket = files.includes(marketRel) ? readJson(marketRel) : undefined
  if (platformMarket) {
    if (platformMarket.name !== market?.name) errors.push(`${marketRel}：市场 name 必须与 .claude-plugin/marketplace.json 一致`)
    checkMarket(marketRel, platformMarket)
  }
}

// ---------- 10. opencode 与 Pi：声明都在 package.json，没有单独的清单文件 ----------
// opencode 从 Git 安装时只带 package.json 的 files 列出的路径，本地目录安装不过滤，漏列在本地发现不了
const packedRoots = list(pkg?.files)
  .map((entry) => repoPath(entry)?.replace(/\/$/, ''))
  .filter((entry) => entry !== undefined)
const packed = (rel) => packedRoots.some((entry) => rel === entry || rel.startsWith(`${entry}/`))
// exports 声明了 "./server" 才查，没接 opencode 的仓库跳过
const opencodeEntry = pkg?.exports?.['./server']
if (opencodeEntry !== undefined) {
  const entry = repoPath(opencodeEntry)
  if (entry === undefined || !files.includes(entry)) {
    errors.push(`package.json exports["./server"]：opencode 入口不存在：${JSON.stringify(opencodeEntry)}`)
  }
  // 入口注册的技能和角色要随包一起带下去
  for (const rel of [entry, 'skills', 'roles']) {
    if (rel !== undefined && inRepo(rel) && !packed(rel)) errors.push(`package.json：files 没有包含 ${rel}，opencode 从 Git 安装后读不到`)
  }
}
// 声明了 pi 字段才查。pi.subagents 由子代理伴随包读取，Pi 自己忽略这个键
if (pkg?.pi) {
  for (const [label, value] of [
    ['pi.skills', pkg.pi.skills],
    ['pi.subagents.agents', pkg.pi.subagents?.agents],
  ]) {
    for (const path of list(value)) {
      const rel = repoPath(path)?.replace(/\/$/, '')
      if (rel === undefined || files.includes(rel) || !inRepo(rel)) errors.push(`package.json ${label}：须为仓库内的目录：${JSON.stringify(path)}`)
    }
  }
}

// 用 exitCode 而不是 process.exit()：stderr 接管道时是异步写，立即退出可能截断输出
if (errors.length) {
  console.error(errors.map((e) => `✘ ${e}`).join('\n'))
  process.exitCode = 1
} else {
  console.log(`✔ ${plugin.name}@${plugin.version}：${skills.length} 个技能，检查全部通过`)
}
