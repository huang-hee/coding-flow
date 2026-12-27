import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { posix } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import * as yaml from 'yaml'

const compiled = new Map()
const declared = new Map()
const handlers = 'skills/result-handlers'

// 用同一份内存流程文件跑入口、清单、派发和写入。模型答复、宿主操作和各技能的返回由用例提供。
// real 里列的结果处理模块用真实代码，不用下面的桩；模块里 export declare 的函数也从 operations 里取。
function loadFlow({ tasks = [], common, operations, processChange, real = [] } = {}) {
  let state = { name: '导出', branch: 'main', rank: 'simple', projects: [], status: 'active', tasks }
  const complete = (_, { key }) => ({ write_list: [{ layer: 'task', action: 'update', key, data: { status: 'done' } }] })
  const stubs = {
    'change-flow': { processChange, splitUserChange: () => undefined, SHOW_ONLY_ADJUST_SKILLS: [] },
    'next-step': { addAfterCancel: () => [], addUncheckedChange: () => [], hasProjectFileChanged: operations?.hasProjectFileChanged ?? (() => true) },
    'run-test': { handleRunTestResult: complete },
  }
  const modules = {
    'node:fs': { mkdirSync() {} },
    'node:path': posix,
    yaml,
    'skills/common': {
      getRepoRoot: () => '/project',
      getCurrentBranch: () => 'main',
      isGitRepo: () => true,
      resolveFileContent: (content) => ({ content, errors: [] }),
      readFileContent: () => yaml.stringify(state),
      writeFileContent: (_, text) => (state = yaml.parse(text)),
      ...common,
    },
    ...Object.fromEntries(
      Object.entries(stubs)
        .filter(([name]) => !real.includes(name))
        .map(([name, stub]) => [`${handlers}/${name}`, stub]),
    ),
  }
  function load(id) {
    if (modules[id]) return modules[id]
    const exports = (modules[id] = {})
    if (!compiled.has(id)) {
      const source = readFileSync(new URL(`../code/${id}.ts`, import.meta.url), 'utf8')
      compiled.set(id, ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)
      declared.set(
        id,
        Array.from(source.matchAll(/^export declare function (\w+)/gm), ([, name]) => name),
      )
    }
    const require = (name) => load(name.startsWith('.') ? posix.join(posix.dirname(id), name) : name)
    runInNewContext(compiled.get(id), { exports, require, structuredClone, ...operations }, { filename: id })
    for (const name of declared.get(id)) if (operations?.[name]) exports[name] = operations[name]
    return exports
  }
  load(`${handlers}/common`).invokeSkill = operations?.invokeSkill
  return { flow: load('skills/start-flow'), arrange: load(`${handlers}/arrange-tasks`), affect: load(`${handlers}/affect-tasks`), state: () => state, load }
}

test('读不了的流程文件直接返回已知错误，返回时不重读', async () => {
  let reads = 0
  const { flow } = loadFlow({
    common: {
      readFileContent() {
        reads++
        return 'tasks: ['
      },
    },
  })
  const result = await flow.startFlow('继续')
  assert.equal(reads, 1)
  assert.equal(result.progress.status, 'unreadable')
  assert.match(result.errors[0], /读不了/)
})

test('流程文件里的分支和读的分支对不上，按读不了停下，不写文件', async () => {
  const writes = []
  const { flow } = loadFlow({
    common: {
      readFileContent: () => yaml.stringify({ name: '导出', branch: 'other', rank: 'simple', projects: [], status: 'active', tasks: [] }),
      writeFileContent: (path) => writes.push(path),
    },
    operations: { readEntryIntents: () => ({ intents: ['stop'] }), stopRunningInstances() {} },
  })
  const result = await flow.startFlow('终止')
  assert.deepEqual(writes, [])
  assert.equal(result.progress.status, 'unreadable')
  assert.deepEqual([...result.errors], ['分支 main 的流程文件读不了或者结构不对：文件里的 branch 是 other，对不上'])
})

test('简单档补建技术讨论，派发和重算等待时都要挡住依赖它的 CR', () => {
  const { flow, arrange, affect } = loadFlow({ operations: { replaceChangedContent: (_, content) => content } })
  const rank = 'simple'
  const planned = arrange.arrangeTasks({ rank, branch: 'main', projects: [], schemes: [{ scene: 'review', content: '审查旧客户端兼容性' }] })
  const current = { status: 'active', rank, tasks: planned.map(affect.toTaskItem) }
  const preview = structuredClone(current.tasks)
  const { write_list } = affect.writeAffected(preview, [], [{ key: 'tech_discuss', content: '旧客户端是否仍须支持？' }], [], { flow: current, rank })
  assert.deepEqual([...flow.applyFlowWrites(current, write_list)], [])
  const runnable = () => Array.from(flow.locateRunnableRounds(current).runnable_list, ({ key }) => key)
  assert.deepEqual(runnable(), ['tech_discuss'])
  affect.recomputeWaits(current.tasks, rank)
  assert.deepEqual(runnable(), ['tech_discuss'])
})

