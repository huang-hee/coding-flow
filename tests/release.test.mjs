import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
// 和 sync-plugin-version.mjs 同步的六份清单
const manifests = [
  '.claude-plugin/plugin.json',
  '.codex-plugin/plugin.json',
  '.antigravity-plugin/plugin.json',
  '.cursor-plugin/plugin.json',
  '.grok-plugin/plugin.json',
  '.github/plugin/plugin.json',
]

// 假 gh：只实现 release.mjs 用到的几条命令，Release 记在 FAKE_GH_STATE 指向的文件里，不碰 GitHub。
// FAKE_GH_LOGGED_OUT 模拟没登录，FAKE_GH_OTHER_HOST_BROKEN 模拟别的主机上有账号失效（不限定主机的登录检查会失败），FAKE_GH_FAIL_CREATE 模拟建 Release 失败。
const fakeGh = `#!/usr/bin/env node
const { existsSync, readFileSync, writeFileSync } = require('node:fs')
const { spawnSync } = require('node:child_process')
const statePath = process.env.FAKE_GH_STATE
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : { releases: {}, created: [] }
const [group, action, tag, ...rest] = process.argv.slice(2)
if (group === '--version') {
  console.log('gh version 0.0.0 (fake)')
} else if (group === 'auth' && action === 'status') {
  const scoped = process.argv.includes('--hostname')
  process.exitCode = process.env.FAKE_GH_LOGGED_OUT || (process.env.FAKE_GH_OTHER_HOST_BROKEN && !scoped) ? 1 : 0
} else if (group === 'release' && action === 'view') {
  if (!state.releases[tag]) {
    console.error('release not found')
    process.exitCode = 1
  }
} else if (group === 'release' && action === 'create') {
  const onRemote = spawnSync('git', ['ls-remote', '--exit-code', '--tags', 'origin', 'refs/tags/' + tag]).status === 0
  if (process.env.FAKE_GH_FAIL_CREATE) {
    console.error('HTTP 502: Bad Gateway')
    process.exitCode = 1
  } else if (rest.includes('--verify-tag') && !onRemote) {
    console.error('tag ' + tag + ' not found on remote')
    process.exitCode = 1
  } else {
    const notesFile = rest[rest.indexOf('--notes-file') + 1]
    state.releases[tag] = { title: rest[rest.indexOf('--title') + 1], notes: readFileSync(notesFile === '-' ? 0 : notesFile, 'utf8'), args: rest }
    state.created.push(tag)
    writeFileSync(statePath, JSON.stringify(state))
  }
} else {
  console.error('fake gh 不支持：' + process.argv.slice(2).join(' '))
  process.exitCode = 2
}
`

