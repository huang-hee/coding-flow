import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const groups = [
  ['treatment', '注入组（注入职责）'],
  ['control', '对照组（不注入职责）'],
]
const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])
const pretty = (value) => (typeof value === 'string' ? value : JSON.stringify(value, null, 2))
const block = (value, fallback = '未提供') => `<pre>${escapeHtml(value == null || value === '' ? fallback : pretty(value))}</pre>`
const list = (value) => (Array.isArray(value) ? value : [])
const number = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0
const metric = (value, unit) => (number(value) ? `${value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}${unit}` : '未采集')
const duration = (value) => (number(value) ? metric(value / 1000, ' 秒') : '未采集')

function publicEvidence(value) {
  if (Array.isArray(value)) return value.map(publicEvidence)
  if (!value || typeof value !== 'object') return value
  if (/^(reasoning|thinking|analysis)$/.test(value.type ?? '')) return { type: value.type, omitted: '模型内部推理内容不展示' }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      /^(analysis|reasoning|thinking|chain[-_ ]?of[-_ ]?thought|internal[-_ ]?reasoning|hidden[-_ ]?reasoning)$/i.test(key)
        ? '模型内部推理内容不展示'
        : publicEvidence(entry),
    ]),
  )
}

function normalizeGroup(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) value = {}
  return {
    success: typeof value.success === 'boolean' ? value.success : null,
    results: publicEvidence(list(value.results)),
    inputs: list(value.inputs),
    evidence: publicEvidence(list(value.evidence)),
    tokens: number(value.tokens) ? value.tokens : null,
    elapsedMs: number(value.elapsedMs) ? value.elapsedMs : null,
    reason: typeof value.reason === 'string' ? value.reason : '',
    observation: value.observation && typeof value.observation === 'object' ? publicEvidence(value.observation) : null,
  }
}

function status(group) {
  const observed = group.results.length > 0 || group.evidence.length > 0
  if (!observed) return { text: '未执行', className: 'pending', executed: false, success: false }
  if (group.success === null) return { text: '未判定', className: 'pending', executed: true, success: false }
  return { text: group.success ? '符合' : '不符合', className: group.success ? 'pass' : 'fail', executed: true, success: group.success }
}

function summarize(scenarios, groupName) {
  return scenarios.reduce(
    (summary, scenario) => {
      const result = status(scenario[groupName])
      summary.total += Number(result.executed)
      summary.success += Number(result.success)
      summary.pending += Number(result.executed && scenario[groupName].success === null)
      return summary
    },
    { success: 0, total: 0, pending: 0 },
  )
}

function ratio(summary) {
  return summary.total ? `${summary.success}/${summary.total}${summary.pending ? `（${summary.pending} 项未判定）` : ''}` : '未执行（0/0）'
}

function aggregateMetric(scenarios, groupName, key) {
  const values = scenarios.filter((scenario) => status(scenario[groupName]).executed).map((scenario) => scenario[groupName][key])
  const collected = values.filter(number)
  if (!values.length || !collected.length) return '未采集'
  const sum = collected.reduce((total, value) => total + value, 0)
  const formatted = key === 'elapsedMs' ? duration(sum) : metric(sum, '')
  return collected.length === values.length ? formatted : `${formatted}（仅 ${collected.length}/${values.length} 项已采集）`
}