test('一般档补聊 UI 不改变项目实现的逻辑轮', () => {
  const { arrange, affect } = loadFlow({ operations: { replaceChangedContent: (_, content) => content } })
  const rank = 'normal'
  const task = affect.toTaskItem({ key: 'implement_server', skill: 'implement', items: [{ wait: ['$tech_discuss'] }] })
  const tasks = [task]
  affect.writeAffected(tasks, [], [{ key: 'ui_discuss', content: '是否增加状态页？' }], [], { flow: { tasks }, rank })
  assert.equal(arrange.getImplementStage(task.items[0].wait), '$tech_discuss')
})

const commit = { key: 'commit_push', status: 'todo', skill: 'flow-commit', items: [{ id: 1, status: 'todo', params: [['a.ts'], 'main', '改导出'] }] }

function confirmChange(firstReply, common, operations) {
  const events = []
  const result = loadFlow({
    tasks: [commit],
    common,
    processChange(_, source, change) {
      events.push(change)
      const data = { key: 'run_test', skill: 'run-test', items: [{ params: [change] }] }
      return { write_list: [{ layer: 'task', action: 'add', before: 'commit_push', data }] }
    },
    operations: {
      fillRefParams: (_, round) => round.params,
      buildCommitPreview: () => '提交导出功能',
      isCommitPreviewComplete: () => true,
      askCommitConfirmation() {
        events.push('确认')
        return events.length === 1 ? firstReply : { declined: true }
      },
      invokeSkill(skill) {
        events.push(skill)
        if (skill === 'flow-commit') return { success: true, data: { status: 'pushed', message: '改导出', commit_id: 'abc123' } }
        return { success: true }
      },
      listRunningRounds: () => [],
      summarizeTaskResult: (_, task) => task.status,
      ...operations,
    },
  })
  return { ...result, events }
}

test('先别提交，同时要求补测，测完重新确认', async () => {
  const { flow, events } = confirmChange({ declined: true, change: '补测空列表' })
  await flow.runFlow('continue')
  assert.deepEqual(events, ['确认', '补测空列表', 'run-test', '确认'])
})

test('明确要求补测后暂停，继续时才重新确认', async () => {
  const { flow, events, state } = confirmChange({ change: '补测空列表', pause_after_change: true })
  const result = await flow.runFlow('continue')
  assert.deepEqual(events, ['确认', '补测空列表', 'run-test'])
  assert.equal(result.progress.status, 'active')
  assert.equal(result.errors[0], '用户要求暂停')
  assert.match(result.resume_hint, /继续/)
  assert.equal(state().tasks.at(-1).status, 'todo')
  await flow.runFlow('continue')
  assert.equal(events.at(-1), '确认')
})

test('只拒绝提交，保持待提交，不做变更', async () => {
  const { flow, events, state } = confirmChange({ declined: true })
  await flow.runFlow('continue')
  assert.deepEqual(events, ['确认'])
  assert.equal(state().tasks[0].status, 'todo')
})

test('确认提交成功，返回提交信息和已完成状态', async () => {
  const { flow, events } = confirmChange({})
  const result = await flow.runFlow('continue')
  assert.deepEqual(events, ['确认', 'flow-commit'])
  assert.equal(result.progress.status, 'finished')
  assert.equal(result.summary.commit.commit_id, 'abc123')
})

test('提交成功、推送失败，保留提交信息并返回推送原因', async () => {
  const reason = '推送失败\n推送被拒绝'
  const data = { status: 'committed', message: '改导出', commit_id: 'abc123' }
  const { flow } = confirmChange({}, {}, { invokeSkill: () => ({ success: true, data, reason }) })
  const result = await flow.runFlow('continue')
  assert.equal(result.progress.status, 'finished')
  assert.deepEqual({ ...result.summary.commit }, { message: data.message, commit_id: data.commit_id, unpushed: true })
  assert.deepEqual([...result.errors], [reason])
})

test('提交失败，回退原轮次，流程保持进行中', async () => {
  const operations = {
    invokeSkill: () => ({ success: false, data: { status: 'not-committed' }, reason: '提交被拒绝' }),
    isFlowCausedCommitFailure: () => false,
    decideCommitFailure: () => ({ decided: '先不提交', retry: false }),
  }
  const { flow, state } = confirmChange({}, {}, operations)
  const result = await flow.runFlow('continue')
  assert.equal(result.progress.status, 'active')
  assert.deepEqual(state().tasks, [commit])
  assert.match(result.errors.join(' '), /提交被拒绝/)
})

function failWrite() {
  throw new Error('ENOSPC')
}

test('确认提交后写入失败，不调提交技能，不把完成状态写进返回', async () => {
  const { flow, events } = confirmChange({}, { writeFileContent: failWrite })
  const result = await flow.runFlow('continue')
  assert.deepEqual(events, ['确认'])
  assert.equal(result.progress.status, 'active')
  assert.match(result.errors[0], /ENOSPC/)
  assert.equal(result.summary?.commit, undefined)
})

// 确认提交时先写的那次成功，提交技能返回之后的写入都失败
function failLaterWrites() {
  let count = 0
  return {
    writeFileContent() {
      count++
      if (count > 1) failWrite()
    },
  }
}

