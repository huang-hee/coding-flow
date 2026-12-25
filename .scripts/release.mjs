#!/usr/bin/env node
// 推送 main，需要时顺带发版：升版本并提交、打 tag、推送、建 GitHub Release。
// 每一步先看仓库现在的状态再决定做不做：没有待发版的 changeset 时不升版本，tag 和 Release 都不缺就只推送；中途失败后修好重新执行，做完的步骤会跳过。
// 只能在 main 上执行。失败时停在那一步、报出原因、以退出码 1 结束，不回滚已经做完的步骤。
// 用法：npm run release；npm run release -- --dry-run 只打印将要执行的步骤，不改任何东西。
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// 仓库根：本脚本在 .scripts/ 下，往上一级。不用 process.cwd()，从任何目录执行结果都一样
const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
// 把相对仓库根的路径拼成绝对路径
const at = (rel) => join(repo, rel)
const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')

// 某一步做不下去时抛出，带上是哪一步；hint 是这次失败专门的处理办法，没有时最外层给通用的。最外层统一报告
class StepError extends Error {
  constructor(step, message, hint) {
    super(message)
    this.step = step
    this.hint = hint
  }
}

// 每一步做了什么、为什么跳过，都按「步骤：说明」输出一行
const say = (step, message) => console.log(`${step}：${message}`)

