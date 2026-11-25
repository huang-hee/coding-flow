import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

// 执行仓库里的整条讨论流程。场景只提供材料、语义判断和用户答复，组批、查证状态、批准与收尾均由入口处理。
function compile(file) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8')
  return ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
}

const logic = compile('../code/skills/deep-discuss.ts')
const types = {}
runInNewContext(compile('../code/types/deep-discuss.ts'), { exports: types })
const shared = {}
runInNewContext(compile('../code/skills/common.ts'), {
  exports: shared,
  require: createRequire(import.meta.url),
  getModelInfo: () => 'deep-discuss',
  getSkillExecutedExtraData: () => undefined,
})

const channel = '生产使用的存储渠道'
const limit = '甲网关单文件上限'
const sdk = '当前 SDK 的单文件上限'
const required = (subject, condition = '生产环境') => ({ subject, condition })
const record = (id, content, source = 'user', fact_subjects) => ({ kind: 'record', item: { id, title: id, matter_id: 'm', content, source, fact_subjects } })
const candidate = (id, conclusion, source = 'proposed') => ({ id, title: id, matter_id: 'm', content: conclusion, conclusion, source })
const reply = (action, ...changes) => ({ action, changes })
const approve = (id) => ({ kind: 'approve', id })
const recommendation = { recommended: '对', reason: '符合已定条件' }

function decision(content) {
  return {
    type: 'decision',
    content,
    multiple: false,
    recommended: ['A'],
    reason: '符合项目现状',
    options: [
      { key: 'A', content: '沿用', tradeoff: '兼容已有方案' },
      { key: 'B', content: '调整', tradeoff: '需要迁移' },
    ],
  }
}

/** 每个事件只在相应的提问或等待点交付；没有后续答复时，以用户要求中断结束。 */
async function discuss(fixture = {}, args = ['tech', '讨论导出']) {
  const trace = { prompts: [], local: [], official: [], memory: [], updates: [], waits: 0 }
  const callbacks = []
  const events = [...(fixture.events ?? [])]
  function respond(kind, state) {
    const event = events.shift()
    if (!event) return reply('interrupt')
    assert.equal(kind, event.kind)
    return event.respond({ state, callbacks })
  }

  const common = {
    resolveFileContent: (value) => (value.startsWith('/missing') ? { errors: ['文件不存在 ' + value] } : { content: value, errors: [] }),
    parseRuleList: (rules) => ({ rule_list: rules ? [{ content: rules, source: 'param' }] : [], errors: [] }),
    applyRuleList() {},
    generateSkillResult: shared.generateSkillResult,
  }
  const host = {
    require: (id) => (id === './common' ? common : types),
    requestTopic: () => fixture.topic,
    inferScenes: () => ['tech'],
    identifyMatters: () => ({ matters: [{ id: 'm', title: '导出', content: '导出', clarity: 'clear', depends_on: [], related: [], settled: false }] }),
    applyDiscussContent(content, scope, state) {
      state.pending.push(...(fixture.pending ?? []))
      return fixture.initial ?? []
    },
    reassessMatters(state) {
      state.matters[0].settled = fixture.settled ? fixture.settled(state) : state.conclusions.size > 0
    },
    identifyRequiredFacts: fixture.required ?? (() => []),
    findLocalFact(fact) {
      trace.local.push(fact)
      return fixture.local?.(fact)
    },
    startOfficialFactLookup(fact, callback) {
      trace.official.push(fact)
      callbacks.push(callback)
    },
    writeProjectFact(fact) {
      trace.memory.push(fact)
    },
    updateDiscussionFact(state, fact, previous) {
      trace.updates.push({ fact, previous })
      return fixture.update?.(state, fact, previous) ?? { invalidated: [], pending: [] }
    },
    buildBatch: (state) => ({ questions: fixture.questions?.(state) ?? [], pending: fixture.propose?.(state) ?? [] }),
    needsAnswer: fixture.needsAnswer ?? (() => true),
    needsEarlyApproval: fixture.early ?? (() => false),
    recommendApproval: () => recommendation,
    pickRoundLimit: fixture.roundLimit ?? (() => undefined),
    askRound(round, state) {
      const visible = Array.from(round, ({ id, question }) => {
        const label = question.type === 'approval' ? Array.from(question.items, (item) => item.id).join('+') : question.content
        return id ? id + '=' + label : label
      })
      trace.prompts.push(visible)
      return respond('ask', state)
    },
    waitForFactOrRequest(state) {
      trace.waits++
      return respond('wait', state)
    },
  }
  const exports = {}
  runInNewContext(logic, { exports, ...host })
  const result = await exports.default(...args)
  assert.equal(events.length, 0, '讨论提前结束，尚有未交付的用户答复或查询回执')
  return { ...structuredClone(trace), ...structuredClone(result), callbacks }
}

