import { readFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const schema = JSON.parse(await readFile(new URL('report.schema.json', import.meta.url), 'utf8'))
const sourceFields = ['host', 'batch', 'assetVersion']
const nonblank = value => typeof value === 'string' && /\S/.test(value)
const invalid = (path, reason) => { throw new Error(`报告无效或重复：${path} ${reason}`) }
const types = {
  object: v => v !== null && typeof v === 'object' && !Array.isArray(v),
  array: Array.isArray,
  string: v => typeof v === 'string',
  boolean: v => typeof v === 'boolean',
  integer: Number.isSafeInteger,
  number: Number.isFinite,
  null: v => v === null,
}
// Only the small, local JSON Schema vocabulary used by this report is supported.
// Reject unknown schema keywords rather than silently skipping a future constraint.
const keywords = new Set(['$schema', '$defs', '$ref', 'title', 'description', 'type', 'required', 'properties', 'items', 'minItems', 'pattern', 'enum', 'minimum', 'maximum'])
function checkShape(value, rule, path) {
  for (const name of Object.keys(rule)) if (!keywords.has(name)) throw new Error(`不支持的报告 Schema 关键字：${name}`)
  if (rule.$ref) {
    const name = /^#\/\$defs\/([A-Za-z]+)$/.exec(rule.$ref)?.[1]
    if (!name || !Object.hasOwn(schema.$defs, name) || Object.keys(rule).length !== 1) throw new Error(`无效的报告 Schema 引用：${rule.$ref}`)
    return checkShape(value, schema.$defs[name], path)
  }
  if (rule.type) {
    const allowed = [rule.type].flat()
    if (allowed.some(type => !Object.hasOwn(types, type))) throw new Error(`不支持的报告 Schema 类型：${rule.type}`)
    if (!allowed.some(type => types[type](value))) invalid(path, `类型须为 ${allowed.join(' 或 ')}`)
  }
  if (rule.enum && !rule.enum.includes(value)) invalid(path, `须为 ${rule.enum.join(' 或 ')}`)
  if (typeof value === 'string' && rule.pattern && !new RegExp(rule.pattern, 'u').test(value)) invalid(path, '格式无效或为空')
  if (typeof value === 'number') {
    if (rule.minimum !== undefined && value < rule.minimum) invalid(path, `不得小于 ${rule.minimum}`)
    if (rule.maximum !== undefined && value > rule.maximum) invalid(path, `不得大于 ${rule.maximum}`)
  }
  if (Array.isArray(value)) {
    if (rule.minItems !== undefined && value.length < rule.minItems) invalid(path, '数组不能为空')
    if (rule.items) value.forEach((item, i) => checkShape(item, rule.items, `${path}[${i}]`))
  } else if (types.object(value)) {
    for (const name of rule.required ?? []) if (!Object.hasOwn(value, name)) invalid(`${path}.${name}`, '缺少必填字段')
    for (const [name, child] of Object.entries(rule.properties ?? {})) {
      if (Object.hasOwn(value, name)) checkShape(value[name], child, `${path}.${name}`)
    }
  }
}

export function validateReport(report, { strict = false } = {}) {
  checkShape(report, schema, '$')
  const ids = new Set(), keys = new Set()
  for (const [i, { id }] of report.scenarios.entries()) {
    if (ids.has(id)) invalid(`$.scenarios[${i}].id`, `场景重复：${id}`)
    ids.add(id)
  }
  if (strict) {
    for (const field of [...sourceFields, 'findings']) {
      if (!nonblank(report[field])) invalid(`$.${field}`, '新报告必须记录来源与总结')
    }
  }
  // Components without an agreed final return skip delivery: every use run omits it, never only some.
  const judgesDelivery = report.runs.some(r => r.arm === 'use' && Object.hasOwn(r, 'delivery'))
  for (const [i, r] of report.runs.entries()) {
    const path = `$.runs[${i}]`
    const key = JSON.stringify([r.scene, r.round, r.model, r.arm])
    if (!ids.has(r.scene)) invalid(`${path}.scene`, `场景不存在：${r.scene}`)
    if (keys.has(key)) invalid(path, `运行记录重复：${key}`)
    keys.add(key)
    if (r.arm === 'use' && judgesDelivery && !r.delivery) invalid(`${path}.delivery`, '同一份报告的组件组须全部包含交付判定或全部省略')
    if (r.arm === 'plain' && Object.hasOwn(r, 'delivery')) invalid(`${path}.delivery`, '对照组只判业务')
    if (!strict) continue
    for (const field of sourceFields) {
      if (Object.hasOwn(r, field) && r[field] !== report[field]) invalid(`${path}.${field}`, `须与报告顶层 $.${field} 一致`)
    }
    if (typeof r.modelVerified !== 'boolean') invalid(`${path}.modelVerified`, '新报告须明确模型身份是否核实')
    if (r.arm === 'use' && r.delivery && !r.delivery.pass) {
      for (const field of ['expect', 'actual']) {
        if (!nonblank(r.delivery[field])) invalid(`${path}.delivery.${field}`, '交付不符合须提供对应的期望与实际表现')
      }
    }
  }
  if (strict && !report.runs.some(r => r.arm === 'use')) invalid('$.runs', '新报告至少有一条实际组件组记录')
  return report
}

export async function readReport(input, options) {
  return validateReport(JSON.parse(await readFile(input, 'utf8')), options)
}
export function reportArgs(usage, count) {
  const { values, positionals } = parseArgs({ options: { strict: { type: 'boolean', default: false } }, allowPositionals: true })
  if (positionals.length !== count) throw new Error('用法：' + usage)
  return { strict: values.strict, positionals }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { strict, positionals: [input] } = reportArgs(`node ${fileURLToPath(import.meta.url)} [--strict] report.json`, 1)
  await readReport(input, { strict })
  console.log('验证报告校验通过')
}