// 搭一套隔离环境：work 是照本仓库发版相关文件搭的临时仓库（版本 0.0.2，已有 v0.0.1、v0.0.2 两个 tag），
// remote.git 是当远端用的本地裸仓库，bin/gh 是上面的假 gh。release.mjs、pre-push、版本同步脚本和 changesets 用的都是本仓库现在的文件。
// releases 是预先当作已建好 Release 的 tag。
const setup = (t, { releases = [] } = {}) => {
  const root = mkdtempSync(join(tmpdir(), 'coding-flow-release-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const work = join(root, 'work')
  const remote = join(root, 'remote.git')
  const statePath = join(root, 'gh-state.json')
  const env = { ...process.env, PATH: `${join(root, 'bin')}:${process.env.PATH}`, FAKE_GH_STATE: statePath }

  const write = (rel, content) => {
    mkdirSync(dirname(join(work, rel)), { recursive: true })
    writeFileSync(join(work, rel), content)
  }
  const copy = (rel) => {
    mkdirSync(dirname(join(work, rel)), { recursive: true })
    cpSync(join(repo, rel), join(work, rel))
  }
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: work, encoding: 'utf8', env })
    assert.equal(result.status, 0, `git ${args.join(' ')}\n${result.stderr}`)
    return result.stdout.trim()
  }

  mkdirSync(join(root, 'bin'), { recursive: true })
  writeFileSync(join(root, 'bin/gh'), fakeGh)
  chmodSync(join(root, 'bin/gh'), 0o755)
  writeFileSync(statePath, JSON.stringify({ releases: Object.fromEntries(releases.map((tag) => [tag, { title: tag, notes: '' }])), created: [] }))

  const real = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'))
  const scripts = { version: real.scripts.version, release: real.scripts.release }
  write('package.json', JSON.stringify({ name: real.name, version: '0.0.2', private: true, scripts }, null, 2) + '\n')
  for (const manifest of manifests) write(manifest, JSON.stringify({ name: real.name, version: '0.0.2' }, null, 2) + '\n')
  write('CHANGELOG.md', '# coding-flow\n\n## 0.0.2\n\n### Patch Changes\n\n- abc1234: 第二版的说明\n\n## 0.0.1\n\n首个发布。\n')
  write('skills/demo/SKILL.md', '# demo\n')
  // 不带结尾的 /：node_modules 在这里是符号链接，带 / 的写法只匹配目录
  write('.gitignore', 'node_modules\n')
  for (const file of ['.changeset/config.json', '.scripts/release.mjs', '.scripts/sync-plugin-version.mjs', '.githooks/pre-push']) copy(file)
  chmodSync(join(work, '.githooks/pre-push'), 0o755)
  symlinkSync(join(repo, 'node_modules'), join(work, 'node_modules'))

  git('init', '-q', '-b', 'main')
  for (const [key, value] of [
    ['user.name', 'release-test'],
    ['user.email', 'release-test@example.invalid'],
    ['commit.gpgsign', 'false'],
    ['tag.gpgsign', 'false'],
  ])
    git('config', key, value)
  git('add', '--all')
  git('commit', '-q', '-m', 'chore: 发布 v0.0.2')
  git('tag', '-a', 'v0.0.1', '-m', 'v0.0.1')
  git('tag', '-a', 'v0.0.2', '-m', 'v0.0.2')
  assert.equal(spawnSync('git', ['init', '-q', '--bare', remote]).status, 0)
  git('remote', 'add', 'origin', remote)
  git('push', '-q', 'origin', 'main', '--tags')
  // 初始推送之后才启用钩子，之后每次推 main 都会过 pre-push 的三项检查
  git('config', 'core.hooksPath', '.githooks')

  return {
    root,
    work,
    remote,
    git,
    write,
    // 提交一条 changeset 和它对应的运行时文件改动
    addChangeset: (name, summary) => {
      write(`.changeset/${name}.md`, `---\n'coding-flow': patch\n---\n\n${summary}\n`)
      write('skills/demo/SKILL.md', `# demo\n\n${summary}\n`)
      git('add', '--all')
      git('commit', '-q', '-m', `feat: ${summary}`)
    },
    release: (args = [], extraEnv = {}) => {
      const result = spawnSync('npm', ['run', 'release', '--silent', '--', ...args], { cwd: work, encoding: 'utf8', env: { ...env, ...extraEnv } })
      return { status: result.status, output: result.stdout + result.stderr }
    },
    push: () => spawnSync('git', ['push', 'origin', 'main'], { cwd: work, encoding: 'utf8', env }),
    gh: () => JSON.parse(readFileSync(statePath, 'utf8')),
    version: () => JSON.parse(readFileSync(join(work, 'package.json'), 'utf8')).version,
    head: () => git('rev-parse', 'HEAD'),
    // 远端某个引用指向的对象，没有时是空串
    remoteRef: (ref) => git('ls-remote', 'origin', ref).split('\t')[0],
  }
}