for (const known of [false, true]) {
  test('取得生产渠道后查网关上限，入口已知第二条依赖=' + known, async () => {
    const result = await discuss({
      initial: [record('部署', '沿用已批准的生产渠道')],
      required: (state) => (known || state.facts.get(channel)?.status === 'verified' ? [required(channel), required(limit)] : [required(channel)]),
      local: ({ subject }) => (subject === channel ? '甲网关' : '100 MB'),
      questions: (state) => (state.facts.get(limit)?.status === 'verified' ? [decision('每卷大小')] : []),
      needsAnswer: (question, state) => !state.conclusions.has('分卷'),
      settled: (state) => state.conclusions.has('分卷'),
      events: [{ kind: 'ask', respond: () => reply('return', record('分卷', '每卷 90 MB')) }],
    })
    assert.deepEqual(result.local, [required(channel), required(limit)])
    assert.deepEqual(result.prompts, [['Q1=每卷大小']])
    assert.equal(result.success, true)
    assert.equal(result.model, 'deep-discuss')
    assert.deepEqual(result.data.scenes, ['tech'])
    assert.deepEqual(Object.keys(result.data.conclusion_list[0]), ['id', 'title', 'content', 'source', 'note'])
    assert.equal(result.data.conclusion_list[0].note, '')
    assert.deepEqual(
      result.data.conclusion_list.map((item) => item.content),
      ['沿用已批准的生产渠道', '每卷 90 MB'],
    )
  })
}

test('必要上限尚在查，已登记的渠道 D1 等到确认轮', async () => {
  const result = await discuss({
    required: (state) => (state.facts.get(channel)?.status === 'verified' ? [required(channel), required(limit)] : [required(channel)]),
    local: ({ subject }) => (subject === channel ? '甲网关' : undefined),
    update: () => ({ invalidated: [], pending: [candidate('D1', '部署为甲网关', 'fact')] }),
    events: [
      {
        kind: 'wait',
        respond: ({ state }) => {
          assert.deepEqual(
            Array.from(state.pending, (item) => item.id),
            ['D1'],
          )
          return reply('interrupt')
        },
      },
    ],
  })
  assert.deepEqual(result.official, [required(limit)])
  assert.deepEqual(result.prompts, [])
  assert.equal(result.reason, '等待事实查询中断：用户主动要求中断')
})

test('取消到期提醒后，保留期沿用 C1，在最终确认中再问', async () => {
  const retention = candidate('C1', '保留 30 天')
  const result = await discuss({
    pending: [retention, candidate('D1', '审计渠道已启用', 'fact')],
    early: (item, state) => item.id === 'C1' && !state.conclusions.has('提醒'),
    questions: (state) =>
      state.conclusions.has('提醒') ? [] : [{ type: 'approval', items: [retention], options: ['对', '不对'], ...recommendation }, decision('报表标题')],
    needsAnswer: (question, state) => !state.conclusions.has('标题'),
    events: [{ kind: 'ask', respond: () => reply('continue', record('标题', '月报'), record('提醒', '本期取消到期提醒')) }],
  })
  assert.deepEqual(result.prompts, [
    ['Q1=C1', 'Q2=报表标题'],
    ['C1', 'D1'],
  ])
})

for (const action of ['return', 'continue']) {
  test('需要批准的上限和用户指令同时到达 ' + action, async () => {
    const result = await discuss({
      initial: [record('范围', '按月交付')],
      required: () => [required(limit)],
      update: (state, fact) => ({ invalidated: [], pending: [candidate('D1', fact.content, 'fact')] }),
      events: [
        {
          kind: 'wait',
          respond: ({ callbacks }) => {
            callbacks[0]({ status: 'verified', content: '甲网关上限 100 MB' })
            return reply(action)
          },
        },
        ...(action === 'continue' ? [{ kind: 'ask', respond: () => reply('return') }] : []),
      ],
    })
    assert.equal(result.success, false)
    assert.deepEqual(result.prompts, action === 'return' ? [] : [['D1']])
    assert.deepEqual(
      result.data.conclusion_list.map((item) => item.content),
      ['按月交付'],
    )
  })
}

const onePerRound = '每轮只问一题，包括确认轮'
const fiveTogether = '这五个独立问题放在同一轮'
const confirmationItems = [candidate('C1', '格式'), candidate('D1', '上限', 'fact')]
function onlyOne(rules) {
  assert.deepEqual(
    Array.from(rules, (rule) => rule.content),
    [onePerRound],
  )
  return 1
}

