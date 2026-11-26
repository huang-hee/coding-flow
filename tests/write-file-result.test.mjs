import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const require = createRequire(import.meta.url)
function compile(path) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8')
  return ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
}

const types = {}
runInNewContext(compile('../code/types/operate-file.ts'), { exports: types })
const common = {}
runInNewContext(compile('../code/skills/common.ts'), {
  exports: common,
  require,
  isLegalFilePath: isAbsolute,
  getSkillExecutedExtraData: () => undefined,
})
const logic = compile('../code/skills/write-file.ts')

function loadWrite(operations = {}) {
  const exports = {}
  const modules = {
    './common': { ...common, isLegalFilePath: () => true, parseRuleList: () => ({ rule_list: [], errors: [] }), applyRuleList() {} },
    '../types/operate-file': types,
  }
  runInNewContext(logic, {
    exports,
    require: (name) => modules[name] ?? require(name),
    parseContentSkeleton: () => '内容骨架',
    generateWriteContent: (content) => ({ text: content, filled_leaves: 0 }),
    ...operations,
  })
  return exports.default
}

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'write-file-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('相对落点返回实际写入文件的绝对路径', async (t) => {
  const file = join(tempDir(t), 'guide.md')
  const result = await loadWrite()('正文', relative(process.cwd(), file))
  const { success, data } = result
  assert.equal(success, true)
  assert.equal('model' in result, false)
  assert.equal(isAbsolute(data.path), true)
  assert.equal(realpathSync(data.path), realpathSync(file))
  assert.equal(readFileSync(file, 'utf8'), '正文')
})

test('相对路径经过符号链接再返回上级时，结果仍指向实际文件', { skip: process.platform === 'win32' }, async (t) => {
  const dir = tempDir(t)
  const nested = join(dir, 'target', 'nested')
  mkdirSync(nested, { recursive: true })
  symlinkSync(nested, join(dir, 'alias'))
  const input = relative(process.cwd(), dir) + '/alias/../guide.md'
  const { success, data } = await loadWrite()('正文', input)
  assert.equal(success, true)
  assert.equal(isAbsolute(data.path), true)
  assert.equal(realpathSync.native(data.path), realpathSync.native(join(dir, 'target', 'guide.md')))
})

test('落点的上级是普通文件时在参数检查阶段失败，保留模板读取异常', async (t) => {
  const dir = tempDir(t)
  const parent = join(dir, 'existing.txt')
  writeFileSync(parent, '原文')
  const { success, data, reason } = await loadWrite()('正文', join(parent, 'guide.md'), join(dir, 'missing.md'))
  assert.equal(success, false)
  assert.deepEqual({ ...data }, { status: types.EWriteFileStatus.NOT_WRITTEN })
  assert.match(reason, /产物落点不可写/)
  assert.match(reason, /missing\.md/)
  assert.equal(readFileSync(parent, 'utf8'), '原文')
})

test('骨架无法确定时保留缺少落点的原因', async () => {
  const write = loadWrite({ parseContentSkeleton: () => undefined })
  const { success, data, reason } = await write('正文')
  assert.equal(success, false)
  assert.deepEqual({ ...data }, { status: types.EWriteFileStatus.NOT_WRITTEN })
  assert.match(reason, /无法解析或找到匹配模板/)
  assert.match(reason, /没提供产物落点或落点不是合法路径/)
})

test('只有内容骨架时保留已解析规则，跳过模板结构和章节占比', async (t) => {
  const structure = new Map([['说明', { rules: ['使用列表'], examples: [] }]])
  const write = loadWrite({
    parseTemplateSkeleton: () => ({ data: { structure }, errors: ['模板骨架解析失败'] }),
    mergeTemplateRuleList(rules, sections) {
      rules.push(...sections.get('说明').rules)
    },
    generateWriteContent(content, skeleton, sections, rules) {
      assert.equal(skeleton, '内容骨架')
      assert.equal(sections, undefined)
      assert.deepEqual([...rules], ['使用列表'])
      return { text: content, filled_leaves: 0 }
    },
  })
  const { success, data, reason } = await write('正文', join(tempDir(t), 'guide.md'), '模板正文')
  assert.equal(success, true)
  assert.equal(reason, '模板骨架解析失败')
  assert.equal('structure_rate' in data, false)
})

for (const [name, structure, rate] of [
  ['空模板结构省略章节占比', new Map(), undefined],
  ['有分区但未填充时保留零分子', new Map([['说明', { rules: [], examples: [] }]]), '0/1'],
]) {
  test(name, async (t) => {
    const write = loadWrite({
      parseTemplateSkeleton: () => ({ data: { skeleton: '模板骨架', structure } }),
      parseContentSkeleton: () => undefined,
      mergeTemplateRuleList() {},
    })
    const { data, success, reason } = await write('正文', join(tempDir(t), 'guide.md'), '模板正文')
    assert.equal(success, true)
    assert.equal('structure_rate' in data, rate !== undefined)
    assert.equal(data.structure_rate, rate)
    if (rate) assert.match(reason, /模板章节分区数远超内容分配/)
    else assert.equal(reason, undefined)
  })
}