test('有待发版的 changeset：升版本、提交、打 tag、推送，并给缺 Release 的版本从低到高建 Release', (t) => {
  const env = setup(t)
  env.addChangeset('add-demo', '新增演示技能')

  // GIT_TRACE 让 git 把执行过的子命令打到 stderr，用来确认推送时 pre-push 确实跑了并且放行
  const result = env.release([], { GIT_TRACE: '1' })
  assert.equal(result.status, 0, result.output)
  assert.match(result.output, /trace: run_command: \.githooks\/pre-push origin/)
  // 做了事的步骤各有一行自己的输出
  assert.match(result.output, /① 升版本：已提交 chore: 发布 v0\.0\.3/)
  assert.match(result.output, /② 打 tag：已打 v0\.0\.3/)
  assert.match(result.output, /③ 推送：已执行 git push --follow-tags origin main/)
  assert.match(result.output, /④ 建 Release：v0\.0\.3 的 Release 已建/)

  assert.equal(env.version(), '0.0.3')
  for (const manifest of manifests) assert.equal(JSON.parse(readFileSync(join(env.work, manifest), 'utf8')).version, '0.0.3', manifest)
  assert.equal(env.git('log', '-1', '--format=%s'), 'chore: 发布 v0.0.3')
  assert.equal(existsSync(join(env.work, '.changeset/add-demo.md')), false)
  assert.equal(env.git('status', '--porcelain'), '')
  // annotated tag 的对象类型是 tag，轻量 tag 是 commit
  assert.equal(env.git('cat-file', '-t', 'refs/tags/v0.0.3'), 'tag')
  assert.equal(env.remoteRef('refs/heads/main'), env.head())
  assert.notEqual(env.remoteRef('refs/tags/v0.0.3'), '')

  const { created, releases } = env.gh()
  assert.deepEqual(created, ['v0.0.1', 'v0.0.2', 'v0.0.3'])
  assert.equal(releases['v0.0.1'].notes, '首个发布。')
  assert.equal(releases['v0.0.2'].notes, '### Patch Changes\n\n- abc1234: 第二版的说明')
  assert.equal(releases['v0.0.3'].title, 'v0.0.3')
  assert.match(releases['v0.0.3'].notes, /^### Patch Changes\n\n- [0-9a-f]+: 新增演示技能$/)
  assert.deepEqual(releases['v0.0.3'].args, ['--verify-tag', '--title', 'v0.0.3', '--notes-file', '-'])
})

test('没有 changeset：只推送，不升版本、不打 tag、不建 Release', (t) => {
  const env = setup(t, { releases: ['v0.0.1', 'v0.0.2'] })
  env.write('docs/guide.md', '# 说明\n')
  env.git('add', '--all')
  env.git('commit', '-q', '-m', 'docs: 补说明')

  const result = env.release()
  assert.equal(result.status, 0, result.output)

  assert.match(result.output, /① 升版本：没有待发版的 changeset，跳过/)
  assert.match(result.output, /② 打 tag：v0\.0\.2 已有 tag，跳过/)
  assert.match(result.output, /④ 建 Release：每个版本都已有 Release，跳过/)
  assert.equal(env.version(), '0.0.2')
  assert.equal(env.git('tag', '--list'), 'v0.0.1\nv0.0.2')
  assert.equal(env.remoteRef('refs/heads/main'), env.head())
  assert.deepEqual(env.gh().created, [])
})

test('不在 main 上：报错退出，什么都不动', (t) => {
  const env = setup(t)
  env.git('switch', '-q', '-c', 'feat/demo')
  env.addChangeset('add-demo', '新增演示技能')
  const [head, remoteMain] = [env.head(), env.remoteRef('refs/heads/main')]

  const result = env.release()
  assert.equal(result.status, 1, result.output)
  assert.match(result.output, /预检失败：当前在 feat\/demo 上，只能在 main 上执行/)

  assert.equal(env.head(), head)
  assert.equal(env.version(), '0.0.2')
  assert.equal(env.remoteRef('refs/heads/main'), remoteMain)
  assert.equal(env.remoteRef('refs/heads/feat/demo'), '')
  assert.deepEqual(env.gh().created, [])
})

test('工作区不干净：报错退出，什么都不动', (t) => {
  const env = setup(t)
  env.addChangeset('add-demo', '新增演示技能')
  env.write('skills/demo/SKILL.md', '# demo\n\n还没提交的改动\n')
  const [head, remoteMain] = [env.head(), env.remoteRef('refs/heads/main')]

  const result = env.release()
  assert.equal(result.status, 1, result.output)
  assert.match(result.output, /预检失败：工作区有没提交的改动/)
  assert.match(result.output, /skills\/demo\/SKILL\.md/)

  assert.equal(env.head(), head)
  assert.equal(env.version(), '0.0.2')
  assert.equal(env.git('status', '--porcelain'), 'M skills/demo/SKILL.md')
  assert.equal(env.remoteRef('refs/heads/main'), remoteMain)
  assert.deepEqual(env.gh().created, [])
})

test('--dry-run：只打印将要执行的步骤，不改任何东西', (t) => {
  const env = setup(t)
  env.addChangeset('add-demo', '新增演示技能')
  const [head, remoteMain] = [env.head(), env.remoteRef('refs/heads/main')]

  const result = env.release(['--dry-run'])
  assert.equal(result.status, 0, result.output)
  assert.match(result.output, /① 升版本：将消费 1 条 changeset（add-demo\.md）/)
  assert.match(result.output, /② 打 tag：将给新版本打 tag/)
  assert.match(result.output, /③ 推送：将执行 git push --follow-tags origin main/)
  assert.match(result.output, /④ 建 Release：将给 v0\.0\.1、v0\.0\.2、新版本 建 Release/)

  assert.equal(env.head(), head)
  assert.equal(env.version(), '0.0.2')
  assert.equal(existsSync(join(env.work, '.changeset/add-demo.md')), true)
  assert.equal(env.git('status', '--porcelain'), '')
  assert.equal(env.git('tag', '--list'), 'v0.0.1\nv0.0.2')
  assert.equal(env.remoteRef('refs/heads/main'), remoteMain)
  assert.deepEqual(env.gh().created, [])
})

test('建 Release 失败后重新执行：做完的步骤跳过，只补 Release', (t) => {
  const env = setup(t, { releases: ['v0.0.1', 'v0.0.2'] })
  env.addChangeset('add-demo', '新增演示技能')

  const failed = env.release([], { FAKE_GH_FAIL_CREATE: '1' })
  assert.equal(failed.status, 1, failed.output)
  assert.match(failed.output, /④ 建 Release失败：gh release create v0\.0\.3/)
  assert.match(failed.output, /修好后重新执行 npm run release/)
  // 前三步已经做完、没有回滚
  const head = env.head()
  assert.equal(env.version(), '0.0.3')
  assert.equal(env.remoteRef('refs/heads/main'), head)
  assert.notEqual(env.remoteRef('refs/tags/v0.0.3'), '')
  assert.deepEqual(env.gh().created, [])

  const retried = env.release()
  assert.equal(retried.status, 0, retried.output)
  assert.match(retried.output, /① 升版本：没有待发版的 changeset，跳过/)
  assert.match(retried.output, /② 打 tag：v0\.0\.3 已有 tag，跳过/)
  assert.equal(env.head(), head)
  assert.deepEqual(env.gh().created, ['v0.0.3'])
})

test('gh 没登录：预检不通过', (t) => {
  const env = setup(t)
  env.addChangeset('add-demo', '新增演示技能')

  const result = env.release([], { FAKE_GH_LOGGED_OUT: '1' })
  assert.equal(result.status, 1, result.output)
  assert.match(result.output, /预检失败：gh 在 github\.com 上还没登录/)
  assert.equal(env.version(), '0.0.2')
})

test('别的主机上有账号失效：登录检查只看 github.com，预检照常通过', (t) => {
  const env = setup(t, { releases: ['v0.0.1', 'v0.0.2'] })

  const result = env.release(['--dry-run'], { FAKE_GH_OTHER_HOST_BROKEN: '1' })
  assert.equal(result.status, 0, result.output)
  assert.match(result.output, /③ 推送：将执行 git push/)
})

test('远端 main 上有本地没有的提交：预检不通过，不升版本、不打 tag', (t) => {
  const env = setup(t)
  // 另一份克隆往远端 main 推一个提交，本地的 main 没有它
  const other = join(env.root, 'other')
  const inOther = (...args) => assert.equal(spawnSync('git', args, { cwd: other, encoding: 'utf8' }).status, 0, `git ${args.join(' ')}`)
  // 裸仓库的 HEAD 不一定指向 main，克隆时点名要它
  assert.equal(spawnSync('git', ['clone', '-q', '--branch', 'main', env.remote, other]).status, 0)
  writeFileSync(join(other, 'docs.md'), '# 别处的提交\n')
  inOther('add', '--all')
  inOther('-c', 'user.name=other', '-c', 'user.email=other@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'docs: 别处的提交')
  inOther('push', '-q', 'origin', 'main')
  env.addChangeset('add-demo', '新增演示技能')
  const head = env.head()

  const result = env.release()
  assert.equal(result.status, 1, result.output)
  assert.match(result.output, /预检失败：远端 main 上有本地没有的提交/)
  assert.equal(env.head(), head)
  assert.equal(env.version(), '0.0.2')
  assert.equal(env.git('tag', '--list'), 'v0.0.1\nv0.0.2')
  assert.deepEqual(env.gh().created, [])
})

test('升版本做到一半失败：给出还原的办法，照着做能回到执行前', (t) => {
  const env = setup(t)
  // 清单写坏：changeset version 能做完，接着的版本同步脚本解析清单时失败
  env.write('.claude-plugin/plugin.json', '{ "version": "0.0.2" 这里不是合法的 JSON }\n')
  env.addChangeset('add-demo', '新增演示技能')
  const head = env.head()

  const result = env.release()
  assert.equal(result.status, 1, result.output)
  assert.match(result.output, /① 升版本失败：npm run version 没有执行成功/)
  assert.match(result.output, /先执行 git restore \. 还原/)
  assert.doesNotMatch(result.output, /做完的步骤会跳过/)
  assert.equal(env.head(), head)
  assert.notEqual(env.git('status', '--porcelain'), '')

  env.git('restore', '.')
  assert.equal(env.git('status', '--porcelain'), '')
  assert.equal(existsSync(join(env.work, '.changeset/add-demo.md')), true)
  assert.equal(env.version(), '0.0.2')
})

test('--dry-run 在推送失败之后：第 ④ 步列出已经打好 tag、还没推上去的版本，和接着真实执行的结果一致', (t) => {
  const env = setup(t, { releases: ['v0.0.1', 'v0.0.2'] })
  env.addChangeset('add-demo', '新增演示技能')
  // 推送地址指向不存在的仓库，让第 ③ 步失败；拉取地址不变，查远端状态照常
  env.git('remote', 'set-url', '--push', 'origin', join(env.root, 'missing.git'))

  const failed = env.release()
  assert.equal(failed.status, 1, failed.output)
  assert.match(failed.output, /③ 推送失败：git push --follow-tags origin main 没有执行成功/)
  assert.equal(env.version(), '0.0.3')
  assert.equal(env.remoteRef('refs/tags/v0.0.3'), '')
  env.git('config', '--unset', 'remote.origin.pushurl')

  const preview = env.release(['--dry-run'])
  assert.equal(preview.status, 0, preview.output)
  assert.match(preview.output, /② 打 tag：v0\.0\.3 已有 tag，跳过/)
  assert.match(preview.output, /④ 建 Release：将给 v0\.0\.3 建 Release/)
  assert.deepEqual(env.gh().created, [])

  const retried = env.release()
  assert.equal(retried.status, 0, retried.output)
  assert.deepEqual(env.gh().created, ['v0.0.3'])
})

test('--dry-run 在当前版本缺 tag、没有 changeset 时：第 ②、④ 步说法一致，和接着真实执行的结果一致', (t) => {
  const env = setup(t, { releases: ['v0.0.1'] })
  env.git('tag', '-d', 'v0.0.2')
  env.git('push', '-q', 'origin', ':refs/tags/v0.0.2')

  const preview = env.release(['--dry-run'])
  assert.equal(preview.status, 0, preview.output)
  assert.match(preview.output, /② 打 tag：将给 v0\.0\.2 打 tag/)
  assert.match(preview.output, /④ 建 Release：将给 v0\.0\.2 建 Release/)
  assert.equal(env.git('tag', '--list'), 'v0.0.1')

  const result = env.release()
  assert.equal(result.status, 0, result.output)
  assert.notEqual(env.remoteRef('refs/tags/v0.0.2'), '')
  assert.deepEqual(env.gh().created, ['v0.0.2'])
})

test('gh 没安装：预检不通过', (t) => {
  const env = setup(t)
  env.addChangeset('add-demo', '新增演示技能')
  // PATH 只留一个放着 node、npm、git 的目录和 /bin，真的假的 gh 都找不到
  const bin = join(env.root, 'no-gh')
  mkdirSync(bin)
  const tools = { node: process.execPath, npm: join(dirname(process.execPath), 'npm'), git: spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim() }
  for (const [name, target] of Object.entries(tools)) symlinkSync(target, join(bin, name))

  const result = env.release([], { PATH: `${bin}:/bin` })
  assert.equal(result.status, 1, result.output)
  assert.match(result.output, /预检失败：没有找到 gh：先安装 GitHub CLI/)
  assert.equal(env.version(), '0.0.2')
})

test('不认识的参数：预检不通过，不会当成正常执行', (t) => {
  const env = setup(t)
  env.addChangeset('add-demo', '新增演示技能')
  const remoteMain = env.remoteRef('refs/heads/main')

  const result = env.release(['--dryrun'])
  assert.equal(result.status, 1, result.output)
  assert.match(result.output, /预检失败：不认识的参数 --dryrun/)
  assert.equal(env.version(), '0.0.2')
  assert.equal(env.remoteRef('refs/heads/main'), remoteMain)
})

test('临时仓库里 pre-push 生效：带着待发版的 changeset 直接 git push 会被拦下，提示改用 npm run release', (t) => {
  const env = setup(t)
  env.addChangeset('add-demo', '新增演示技能')
  const remoteMain = env.remoteRef('refs/heads/main')

  const result = env.push()
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /还有没发版的 changeset（\.changeset\/add-demo\.md）：改用 npm run release 推送/)
  assert.equal(env.remoteRef('refs/heads/main'), remoteMain)
})