test('提交失败，回退时写入失败，返回里带上没提交上的原因', async () => {
  const operations = {
    invokeSkill: () => ({ success: false, data: { status: 'not-committed' }, reason: '提交被拒绝：钩子没过' }),
    isFlowCausedCommitFailure: () => false,
    decideCommitFailure: () => ({ decided: '先不提交', retry: false }),
  }
  const { flow } = confirmChange({}, failLaterWrites(), operations)
  const result = await flow.runFlow('continue')
  assert.equal(result.progress.status, 'finished')
  assert.deepEqual(
    [...result.errors],
    ['commit_push 的第 1 轮的返回没记上：分支 main 的流程文件写入失败：ENOSPC', '没有提交上，先不提交：提交被拒绝：钩子没过'],
  )
})

test('提交失败、要再提交，回退时写入失败，返回里带上没提交上的原因', async () => {
  const operations = {
    invokeSkill: () => ({ success: false, data: { status: 'not-committed' }, reason: '提交被拒绝：钩子没过' }),
    isFlowCausedCommitFailure: () => false,
    decideCommitFailure: () => ({ decided: '修好钩子再提交', retry: true }),
  }
  const { flow } = confirmChange({}, failLaterWrites(), operations)
  const result = await flow.runFlow('continue')
  assert.deepEqual([...result.errors], ['commit_push 的第 1 轮的返回没记上：分支 main 的流程文件写入失败：ENOSPC', '没有提交上：提交被拒绝：钩子没过'])
})

test('流程的改动引起提交失败，回退时写入失败，返回里带上没提交上的原因', async () => {
  const operations = {
    invokeSkill: () => ({ success: false, data: { status: 'not-committed' }, reason: '提交被拒绝：钩子没过' }),
    isFlowCausedCommitFailure: () => true,
  }
  const { flow } = confirmChange({}, failLaterWrites(), operations)
  const result = await flow.runFlow('continue')
  assert.deepEqual([...result.errors], ['commit_push 的第 1 轮的返回没记上：分支 main 的流程文件写入失败：ENOSPC', '没有提交上：提交被拒绝：钩子没过'])
})

test('提交上了没推上去，之后写入失败，返回里带上推送被拒绝，提交信息还在', async () => {
  const reason = '推送被拒绝'
  const data = { status: 'committed', message: '改导出', commit_id: 'abc123' }
  const { flow } = confirmChange({}, failLaterWrites(), { invokeSkill: () => ({ success: true, data, reason }) })
  const result = await flow.runFlow('continue')
  assert.deepEqual([...result.errors], ['commit_push 的第 1 轮的返回没记上：分支 main 的流程文件写入失败：ENOSPC', reason])
  assert.deepEqual({ ...result.summary.commit }, { message: data.message, commit_id: data.commit_id, unpushed: true })
})

test('流程没改项目文件、没有可提交的改动，之后写入失败，返回里不带没有提交上', async () => {
  const operations = {
    invokeSkill: () => ({ success: false, data: { status: 'not-committed' }, reason: '没有可提交的改动' }),
    hasProjectFileChanged: () => false,
    isNothingToCommit: () => true,
  }
  const { flow } = confirmChange({}, failLaterWrites(), operations)
  const result = await flow.runFlow('continue')
  assert.deepEqual([...result.errors], ['commit_push 的第 1 轮的返回没记上：分支 main 的流程文件写入失败：ENOSPC'])
})

// 下面是档位和清单的规则：定档按方案条数往上修、简单档的执行测试和一般档的出稿默认不排、一般档文档只写一次

const scheme = (scene, count = 3) => ({ scene, content: Array.from({ length: count }, (_, index) => `${index + 1}. ${scene} 第 ${index + 1} 条`).join('\n') })
const keysOf = (list) => Array.from(list, ({ key }) => key)
const taskOf = (list, name) => list.find(({ key }) => key === name)
const marksOf = (content) => Array.from([content].flat(), (value) => value.split('\n')[0])
const web = { name: 'web', has_page: true }
const requirement = scheme('requirement')
const tech = scheme('tech')
const ui = scheme('ui')
const settled = { requirement, tech, ui }
const noAffected = () => ({ affected: [], unplaced: [] })
const collectSettledParts = (_, kinds) => kinds.filter((kind) => settled[kind]).map((kind) => ({ kind, content: settled[kind].content }))

test('简单档默认不排执行测试，动了业务逻辑、主动要求测或者聊过测试方案才排', () => {
  const { arrange } = loadFlow()
  const info = { rank: 'simple', branch: 'main', projects: [], schemes: [requirement, tech] }
  assert.deepEqual(keysOf(arrange.arrangeTasks(info)), ['req_discuss', 'tech_discuss', 'implement', 'code_review', 'commit_push'])
  assert.deepEqual(keysOf(arrange.arrangeTasks({ ...info, needs_test: true })).slice(2), ['implement', 'run_test', 'code_review', 'commit_push'])
  assert.ok(keysOf(arrange.arrangeTasks({ ...info, schemes: [requirement, scheme('test')] })).includes('run_test'))
})

