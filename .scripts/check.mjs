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

// ---------- 1. 清单结构 ----------
// 读取市场配置
const market = readJson('.claude-plugin/marketplace.json')
// 读取插件配置
const plugin = readJson('.claude-plugin/plugin.json')
// 获取市场里的条目配置
const entries = market?.plugins ?? []

// 验证市场和条目配置
if (market && entries.length !== 1) errors.push(`marketplace.json: 应只有一个插件条目，现在有${entries.length}个`)

// 获取条目信息
const [entry] = entries
// 验证条目信息
if (entry) {
  if (entry.source !== './') errors.push(`marketplace.json：条目 source 应为 "./"，现在是 ${JSON.stringify(entry.source)}`)
  if ('version' in entry) errors.push('marketplace.json：条目里不写 version，Claude Code 以 plugin.json 为准')
  if (plugin && entry.name !== plugin.name) errors.push(`marketplace.json：条目 name "${entry.name}" 与 plugin.json 的 "${plugin.name}" 不一致`)
}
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
  const paths = plugin.agents === undefined ? [] : [plugin.agents].flat()
  for (const path of paths) {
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
// plugin.json 里声明过的 userConfig 键名
const declared = new Set(Object.keys(plugin?.userConfig ?? {}))
// 配置文件除了默认位置的 hooks/hooks.json、.mcp.json，还有 plugin.json 里 hooks、mcpServers 写成 .json 路径的那些。
// 这两个字段可以是单个值也可以是数组，[value].flat() 统一成数组；路径以 ./ 开头，去掉后才能和文件清单比对
const configPaths = ['hooks', 'mcpServers']
  .flatMap((key) => [plugin?.[key]].flat())
  .filter((p) => typeof p === 'string' && p.endsWith('.json'))
  .map((p) => p.replace(/^\.\//, ''))
// Set 去重；只检查仓库里实际存在的配置文件，没有 hooks.json 的仓库自动跳过
for (const rel of [...new Set(['hooks/hooks.json', '.mcp.json', ...configPaths])].filter((f) => files.includes(f))) {
  const config = readJson(rel)
  for (const s of strings(config)) {
    // matchAll 返回所有匹配；[, path] 解构跳过整段匹配，只取第一个捕获组。[^"'\s]+ 匹配到引号或空白为止
    for (const [, path] of s.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^"'\s]+)/g)) {
      if (!inRepo(path)) errors.push(`${rel}：引用的 ${path} 不存在`)
      if (path.startsWith('.scripts/')) errors.push(`${rel}：不得把 .scripts/ 开发脚本注册为插件 hook`)
    }
    for (const [, key] of s.matchAll(/\$\{user_config\.([A-Za-z0-9_]+)\}/g)) {
      if (!declared.has(key)) errors.push(`${rel}：user_config.${key} 没有在 plugin.json 的 userConfig 里声明`)
    }
  }
}

// ---------- 5. bin/ 下的命令会被直接执行，必须有可执行位和 shebang ----------
for (const rel of files.filter((f) => /^bin\/[^/]+$/.test(f))) {
  // mode 是文件权限位；0o111 是 owner、group、others 三个「可执行」位，按位与结果为 0 说明一个都没有
  if (!(statSync(at(rel)).mode & 0o111)) errors.push(`${rel}：没有可执行位，需要 chmod +x`)
  if (!readFileSync(at(rel), 'utf8').startsWith('#!')) errors.push(`${rel}：第一行需要 shebang`)
}

// ---------- 6. 版本号以 package.json 为准，npm run version 会同步进 plugin.json，两处必须一致 ----------
// 直接跑 npx changeset version 或手改其中一处都会让两边不一致：tag 按 package.json 打，Claude Code 却按 plugin.json 判断更新
if (files.includes('package.json')) {
  const pkg = readJson('package.json')
  if (pkg && plugin && pkg.version !== plugin.version) {
    errors.push(`package.json 的 version "${pkg.version}" 与 plugin.json 的 "${plugin.version}" 不一致：升版本只用 npm run version，它会同步 plugin.json`)
  }
}

// Codex 只保留必要的平台清单，所有组件直接引用源目录，市场由两端共用。
const codex = readJson('.codex-plugin/plugin.json')
if (codex) {
  if (codex.name !== plugin?.name || codex.version !== plugin?.version) errors.push('Codex 清单的 name、version 必须与共享插件一致')
  const hookPaths = codex.hooks === undefined ? [] : [codex.hooks].flat()
  const paths = [...[codex.skills].flat(), ...hookPaths, ...[codex.extensions?.['com.openai']?.onboardingSkill].filter((path) => path !== undefined)]
  for (const path of paths) {
    if (typeof path !== 'string' || !path.startsWith('./') || path.split('/').includes('..') || !inRepo(path.slice(2).replace(/\/$/, ''))) {
      errors.push(`Codex 清单引用的组件路径无效：${JSON.stringify(path)}`)
    }
  }
  for (const path of hookPaths.filter((p) => typeof p === 'string')) {
    const config = readJson(path.replace(/^\.\//, ''))
    for (const value of strings(config)) {
      for (const [, relative] of value.matchAll(/\$\{(?:CLAUDE_)?PLUGIN_ROOT\}\/([^"'\s]+)/g)) {
        if (!inRepo(relative)) errors.push(`${path}：引用的 ${relative} 不存在`)
        if (relative.startsWith('.scripts/')) errors.push(`${path}：不得把 .scripts/ 开发脚本注册为插件 hook`)
      }
    }
  }
  const defaultPrompt = codex.interface?.defaultPrompt
  if (defaultPrompt !== undefined) {
    const prompts = typeof defaultPrompt === 'string' ? [defaultPrompt] : Array.isArray(defaultPrompt) ? defaultPrompt : null
    if (!prompts || prompts.length === 0 || prompts.length > 3 || prompts.some((p) => typeof p !== 'string' || !p.trim() || /[\r\n]/.test(p))) {
      errors.push('.codex-plugin/plugin.json：interface.defaultPrompt 须为非空单行字符串或最多 3 条单行字符串数组')
    }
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
    if (agy.name !== plugin?.name || agy.version !== plugin?.version) errors.push('Antigravity 清单的 name、version 必须与共享插件一致')
    if (agy.logo !== undefined) {
      const logo = agy.logo
      if (
        typeof logo !== 'string' ||
        /^[a-zA-Z]+:\/\//.test(logo) ||
        logo.startsWith('/') ||
        logo.split('/').includes('..') ||
        !/\.(png|svg|jpe?g|webp)$/i.test(logo) ||
        !inRepo(logo.replace(/^\.\//, ''))
      ) {
        errors.push(`.antigravity-plugin/plugin.json：logo 路径无效或文件不存在：${JSON.stringify(logo)}`)
      }
    }
    if (agy.suggestedPrompts !== undefined) {
      const prompts = agy.suggestedPrompts
      if (!Array.isArray(prompts) || prompts.length === 0 || prompts.length > 3 || prompts.some((p) => typeof p !== 'string' || !p.trim())) {
        errors.push('.antigravity-plugin/plugin.json：suggestedPrompts 须为最多 3 条非空字符串数组')
      }
    }
  }
} else {
  errors.push('.antigravity-plugin/plugin.json：文件不存在')
}
// Antigravity 原生插件若配置根 hooks.json，检查其引用的本地脚本路径，禁止注册 .scripts/ 开发脚本
if (files.includes('hooks.json')) {
  const agyHooks = readJson('hooks.json')
  for (const value of strings(agyHooks)) {
    for (const [, relative] of value.matchAll(/(?:^|[\s"'=])(?:\$\{?PLUGIN_ROOT\}?\/|\.\/)([^\s"']+)/g)) {
      if (!inRepo(relative)) errors.push(`hooks.json：引用的 ${relative} 不存在`)
      if (relative.startsWith('.scripts/')) errors.push(`hooks.json：不得把 .scripts/ 开发脚本注册为插件 hook`)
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