function normalizeReport(input) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.rounds)) throw new Error('输入必须包含 rounds 数组')
  const seen = new Set()
  const rounds = input.rounds.map((round, position) => {
    if (!round || !Number.isSafeInteger(round.index) || round.index < 1) throw new Error(`rounds[${position}].index 必须为正整数`)
    if (seen.has(round.index)) throw new Error(`轮次 index 重复：${round.index}`)
    seen.add(round.index)
    if (!Array.isArray(round.scenarios)) throw new Error(`第 ${round.index} 轮缺少 scenarios 数组`)
    return {
      index: round.index,
      model: String(round.model ?? '未提供'),
      startedAt: String(round.startedAt ?? '未提供'),
      scenarios: round.scenarios.map((scenario, index) => {
        if (!scenario || typeof scenario !== 'object') throw new Error(`第 ${round.index} 轮第 ${index + 1} 个场景必须为对象`)
        return {
          id: String(scenario.id ?? index + 1),
          title: String(scenario.title ?? '未命名场景'),
          description: scenario.description ?? '未提供',
          logic: scenario.logic ?? '未提供',
          expected: scenario.expected ?? '未提供',
          treatment: normalizeGroup(scenario.treatment),
          control: normalizeGroup(scenario.control),
        }
      }),
    }
  })
  return {
    title: String(input.title ?? 'SubagentStart 并发角色匹配验证'),
    methodology: input.methodology ?? '未提供验证方法',
    limitations: list(input.limitations),
    rounds: rounds.sort((left, right) => left.index - right.index),
  }
}

