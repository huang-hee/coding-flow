import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

function compile(path) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8')
  return ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
}

const branchTypes = {}
runInNewContext(compile('../code/types/operate-git.ts'), { exports: branchTypes })
const logic = compile('../code/skills/flow-switch-branch.ts')
const branch = 'feat/order'

function loadSwitchBranch(overrides) {
  const common = {
    parseRuleList: () => ({ rule_list: [], errors: [] }),
    applyRuleList() {},
    isGitRepo: () => true,
    isUnbornBranch: () => false,
    getRepoRoot: () => '/repo',
    generateSkillResult: (data, success, reason) => ({ data, success, reason }),
    ...overrides,
  }
  const exports = {}
  runInNewContext(logic, { exports, require: (path) => ({ '../types/operate-git': branchTypes, './common': common })[path] })
  return exports.default
}

test('已在目标分支时跳过远端和文件查询，保留已有原因', async () => {
  const ruleError = '要求文件读取失败'
  // 只提供本地入口需要的工具，任何后续查询或切换都会使测试失败。
  const switchBranch = loadSwitchBranch({
    getCurrentBranch: () => branch,
    parseRuleList: () => ({ rule_list: [], errors: [ruleError] }),
  })
  const result = await switchBranch(branch, 'main', 'rules.md')
  assert.equal(result.success, true)
  assert.equal(result.reason, '当前处于目标分支上，无需切换\n' + ruleError)
  assert.deepEqual({ ...result.data }, { status: branchTypes.EFlowBranchSwitchStatus.SWITCHED, to: branch })
})

for (const [scenario, origin, state, reason] of [
  ['仅远端有目标', 'origin.git', { local: false, remote: true }, undefined],
  ['origin 不可达', 'origin.git', { local: true, remote: false, unreachable: true }, '远端连不上，只按本地处理'],
  ['没有 origin', undefined, { local: true, remote: false }, '没有远端 origin，只按本地处理'],
]) {
  test(`分支不同且${scenario}时，根据切换前的目标状态返回`, async () => {
    const calls = []
    const switchBranch = loadSwitchBranch({
      getCurrentBranch: () => 'main',
      getRemoteUrl: () => origin,
      getBranchState(name) {
        calls.push(['查询', name])
        return state
      },
      switchBranch(name) {
        calls.push(['切换', name])
        return { success: true }
      },
      listChanged: () => [],
      listUntracked: () => [],
    })
    const result = await switchBranch(branch)
    assert.deepEqual(calls, [
      ['查询', branch],
      ['切换', branch],
    ])
    assert.equal(result.success, true)
    assert.equal(result.reason, reason)
    const expected = { status: branchTypes.EFlowBranchSwitchStatus.SWITCHED, to: branch }
    if (origin) expected.remote_state = state
    assert.deepEqual({ ...result.data }, expected)
  })
}