test('一般档文档只写一次：engineer 写，等清单里的全部讨论，排了出稿的再等出稿', () => {
  const { arrange } = loadFlow()
  const info = { rank: 'normal', branch: 'main', projects: [web], schemes: [requirement, tech] }
  const plain = arrange.arrangeTasks(info)
  const discuss_waits = ['$req_discuss', '$tech_discuss', '$ui_discuss', '$test_discuss', '$review_discuss']
  assert.deepEqual(keysOf(plain), [
    'req_discuss',
    'tech_discuss',
    'implement_web',
    'ui_discuss',
    'test_discuss',
    'review_discuss',
    'write_spec',
    'run_test',
    'code_review',
    'flow_summary',
    'commit_push',
  ])
  const spec = taskOf(plain, 'write_spec')
  assert.equal(spec.agent, 'engineer')
  assert.deepEqual(
    Array.from(spec.items, ({ skill }) => skill),
    ['write-file'],
  )
  assert.deepEqual([...spec.items[0].wait], discuss_waits)
  // 默认不排出稿：实现只有逻辑、交互两轮
  assert.equal(taskOf(plain, 'implement_web').items.length, 2)
  const designed = arrange.arrangeTasks({ ...info, needs_design: true })
  assert.ok(keysOf(designed).includes('design_discuss'))
  assert.deepEqual([...taskOf(designed, 'implement_web').items[2].wait], ['$tech_discuss', '$design_discuss'])
  assert.deepEqual([...taskOf(designed, 'write_spec').items[0].wait], [...discuss_waits, '$design_discuss'])
})

test('复杂档照旧：一场一份文档，有页面就排出稿', () => {
  const { arrange } = loadFlow()
  const list = arrange.arrangeTasks({ rank: 'complex', branch: 'main', projects: [web], schemes: [requirement, tech] })
  assert.deepEqual(keysOf(list), [
    'req_discuss',
    'write_req_spec',
    'tech_discuss',
    'write_tech_spec',
    'implement_web',
    'ui_discuss',
    'write_ui_spec',
    'design_discuss',
    'test_discuss',
    'write_test_spec',
    'review_discuss',
    'run_test',
    'code_review',
    'flow_summary',
    'commit_push',
  ])
  assert.deepEqual([...taskOf(list, 'write_tech_spec').items[0].wait], ['$tech_discuss'])
  assert.equal(taskOf(list, 'implement_web').items.length, 3)
})

// 首聊聊完到排出正式清单；模型的判断由入参给
async function runFirstChat({ schemes, base, counts = {}, projects = [], needs_test = false, needs_design = false }) {
  let basics
  const { load } = loadFlow({
    operations: {
      readConfirmedFirst: () => undefined,
      buildSchemes: () => schemes,
      findOpenMatters: () => undefined,
      evaluateRank: () => ({ rank: base, basis: '基准依据' }),
      countSchemeItems: ({ scene }) => counts[scene] ?? 0,
      proposeBranch: () => [{ branch: 'main', note: '沿用' }],
      nameRequirement: () => '导出',
      pickProjects: () => projects,
      confirmFirstPlan(_, value) {
        basics = value
        return {}
      },
      findFlowFileOnBranch: () => false,
      findAffectedTasks: noAffected,
      isTestNeeded: () => needs_test,
      isDesignNeeded: () => needs_design,
    },
  })
  const item = { key: 'first_discuss', id: 1, skill: 'deep-discuss', result: { success: true, data: { scenes: schemes.map(({ scene }) => scene) } } }
  const { write_list } = await load(`${handlers}/deep-discuss`).handleDeepDiscussResult({ status: 'active', tasks: [] }, item)
  const added = write_list.filter(({ layer, action }) => layer === 'task' && action === 'add')
  return { basics, rank: write_list[0].data.rank, keys: Array.from(added, ({ data }) => data.key) }
}

test('定档先按判据表判基准档，再按方案条数只往上修：数技术方案，没聊技术数需求方案', async () => {
  const both = [requirement, tech]
  // 基准档、聊过的场景、各场方案的条数、定出来的档位
  const cases = [
    ['simple', both, { tech: 10, requirement: 40 }, 'simple'],
    ['simple', both, { tech: 11, requirement: 3 }, 'normal'],
    ['simple', both, { tech: 31, requirement: 3 }, 'complex'],
    ['simple', [requirement], { requirement: 30 }, 'normal'],
    ['simple', [requirement], { requirement: 31 }, 'complex'],
    ['normal', both, { tech: 7, requirement: 9 }, 'normal'],
    ['complex', both, { tech: 3, requirement: 3 }, 'complex'],
  ]
  for (const [base, schemes, counts, expected] of cases) {
    const { rank } = await runFirstChat({ schemes, base, counts, projects: [web] })
    assert.equal(rank, expected, `基准 ${base}，条数 ${JSON.stringify(counts)}`)
  }
  const { basics } = await runFirstChat({ schemes: both, base: 'simple', counts: { tech: 11 }, projects: [web] })
  assert.equal(basics.rank_basis, '基准依据；技术方案有 11 条，按条数往上定为一般')
})

test('首聊定成简单档：不用测的不排执行测试', async () => {
  const schemes = [requirement, tech]
  assert.deepEqual((await runFirstChat({ schemes, base: 'simple' })).keys, ['req_discuss', 'tech_discuss', 'implement', 'code_review', 'commit_push'])
  assert.ok((await runFirstChat({ schemes, base: 'simple', needs_test: true })).keys.includes('run_test'))
})

