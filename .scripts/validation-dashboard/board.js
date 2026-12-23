;(() => {
  const get = (id) => document.getElementById(id)
  const report = JSON.parse(get('report').textContent)
  const { scenarios, runs } = report
  const cases = new Map(scenarios.map((scene) => [scene.id, scene]))
  const label = { business: '业务', delivery: '交付', use: '使用组件', plain: '不使用组件' }
  const groups = ['use', 'plain']
  const used = runs.filter((r) => r.arm === 'use')
  const controls = runs.filter((r) => r.arm === 'plain')
  // 组件没有约定的最终返回时，整份报告的组件组都不带交付判定，页面只展示业务。
  const judgesDelivery = used.some((r) => r.delivery)
  const pairs = used.flatMap((r) => {
    if (r.modelVerified === false) return []
    const other = controls.find((c) => c.modelVerified !== false && c.scene === r.scene && c.round === r.round && c.model === r.model)
    return other ? [[r, other]] : []
  })
  const { runKey, roundKey, sceneKey, resolveLink } = window.validationLinks
  const resolve = (hash) => resolveLink(hash, scenarios, runs, reservedIds)
  const reservedIds = new Set([...document.querySelectorAll('[id]')].map((node) => node.id))
  const scenePanels = new Map()
  const passed = (rows, key) => rows.filter((r) => r[key]?.pass).length
  const status = (result) => (result.pass ? '符合' : '不符合')
  const amount = (value, unit) => (Number.isFinite(value) ? value.toLocaleString('zh-CN') + unit : '未采集')
  const modelLabel = (r) => r.model + (r.modelVerified === false ? '（模型身份未核实）' : '')
  const returnFields = [...(report.returnFields ?? [])].sort((a, b) => b.length - a.length)

  function el(tag, className, ...content) {
    const node = document.createElement(tag)
    if (className) node.className = className
    node.append(...content.filter((item) => item != null))
    return node
  }
  const block = (className, ...content) => el('div', className, ...content)
  const para = (text) => el('p', 'full', text)
  const fold = (title, ...content) => el('details', '', el('summary', '', title), ...content)
  const section = (title, ...content) => el('section', 'reading-section', el('h3', '', title), ...content)
  const prose = (text) =>
    block(
      'prose',
      ...String(text ?? '')
        .split(/\n\s*\n/)
        .filter((part) => part.trim())
        .map((part) => para(part.trim())),
    )
  const paragraphs = (text) =>
    block(
      'prose',
      ...String(text ?? '')
        .split('\n')
        .filter((line) => line.trim())
        .map((line) => para(line)),
    )
  function tally(rows, key) {
    const hit = passed(rows, key)
    return el('span', 'tally' + (hit < rows.length ? ' short' : ''), el('b', '', String(hit)), '/' + rows.length)
  }
  // 执行记录按用户、模型、工具、输出分段排版；没有分段标记的记录按原文显示。
  function processView(text) {
    if (!text?.trim()) return el('pre', '', '未记录可见执行过程。')
    const steps = []
    let current = null
    const open = (kind, head, first) => {
      current = { kind, head, lines: first ? [first] : [] }
      steps.push(current)
    }
    for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
      let match
      if ((match = /^={3,}\s*(.+?)\s*={3,}\s*$/.exec(line))) open('user', match[1])
      else if (/^-{3,}\s*(过程|turn\d+\.process)\s*-{3,}\s*$/.test(line)) current = null
      else if ((match = /^【工具 ([^】]+)】(.*)$/.exec(line))) open('tool', match[1], match[2])
      else if ((match = /^【结果(（出错）)?】(.*)$/.exec(line))) open(match[1] ? 'error' : 'result', '', match[2])
      else if ((match = /^【模型】(.*)$/.exec(line))) open('model', '', match[1])
      else {
        if (!current) open('note', '')
        current.lines.push(line)
      }
    }
    if (!steps.some((step) => step.kind === 'tool')) return el('pre', '', text)
    const who = { user: '用户', model: '模型', tool: '工具', result: '输出', error: '出错', note: '' }
    const list = el('ol', 'trace')
    for (const step of steps) {
      const body = step.lines.join('\n').trim()
      if (step.kind !== 'user' && !body) continue
      let content
      if (step.kind === 'tool') {
        let input = null
        try {
          input = JSON.parse(body)
        } catch {
          // 入参不是 JSON 时按原文显示。
        }
        const shown =
          typeof input?.command === 'string'
            ? input.command
            : typeof input?.skill === 'string'
              ? input.skill + (input.args ? '\n' + input.args : '')
              : input && typeof input === 'object'
                ? JSON.stringify(input, null, 2)
                : body
        const head = block('', el('span', 'tool-name', step.head), typeof input?.description === 'string' ? el('span', 'tool-desc', input.description) : null)
        content = block('step', head, el('pre', '', shown))
      } else if (step.kind === 'user') content = block('step', el('strong', '', step.head), body ? para(body) : null)
      else if (step.kind === 'model' || step.kind === 'note') content = block('step', para(body))
      else content = block('step', el('pre', '', body))
      list.append(el('li', step.kind, el('span', 'who', who[step.kind]), content))
    }
    return list
  }
  function button(title, className, onClick) {
    const node = el('button', className, title)
    node.type = 'button'
    node.onclick = onClick
    return node
  }
  function table(target, headings, rows) {
    const body = el('tbody', '')
    for (const values of rows) {
      const row = el('tr', '')
      values.forEach((value, i) => {
        const cell = el('td', '', value)
        cell.dataset.label = headings[i]
        row.append(cell)
      })
      body.append(row)
    }
    const node = typeof target === 'string' ? get(target) : target
    node.replaceChildren(el('thead', '', el('tr', '', ...headings.map((h) => el('th', '', h)))), body)
    return node
  }
  function marks(r) {
    const dimensions = r.arm === 'use' && judgesDelivery ? ['business', 'delivery'] : ['business']
    return block(
      'result-buttons',
      ...dimensions.map((key) => {
        const result = r[key]
        return button(label[key] + ' · ' + status(result), 'flag ' + (result.pass ? 'yes' : 'no'), () => showRun(r))
      }),
    )
  }
  function judgment(key, r) {
    const result = r[key]
    const group = block('judgment', el('h4', '', label[key], el('span', 'outcome ' + (result.pass ? 'yes' : 'no'), status(result))), para(result.reason))
    if (!result.pass) {
      const fields = [
        ['应做到', key === 'business' ? cases.get(r.scene).expect : r.delivery.expect],
        ['实际表现', result.actual ?? r.actual],
        ['判断依据', result.reason],
      ]
      const diff = el('dl', 'issue-box')
      for (const [name, value] of fields) if (value) diff.append(el('div', '', el('dt', '', name), el('dd', '', value)))
      group.append(diff)
    }
    return group
  }

  const dialog = get('detail-dialog')
  function showRun(r) {
    const scene = cases.get(r.scene)
    scenePanels.get(r.scene).open = true
    selectors.get(r.scene)(r.round + ' · ' + r.model)
    get('dialog-title').textContent = scene.title + ' · ' + label[r.arm]
    get('dialog-label').textContent = r.scene + ' · 第 ' + r.round + ' 轮 · ' + modelLabel(r)
    const shared = fold('共同输入与本场判定标准', el('h4', '', '业务输入'), prose(r.input), prose(scene.setup), el('h4', '', '业务标准'), para(scene.expect))
    if (r.arm === 'use' && r.delivery?.expect) shared.append(el('h4', '', '交付标准'), para(r.delivery.expect))
    const evidence = section(
      '判定说明',
      judgment('business', r),
      r.arm === 'use' && judgesDelivery ? judgment('delivery', r) : null,
      fold('验收证据', para(r.evidence?.trim() ? r.evidence : '未记录验收证据。')),
      shared,
    )
    get('dialog-body').replaceChildren(
      section('返回数据', window.renderValidationAnswer(r.answer, r.arm === 'use', returnFields)),
      evidence,
      section('可见执行过程', fold('查看本轮问答及工具记录', processView(r.process))),
      para(amount(r.tokens, ' Tokens') + ' · ' + amount(r.seconds, ' 秒')),
    )
    history.replaceState(null, '', '#' + runKey(r))
    if (!dialog.open) dialog.showModal()
    dialog.scrollTop = 0
  }
  get('close').onclick = () => dialog.close()
  dialog.onclose = () => {
    if (dialog.open) return
    const target = resolve(location.hash.slice(1))
    if (target?.kind === 'run') history.replaceState(null, '', '#' + roundKey(target.run))
  }
  dialog.onclick = (event) => {
    const b = dialog.getBoundingClientRect()
    if (event.target === dialog && (event.clientX < b.left || event.clientX > b.right || event.clientY < b.top || event.clientY > b.bottom)) dialog.close()
  }

  const selectors = new Map()
  function scenarioPanel(scene, rows) {
    const tabBar = block('round-tabs')
    const panels = block('pair-grid')
    const rounds = new Map(rows.map((r) => [r.round + ' · ' + r.model, r]))
    function choose(key) {
      const r = rounds.get(key)
      for (const tab of tabBar.children) tab.setAttribute('aria-pressed', String(tab.dataset.key === key))
      const matching = rows.filter((v) => v.round === r.round && v.model === r.model)
      panels.replaceChildren(
        ...matching.map((v) =>
          block('case-card ' + v.arm, el('h4', '', label[v.arm]), v.modelVerified === false ? para('模型身份未核实') : null, marks(v), para(v.actual)),
        ),
      )
    }
    for (const key of rounds.keys()) {
      const tab = button('第 ' + key.replace(' · ', ' 轮 · '), '', () => {
        choose(key)
        history.replaceState(null, '', '#' + roundKey(rounds.get(key)))
      })
      tab.dataset.key = key
      tabBar.append(tab)
    }
    if (rounds.size) choose(rounds.keys().next().value)
    const panel = el(
      'details',
      'case-item',
      el('summary', '', el('span', 'mono', scene.id), el('strong', '', scene.title)),
      block('case-content', prose(scene.setup), tabBar, panels),
    )
    panel.id = sceneKey(scene.id)
    scenePanels.set(scene.id, panel)
    selectors.set(scene.id, choose)
    get('cases').append(panel)
  }
  const coverage = []
  for (const scene of scenarios) {
    const rows = runs.filter((r) => r.scene === scene.id)
    scenarioPanel(scene, rows)
    const link = el('a', '', scene.id + ' · ' + scene.title)
    link.href = '#' + sceneKey(scene.id)
    const group = rows.filter((r) => r.arm === 'use')
    const results = [link, prose(scene.setup), para(scene.expect), tally(group, 'business')]
    if (judgesDelivery) results.push(tally(group, 'delivery'))
    if (controls.length)
      results.push(
        tally(
          rows.filter((r) => r.arm === 'plain'),
          'business',
        ),
      )
    coverage.push(results)
  }
  const headers = ['场景', '完整场景与项目环境', '验证点及判据', '组件组业务符合']
  if (judgesDelivery) headers.push('组件组交付符合')
  if (controls.length) headers.push('对照组业务符合')
  table('scenarios-table', headers, coverage)
  function openLink() {
    const target = resolve(location.hash.slice(1))
    if (!target) {
      if (dialog.open) dialog.close()
      return
    }
    const panel = scenePanels.get(target.scene)
    panel.open = true
    if (target.run) selectors.get(target.scene)(target.run.round + ' · ' + target.run.model)
    if (target.kind === 'run') showRun(target.run)
    else {
      if (dialog.open) dialog.close()
      panel.scrollIntoView({ block: 'start' })
      history.replaceState(null, '', '#' + (target.run ? roundKey(target.run) : sceneKey(target.scene)))
    }
  }
  scenePanels.get(scenarios[0].id).open = true
  window.addEventListener('hashchange', openLink)

  function details() {
    const selected = new Set([...document.querySelectorAll('.filters input:checked')].map((input) => input.value))
    const dim = get('dimension').value
    const shown = runs.filter((r) => (dim === 'business' || r.arm === 'use') && selected.has(r.arm) && selected.has(r[dim].pass ? 'pass' : 'fail'))
    table(
      'detail-table',
      ['轮次', '场景', '输入内容', '模型 / 组别', '期望结果', '实际结果', '判定'],
      shown.map((r) => [
        '第 ' + r.round + ' 轮',
        r.scene,
        prose(r.input),
        block('result-stack', el('strong', '', modelLabel(r)), label[r.arm]),
        para(cases.get(r.scene).expect),
        para(r.actual),
        marks(r),
      ]),
    )
    get('count').textContent = '显示 ' + shown.length + ' 份返回'
  }
  document.querySelector('.filters').onchange = details
  if (!judgesDelivery) {
    // 只剩业务一个维度时不再给维度选择。
    get('dimension').querySelector('option[value="delivery"]').remove()
    get('dimension').closest('label').hidden = true
  }
  for (const item of document.querySelectorAll('[data-control]')) item.hidden = !controls.length
  for (const item of document.querySelectorAll('[data-paired]')) item.hidden = !pairs.length
  for (const item of document.querySelectorAll('[data-single]')) item.hidden = pairs.length > 0
  const paired = (nodes) => block('paired-values', ...nodes.map((node, i) => block('', nodes.length > 1 ? el('small', '', label[groups[i]]) : null, node)))
  // 没有可配对的对照记录时，逐行只列组件组。
  const compared = pairs.length ? pairs : used.map((r) => [r])
  const comparedHeadings = pairs.length
    ? ['轮次 / 场景 / 模型', '结果对比', 'Token', '耗时', '可见差异']
    : ['轮次 / 场景 / 模型', '判定', 'Token', '耗时', '实际结果']
  table(
    'comparison-table',
    comparedHeadings,
    compared.map((pair) => {
      const [r] = pair
      return [
        r.scene + ' · 第 ' + r.round + ' 轮 · ' + modelLabel(r),
        paired(pair.map(marks)),
        paired(pair.map((v) => amount(v.tokens, ''))),
        paired(pair.map((v) => amount(v.seconds, ' 秒'))),
        paired(pair.map((v) => block('', para(v.actual), fold('执行记录', para(v.process?.trim() ? v.process : '未记录'))))),
      ]
    }),
  )
  function metric(title, rows, key, remark) {
    const hit = passed(rows, key)
    const miss = rows.length - hit
    const figure = el('b', '', String(hit), el('span', 'slash', '/'), String(rows.length))
    const note = remark ? el('span', 'sub', remark) : null
    get('metrics').append(block('metric', el('span', 'metric-name', title), figure, el('span', 'sub', miss ? miss + ' 次不符合' : '全部符合'), note))
  }
  metric('组件组 · 业务符合', used, 'business', judgesDelivery ? null : '本组件不判交付')
  if (judgesDelivery) metric('组件组 · 交付符合', used, 'delivery')
  if (controls.length) metric('对照组 · 业务符合', controls, 'business')
  get('asset').textContent = report.asset
  get('title').textContent = document.title = report.title || report.asset + ' 验证看板'
  get('scope').textContent = report.scope || scenarios.length + ' 个场景 · ' + runs.length + ' 份返回'
  const facts = el('dl', 'facts')
  for (const [name, value] of [
    ['宿主', report.host],
    ['批次', report.batch],
    ['资产版本', report.assetVersion],
  ]) {
    if (value) facts.append(el('div', '', el('dt', '', name), el('dd', '', value)))
  }
  if (facts.children.length) get('scope').after(facts)
  for (const [title, text] of [
    ['资产能力的体现', report.findings],
    ['对照总结', pairs.length && report.comparison],
  ]) {
    if (text) get('summary').append(el('article', 'panel', el('h3', '', title), paragraphs(text)))
  }
  if (runs.some((r) => Number.isFinite(r.tokens) || Number.isFinite(r.seconds))) {
    const median = (values) => {
      const list = values.filter(Number.isFinite).sort((x, y) => x - y)
      if (!list.length) return null
      const mid = list.length >> 1
      return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2
    }
    const middle = (field, unit, digits) => (rows) => {
      if (!rows.length) return '—'
      const value = median(rows.map((r) => r[field]))
      return value == null ? '未采集' : value.toLocaleString('zh-CN', { maximumFractionDigits: digits }) + unit
    }
    const arms = controls.length ? groups : ['use']
    const perArm = (rows, pick) => paired(arms.map((arm) => pick(rows.filter((r) => r.arm === arm))))
    const byModel = [...new Set(runs.map((r) => r.model))].map((model) => [model, runs.filter((r) => r.model === model)])
    if (byModel.length > 1) byModel.push(['全部', runs])
    const usage = table(
      el('table', 'usage-table'),
      ['模型', '返回数', 'Token 中位数', '耗时中位数'],
      byModel.map(([name, rows]) => [
        name,
        perArm(rows, (list) => String(list.length)),
        perArm(rows, middle('tokens', '', 0)),
        perArm(rows, middle('seconds', ' 秒', 1)),
      ]),
    )
    get('summary').append(el('article', 'panel', el('h3', '', 'Token 与耗时'), el('p', 'note', '按模型取中位数。'), usage))
  }
  details()
  openLink()
})()
