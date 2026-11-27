import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const require = createRequire(import.meta.url)

function compile(file) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8')
  return ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
}

const types = {}
runInNewContext(compile('../code/types/code-review.ts'), { exports: types })
const commonLogic = compile('../code/skills/common.ts')
const commonTypes = {}
runInNewContext(compile('../code/types/common.ts'), { exports: commonTypes })
const logic = compile('../code/skills/code-review.ts')
const {
  ECodeReviewStatus,
  EPreviousReviewResult,
  EReviewBaseline,
  EReviewDimension,
  EReviewItemResult,
  EReviewItemSource,
  EReviewOpinionCategory,
  EReviewTargetType,
} = types

const orderCode = 'src/order/sort.ts'
const orderTest = 'src/order/sort.test.ts'
const techPlan = 'docs/spec-tech.md'
const crPlan = 'docs/cr-plan.md'
const reviewText = '请审查这次订单排序的代码改动。'
const item = { id: 'A1', dimension: EReviewDimension.MAINTAINABILITY, content: '核对同权重订单的排序', source: EReviewItemSource.GIVEN }
const previousOpinion = { id: 'CR7', summary: '同权重订单顺序不稳定', required: true }

// 提供仓库状态、规则提取和静态核查结果，入口负责规则的生效时机、范围、快照及状态。
async function review(t, fixture = {}, args = [reviewText]) {
  const root = mkdtempSync(join(tmpdir(), 'code-review-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  if (fixture.documents) {
    mkdirSync(join(root, 'docs'))
    writeFileSync(join(root, techPlan), '技术方案要求相同权重保留输入顺序。')
    writeFileSync(join(root, crPlan), 'CR 方案要求检查排序稳定性及对应的测试。')
  }
  const hashes = new Map(Object.entries(fixture.hashes ?? { [orderCode]: 'code-hash' }))
  const calls = []
  const contentReads = []
  const common = {}
  runInNewContext(commonLogic, {
    exports: common,
    require: (id) =>
      id === 'node:fs'
        ? {
            ...require(id),
            readFileSync(path, ...options) {
              contentReads.push(path)
              fixture.assertReadable?.(path)
              return readFileSync(path, ...options)
            },
          }
        : require(id),
    isLegalFilePath: isAbsolute,
    getSkillExecutedExtraData: () => undefined,
  })
  function readReviewFileState(path) {
    contentReads.push(path)
    fixture.assertReadable?.(path)
    return hashes.has(path) ? { state: 'exists', hash: hashes.get(path) } : { state: 'missing' }
  }
  const exports = {}
  const modules = {
    './common': {
      ...common,
      isGitRepo: () => true,
      getRepoRoot: () => root,
      parseRuleList(rules, content, options) {
        const { content: resolved, errors } = common.resolveFileContent(rules, options)
        const rule_list = resolved ? [{ content: resolved, source: commonTypes.ERuleSource.PARAM }] : []
        rule_list.push(...(fixture.parseContextRules?.(content) ?? []))
        return { rule_list, errors }
      },
      applyRuleList: (ruleList) => fixture.applyRules?.(ruleList),
    },
    '../types/common': commonTypes,
    '../types/code-review': types,
  }
  runInNewContext(logic, {
    exports,
    require: (id) => modules[id] ?? require(id),
    process,
    findReviewContentFromContext() {
      calls.push('context')
      return fixture.context
    },
    mergeSkillDefaultRuleList(ruleList, defaults) {
      ruleList.push(...defaults)
    },
    extractReviewInfo(content, supportingFiles, rules) {
      calls.push('extract')
      return fixture.extract?.(content, supportingFiles, root, rules) ?? fixture.info ?? {}
    },
    listUncommittedReviewFiles(projectRoot) {
      assert.equal(projectRoot, root)
      calls.push('git')
      return fixture.uncommitted ?? [orderCode]
    },
    readReviewFileState,
    completeReviewItems() {
      calls.push('complete')
      return structuredClone(fixture.items ?? [item])
    },
    checkPreviousReviewOpinions(info, records) {
      calls.push('previous')
      records.previous_review_check.push(...(fixture.previousChecks ?? []))
    },
    checkReviewItem(item, records) {
      calls.push('check')
      item.result = EReviewItemResult.PASSED
      fixture.checkItem?.(item, records)
    },
    scanReviewChanges(info, records) {
      calls.push('scan')
      for (const { files } of records.scope) {
        for (const path of files) {
          const state = readReviewFileState(path)
          if (state.state === 'exists') records.reviewed_files.push({ path, hash: state.hash })
        }
      }
      fixture.scanChanges?.(records)
    },
  })
  const result = await exports.default(...(typeof args === 'function' ? args(root) : args))
  return { result: structuredClone(result), calls, contentReads }
}

function documentMaterial({ explicit = false, changedFiles = false } = {}) {
  return {
    documents: true,
    hashes: { [orderCode]: 'code-hash', [orderTest]: 'test-hash', [techPlan]: 'tech-hash', [crPlan]: 'plan-hash' },
    uncommitted: [orderCode, orderTest, techPlan, crPlan],
    extract(content, supportingFiles, root) {
      assert.ok(content.startsWith(reviewText))
      assert.ok(content.endsWith('技术方案要求相同权重保留输入顺序。\nCR 方案要求检查排序稳定性及对应的测试。'))
      assert.deepEqual(Array.from(supportingFiles), [join(root, techPlan), join(root, crPlan)])
      return {
        technical_plan: '相同权重保留输入顺序',
        review_plan: '检查排序稳定性及对应的测试',
        supporting_files: supportingFiles,
        ...(changedFiles ? { implement_result: { changed_files: [orderCode] }, test_result: { local_test_files: [orderTest] } } : {}),
        ...(explicit ? { file_targets: [{ type: EReviewTargetType.FILE, path: crPlan }] } : {}),
      }
    },
  }
}

function documentArgs(root, request = reviewText) {
  return [[request, join(root, techPlan), join(root, crPlan)]]
}

const codeSnapshot = [
  { path: orderCode, hash: 'code-hash' },
  { path: orderTest, hash: 'test-hash' },
]

test('S01 读取技术方案和 CR 方案，审查范围和快照只包含实现及本地测试改动', async (t) => {
  const { result, calls } = await review(t, documentMaterial({ changedFiles: true }), documentArgs)
  assert.equal(result.success, true)
  assert.equal(result.data.status, ECodeReviewStatus.PASSED)
  assert.deepEqual(result.data.review_scope, [{ baseline: EReviewBaseline.CHANGED_FILES, files: [orderCode, orderTest] }])
  assert.deepEqual(result.data.snapshot, codeSnapshot)
  assert.equal(calls.includes('git'), false)
})

test('使用工作区改动兜底时，已改动的方案仍只提供审查依据', async (t) => {
  const { result, calls } = await review(t, documentMaterial(), documentArgs)
  assert.equal(result.success, true)
  assert.equal(result.data.status, ECodeReviewStatus.PASSED)
  assert.deepEqual(result.data.review_scope, [{ baseline: EReviewBaseline.UNCOMMITTED_CHANGES, files: [orderCode, orderTest] }])
  assert.deepEqual(result.data.snapshot, codeSnapshot)
  assert.ok(calls.includes('git'))
})

test('明确指定审查 CR 方案本身时，工作区中该文档的改动进入范围和快照', async (t) => {
  const { result } = await review(t, documentMaterial({ explicit: true }), (root) => documentArgs(root, `${reviewText}仅审查 CR 方案文件本身。`))
  assert.equal(result.success, true)
  assert.equal(result.data.status, ECodeReviewStatus.PASSED)
  assert.deepEqual(
    result.data.review_scope.flatMap(({ files }) => files),
    [crPlan],
  )
  assert.deepEqual(result.data.snapshot, [{ path: crPlan, hash: 'plan-hash' }])
})

test('按上轮快照审查新增、变化和删除，快照保留未变文件并独立返回旧意见核对', async (t) => {
  const unchanged = 'src/order/priority.ts'
  const removed = 'src/order/legacy-sort.ts'
  const previousCheck = { id: previousOpinion.id, summary: previousOpinion.summary, result: EPreviousReviewResult.RESOLVED, reason: '同权重顺序已核实' }
  const { result, calls } = await review(t, {
    info: {
      implement_result: { changed_files: [orderCode, orderTest, unchanged] },
      previous_review: {
        snapshot: [
          { path: orderCode, hash: 'old-code-hash' },
          { path: unchanged, hash: 'priority-hash' },
          { path: removed, hash: 'legacy-hash' },
        ],
      },
      previous_opinions: [previousOpinion],
    },
    hashes: { [orderCode]: 'code-hash', [orderTest]: 'test-hash', [unchanged]: 'priority-hash' },
    previousChecks: [previousCheck],
  })
  assert.equal(result.success, true)
  assert.equal(result.data.status, ECodeReviewStatus.PASSED)
  assert.deepEqual(
    result.data.review_scope.map(({ baseline, files }) => ({ baseline, files: files.toSorted() })),
    [{ baseline: EReviewBaseline.SNAPSHOT, files: [orderCode, orderTest, removed].toSorted() }],
  )
  assert.deepEqual(Object.fromEntries(result.data.snapshot.map(({ path, hash }) => [path, hash])), {
    [orderCode]: 'code-hash',
    [orderTest]: 'test-hash',
    [unchanged]: 'priority-hash',
  })
  assert.deepEqual(result.data.previous_review_check, [previousCheck])
  assert.equal('opinion_list' in result.data, false)
  assert.ok(calls.indexOf('previous') < calls.indexOf('check'))
})

test('普通范围只审查 public.ts，范围外的旧文件仍按原有基线核对状态', async (t) => {
  const publicFile = 'public.ts'
  const privateFile = 'private.ts'
  const prior = { path: privateFile, hash: 'private-before' }
  const { result, contentReads } = await review(t, {
    info: {
      implement_result: { changed_files: [publicFile, privateFile] },
      previous_review: { snapshot: [prior] },
      file_targets: [{ type: EReviewTargetType.FILE, path: publicFile }],
    },
    hashes: { [publicFile]: 'public-hash', [privateFile]: 'private-after' },
  })
  assert.equal(result.success, true)
  assert.deepEqual(result.data.review_scope, [{ baseline: EReviewBaseline.SNAPSHOT, files: [publicFile] }])
  assert.deepEqual(result.data.snapshot, [prior, { path: publicFile, hash: 'public-hash' }])
  assert.ok(contentReads.includes(privateFile))
})

test('连续三轮审查保留旧意见的必改标记，无新改动时仍复核', async (t) => {
  const previousCheck = {
    id: previousOpinion.id,
    summary: previousOpinion.summary,
    result: EPreviousReviewResult.UNRESOLVED,
    reason: '原代码仍未调整',
  }
  const originalOpinion = {
    id: previousOpinion.id,
    review_item_id: item.id,
    location: { path: orderCode, line: 12 },
    problem: previousOpinion.summary,
    evidence: '比较同等权重时返回 1',
    suggestion: '同等权重时返回 0',
    category: EReviewOpinionCategory.ERROR,
    required: true,
    reason: '违反稳定性要求',
  }
  const original = await review(t, {
    checkItem(check, records) {
      check.result = EReviewItemResult.FAILED
      check.opinion_ids = [originalOpinion.id]
      records.opinion_list.push(originalOpinion)
    },
  })
  assert.deepEqual(original.result.data.opinion_list, [originalOpinion])

  const fixture = { uncommitted: [], info: { previous_review: original.result.data }, previousChecks: [previousCheck] }
  const defaultReview = await review(t, fixture)
  assert.equal(defaultReview.result.success, true)
  assert.equal(defaultReview.result.data.status, ECodeReviewStatus.FAILED)
  const reportedCheck = { ...previousCheck, required: true }
  assert.deepEqual(defaultReview.result.data.previous_review_check, [reportedCheck])
  assert.equal('review_scope' in defaultReview.result.data, false)
  assert.equal('opinion_list' in defaultReview.result.data, false)
  assert.equal(defaultReview.calls.includes('complete'), false)
  assert.equal(defaultReview.calls.includes('scan'), false)
  assert.ok(defaultReview.calls.includes('previous'))

  const thirdReview = await review(t, { ...fixture, info: { previous_review: defaultReview.result.data } })
  assert.equal(thirdReview.result.success, true)
  assert.equal(thirdReview.result.data.status, ECodeReviewStatus.FAILED)
  assert.deepEqual(thirdReview.result.data.previous_review_check, [reportedCheck])
})

test('缺少原必改记录的旧意见仍按编号复核，保留原因并报告缺少判定依据', async (t) => {
  const previousCheck = {
    id: previousOpinion.id,
    summary: previousOpinion.summary,
    result: EPreviousReviewResult.UNRESOLVED,
    reason: '证据仍不足，无法确认问题已修复',
  }
  const { result, calls } = await review(t, {
    uncommitted: [],
    info: { previous_review: { previous_review_check: [previousCheck] } },
    previousChecks: [previousCheck],
  })
  assert.equal(result.success, true)
  assert.equal(result.data.status, ECodeReviewStatus.PASSED)
  assert.deepEqual(result.data.previous_review_check, [previousCheck])
  assert.match(result.reason, /CR7.*缺少原必改判定的依据/)
  assert.ok(calls.includes('previous'))
  assert.equal(calls.includes('scan'), false)
})

test('清单项只排除了变量命名，有待复核旧意见时仍扫描范围内改动', async (t) => {
  const previousCheck = { id: previousOpinion.id, summary: previousOpinion.summary, result: EPreviousReviewResult.RESOLVED, reason: '同权重顺序已修复' }
  const naming = { ...item, content: '变量命名是否清晰', result: EReviewItemResult.NOT_TODO, reason: '本轮不审变量命名' }
  const finding = {
    id: 'CR8',
    review_item_id: 'A2',
    location: { path: orderCode, line: 18 },
    problem: '高优先级订单出现在低优先级订单之后',
    evidence: '比较器按优先级数值从小到大排列',
    suggestion: '改按优先级数值从大到小排序',
    category: EReviewOpinionCategory.ERROR,
    required: true,
    reason: '违反优先级排序要求',
  }
  const files = [orderCode, orderTest]
  const fixture = {
    info: { previous_opinions: [previousOpinion] },
    uncommitted: files,
    hashes: { [orderCode]: 'code-hash', [orderTest]: 'test-hash' },
    previousChecks: [previousCheck],
    items: [naming],
    scanChanges(records) {
      assert.deepEqual(structuredClone(records.scope), [{ baseline: EReviewBaseline.UNCOMMITTED_CHANGES, files }])
      records.review_coverage.push({
        ...item,
        id: finding.review_item_id,
        content: '核对不同优先级订单的排序',
        source: EReviewItemSource.SELF_SUPPLEMENTED,
        result: EReviewItemResult.FAILED,
        opinion_ids: [finding.id],
      })
      records.opinion_list.push(finding)
    },
  }
  const defaultReview = await review(t, fixture)
  assert.equal(defaultReview.result.success, true)
  assert.equal(defaultReview.result.data.status, ECodeReviewStatus.FAILED)
  assert.deepEqual(defaultReview.result.data.previous_review_check, [previousCheck])
  assert.deepEqual(defaultReview.result.data.opinion_list, [finding])
  assert.deepEqual(defaultReview.result.data.snapshot, codeSnapshot)
  assert.deepEqual(defaultReview.result.data.review_coverage[0], naming)
  assert.deepEqual(defaultReview.result.data.review_coverage[1].opinion_ids, [finding.id])
  assert.equal(defaultReview.calls.includes('check'), false)
  assert.ok(defaultReview.calls.includes('scan'))
})

test('本轮必改意见使审查不通过，非必改意见不阻断通过，两个结果均执行成功', async (t) => {
  for (const required of [true, false]) {
    const opinion = {
      id: 'CR1',
      review_item_id: item.id,
      location: { path: orderCode, line: 12 },
      problem: required ? '同权重订单被调换顺序' : '比较函数的命名可以更明确',
      evidence: required ? '比较同等权重时返回 1' : '函数名没有表明按权重比较',
      suggestion: required ? '同等权重时返回 0' : '将比较函数命名为 compareByWeight',
      category: required ? EReviewOpinionCategory.ERROR : EReviewOpinionCategory.SUGGESTION,
      required,
      reason: required ? '违反稳定性要求' : '可读性改进',
    }
    const { result } = await review(t, {
      checkItem(check, records) {
        check.result = EReviewItemResult.FAILED
        check.opinion_ids = [opinion.id]
        records.opinion_list.push(opinion)
      },
    })
    assert.equal(result.success, true)
    assert.equal(result.data.status, required ? ECodeReviewStatus.FAILED : ECodeReviewStatus.PASSED)
    assert.deepEqual(result.data.review_coverage[0].opinion_ids, [opinion.id])
    assert.deepEqual(result.data.opinion_list, [opinion])
  }
})

test('审查内容中的缺失文件、空白文件和目录都在参数验证中断，返回状态和读取原因', async (t) => {
  const { result, calls } = await review(t, {}, (root) => {
    const blankFile = join(root, 'blank-plan.md')
    const directory = join(root, 'plans')
    writeFileSync(blankFile, ' \n\t ')
    mkdirSync(directory)
    return [[reviewText, join(root, 'missing-plan.md'), blankFile, directory]]
  })
  assert.equal(result.success, false)
  assert.deepEqual(result.data, { status: ECodeReviewStatus.INTERRUPTED })
  const [interruption, missing, blank, directory] = result.reason.split('\n')
  assert.match(interruption, /参数验证.*读取审查内容异常/)
  assert.match(missing, /missing-plan\.md/)
  assert.match(blank, /文件内容为空.*blank-plan\.md/)
  assert.match(directory, /不是文件.*plans/)
  assert.deepEqual(calls, [])
})

test('审查内容文件无读取权限时仍中断', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const { result, calls } = await review(t, {}, (root) => {
    const path = join(root, 'unreadable.md')
    writeFileSync(path, '测试已执行')
    chmodSync(path, 0)
    return [[reviewText, path]]
  })
  assert.equal(result.success, false)
  assert.deepEqual(result.data, { status: ECodeReviewStatus.INTERRUPTED })
  assert.match(result.reason.split('\n')[0], /参数验证.*读取审查内容异常/)
  assert.match(result.reason, /EACCES.*unreadable\.md/)
  assert.deepEqual(calls, [])
})