test('每轮只问一题也约束确认轮', async () => {
  const result = await discuss({ pending: confirmationItems, roundLimit: onlyOne }, ['tech', '导出', onePerRound])
  assert.deepEqual(result.prompts, [['C1']])
})

test('明确同轮的五个独立问题从 Q1 连续排到 Q5', async () => {
  const names = ['格式', '时区', '小数位', '文件名', '分隔符']
  const result = await discuss(
    {
      questions: () => names.map(decision),
      roundLimit(rules, phase, round) {
        assert.deepEqual(
          Array.from(rules, (rule) => rule.content),
          [fiveTogether],
        )
        assert.equal(phase, 'ordinary')
        assert.deepEqual(
          Array.from(round, ({ question }) => question.content),
          names,
        )
        return 5
      },
    },
    ['tech', '导出', fiveTogether],
  )
  assert.deepEqual(result.prompts, [['Q1=格式', 'Q2=时区', 'Q3=小数位', 'Q4=文件名', 'Q5=分隔符']])
})

test('上传和下载上限同为 100 MB，记忆和事项仍能区分', async () => {
  const facts = [required('单次上传上限', '生产网关'), required('下载分卷上限', '导出服务')]
  const result = await discuss({ required: () => facts, local: () => '100 MB' })
  const expected = facts.map((fact) => ({ ...fact, content: '100 MB' }))
  assert.deepEqual(result.memory, expected)
  assert.deepEqual(
    result.updates.map(({ fact }) => fact),
    expected,
  )
})

/** 月报标题独立于 SDK。标题答复到达时项目已升级，只有旧上限依赖升级前的依据。 */
function upgradeScenario(finding, action = 'continue') {
  let version = 'SDK 1'
  return {
    initial: [record('D1', '当前 SDK 上限 100 MB', 'fact', [sdk])],
    required: () => [required(sdk, version)],
    local: ({ condition }) => (condition === 'SDK 1' ? '当前 SDK 上限 100 MB' : undefined),
    questions: () => [decision('报表标题')],
    needsAnswer: (question, state) => !state.conclusions.has('标题'),
    settled: (state) => state.conclusions.has('D1') && state.conclusions.has('标题'),
    update(state, fact, previous) {
      if (fact.condition === 'SDK 2') assert.deepEqual(structuredClone(previous), { ...required(sdk, 'SDK 1'), content: '当前 SDK 上限 100 MB' })
      if (fact.content === '新 SDK 上限 80 MB') return { invalidated: ['D1'], pending: [candidate('D2', fact.content, 'fact')] }
      return { invalidated: [], pending: [] }
    },
    events: [
      {
        kind: 'ask',
        respond() {
          version = 'SDK 2'
          return reply(action, record('标题', '月报'))
        },
      },
      ...(action === 'continue'
        ? [
            {
              kind: 'wait',
              respond({ state, callbacks }) {
                assert.equal(state.conclusions.has('D1'), false)
                if (finding) callbacks[0](finding)
                return reply('return')
              },
            },
          ]
        : []),
    ],
  }
}

for (const finding of [{ status: 'unconfirmed' }, { status: 'verified', content: '新 SDK 上限 80 MB' }]) {
  test('旧上限复查后直接返回 ' + finding.status, async () => {
    const result = await discuss(upgradeScenario(finding))
    assert.equal(result.success, false)
    assert.deepEqual(result.official, [required(sdk, 'SDK 2')])
    assert.deepEqual(
      result.data.conclusion_list.map((item) => item.content),
      ['月报'],
    )
  })
}

test('补问话题时同时中断，保留中断步骤和两个文件错误', async () => {
  const result = await discuss({ topic: { action: 'interrupt', content: '/missing-topic.md' } }, ['tech', undefined, '/missing-rules.md'])
  assert.equal(result.success, false)
  assert.deepEqual(result.data, {})
  assert.equal(result.model, 'deep-discuss')
  assert.equal(result.reason, '确定讨论内容中断：用户主动要求中断\n读取讨论内容异常\n文件不存在 /missing-topic.md\n文件不存在 /missing-rules.md')
})

test('新 SDK 仍支持 100 MB 时恢复原批准顺序和来源', async () => {
  const result = await discuss(upgradeScenario({ status: 'verified', content: '新 SDK 仍允许上传 100 MB' }))
  assert.equal(result.success, true)
  assert.deepEqual(
    result.data.conclusion_list.map(({ id, content, source }) => [id, content, source]),
    [
      [1, '当前 SDK 上限 100 MB', 'fact'],
      [2, '月报', 'user'],
    ],
  )
  assert.deepEqual(result.prompts, [['Q1=报表标题']])
})