const styles = `
  :root { color-scheme: light; --ink: #172e48; --muted: #506278; --blue: #215ca5; --line: #cbd8e7; --paper: #fff; --canvas: #edf3f9; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--canvas); color: var(--ink); font: 15px/1.65 'PingFang SC', 'Microsoft YaHei', sans-serif; }
  a { color: var(--blue); text-underline-offset: .2em; }
  a:focus-visible, button:focus-visible, summary:focus-visible, [tabindex]:focus-visible { outline: 3px solid #db8b16; outline-offset: 4px; }
  button { font: inherit; cursor: pointer; }
  .filters { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 24px; margin: 16px 0; }
  .filters label { display: inline-flex; align-items: center; gap: 7px; cursor: pointer; }
  .filters input { width: 16px; height: 16px; margin: 0; accent-color: var(--blue); cursor: pointer; }
  .filters input:focus-visible { outline: 2px solid #cb851f; outline-offset: 3px; }
  #filter-count { color: var(--muted); font-size: 13px; }
  .empty-result { padding: 24px; text-align: center; color: var(--muted); }
  .shell { max-width: 1680px; margin: auto; padding: 30px clamp(16px, 3vw, 48px) 60px; }
  .masthead { border-top: 7px solid var(--blue); padding: 24px 0; }
  h1 { margin: 14px 0 8px; font-size: clamp(27px, 3vw, 40px); line-height: 1.35; font-weight: 650; overflow-wrap: anywhere; }
  h2 { margin: 0 0 8px; font-size: 23px; line-height: 1.4; }
  h3 { font-size: 17px; margin: 0 0 8px; }
  p { margin: 8px 0; }
  .meta { display: flex; flex-wrap: wrap; gap: 12px 28px; color: var(--muted); margin: 12px 0; }
  .meta span { overflow-wrap: anywhere; }
  nav { display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0 0; }
  nav a, nav strong { padding: 5px 12px; border: 1px solid var(--line); border-radius: 5px; background: var(--paper); }
  nav strong { background: var(--blue); color: white; border-color: var(--blue); }
  .section { margin-top: 30px; }
  .section-head { margin-bottom: 12px; }
  .hint { color: var(--muted); font-size: 13px; }
  .method { padding: 18px 22px; border-left: 4px solid #6b88ad; background: var(--paper); }
  .method pre { margin: 0; }
  .limits { margin: 16px 0 0; padding-left: 22px; color: var(--muted); }
  .scoreboard { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); border: 1px solid var(--line); background: var(--paper); margin: 20px 0; }
  .score { padding: 18px 22px; }
  .score + .score { border-left: 1px solid var(--line); }
  .score strong { display: block; font-size: 26px; line-height: 1.4; margin: 4px 0; font-variant-numeric: tabular-nums; }
  .table-wrap { overflow-x: auto; background: var(--paper); border: 1px solid var(--line); border-radius: 6px; }
  table { width: 100%; border-collapse: collapse; text-align: left; }
  caption { text-align: left; padding: 10px 14px; font-size: 13px; color: var(--muted); background: #f5f8fc; }
  th { background: #e2ebf6; color: #1f466e; font-weight: 600; white-space: nowrap; }
  th, td { padding: 13px 15px; border-bottom: 1px solid var(--line); vertical-align: top; }
  tbody tr:last-child td { border-bottom: 0; }
  tbody tr:hover { background: #f7faff; }
  .scenarios { min-width: 790px; }
  .details { min-width: 1120px; }
  .comparison { min-width: 1020px; }
  .overview { min-width: 900px; }
  .scenario-content { min-width: 260px; max-width: 560px; }
  .details .input { min-width: 230px; max-width: 420px; }
  .details .result { min-width: 210px; max-width: 350px; }
  .logic { min-width: 180px; max-width: 400px; }
  .nowrap { white-space: nowrap; }
  pre { margin: 6px 0; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; }
  details { margin: 5px 0; }
  summary { cursor: pointer; color: var(--blue); }
  .badge { display: inline-block; border-radius: 5px; padding: 4px 10px; font-weight: 600; white-space: nowrap; border: 1px solid transparent; }
  button.badge { text-decoration: underline; text-underline-offset: 3px; }
  .pass { background: #d9eee7; color: #155e48; border-color: #a8d1c3; }
  .fail { background: #fce2df; color: #a02e27; border-color: #ebb7b1; }
  .pending { background: #edf0f3; color: #596573; border-color: #d2d9df; }
  .warning { background: #fff0d1; color: #805300; border-color: #ddbd7f; }
  .group-line + .group-line { margin-top: 10px; padding-top: 10px; border-top: 1px dashed var(--line); }
  .group-name { display: block; color: var(--muted); font-size: 12px; margin-bottom: 3px; }
  .differences { min-width: 280px; max-width: 520px; }
  .summary-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px; padding: 22px; background: var(--paper); border: 1px solid var(--line); }
  .summary-grid ul { padding-left: 20px; margin-bottom: 0; }
  .empty { padding: 28px; color: var(--muted); text-align: center; }
  dialog { position: fixed; inset: 0; margin: auto; width: min(900px, calc(100vw - 32px)); max-height: calc(100dvh - 48px); padding: 0; border: 1px solid var(--line); border-radius: 10px; color: var(--ink); background: var(--paper); }
  dialog::backdrop { background: rgb(19 39 62 / 55%); }
  .dialog-head { position: sticky; top: 0; padding: 18px 22px; display: flex; justify-content: space-between; align-items: start; gap: 16px; background: #e9f0f8; border-bottom: 1px solid var(--line); }
  .dialog-head h2 { font-size: 20px; margin: 0; }
  .close { padding: 5px 12px; background: white; border: 1px solid #90a4bb; border-radius: 5px; color: var(--ink); white-space: nowrap; }
  .dialog-body { padding: 22px; }
  .dialog-body section + section { margin-top: 24px; }
  .dialog-body pre { padding: 14px; background: #f3f6fa; border: 1px solid var(--line); border-radius: 4px; font: 13px/1.65 ui-monospace, SFMono-Regular, Consolas, monospace; }
  footer { color: var(--muted); font-size: 13px; margin-top: 32px; }
  @media (max-width: 650px) {
    .shell { padding-top: 16px; }
    .masthead { padding-top: 14px; }
    .scoreboard, .summary-grid { grid-template-columns: 1fr; }
    .score + .score { border-left: 0; border-top: 1px solid var(--line); }
    .meta { gap: 6px 18px; }
    .section { margin-top: 24px; }
    .method, .summary-grid { padding: 16px; }
    dialog { max-height: calc(100dvh - 24px); }
    .dialog-head, .dialog-body { padding: 16px; }
  }
  @media print {
    body { background: white; }
    .shell { max-width: none; padding: 0; }
    .table-wrap { overflow: visible; }
    table { min-width: 0 !important; font-size: 10px; }
    th, td { padding: 6px; min-width: 0 !important; }
    nav, dialog { display: none; }
  }
`

function table(title, className, columns, rows) {
  return `<div class="table-wrap" tabindex="0" role="region" aria-label="${escapeHtml(title)}">
    <table class="${className}"><caption>${escapeHtml(title)}；窄屏可横向滚动</caption>
      <thead><tr>${columns.map((column) => `<th scope="col">${column}</th>`).join('')}</tr></thead>
      <tbody>${rows || `<tr><td class="empty" colspan="${columns.length}">未执行：没有场景记录</td></tr>`}</tbody>
    </table></div>`
}