test('首聊定成一般档：有页面也默认不排出稿，提到要出稿才排', async () => {
  const schemes = [requirement, tech]
  const plain = await runFirstChat({ schemes, base: 'normal', projects: [web] })
  assert.ok(plain.keys.includes('write_spec'))
  assert.ok(!plain.keys.includes('design_discuss'))
  assert.ok((await runFirstChat({ schemes, base: 'normal', projects: [web], needs_design: true })).keys.includes('design_discuss'))
})

// 流程里的一轮返回：这一轮先记已返回，再接上返回处理给的写入，放进流程信息再看
async function handleRound(module, handler, operations, current, item) {
  const { load, flow } = loadFlow({
    operations: { findAffectedTasks: noAffected, collectSettledParts, replaceChangedContent: (_, content) => content, ...operations },
  })
  const { write_list } = await load(`${handlers}/${module}`)[handler](current, item)
  const returned = { layer: 'round', action: 'update', key: item.key, id: item.id, data: { status: 'done' } }
  assert.deepEqual([...flow.applyFlowWrites(current, [returned, ...write_list])], [])
  return current
}

function buildFlow(info, doing) {
  const { arrange, affect } = loadFlow()
  const tasks = arrange.arrangeTasks({ branch: 'main', ...info }).map(affect.toTaskItem)
  const task = taskOf(tasks, doing)
  task.status = 'doing'
  task.items.at(-1).status = 'doing'
  return { name: '导出', branch: 'main', rank: info.rank, projects: info.projects.map(({ name }) => name), status: 'active', tasks }
}

async function confirmTech(base, count) {
  const operations = {
    collectFlowSchemes: (_, schemes) => [requirement, ...schemes],
    buildSchemes: () => [tech],
    findOpenMatters: () => undefined,
    pickProjects: () => [web],
    evaluateRank: () => ({ rank: base, basis: '基准依据' }),
    countSchemeItems: () => count,
    confirmTechPlan: () => ({}),
    hasDeclineRecord: () => false,
    isTestNeeded: () => false,
    isDesignNeeded: () => false,
  }
  const current = buildFlow({ rank: 'normal', projects: [], schemes: [requirement], until_tech: true }, 'tech_discuss')
  const item = { key: 'tech_discuss', id: 1, skill: 'deep-discuss', result: { success: true, data: {} } }
  return handleRound('deep-discuss', 'handleDeepDiscussResult', operations, current, item)
}

test('聊技术聊完重新定档再排其余清单：简单档不排文档和执行测试，一般档排一个写文档任务', async () => {
  const simple = await confirmTech('simple', 5)
  assert.equal(simple.rank, 'simple')
  assert.deepEqual(keysOf(simple.tasks), ['req_discuss', 'tech_discuss', 'implement', 'code_review', 'commit_push'])
  const normal = await confirmTech('simple', 12)
  assert.equal(normal.rank, 'normal')
  assert.ok(keysOf(normal.tasks).includes('write_spec'))
  assert.ok(!keysOf(normal.tasks).includes('design_discuss'))
})

async function finishUiDiscuss(needs_design, extra = {}) {
  const operations = {
    collectFlowSchemes: (_, schemes) => [requirement, tech, ...schemes],
    buildSchemes: () => [ui],
    findOpenMatters: () => undefined,
    judgeScope: (_, current) => current,
    isDesignNeeded: () => needs_design,
    ...extra,
  }
  const current = buildFlow({ rank: 'normal', projects: [web], schemes: [requirement, tech] }, 'ui_discuss')
  const item = { key: 'ui_discuss', id: 1, skill: 'deep-discuss', result: { success: true, data: {} } }
  return handleRound('deep-discuss', 'handleDeepDiscussResult', operations, current, item)
}

test('一般档聊完一场：方案换进写文档那一轮，不提前派出', async () => {
  const { tasks } = await finishUiDiscuss(false)
  const [round] = taskOf(tasks, 'write_spec').items
  assert.equal(round.status, 'todo')
  assert.deepEqual(marksOf(round.params[0]), ['需求方案：', '技术方案：', 'UI方案：', '$prompt'])
  assert.ok(!keysOf(tasks).includes('design_discuss'))
})

test('一般档聊 UI 时别的场景跟着变了：给写文档任务的变动落进待派发那一轮，这一场的方案照常换进去', async () => {
  const changed = '需求方案：\n1. 导出上限 5000 条'
  const { tasks } = await finishUiDiscuss(false, {
    findAffectedTasks: () => ({ affected: [{ key: 'write_spec', content: [{ type: '方案变动', content: '导出上限，1000 条 → 5000 条' }] }], unplaced: [] }),
    // 模型在需求方案最新的完整内容上换进这次的变动，写成明确的内容，别的部分留着代指
    replaceChangedContent: (existing, _changes, _appended, parts) => [
      ...(parts.some(({ kind, content }) => kind === 'requirement' && content) ? [changed] : []),
      ...existing,
    ],
  })
  const { items } = taskOf(tasks, 'write_spec')
  assert.equal(items.length, 1)
  assert.equal(items[0].status, 'todo')
  assert.deepEqual(marksOf(items[0].params[0]), ['需求方案：', '技术方案：', 'UI方案：', '$prompt'])
  assert.equal(items[0].params[0][0], changed)
})