// 查状态用：执行命令取回输出，退出码非 0 不抛错，由调用方按 ok 判断；命令本身不存在时 missing 为 true
const run = (command, commandArgs, options = {}) => {
  const result = spawnSync(command, commandArgs, { cwd: repo, encoding: 'utf8', ...options })
  return { ok: result.status === 0, missing: result.error?.code === 'ENOENT', stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

// 改东西用：命令的输出直接显示在终端；没执行成功就带着所在步骤抛出，hint 是这次失败专门的处理办法
const exec = (step, command, commandArgs, { hint, ...options } = {}) => {
  const result = spawnSync(command, commandArgs, { cwd: repo, stdio: 'inherit', ...options })
  if (result.status !== 0) throw new StepError(step, `${command} ${commandArgs.join(' ')} 没有执行成功`, hint)
}

// ---------- 仓库状态 ----------
const currentVersion = () => JSON.parse(readFileSync(at('package.json'), 'utf8')).version
// 待发版的 changeset：.changeset/ 下除 README.md 以外的 .md
const pendingChangesets = () =>
  readdirSync(at('.changeset'))
    .filter((file) => file.endsWith('.md') && file !== 'README.md')
    .sort()
const hasLocalTag = (tag) => run('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`]).ok

// 当前提交的历史上已有的 tag，推送时会被带到远端
const reachableTags = () => run('git', ['tag', '--merged', 'HEAD']).stdout.split('\n').filter(Boolean)

// CHANGELOG.md 按版本切段：「## X.Y.Z」到下一个「## 」之间是该版本的说明。返回 版本号 → 说明
const changelogSections = () => {
  const sections = new Map()
  let current
  for (const line of readFileSync(at('CHANGELOG.md'), 'utf8').split('\n')) {
    const heading = line.match(/^## (\d+\.\d+\.\d+)\s*$/)
    if (heading) sections.set((current = heading[1]), [])
    else if (line.startsWith('## ')) current = undefined
    else if (current) sections.get(current).push(line)
  }
  return new Map([...sections].map(([version, lines]) => [version, lines.join('\n').trim()]))
}

// 版本号从低到高排，逐段按数字比
const byVersion = (a, b) => {
  const [left, right] = [a, b].map((version) => version.split('.').map(Number))
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2]
}

// 远端已有的 tag 名
const remoteTags = (step) => {
  const result = run('git', ['ls-remote', '--tags', 'origin'])
  if (!result.ok) throw new StepError(step, `查不到远端的 tag：${result.stderr.trim()}`)
  // 每行是「<sha>\trefs/tags/<名字>」；annotated tag 会多出一行以 ^{} 结尾的，指向它标注的提交
  const names = result.stdout.split('\n').map((line) => line.split('refs/tags/')[1]?.replace(/\^\{\}$/, ''))
  return new Set(names.filter(Boolean))
}

// ---------- 步骤 ----------
// 预检：任一条不满足就退出，这时还没有做任何改动
const preflight = () => {
  const step = '预检'
  const unknown = args.filter((arg) => arg !== '--dry-run')
  if (unknown.length > 0) throw new StepError(step, `不认识的参数 ${unknown.join(' ')}，只支持 --dry-run`)

  const branch = run('git', ['branch', '--show-current']).stdout.trim()
  if (branch !== 'main') throw new StepError(step, `当前在 ${branch || '游离的 HEAD'} 上，只能在 main 上执行：先把改动合进 main 再切到 main`)

  const changes = run('git', ['status', '--porcelain']).stdout.trimEnd()
  if (changes) throw new StepError(step, `工作区有没提交的改动，先提交或 stash：\n${changes}`)

  // 远端 main 上有本地没有的提交时不动手：否则会先提交版本、打好 tag，到推送才被拒，之后变基会让 tag 留在旧提交上
  const remoteMain = run('git', ['ls-remote', 'origin', 'refs/heads/main'])
  if (!remoteMain.ok) throw new StepError(step, `查不到远端的 main：${remoteMain.stderr.trim()}`)
  const remoteSha = remoteMain.stdout.split('\t')[0].trim()
  // 远端还没有 main 时没有可比的；本地没有这个提交时 merge-base 也会失败，同样算远端领先
  if (remoteSha && !run('git', ['merge-base', '--is-ancestor', remoteSha, 'HEAD']).ok)
    throw new StepError(step, '远端 main 上有本地没有的提交：先把远端 main 同步到本地再执行')

  const gh = run('gh', ['--version'])
  if (!gh.ok) throw new StepError(step, gh.missing ? '没有找到 gh：先安装 GitHub CLI' : 'gh 执行不了：先确认 GitHub CLI 可用')
  // 不带参数时 gh 会检查所有主机的所有账号，别处的账号失效也算失败；这里只看 github.com 上当前在用的账号
  if (!run('gh', ['auth', 'status', '--active', '--hostname', 'github.com']).ok) throw new StepError(step, 'gh 在 github.com 上还没登录：先执行 gh auth login')

  if (!existsSync(at('node_modules/.bin/changeset'))) throw new StepError(step, '缺少 changesets：先执行 npm install')
}

// ① 有待发版的 changeset 时消费它们，把升版本的改动提交成一个提交
const bumpVersion = () => {
  const step = '① 升版本'
  const pending = pendingChangesets()
  if (pending.length === 0) return say(step, '没有待发版的 changeset，跳过')
  if (dryRun) return say(step, `将消费 ${pending.length} 条 changeset（${pending.join('、')}）：npm run version，提交「chore: 发布 v<新版本>」`)

  // npm run version 是 changeset version 接版本同步脚本，后一段失败时前一段的改动已经写进工作区
  exec(step, 'npm', ['run', 'version'], { hint: '升版本可能只做了一半、改动留在工作区：先执行 git restore . 还原，修好原因后再重新执行 npm run release' })
  const message = `chore: 发布 v${currentVersion()}`
  const hint = `升版本的改动已经写进工作区但没有提交成：修好后执行 git add --all && git commit -m "${message}"，再重新执行 npm run release`
  // 预检保证了执行前工作区是干净的，这里暂存到的只有 npm run version 改出来的文件
  exec(step, 'git', ['add', '--all'], { hint })
  exec(step, 'git', ['commit', '-m', message], { hint })
  say(step, `已提交 ${message}`)
}

// ② 当前版本还没有 tag 时打上
const tagVersion = () => {
  const step = '② 打 tag'
  // dry-run 时没有真的升版本，新版本号还不知道
  if (dryRun && pendingChangesets().length > 0) return say(step, '将给新版本打 tag：changeset git-tag')

  const tag = `v${currentVersion()}`
  if (hasLocalTag(tag)) return say(step, `${tag} 已有 tag，跳过`)
  if (dryRun) return say(step, `将给 ${tag} 打 tag：changeset git-tag`)

  exec(step, at('node_modules/.bin/changeset'), ['git-tag'])
  if (!hasLocalTag(tag)) throw new StepError(step, `changeset git-tag 执行完没有产生 ${tag}`)
  say(step, `已打 ${tag}`)
}

// ③ 推送 main 和它带着的 tag；远端已经是最新时 git 自己会跳过
const push = () => {
  const step = '③ 推送'
  if (dryRun) return say(step, '将执行 git push --follow-tags origin main')
  exec(step, 'git', ['push', '--follow-tags', 'origin', 'main'])
  say(step, '已执行 git push --follow-tags origin main')
}

// ④ CHANGELOG.md 里有、远端有 tag、还没有 Release 的版本，从低到高逐个建；最高的版本最后建，GitHub 上的 Latest 落在它上面
const createReleases = () => {
  const step = '④ 建 Release'
  const sections = changelogSections()
  const tags = remoteTags(step)
  // dry-run 没有真的打 tag 和推送：把第 ②、③ 步会带到远端的 tag 也算上，打印的才和真实执行一致。
  // 有待发版的 changeset 时新版本号还不知道，下面单独列成「新版本」
  if (dryRun) {
    for (const tag of reachableTags()) tags.add(tag)
    if (pendingChangesets().length === 0) tags.add(`v${currentVersion()}`)
  }
  // gh release view 在这个版本还没有 Release 时退出码非 0
  const missing = [...sections.keys()].sort(byVersion).filter((version) => tags.has(`v${version}`) && !run('gh', ['release', 'view', `v${version}`]).ok)

  if (dryRun) {
    const targets = [...missing.map((version) => `v${version}`), ...(pendingChangesets().length > 0 ? ['新版本'] : [])]
    return say(step, targets.length > 0 ? `将给 ${targets.join('、')} 建 Release，说明取 CHANGELOG.md 里对应版本的段落` : '每个版本都已有 Release，跳过')
  }
  if (missing.length === 0) return say(step, '每个版本都已有 Release，跳过')

  for (const version of missing) {
    const tag = `v${version}`
    // --verify-tag：tag 不在远端就中止，不让 gh 自己从默认分支建一个；说明从标准输入传进去
    exec(step, 'gh', ['release', 'create', tag, '--verify-tag', '--title', tag, '--notes-file', '-'], {
      input: sections.get(version),
      stdio: ['pipe', 'inherit', 'inherit'],
    })
    say(step, `${tag} 的 Release 已建`)
  }
}

try {
  if (dryRun) console.log('--dry-run：只打印将要执行的步骤，不改任何东西')
  preflight()
  bumpVersion()
  tagVersion()
  push()
  createReleases()
  console.log(dryRun ? '✔ 以上步骤都没有执行' : '✔ 完成')
} catch (error) {
  if (!(error instanceof StepError)) throw error
  console.error(`✘ ${error.step}失败：${error.message}`)
  // 预检失败时什么都还没做，不存在「接着做」
  if (error.hint) console.error(`  ${error.hint}`)
  else if (error.step !== '预检') console.error('  修好后重新执行 npm run release，做完的步骤会跳过')
  process.exitCode = 1
}