function scoreboard(scenarios) {
  const separate = scenarios.some((scenario) => scenario.treatment.observation)
  return `<div class="scoreboard">${groups
    .map(
      ([
        key,
        label,
      ]) => `<div class="score"><span>${label}${separate ? '角色匹配' : '符合各自预期'} / 已执行</span><strong>${ratio(summarize(scenarios, key))}</strong>
      ${separate ? `<p>测试标记回执：${observationBadge({ observation: scenarios.reduce((sum, scenario) => ({ passed: sum.passed + (scenario[key].observation?.passed ?? 0), total: sum.total + (scenario[key].observation?.total ?? 0) }), { passed: 0, total: 0 }) })}</p>` : ''}
      <span class="hint">Token：${aggregateMetric(scenarios, key, 'tokens')}　耗时累计：${aggregateMetric(scenarios, key, 'elapsedMs')}</span></div>`,
    )
    .join('')}</div>`
}

function roleDelivery(scenarios) {
  const records = (key) => scenarios.flatMap((scenario) => scenario[key].results).filter((entry) => entry && typeof entry === 'object')
  const targetRole = (entry) => {
    if (entry.expectedRole === null || (typeof entry.expectedRole === 'string' && entry.expectedRole)) return entry.expectedRole
    if (entry.role === null || (typeof entry.role === 'string' && entry.role)) return entry.role
    return undefined
  }
  const receiptRole = (entry) => {
    const role = entry.receipt?.assigned_role
    return role === null || (typeof role === 'string' && role) ? role : undefined
  }
  const count = (entries, evaluate, empty) => {
    if (!entries.length) return empty
    const evaluated = entries.map(evaluate).filter((value) => typeof value === 'boolean')
    if (!evaluated.length) return `未采集（${entries.length} 条记录缺少完整判定字段）`
    const matched = evaluated.filter(Boolean).length
    const partial = evaluated.length < entries.length ? `；另 ${entries.length - evaluated.length} 条未采集` : ''
    return `${matched}/${evaluated.length}${partial}`
  }
  const treatment = records('treatment')
  const control = records('control')
  const unknown = treatment.filter((entry) => targetRole(entry) === undefined).length
  const roles = treatment.filter((entry) => typeof targetRole(entry) === 'string')
  const ordinary = treatment.filter((entry) => targetRole(entry) === null)
  return {
    unknown,
    delivered: count(
      roles,
      (entry) => {
        if (entry.roleCheck) return entry.roleCheck.success
        if (typeof entry.injected !== 'boolean' || typeof entry.canaryMatched !== 'boolean' || receiptRole(entry) === undefined) return null
        return entry.injected && receiptRole(entry) === targetRole(entry) && entry.canaryMatched
      },
      treatment.length && !unknown ? '无角色任务记录（0/0）' : '未采集',
    ),
    ordinary: count(
      ordinary,
      (entry) => {
        if (entry.roleCheck) return entry.roleCheck.success
        if (typeof entry.injected !== 'boolean' || receiptRole(entry) === undefined) return null
        return !entry.injected && receiptRole(entry) === null && entry.canaryMatched !== true
      },
      treatment.length && !unknown ? '无普通任务记录（0/0）' : '未采集',
    ),
    controlReceived: count(
      control,
      (entry) => (entry.roleCheck ? Boolean(entry.formalMarkers?.length) : receiptRole(entry) === undefined ? null : receiptRole(entry) !== null),
      '未采集',
    ),
  }
}