test('只有空白正文时从上下文补取审查内容', async (t) => {
  const { result, calls } = await review(
    t,
    {
      context: reviewText,
      extract(content) {
        assert.equal(content, reviewText)
        return { implement_result: { changed_files: [orderCode] } }
      },
    },
    [' \n\t '],
  )
  assert.equal(result.success, true)
  assert.equal(result.data.status, ECodeReviewStatus.PASSED)
  assert.deepEqual(calls.slice(0, 2), ['context', 'extract'])
})

test('要求文件无法读取时仍按工作区改动审查，并保留读取原因', async (t) => {
  const { result } = await review(t, {}, (root) => [undefined, join(root, 'missing-rules.md')])
  assert.equal(result.success, true)
  assert.equal(result.data.status, ECodeReviewStatus.PASSED)
  assert.deepEqual(result.data.review_scope, [{ baseline: EReviewBaseline.UNCOMMITTED_CHANGES, files: [orderCode] }])
  assert.match(result.reason, /missing-rules\.md/)
})

test('读完审查内容和要求后规则统一生效一次，按提取的范围审查和写快照', async (t) => {
  const { PARAM, CONTENT, SKILL, GLOBAL, PROJECT, PATH } = commonTypes.ERuleSource
  const requirement = '本轮仅审查 src/order 目录。'
  const inReview = '检查订单排序的稳定性。'
  const body = `${reviewText}\n${inReview}`
  const otherCode = 'src/cart/sort.ts'
  const contextRules = [
    { source: GLOBAL, content: '审查意见使用中文。' },
    { source: PROJECT, content: '意见中的文件位置使用仓库相对路径。' },
    { source: PATH, content: '审查 src/order 下的比较器时核对空值排序。' },
  ]
  const applied = []
  let reviewFile
  let ruleFile
  const { result, contentReads } = await review(
    t,
    {
      hashes: { [orderCode]: 'code-hash', [otherCode]: 'cart-hash' },
      parseContextRules(content) {
        assert.equal(content, body)
        return [{ source: CONTENT, content: inReview }, ...contextRules]
      },
      applyRules(rules) {
        applied.push(structuredClone(rules))
      },
      assertReadable(path) {
        if (path === reviewFile || path === ruleFile) assert.equal(applied.length, 0)
      },
      extract(content, supportingFiles, root, rules) {
        assert.equal(content, body)
        assert.deepEqual(applied, [structuredClone(rules)])
        assert.ok(rules.some((rule) => rule.source === CONTENT && rule.content === inReview))
        assert.ok(rules.some((rule) => rule.source === PARAM && rule.content === requirement))
        assert.ok(rules.some((rule) => rule.source === SKILL))
        return {
          implement_result: { changed_files: [orderCode, otherCode] },
          file_targets: [{ type: EReviewTargetType.DIRECTORY, path: 'src/order' }],
        }
      },
    },
    (root) => {
      reviewFile = join(root, 'review.md')
      ruleFile = join(root, 'requirements.md')
      writeFileSync(reviewFile, body)
      writeFileSync(ruleFile, requirement)
      return [reviewFile, ruleFile]
    },
  )
  assert.equal(result.success, true)
  assert.equal(applied.length, 1)
  for (const { source, content } of contextRules) {
    assert.ok(
      applied[0].some((rule) => rule.source === source && rule.content === content),
      `生效的规则列表缺少 ${source} 规则：${content}`,
    )
  }
  assert.deepEqual(contentReads, [reviewFile, ruleFile, orderCode])
  assert.deepEqual(result.data.review_scope, [{ baseline: EReviewBaseline.CHANGED_FILES, files: [orderCode] }])
  assert.deepEqual(result.data.snapshot, [{ path: orderCode, hash: 'code-hash' }])
})

test('范围内只有明确排除的审查项且无旧意见时，补全阶段中断且结果只有状态', async (t) => {
  const { result, calls } = await review(t, { items: [{ ...item, result: EReviewItemResult.NOT_TODO, reason: '明确本轮不核查排序稳定性' }] })
  assert.equal(result.success, false)
  assert.deepEqual(result.data, { status: ECodeReviewStatus.INTERRUPTED })
  assert.match(result.reason.split('\n')[0], /补全审查项.*没有可执行的审查项/)
  assert.equal(calls.includes('previous'), false)
  assert.equal(calls.includes('scan'), false)
})
