import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import test from 'node:test'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..')

// 与 refresh-codex-plugin.mjs 相同的锁路径：按真实市场缓存目录取哈希。
const refreshLockPath = (marketCache) => join(tmpdir(), `coding-flow-plugin-${createHash('sha256').update(realpathSync(marketCache)).digest('hex')}.flock`)

// 持有与刷新脚本同一把系统文件锁，直到调用返回的释放函数；用于验证无变化的检查不去等锁。
// Node 没有 flock，借 Python 子进程持锁：拿到锁后输出就绪行，stdin 关闭后退出，锁随进程释放。
const holdRefreshLock = async (path) => {
  const holder = spawn(
    'python3',
    [
      '-c',
      'import fcntl, os, sys\nfd = os.open(sys.argv[1], os.O_CREAT | os.O_RDWR, 0o600)\nfcntl.flock(fd, fcntl.LOCK_EX)\nprint("locked", flush=True)\nsys.stdin.read()',
      path,
    ],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  )
  const exited = new Promise((resolve) => holder.once('exit', resolve))
  // 必须等到就绪行才算持锁，否则断言可能在拿锁前跑完而误判通过。
  await new Promise((resolve, reject) => {
    holder.once('error', reject)
    exited.then((code) => reject(new Error(`持锁进程未拿到锁就退出：${code}`)))
    createInterface({ input: holder.stdout }).once('line', resolve)
  })
  return async () => {
    holder.stdin.end()
    await exited
  }
}