function summary(scenarios) {
  const separate = scenarios.some((scenario) => scenario.treatment.observation)
  const treatment = summarize(scenarios, 'treatment')
  const control = summarize(scenarios, 'control')
  const delivery = roleDelivery(scenarios)
  const failed = scenarios.filter((scenario) => status(scenario.treatment).executed && scenario.treatment.success === false)
  const failureList = failed.length
    ? `<ul>${failed.map((scenario) => `<li>${escapeHtml(scenario.id)} ${escapeHtml(scenario.title)}：${escapeHtml(scenario.treatment.reason || '未提供失败依据')}</li>`).join('')}</ul>`
    : ''
  return `<section class="section" aria-labelledby="summary-title"><h2 id="summary-title">结果总结</h2><div class="summary-grid">
    <div><h3>资产能力的体现</h3>
      <p>注入组成功角色送达数：${delivery.delivered}。</p>
      <p>注入组普通任务保持未注入数：${delivery.ordinary}。</p>
      <p class="hint">${separate ? '角色匹配依据实际 developer 中的身份、完整正文及零外来职责；保留场景有效性检查。测试标记回执另列，不参与角色通过率。' : '以上按子任务记录统计，分母为字段完整的记录数。角色送达要求已注入、回执角色与目标角色一致、凭据匹配；普通任务要求未注入且回执无角色。'}</p>
      ${delivery.unknown ? `<p class="hint">另有 ${delivery.unknown} 条注入组记录未采集目标角色，未纳入角色任务或普通任务计数。</p>` : ''}
      <p>注入组符合预期 / 已执行场景：${ratio(treatment)}。</p>
      <p>${treatment.total ? '结论仅覆盖本报告已经执行的场景，成功与否按输入中的结果判定记录统计。' : '尚无执行证据，不能据此判断资产能力。'}</p>
      ${failureList}
    </div>
    <div><h3>对照总结</h3>
      <p>对照组实际获得职责数：${delivery.controlReceived}。</p>
      <p class="hint">${separate ? '按实际 developer 中的正式角色标识统计，不以模型回执推断是否加载职责。' : '按回执中的角色字段统计，分母为已采集角色回执的子任务数；缺失回执不视为未获得职责。'}</p>
      <p>对照组符合预期 / 已执行场景：${ratio(control)}。</p>
      <p>各组按各自预期判定，通过率不能直接当角色能力收益。对照组通过表示按预期未收到职责且无污染，不表示实现了角色能力。</p>
      <p class="hint">缺失指标不按零计算；耗时为各场景记录值之和，并发执行时不等于整轮墙钟时间。</p>
    </div>
  </div></section>`
}

function badge(group, detailIndex) {
  const result = status(group)
  return `<button class="badge ${result.className}" type="button" data-detail="${detailIndex}" aria-haspopup="dialog">${result.text} · 查看详情</button>`
}

function observationBadge(group, detailIndex) {
  const value = group.observation
  if (!value || !value.total) return '<span class="badge pending">未采集</span>'
  const ok = value.passed === value.total
  const text = `${ok ? '准确' : '回执异常'} ${value.passed}/${value.total}`
  return detailIndex === undefined
    ? `<span class="badge ${ok ? 'pass' : 'warning'}">${text}</span>`
    : `<button class="badge ${ok ? 'pass' : 'warning'}" type="button" data-detail="${detailIndex}" aria-haspopup="dialog">${text} · 查看详情</button>`
}