test('一般档排完清单后聊 UI 时才提到要出稿：补出稿和实现的样式和布局那一轮', async () => {
  const { tasks } = await finishUiDiscuss(true)
  assert.equal(keysOf(tasks)[keysOf(tasks).indexOf('design_discuss') + 1], 'test_discuss')
  assert.deepEqual([...taskOf(tasks, 'implement_web').items.at(-1).wait], ['$tech_discuss', '$design_discuss'])
  for (const key of ['write_spec', 'run_test', 'code_review']) assert.ok(taskOf(tasks, key).items[0].wait.includes('$design_discuss'), key)
})

async function finishDesign(current, status) {
  const operations = { showDesignResult() {}, summarizeDesign: () => '订单列表：design/order.html', listDesignChanges: () => [] }
  const item = { key: 'design_discuss', id: 1, skill: 'design-ui', result: { success: true, data: { design_list: [{ page: '订单列表', status }] } } }
  return handleRound('design-ui', 'handleDesignUiResult', operations, current, item)
}

test('一般档出稿返回：设计稿清单换进写文档那一轮和实现的样式和布局那一轮', async () => {
  const info = { rank: 'normal', projects: [web], schemes: [requirement, tech, ui], needs_design: true }
  const { tasks } = await finishDesign(buildFlow(info, 'design_discuss'), 'confirmed')
  assert.deepEqual(marksOf(taskOf(tasks, 'write_spec').items[0].params[0]), ['需求方案：', '技术方案：', 'UI方案：', '设计稿：', '$prompt'])
  assert.deepEqual(marksOf(taskOf(tasks, 'implement_web').items[2].params[1]), ['设计稿：'])
})

test('页面全都不出稿：别的部分都写上了才去掉写文档那一轮的代指', async () => {
  // 一般档：测试、CR 方案还没聊完，代指还代表它们，留着
  const normal = await finishDesign(
    buildFlow({ rank: 'normal', projects: [web], schemes: [requirement, tech, ui], needs_design: true }, 'design_discuss'),
    'dropped',
  )
  assert.deepEqual(marksOf(taskOf(normal.tasks, 'write_spec').items[0].params[0]), ['$prompt'])
  // 复杂档：写 UI 文档只差设计稿清单，去掉
  const current = buildFlow({ rank: 'complex', projects: [web], schemes: [requirement, tech, ui] }, 'design_discuss')
  const [round] = taskOf(current.tasks, 'write_ui_spec').items
  round.params[0] = [`UI方案：\n${ui.content}`, '$prompt']
  const complex = await finishDesign(current, 'dropped')
  assert.deepEqual(marksOf(taskOf(complex.tasks, 'write_ui_spec').items[0].params[0]), ['UI方案：'])
})

test('简单档清单里没有执行测试：实现做完不用测的直接审，动了业务逻辑或者要求测的当场建执行测试', () => {
  for (const needed of [false, true]) {
    const operations = {
      hasCodeChangedSince: () => true,
      hasBugFixSinceTest: () => false,
      isLastReviewPassed: () => false,
      hasDeclineRecord: () => false,
      hasSelfTestScripts: () => false,
      hasProjectFileChanged: () => true,
      buildRetestContent: () => ['这次实现的改动'],
      findJointProjects: () => [],
      collectFlowSchemes: () => [requirement, tech],
      collectSettledParts,
      isTestNeeded: () => needed,
    }
    const { load } = loadFlow({ real: ['next-step'], operations })
    const current = buildFlow({ rank: 'simple', projects: [], schemes: [requirement, tech] }, 'implement')
    const done = [{ layer: 'task', action: 'update', key: 'implement', data: { status: 'done' } }]
    const writes = load(`${handlers}/next-step`).addNextRounds(current, { key: 'implement', id: 1 }, done)
    const added = writes.filter(({ layer, action }) => layer === 'task' && action === 'add')
    assert.deepEqual(keysOf(Array.from(added, ({ data }) => data)), needed ? ['run_test'] : [])
    assert.equal(writes.length > 0, needed)
    // 当场建的那一轮和排清单时排的一样，前面写上聊过的方案
    if (needed) assert.deepEqual(marksOf(added[0].data.items[0].params[0]), ['需求方案：', '这次实现的改动'])
  }
})

