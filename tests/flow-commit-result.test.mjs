import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

function compile(path) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8')
  return ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
}

const logic = compile('../code/skills/flow-commit.ts')
const gitTypes = {}
runInNewContext(compile('../code/types/operate-git.ts'), { exports: gitTypes })

const branch = 'docs/guide'
const remote = 'https://github.com/team/guide.git'
const message = 'docs: 更新指南\n\nCommitted-by: 提交人 <author@example.com>'

function loadCommit(commonOverrides, operations = {}) {
  const common = {
    parseRuleList: () => ({ rule_list: [], errors: [] }),
    applyRuleList() {},
    resolveFileContent: (content) => ({ content, errors: [] }),
    isGitRepo: () => true,
    getCurrentBranch: () => branch,
    getRemoteUrl: () => remote,
    listChanged: () => ['guide.md'],
    listUntracked: () => [],
    getBranchState: () => ({ local: true, remote: true, ahead: 0, behind: 0 }),
    isUnbornBranch: () => false,
    generateSkillResult: (data, success, reason) => ({ data, success, reason, model: 'flow-commit@coding-flow' }),
    ...commonOverrides,
  }
  const exports = {}
  runInNewContext(logic, {
    exports,
    require: (name) => ({ '../types/operate-git': gitTypes, './common': common })[name],
    URL,
    listUnIndexed: () => [],
    parseCommitMessage: () => ({ type: 'docs', summary: '更新指南' }),
    getGitUser: () => ({ name: '提交人', email: 'author@example.com' }),
    commit: () => ({ commit_id: '123abcd' }),
    ...operations,
  })
  return exports.default
}

test('在当前分支提交也检查落后状态，提前返回保留已经记录的读取异常', async () => {
  const flowCommit = loadCommit({
    parseRuleList: () => ({ rule_list: [], errors: ['要求读取失败'] }),
    resolveFileContent: () => ({ errors: ['提交信息读取失败'] }),
    getBranchState(target, hasOrigin) {
      assert.equal(target, branch)
      assert.equal(hasOrigin, true)
      return { local: true, remote: true, ahead: 0, behind: 2 }
    },
  })
  const result = await flowCommit(undefined, undefined, 'message.md', 'rules.md')
  assert.equal(result.success, false)
  assert.deepEqual({ ...result.data }, { status: 'not-committed' })
  assert.equal(result.reason, `本地${branch}分支落后远端 2 个提交，请先手动同步远端\n要求读取失败\n提交信息读取失败`)
})

test('推送失败时仍返回成功、完整提交信息和提交号', async () => {
  const flowCommit = loadCommit(
    {},
    {
      askPush: () => true,
      push: () => ({ success: false, errors: ['推送被拒绝'] }),
    },
  )
  const result = await flowCommit(undefined, undefined, '更新指南')
  assert.equal(result.success, true)
  assert.equal(result.reason, '推送失败\n推送被拒绝')
  assert.deepEqual({ ...result.data }, { status: 'committed', message, commit_id: '123abcd' })
})

test('没有 origin 时只按本地分支状态提交，保留原因并跳过询问推送', async () => {
  const flowCommit = loadCommit({
    getRemoteUrl: () => undefined,
    getBranchState(target, hasOrigin) {
      assert.equal(target, branch)
      assert.equal(hasOrigin, false)
      return { local: true, remote: false }
    },
  })
  const result = await flowCommit(undefined, undefined, '更新指南')
  assert.equal(result.success, true)
  assert.equal(result.reason, '没有远端 origin')
  assert.deepEqual({ ...result.data }, { status: 'committed', message, commit_id: '123abcd' })
})

test('推送成功复用已取得的 origin 地址生成链接', async () => {
  let remoteQueries = 0
  const flowCommit = loadCommit(
    {
      getRemoteUrl() {
        remoteQueries++
        return remote
      },
      getDefaultBranch: () => 'main',
    },
    {
      askPush: () => true,
      push: () => ({ success: true }),
    },
  )
  const result = await flowCommit(undefined, undefined, '更新指南')
  assert.equal(remoteQueries, 1)
  assert.equal(result.success, true)
  assert.deepEqual({ ...result.data }, {
    status: 'pushed',
    message,
    commit_id: '123abcd',
    pr_link: 'https://github.com/team/guide/compare/docs%2Fguide?expand=1',
  })
})