function roundBody(round) {
  const separate = round.scenarios.some((scenario) => scenario.treatment.observation)
  const detailData = []
  const scenarioGroups = new Map()
  for (const scenario of round.scenarios) {
    if (!scenarioGroups.has(scenario.id)) scenarioGroups.set(scenario.id, [])
    scenarioGroups.get(scenario.id).push(scenario)
  }
  const scenarioRows = [...scenarioGroups.values()]
    .map((scenarios) => {
      const scenario = scenarios[0]
      const total = summarize(scenarios, 'treatment')
      return `<tr><td class="nowrap">${escapeHtml(scenario.id)}</td><td class="scenario-content"><strong>${escapeHtml(scenario.title)}</strong>${block(scenario.description)}</td>
        <td class="logic">${block(scenario.logic)}</td><td class="nowrap"><span class="badge ${total.success === total.total ? 'pass' : 'fail'}">${ratio(total)}</span></td>${separate ? `<td>${observationBadge({ observation: scenarios.reduce((sum, item) => ({ passed: sum.passed + (item.treatment.observation?.passed ?? 0), total: sum.total + (item.treatment.observation?.total ?? 0) }), { passed: 0, total: 0 }) })}</td>` : ''}</tr>`
    })
    .join('')
  const detailRows = round.scenarios
    .flatMap((scenario) =>
      groups.map(([key, label]) => {
        const group = scenario[key]
        const roundIndex = scenario.reportRound ?? round.index
        const detailIndex =
          detailData.push({ round: roundIndex, scenario: scenario.id, title: scenario.title, label, expected: scenario.expected, ...group }) - 1
        return `<tr data-group="${key}" data-verdict="${status(group).text}"><td class="nowrap">第 ${roundIndex} 轮</td><td>${escapeHtml(scenario.id)}<span class="group-name">${label}</span></td>
          <td class="input"><details><summary>完整输入（${group.inputs.length} 条）</summary>${block(group.inputs.length ? group.inputs : '未采集')}</details></td>
          <td>${escapeHtml(scenario.reportModel ?? round.model)}</td><td class="result">${block(scenario.expected)}</td>
          <td class="result">${block(group.reason, '未提供判断依据')}<details><summary>返回数据（${group.results.length} 条）</summary>${block(group.results.length ? group.results : '未采集')}</details></td>
          <td>${badge(group, detailIndex)}</td>${separate ? `<td>${observationBadge(group, detailIndex)}</td>` : ''}</tr>`
      }),
    )
    .join('')
  const pair = (scenario, render) =>
    groups.map(([key, label]) => `<div class="group-line"><span class="group-name">${label}</span>${render(scenario[key])}</div>`).join('')
  const comparisonRows = round.scenarios
    .map(
      (scenario) => `<tr><td class="nowrap">第 ${scenario.reportRound ?? round.index} 轮</td><td>${escapeHtml(scenario.id)}</td>
        <td>${pair(scenario, (group) => `<span class="badge ${status(group).className}">${status(group).text}</span>`)}</td>
        ${separate ? `<td>${pair(scenario, (group) => observationBadge(group))}</td>` : ''}
        <td>${pair(scenario, (group) => metric(group.tokens, ''))}</td><td>${pair(scenario, (group) => duration(group.elapsedMs))}</td>
        <td class="differences">${pair(scenario, (group) => `${block(group.reason, '未提供简要判断依据')}<details><summary>可观察执行轨迹（${group.evidence.length} 条）</summary>${block(group.evidence.length ? group.evidence : '未采集')}</details>`)}</td></tr>`,
    )
    .join('')
  return {
    detailData,
    html: `${scoreboard(round.scenarios)}
      <section class="section"><div class="section-head"><h2>场景表</h2><p class="hint">按场景汇总所选轮次的结果，子返回条数不作为轮数。</p></div>
        ${table('场景与验证逻辑', 'scenarios', ['序号', '完整场景', '验证的逻辑点', separate ? '角色匹配：注入组' : '注入组成功 / 已执行', ...(separate ? ['测试标记回执：注入组'] : [])], scenarioRows)}</section>
      <section class="section"><div class="section-head"><h2>细节表</h2><p class="hint">点击结果打开居中详情；输入、返回数据和执行记录均保留可展开内容。</p></div>
        <div class="filters" aria-label="细节表筛选"><label><input type="checkbox" name="group" value="treatment" checked>使用资产</label><label><input type="checkbox" name="group" value="control" checked>不使用资产</label><label><input type="checkbox" name="verdict" value="符合" checked>符合</label><label><input type="checkbox" name="verdict" value="不符合" checked>不符合</label><span id="filter-count" role="status" aria-live="polite"></span></div>
        ${table('逐场景逐组记录', 'details', ['轮次', '场景 / 组别', '完整输入', '模型', '期望结果', '实际结果', separate ? '角色匹配' : '是否符合', ...(separate ? ['测试标记回执'] : [])], detailRows + `<tr id="empty-result" hidden><td class="empty" colspan="${separate ? 8 : 7}">没有符合当前筛选条件的记录</td></tr>`)}</section>
      <section class="section"><div class="section-head"><h2>使用与不使用的对比</h2><p class="hint">两组按行展示。执行轨迹用于核对证据，成功与否只按结果判断。</p></div>
        ${table('同场景两组对比', 'comparison', ['轮次', '场景号', separate ? '角色匹配' : '结果对比', ...(separate ? ['测试标记回执'] : []), 'Token 对比', '耗时对比', '执行差异与简要判断依据'], comparisonRows)}</section>
      ${summary(round.scenarios)}`,
  }
}