test('简单档清单里没有执行测试：变更里补的用例当场建执行测试，实现做完把这次要测的接在后面', async () => {
  const supplement = '补一条用例：导出 5000 条时不超时'
  let asked = 0
  const operations = {
    findChangeAffected: () => ({
      affected: [
        { key: 'implement', id: 1, content: [{ type: '方案变动', content: '导出上限，1000 条 → 5000 条' }] },
        { key: 'run_test', content: supplement },
      ],
      unplaced: [],
    }),
    judgeScope: (_, current) => current,
    isDesignNeeded: () => false,
    replaceChangedContent: (existing, content) => [...existing, ...content],
    collectSettledParts,
    readContextContent: () => undefined,
    collectFlowSchemes: () => [requirement, tech],
    isTestNeeded: () => (asked++, false),
    hasCodeChangedSince: () => true,
    hasBugFixSinceTest: () => false,
    isLastReviewPassed: () => true,
    hasDeclineRecord: () => false,
    hasSelfTestScripts: () => false,
    hasProjectFileChanged: () => true,
    buildRetestContent: () => ['这次实现的改动'],
    findJointProjects: () => [],
  }
  const { load, flow } = loadFlow({ real: ['change-flow', 'next-step'], operations })
  // 实现第 1 轮已经做完，用户再改一处并补一条这处的用例
  const current = buildFlow({ rank: 'simple', projects: [], schemes: [requirement, tech] }, 'implement')
  const implement = taskOf(current.tasks, 'implement')
  implement.status = 'done'
  implement.items[0].status = 'done'
  const settled_change = { settled: ['导出上限改成 5000 条', supplement], schemes: [] }
  const changed = await load(`${handlers}/change-flow`).processChange(current, '用户变更', undefined, undefined, settled_change)
  assert.deepEqual([...flow.applyFlowWrites(current, changed.write_list)], [])
  assert.deepEqual(keysOf(current.tasks), ['req_discuss', 'tech_discuss', 'implement', 'run_test', 'code_review', 'commit_push'])
  assert.deepEqual(marksOf(taskOf(current.tasks, 'run_test').items[0].params[0]), ['需求方案：', supplement])
  // 实现追加的那一轮做完：不再看要不要测，这次要测的接在那一轮后面
  const round = implement.items.at(-1)
  round.status = 'done'
  implement.status = 'done'
  const done = [{ layer: 'task', action: 'update', key: 'implement', data: { status: 'done' } }]
  const next = load(`${handlers}/next-step`).addNextRounds(current, { key: 'implement', id: round.id }, done)
  assert.deepEqual([...flow.applyFlowWrites(current, next)], [])
  assert.equal(asked, 0)
  assert.equal(taskOf(current.tasks, 'run_test').items.length, 1)
  assert.deepEqual(marksOf(taskOf(current.tasks, 'run_test').items[0].params[0]), ['需求方案：', supplement, '这次实现的改动'])
})

// 简单档变更里补一条用例，再说这条不要了，给出撤掉前后执行测试那一轮的样子
// scheduled：排清单时就排了执行测试；needs_test：撤掉之后判要不要测；implemented：撤掉之前实现做完，实现结果已经写进那一轮
// schemes：聊过的方案；doing：正在做的任务；others：一起补的、不撤的用例；context：从上下文读的方案；removes_ui：不补用例，变更去掉整份 UI 方案
// removes_test：不补用例，测试方案只有一条，说这条不测了，整份测试方案去掉；cancels_implement：撤掉之前实现整个取消了
async function dropSupplement({
  scheduled = false,
  needs_test,
  implemented = false,
  schemes = [requirement, tech],
  doing = 'implement',
  others = [],
  context,
  removes_ui = false,
  removes_test = false,
  cancels_implement = false,
}) {
  const supplement = '补一条用例：导出 5000 条时不超时'
  const result = '实现结果：\n导出已改好'
  let dropped = false
  const findAffected = () => {
    if (removes_ui) return { key: 'run_test', id: 1, content: [{ type: '删除功能', content: 'UI 方案，整份去掉' }] }
    if (removes_test) return { key: 'run_test', id: 1, content: '测试方案第 1 条不测了', dropped: true }
    return dropped ? { key: 'run_test', id: 1, content: `不要了：${supplement}`, dropped } : { key: 'run_test', content: [supplement, ...others] }
  }
  const operations = {
    findChangeAffected: () => ({ affected: [findAffected()], unplaced: [] }),
    judgeScope: (_, current) => current,
    isDesignNeeded: () => false,
    // 补的接在后面；又说不要了的，去掉写着它的那一条，别的原样
    replaceChangedContent: (existing, content) => {
      if (removes_ui) return existing.filter((value) => !value.startsWith('UI方案：'))
      if (removes_test) return existing.filter((value) => !value.startsWith('测试方案：'))
      return dropped ? existing.filter((value) => value !== supplement) : [...existing, ...content]
    },
    // 只看补的还在不在的，实现结果不算别的
    isSupplementGone: (content, supplement_only) =>
      ![supplement, ...others].some((value) => content.includes(value)) && (supplement_only || !content.includes(result)),
    collectSettledParts,
    readContextContent: () => context,
    collectFlowSchemes: () => schemes,
    isTestNeeded: () => needs_test,
    hasDeclineRecord: () => false,
    hasSelfTestScripts: () => false,
    buildRetestContent: () => [result],
  }
  const { load, flow } = loadFlow({ real: ['change-flow', 'next-step'], operations })
  const current = buildFlow({ rank: 'simple', projects: [], schemes, needs_test: scheduled }, doing)
  const { processChange } = load(`${handlers}/change-flow`)
  const readRound = () => {
    const { items } = taskOf(current.tasks, 'run_test')
    assert.equal(items.length, 1)
    return { status: items[0].status, content: marksOf(items[0].params[0]) }
  }
  const change = async (content) => {
    const { write_list } = await processChange(current, '用户变更', undefined, undefined, { settled: [content], schemes: [] })
    assert.deepEqual([...flow.applyFlowWrites(current, write_list)], [])
    return readRound()
  }
  let before = removes_ui || removes_test ? readRound() : await change(supplement)
  if (implemented) {
    const returned = { layer: 'round', action: 'update', key: 'implement', id: 1, data: { status: 'done' } }
    const done = { layer: 'task', action: 'update', key: 'implement', data: { status: 'done' } }
    const next = load(`${handlers}/next-step`).addNextRounds(current, { key: 'implement', id: 1 }, [done])
    assert.deepEqual([...flow.applyFlowWrites(current, [returned, done, ...next])], [])
    before = readRound()
  }
  if (cancels_implement) {
    const implement = taskOf(current.tasks, 'implement')
    implement.status = 'done'
    for (const round of implement.items) Object.assign(round, { status: 'canceled', skip_reason: '不做了' })
  }
  dropped = true
  return { before, after: await change('那条用例不要了') }
}