for (const action of ['return', 'interrupt']) {
  test('升级 SDK 同时要求收尾，直接核对有效结论 ' + action, async () => {
    const result = await discuss(upgradeScenario(undefined, action))
    assert.equal(result.success, false)
    assert.deepEqual(
      result.data.conclusion_list.map((item) => item.content),
      ['月报'],
    )
    assert.deepEqual(result.local, [required(sdk, 'SDK 1')])
    assert.deepEqual(result.official, [])
  })
}

test('复查还在等待时也只返回独立结论', async () => {
  const result = await discuss(upgradeScenario(undefined))
  assert.equal(result.success, false)
  assert.deepEqual(
    result.data.conclusion_list.map((item) => item.content),
    ['月报'],
  )
})

test('限一题的确认轮按 C、D 顺序续问，每组都省略 Q 号', async () => {
  const result = await discuss(
    {
      pending: confirmationItems,
      roundLimit: onlyOne,
      events: [
        { kind: 'ask', respond: () => reply('continue', approve('C1')) },
        { kind: 'ask', respond: () => reply('return', approve('D1')) },
      ],
    },
    ['tech', '导出', onePerRound],
  )
  assert.equal(result.success, true)
  assert.deepEqual(result.prompts, [['C1'], ['D1']])
  assert.deepEqual(
    result.data.conclusion_list.map((item) => item.source),
    ['proposed', 'fact'],
  )
})

test('只约束普通轮的题数规则保留确认轮默认分组', async () => {
  const result = await discuss(
    {
      pending: confirmationItems,
      roundLimit: (rules, phase) => (phase === 'ordinary' && rules[0].content === '普通提问每轮一题' ? 1 : undefined),
    },
    ['tech', '导出', '普通提问每轮一题'],
  )
  assert.deepEqual(result.prompts, [['C1', 'D1']])
})

test('多个依据分别复查，批准项只在全部依据适用后才可用', async () => {
  const storage = '存储空间配额'
  let upgraded = false
  const result = await discuss({
    required: () => [required(sdk, upgraded ? '新版本' : '旧版本'), required(storage, upgraded ? '新计划' : '旧计划')],
    local: () => (upgraded ? undefined : '100 MB'),
    propose: () => [candidate('C1', '分卷存储')],
    initial: [record('分卷', '按 100 MB 分卷', 'proposed', [sdk, storage])],
    pending: [{ ...candidate('T1', '两个上限足够'), source: 'inferred', fact_subjects: [sdk, storage] }],
    questions: () => [decision('报表标题')],
    needsAnswer: (question, state) => !state.conclusions.has('标题'),
    events: [
      {
        kind: 'ask',
        respond() {
          upgraded = true
          return reply('continue', record('标题', '月报'))
        },
      },
      {
        kind: 'wait',
        respond({ callbacks, state }) {
          callbacks[1]({ status: 'verified', content: '100 MB' })
          assert.equal(state.conclusions.has('分卷'), false)
          assert.equal(
            state.pending.some((item) => item.id === 'T1'),
            false,
          )
          return reply('continue')
        },
      },
      {
        kind: 'wait',
        respond({ callbacks, state }) {
          callbacks[0]({ status: 'verified', content: '100 MB' })
          assert.equal(state.conclusions.has('分卷'), true)
          assert.equal(
            state.pending.some((item) => item.id === 'T1'),
            true,
          )
          return reply('return')
        },
      },
    ],
  })
  assert.equal(result.success, false)
  assert.deepEqual(
    result.data.conclusion_list.map((item) => item.content),
    ['按 100 MB 分卷', '月报'],
  )
})

test('渠道回执改变已派查询的前提，迟到的旧上限不能写入项目记忆', async () => {
  const subject = '当前网关单文件上限'
  const result = await discuss({
    required: (state) => [required(channel), required(subject, state.facts.get(channel)?.last_verified?.content ?? '旧渠道')],
    initial: [record('范围', '按月交付')],
    events: [
      {
        kind: 'wait',
        respond({ callbacks }) {
          callbacks[0]({ status: 'verified', content: '甲网关' })
          callbacks[1]({ status: 'verified', content: '旧渠道上限 100 MB' })
          return reply('return')
        },
      },
    ],
  })
  assert.equal(result.success, false)
  assert.deepEqual(result.official, [required(channel), required(subject, '旧渠道')])
  assert.deepEqual(result.memory, [{ ...required(channel), content: '甲网关' }])
})

test('补问话题收到有效正文和中断，给定场景无效时两个原因都返回', async () => {
  const result = await discuss({ topic: { action: 'interrupt', content: '导出' } }, ['unknown', undefined])
  assert.equal(result.success, false)
  assert.equal(result.reason, '确定讨论内容中断：用户主动要求中断\n不认识的讨论场景：unknown')
})