const modal = `<dialog id="detail-dialog" aria-labelledby="detail-title">
  <div class="dialog-head"><h2 id="detail-title"></h2><button class="close" type="button" id="close-dialog" autofocus>关闭</button></div>
  <div class="dialog-body" id="detail-body"></div>
</dialog>
<script>
  const rows = [...document.querySelectorAll('tr[data-group]')]
  const filters = [...document.querySelectorAll('.filters input[type="checkbox"]')]
  function applyFilters() {
    const groups = filters.filter(input => input.name === 'group' && input.checked).map(input => input.value)
    const verdicts = filters.filter(input => input.name === 'verdict' && input.checked).map(input => input.value)
    let count = 0
    for (const row of rows) {
      const matchesVerdict = verdicts.includes(row.dataset.verdict) || (verdicts.length === 2 && !['符合', '不符合'].includes(row.dataset.verdict))
      row.hidden = !groups.includes(row.dataset.group) || !matchesVerdict
      if (!row.hidden) count++
    }
    document.getElementById('filter-count').textContent = '显示 ' + count + ' / ' + rows.length + ' 条'
    document.getElementById('empty-result').hidden = count > 0
  }
  for (const filter of filters) filter.addEventListener('change', applyFilters)
  if (filters.length) applyFilters()
  const records = JSON.parse(document.getElementById('report-data').textContent)
  const dialog = document.getElementById('detail-dialog')
  const body = document.getElementById('detail-body')
  const title = document.getElementById('detail-title')
  document.getElementById('close-dialog').addEventListener('click', () => dialog.close())
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return
    const bounds = dialog.getBoundingClientRect()
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close()
  })
  document.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-detail]')
    if (!button) return
    const record = records[Number(button.dataset.detail)]
    if (!record) return
    title.textContent = '第 ' + record.round + ' 轮 / ' + record.scenario + ' / ' + record.label
    body.replaceChildren()
    const sections = [
      ['场景', record.title],
      ['完整输入', record.inputs.length ? record.inputs : '未采集'],
      ['期望结果', record.expected],
      ...(record.observation ? [['角色匹配', { success: record.success, reason: record.reason }], ['测试标记回执（独立记录）', record.observation]] : []),
      ['返回数据', record.results.length ? record.results : '未采集'],
      ['可观察执行轨迹', record.evidence.length ? record.evidence : '未采集'],
      ['简要判断依据 / 不符合原因', record.reason || '未提供判断依据'],
    ]
    for (const [heading, value] of sections) {
      const section = document.createElement('section')
      const label = document.createElement('h3')
      const content = document.createElement('pre')
      label.textContent = heading
      content.textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
      section.append(label, content)
      body.append(section)
    }
    dialog.showModal()
  })
</script>`