test('简单档当场建的执行测试：补的用例撤光了、不用测的，这一轮取消；已经接上实现结果的也一样', async () => {
  const { before, after } = await dropSupplement({ needs_test: false })
  assert.deepEqual(before, { status: 'todo', content: ['需求方案：', '补一条用例：导出 5000 条时不超时'] })
  assert.equal(after.status, 'canceled')
  const implemented = await dropSupplement({ needs_test: false, implemented: true })
  assert.deepEqual(implemented.before, { status: 'todo', content: ['需求方案：', '补一条用例：导出 5000 条时不超时', '实现结果：'] })
  assert.equal(implemented.after.status, 'canceled')
})

test('简单档当场建的执行测试：补的用例撤光了、要测的，这一轮留着，不再带这条用例', async () => {
  const { after } = await dropSupplement({ needs_test: true })
  assert.deepEqual(after, { status: 'todo', content: ['需求方案：'] })
})

test('简单档排清单时就排了执行测试：补的用例撤掉、要测的，这一轮留着', async () => {
  const { before, after } = await dropSupplement({ scheduled: true, needs_test: true })
  assert.deepEqual(before, { status: 'todo', content: ['需求方案：', '$prompt', '补一条用例：导出 5000 条时不超时'] })
  assert.deepEqual(after, { status: 'todo', content: ['需求方案：', '$prompt'] })
})

test('简单档当场建的执行测试：补了两条用例只撤一条、不用测的，这一轮留着，剩下那条还在', async () => {
  const other = '补一条用例：导出空列表'
  const { before, after } = await dropSupplement({ needs_test: false, others: [other] })
  assert.deepEqual(before, { status: 'todo', content: ['需求方案：', '补一条用例：导出 5000 条时不超时', other] })
  assert.deepEqual(after, { status: 'todo', content: ['需求方案：', other] })
})

test('简单档聊过测试方案的执行测试：补的用例撤掉、不用测的，这一轮留着', async () => {
  const { before, after } = await dropSupplement({ needs_test: false, schemes: [requirement, scheme('test')] })
  assert.deepEqual(before, { status: 'todo', content: ['需求方案：', '测试方案：', '$prompt', '补一条用例：导出 5000 条时不超时'] })
  assert.deepEqual(after, { status: 'todo', content: ['需求方案：', '测试方案：', '$prompt'] })
})

test('简单档聊过需求和测试、测试方案只有一条：这条说不测了、整份测试方案没了、不用测的，这一轮留着', async () => {
  const { before, after } = await dropSupplement({ needs_test: false, schemes: [requirement, scheme('test')], removes_test: true })
  assert.deepEqual(before, { status: 'todo', content: ['需求方案：', '测试方案：', '$prompt'] })
  assert.deepEqual(after, { status: 'todo', content: ['需求方案：', '$prompt'] })
})

test('简单档的执行测试：实现整个取消了，补的用例撤光了、不用测的，这一轮留着', async () => {
  const { before, after } = await dropSupplement({ needs_test: false, cancels_implement: true })
  assert.deepEqual(before, { status: 'todo', content: ['需求方案：', '补一条用例：导出 5000 条时不超时'] })
  assert.deepEqual(after, { status: 'todo', content: ['需求方案：'] })
})

test('简单档排清单时就排了执行测试、没补过用例：变更去掉整份 UI 方案、不用测的，这一轮留着', async () => {
  const { before, after } = await dropSupplement({ scheduled: true, needs_test: false, schemes: [requirement, ui], removes_ui: true })
  assert.deepEqual(before, { status: 'todo', content: ['需求方案：', 'UI方案：', '$prompt'] })
  assert.deepEqual(after, { status: 'todo', content: ['需求方案：', '$prompt'] })
})

test('简单档只聊了 CR、清单里没有实现：补的用例当场建的执行测试，用例撤光了、要测的，这一轮也取消', async () => {
  const context = '从上下文读的方案'
  const { before, after } = await dropSupplement({ needs_test: true, schemes: [scheme('review')], doing: 'code_review', context })
  assert.deepEqual(before, { status: 'todo', content: [context, '补一条用例：导出 5000 条时不超时'] })
  assert.equal(after.status, 'canceled')
})

test('后台任务的执行要求：有遗漏、错误的，有把握的尝试补全或修正', () => {
  const { load } = loadFlow()
  const prompt = load(`${handlers}/common`).buildRoundPrompt('implement', true, ['requirement', '方案', 'main'])
  assert.match(prompt, /执行中发现方案有遗漏、错误的，职责范围内有把握的尝试补全或修正，接着做/)
})