test('共享市场安装、保留启用范围的刷新、免初始化的职责注入', async (t) => {
  const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'coding-flow-plugin-test-')))
  t.after(() => rmSync(temporary, { recursive: true, force: true }))
  const source = join(temporary, 'source')
  const consumer = join(temporary, 'consumer')
  const isolatedHome = join(temporary, 'codex-home')
  const userConfig = join(isolatedHome, 'config.toml')
  for (const folder of [source, consumer, isolatedHome]) mkdirSync(folder)
  for (const name of [
    '.claude-plugin',
    '.codex-plugin',
    '.scripts',
    'adapters',
    'agents',
    'skills',
    'scripts',
    'hooks',
    'package.json',
    '.gitignore',
  ]) {
    cpSync(join(repo, name), join(source, name), { recursive: true })
  }
  const env = { ...process.env, CODEX_HOME: isolatedHome }
  const run = (command, args, options = {}) =>
    execFileSync(command, args, {
      cwd: source,
      env,
      encoding: 'utf8',
      timeout: 20000,
      stdio: ['pipe', 'pipe', 'pipe'],
      ...options,
    })
  const reload = (options) => JSON.parse(run('node', ['.scripts/refresh-codex-plugin.mjs'], options))
  const skillCount = readdirSync(join(source, 'skills')).filter((name) => existsSync(join(source, 'skills', name, 'SKILL.md'))).length

  assert.equal(reload().refreshed, false)
  assert.equal(existsSync(join(source, '.agents/plugins')), false)
  assert.equal(existsSync(join(source, '.codex/agents')), false)

  // 未安装时的后台检查不调用安装命令，也不改动源清单。
  const manifestPath = join(source, '.codex-plugin/plugin.json')
  const before = statSync(manifestPath).mtimeMs
  assert.equal(
    run('node', ['.scripts/refresh-codex-plugin-hook.mjs'], {
      input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'git status' } }),
      timeout: 2000,
    }),
    '',
  )
  assert.equal(statSync(manifestPath).mtimeMs, before)

  const codexAvailable = spawnSync('codex', ['--version'], { env, encoding: 'utf8' }).status === 0
  let installed = source
  if (codexAvailable) {
    run('git', ['init', '--quiet'])
    run('codex', ['plugin', 'marketplace', 'add', source, '--json'], { cwd: consumer })
    installed = JSON.parse(run('codex', ['plugin', 'add', 'coding-flow@coding-flow', '--json'], { cwd: consumer })).installedPath
    assert.notEqual(installed, source)
    assert.equal(existsSync(join(installed, 'adapters/codex/skills/setup-codex/SKILL.md')), false)
    assert.equal(existsSync(join(installed, 'scripts/sync-codex-agents.mjs')), false)
    assert.equal(readFileSync(join(installed, 'scripts/codex-role-hook.mjs'), 'utf8'), readFileSync(join(source, 'scripts/codex-role-hook.mjs'), 'utf8'))
    assert.equal(existsSync(join(installed, '.agents/plugins')), false)

    // 即使新位置的模板已经齐全，缓存单独残留的旧目录也要随原生刷新移除。
    const templates = 'skills/start-flow/templates'
    const templateNames = ['flow.yaml', 'requirement.md', 'spec-tech.md', 'spec-test.md', 'spec-ui.md', 'summary.md']
    const oldTemplates = join(installed, 'templates')
    cpSync(join(source, templates), oldTemplates, { recursive: true })
    assert.equal(reload().refreshed, true)
    assert.equal(existsSync(oldTemplates), false)
    for (const name of templateNames) {
      assert.deepEqual(readFileSync(join(installed, templates, name)), readFileSync(join(source, templates, name)))
    }
    assert.equal(reload().refreshed, false)

    // 从旧缓存升级时，安装器也必须移除已从源目录删除的初始化组件。
    const obsoleteSetup = join(installed, 'adapters/codex/skills/setup-codex')
    mkdirSync(obsoleteSetup, { recursive: true })
    writeFileSync(join(obsoleteSetup, 'SKILL.md'), 'obsolete setup fixture\n')
    writeFileSync(join(installed, 'scripts/sync-codex-agents.mjs'), '// obsolete generator fixture\n')
    writeFileSync(join(installed, 'scripts/codex-agents-hook.mjs'), '// obsolete sync hook fixture\n')
    assert.equal(reload().refreshed, true)
    assert.equal(existsSync(obsoleteSetup), false)
    assert.equal(existsSync(join(installed, 'scripts/sync-codex-agents.mjs')), false)
    assert.equal(existsSync(join(installed, 'scripts/codex-agents-hook.mjs')), false)

    // 从实际宿主目录确认共享技能与两个插件 hook 都由安装缓存提供。
    const server = spawn('codex', ['app-server', '--stdio'], { cwd: consumer, env, stdio: ['pipe', 'pipe', 'ignore'] })
    t.after(() => server.kill())
    const pending = new Map()
    const lines = createInterface({ input: server.stdout })
    lines.on('line', (line) => {
      const message = JSON.parse(line)
      const request = pending.get(message.id)
      if (!request) return
      clearTimeout(request.timeout)
      pending.delete(message.id)
      if (message.error) request.reject(new Error(JSON.stringify(message.error)))
      else request.resolve(message.result)
    })
    const rpc = (id, method, params) =>
      new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          pending.delete(id)
          reject(new Error(`宿主请求超时：${method}`))
        }, 10000)
        pending.set(id, { resolve, reject, timeout })
        server.stdin.write(JSON.stringify({ id, method, params }) + '\n')
      })
    try {
      await rpc(1, 'initialize', {
        clientInfo: { name: 'coding_flow_plugin_test', title: 'Plugin test', version: '0.0.1' },
        capabilities: { experimentalApi: true, requestAttestation: false },
      })
      server.stdin.write(JSON.stringify({ method: 'initialized' }) + '\n')
      const skills = await rpc(2, 'skills/list', { cwds: [consumer], forceReload: true })
      const bundledSkills = skills.data[0].skills.filter((skill) => skill.name.startsWith('coding-flow:'))
      assert.equal(bundledSkills.length, skillCount)
      assert.ok(bundledSkills.every((skill) => skill.path.startsWith(installed + '/')))
      assert.deepEqual(skills.data[0].errors, [])
      const { plugin } = await rpc(3, 'plugin/read', {
        marketplacePath: join(source, '.claude-plugin/marketplace.json'),
        pluginName: 'coding-flow',
      })
      assert.ok(!plugin.onboardingSkill)
      assert.equal(plugin.hooks.length, 2)
      const { data } = await rpc(4, 'hooks/list', { cwds: [source] })
      const roleHook = data[0].hooks.find((hook) => hook.pluginId === 'coding-flow@coding-flow' && hook.eventName === 'subagentStart')
      assert.equal(roleHook?.enabled, true)
      assert.equal(roleHook?.trustStatus, 'untrusted')

      const checkDispatch = (taskName) => {
        const output = run('node', ['.scripts/refresh-codex-plugin-hook.mjs'], {
          input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd: source, tool_name: 'spawn_agent', tool_input: { task_name: taskName } }),
        })
        return JSON.parse(output.trim() || '{}').hookSpecificOutput
      }
      const untrusted = checkDispatch('cf_engineer__login')
      assert.equal(untrusted?.permissionDecision, 'deny')
      assert.match(untrusted.permissionDecisionReason, /\/hooks/)
      assert.equal(checkDispatch('ordinary_task'), undefined)

      // 仅在临时配置中模拟已审核的版本；修改技能后，第一次派发就应发现审核已失效。
      const [declarationHash, contentHash] = roleHook.currentHash.split('/')
      appendFileSync(
        userConfig,
        `\n[hooks.state.${JSON.stringify(roleHook.key)}]\ntrusted_hash = ${JSON.stringify(declarationHash)}\ntrusted_content_hash = ${JSON.stringify(contentHash)}\n`,
      )
      assert.equal(checkDispatch('cf_engineer__login'), undefined)
      const skillPath = join(source, 'skills/implement/SKILL.md')
      appendFileSync(skillPath, '\n待审核的技能正文\n')
      const modified = checkDispatch('cf_engineer__login')
      assert.equal(modified?.permissionDecision, 'deny')
      assert.match(modified.permissionDecisionReason, /modified/)
      assert.equal(checkDispatch('cf_engineer__login')?.permissionDecision, 'deny')
    } finally {
      server.kill()
      lines.close()
      for (const request of pending.values()) clearTimeout(request.timeout)
    }
    const projectConfig = join(source, '.codex/config.toml')
    mkdirSync(dirname(projectConfig), { recursive: true })
    const configure = (globalEnabled, projectEnabled) => {
      const toggle = (value) => (value === undefined ? '' : `[plugins."coding-flow@coding-flow"]\nenabled = ${value}\n`)
      writeFileSync(
        userConfig,
        `# 保留用户配置原样\n[marketplaces.coding-flow]\nsource_type = "local"\nsource = ${JSON.stringify(source)}\n[projects.${JSON.stringify(source)}]\ntrust_level = "trusted"\n${toggle(globalEnabled)}`,
      )
      writeFileSync(projectConfig, '# 保留项目配置原样\n' + toggle(projectEnabled))
    }
    for (const [globalEnabled, projectEnabled, expected] of [
      [false, true, true],
      [undefined, true, true],
      [true, false, false],
      [false, false, false],
      [true, undefined, true],
      [undefined, undefined, false],
    ]) {
      await t.test(`刷新保留配置：用户 ${globalEnabled}，项目 ${projectEnabled}`, () => {
        configure(globalEnabled, projectEnabled)
        const userBefore = readFileSync(userConfig)
        const projectBefore = readFileSync(projectConfig)
        const cachedRole = join(installed, 'agents/engineer.md')
        const cacheBefore = readFileSync(cachedRole)
        appendFileSync(join(source, 'agents/engineer.md'), `\n刷新场景 ${globalEnabled}/${projectEnabled}\n`)
        assert.equal(reload().refreshed, expected)
        assert.deepEqual(readFileSync(userConfig), userBefore)
        assert.deepEqual(readFileSync(projectConfig), projectBefore)
        assert.deepEqual(readFileSync(cachedRole), expected ? readFileSync(join(source, 'agents/engineer.md')) : cacheBefore)
      })
    }
    configure(false, true)
    reload()

    // 已安装且无变化时不争用锁；纯查询即使遇到外部编辑，也留待后续同步事件处理。
    // 测试持有真实刷新锁：这两类检查若去等锁，会在 2 秒超时内失败。
    const lock = refreshLockPath(join(isolatedHome, 'plugins/cache/coding-flow'))
    t.after(() => {
      if (existsSync(lock)) unlinkSync(lock)
    })
    const releaseLock = await holdRefreshLock(lock)
    try {
      assert.equal(reload({ timeout: 2000 }).refreshed, false)
      appendFileSync(join(source, 'agents/engineer.md'), '\n外部编辑\n')
      const cachedBeforeQuery = readFileSync(join(installed, 'agents/engineer.md'))
      assert.equal(
        run('node', ['.scripts/refresh-codex-plugin-hook.mjs'], {
          input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'git status --short' } }),
          timeout: 2000,
        }),
        '',
      )
      assert.deepEqual(readFileSync(join(installed, 'agents/engineer.md')), cachedBeforeQuery)
    } finally {
      await releaseLock()
    }
    const userBefore = readFileSync(userConfig)
    assert.equal(run('node', ['.scripts/refresh-codex-plugin-hook.mjs'], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit' }) }), '')
    assert.deepEqual(readFileSync(userConfig), userBefore)
    assert.deepEqual(readFileSync(join(installed, 'agents/engineer.md')), readFileSync(join(source, 'agents/engineer.md')))

    // 安装器失败时不触碰用户配置和既有缓存，下一次仍能重试。
    const nativeManifest = readFileSync(manifestPath)
    writeFileSync(manifestPath, JSON.stringify({ ...JSON.parse(nativeManifest), name: 'different-plugin' }))
    const cachedManifest = readFileSync(join(installed, '.codex-plugin/plugin.json'))
    assert.throws(() => reload())
    assert.deepEqual(readFileSync(userConfig), userBefore)
    assert.deepEqual(readFileSync(join(installed, '.codex-plugin/plugin.json')), cachedManifest)
    writeFileSync(manifestPath, nativeManifest)
  } else t.diagnostic('未安装 Codex CLI，跳过市场安装与缓存刷新；直接验证职责注入脚本。')

  // 子任务从安装缓存读取职责；使用项目不需要任何初始化文件。
  const transcript = join(temporary, 'child.jsonl')
  const meta = {
    id: 'child-1',
    session_id: 'root-1',
    parent_thread_id: 'root-1',
    agent_path: '/root/cf_engineer__login',
    source: { subagent: { thread_spawn: { parent_thread_id: 'root-1', agent_path: '/root/cf_engineer__login', agent_role: null } } },
  }
  writeFileSync(transcript, JSON.stringify({ type: 'session_meta', payload: meta }) + '\n')
  const hook = (event) =>
    JSON.parse(
      run('node', [join(installed, 'scripts/codex-role-hook.mjs')], {
        cwd: consumer,
        input: JSON.stringify({
          hook_event_name: event,
          cwd: consumer,
          agent_type: 'default',
          agent_id: 'child-1',
          session_id: 'root-1',
          transcript_path: transcript,
        }),
      }),
    )
  const instructions = () => hook('SubagentStart').hookSpecificOutput.additionalContext
  assert.match(hook('SessionStart').hookSpecificOutput.additionalContext, /cf_<岗位标记>/)
  assert.match(instructions(), /"role":"engineer"/)
  assert.equal(existsSync(join(consumer, '.codex')), false)
  appendFileSync(join(source, 'agents/engineer.md'), '\n插件更新验证\n')
  await Promise.all(Array.from({ length: 6 }, () => promisify(execFile)('node', ['.scripts/refresh-codex-plugin.mjs'], { cwd: source, env, timeout: 10000 })))
  assert.match(instructions(), /插件更新验证/)
  assert.equal(existsSync(join(consumer, '.codex')), false)
  if (codexAvailable) assert.equal(reload().refreshed, false)
  if (codexAvailable) {
    run('codex', ['plugin', 'remove', 'coding-flow@coding-flow', '--json'], { cwd: consumer })
    assert.equal(existsSync(installed), false)
  }
})