function document(report, title, content, activeRound, detailData = []) {
  const serialized = JSON.stringify(detailData).replace(/[<>&\u2028\u2029]/g, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`)
  const navigation = [`${activeRound ? '<a href="index.html">总览</a>' : '<strong aria-current="page">总览</strong>'}`]
  for (const round of report.rounds) {
    navigation.push(
      round.index === activeRound?.index
        ? `<strong aria-current="page">第 ${round.index} 轮</strong>`
        : `<a href="round-${round.index}.html">第 ${round.index} 轮</a>`,
    )
  }
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escapeHtml(title)}</title><style>${styles}</style></head><body><main class="shell">
  <header class="masthead"><h1>${escapeHtml(title)}</h1><div class="meta">
    ${activeRound ? `<span>模型：${escapeHtml(activeRound.model)}</span><span>开始时间：${escapeHtml(activeRound.startedAt)}</span><span>场景数：${activeRound.scenarios.length}</span>` : `<span>轮次数：${report.rounds.length}</span><span>按每轮独立记录展示</span>`}
  </div><nav aria-label="报告轮次">${navigation.join('')}</nav></header>
  <div class="method"><h3>验证方法</h3>${block(report.methodology)}</div>
  ${report.limitations.length ? `<ul class="limits">${report.limitations.map((item) => `<li>${escapeHtml(pretty(item))}</li>`).join('')}</ul>` : ''}
  ${content}
  <footer>未执行和未判定均不计为成功。缺失指标显示“未采集”。详情仅展示返回数据、可观察执行记录和简要判断依据；模型内部推理字段不展示。</footer>
</main><script id="report-data" type="application/json">${serialized}</script>${modal}</body></html>
`
}

function overview(report) {
  const scenarios = report.rounds.flatMap((round) => round.scenarios.map((scenario) => ({ ...scenario, reportRound: round.index, reportModel: round.model })))
  const rendered = roundBody({ scenarios })
  const separate = scenarios.some((scenario) => scenario.treatment.observation)
  const rows = report.rounds
    .map(
      (round) => `<tr><td class="nowrap"><a href="round-${round.index}.html">第 ${round.index} 轮</a></td><td>${escapeHtml(round.model)}</td>
        <td>${escapeHtml(round.startedAt)}</td><td>${round.scenarios.length}</td><td>${ratio(summarize(round.scenarios, 'treatment'))}</td>
        <td>${ratio(summarize(round.scenarios, 'control'))}</td>${separate ? `<td>${observationBadge({ observation: round.scenarios.flatMap((scenario) => [scenario.treatment, scenario.control]).reduce((sum, group) => ({ passed: sum.passed + (group.observation?.passed ?? 0), total: sum.total + (group.observation?.total ?? 0) }), { passed: 0, total: 0 }) })}</td>` : ''}<td><a href="round-${round.index}.html">打开本轮三张表</a></td></tr>`,
    )
    .join('')
  return document(
    report,
    report.title,
    `<section class="section"><h2>轮次索引</h2>
      ${table('各轮验证记录', 'overview', ['轮次', '模型', '开始时间', '场景数', separate ? '角色匹配：注入组' : '注入组成功 / 已执行', separate ? '角色匹配：对照组' : '对照组成功 / 已执行', ...(separate ? ['测试标记回执'] : []), '完整报告'], rows)}
    </section>${rendered.html}`,
    undefined,
    rendered.detailData,
  )
}

async function main() {
  const args = process.argv.slice(2)
  if (args.length !== 2) throw new Error('用法：node render-report.mjs <results.json> <output-dir>')
  const inputPath = resolve(args[0])
  const outputDirectory = resolve(args[1])
  const report = normalizeReport(JSON.parse(await readFile(inputPath, 'utf8')))
  const pages = report.rounds.map((round) => {
    const rendered = roundBody(round)
    return { name: `round-${round.index}.html`, html: document(report, `${report.title} / 第 ${round.index} 轮`, rendered.html, round, rendered.detailData) }
  })
  pages.push({ name: 'index.html', html: overview(report) })
  if (pages.some((page) => join(outputDirectory, page.name) === inputPath)) throw new Error('输出文件不能覆盖输入 JSON')
  await mkdir(outputDirectory, { recursive: true })
  for (const page of pages) await writeFile(join(outputDirectory, page.name), page.html.replace(/[ \t]+$/gm, ''), 'utf8')
  process.stdout.write(
    `${JSON.stringify({ index: join(outputDirectory, 'index.html'), rounds: report.rounds.length, files: pages.map((page) => join(outputDirectory, page.name)) }, null, 2)}\n`,
  )
}

main().catch((error) => {
  process.stderr.write(`生成看板失败：${error.message}\n`)
  process.exitCode = 1
})
