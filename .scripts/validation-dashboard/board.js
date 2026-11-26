;(() => {
  const get = (id) => document.getElementById(id)
  const report = JSON.parse(get('report').textContent)
  const { scenarios, runs } = report
  const cases = new Map(scenarios.map((scene) => [scene.id, scene]))
  const label = { business: '业务', delivery: '交付', use: '使用组件', plain: '不使用组件' }
  const groups = ['use', 'plain']
  const used = runs.filter((r) => r.arm === 'use')
  const controls = runs.filter((r) => r.arm === 'plain')
  const pairs = used.flatMap((r) => {
    if (r.modelVerified === false) return []
    const other = controls.find((c) => c.modelVerified !== false && c.scene === r.scene && c.round === r.round && c.model === r.model)
    return other ? [[r, other]] : []
  })
  const { runKey, roundKey, sceneKey, resolveLink } = window.validationLinks
  const resolve = (hash) => resolveLink(hash, scenarios, runs, reservedIds)
  const reservedIds = new Set([...document.querySelectorAll('[id]')].map((node) => node.id))
  const scenePanels = new Map()
  const score = (rows, key) => rows.filter((r) => r[key]?.pass).length + '/' + rows.length
  const status = (result) => result.pass ? '符合' : '不符合'
  const amount = (value, unit) => Number.isFinite(value) ? value.toLocaleString('zh-CN') + unit : '未采集'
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
  function button(title, className, onClick) {
    const node = el('button', className, title)
    node.type = 'button'
    node.onclick = onClick
    return node
  }
  function table(id, headings, rows) {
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
    get(id).replaceChildren(el('thead', '', el('tr', '', ...headings.map((h) => el('th', '', h)))), body)
  }
  function marks(r) {
    const dimensions = r.arm === 'use' ? ['business', 'delivery'] : ['business']
    return block('result-buttons', ...dimensions.map((key) => {
      const result = r[key]
      return button(label[key] + ' · ' + status(result), 'flag ' + (result.pass ? 'yes' : 'no'), () => showRun(r))
    }))
  }
  function judgment(key, r) {
    const result = r[key]
    const group = block('judgment', el('h4', '', label[key], el('span', 'outcome ' + (result.pass ? 'yes' : 'no'), status(result))), para(result.reason))
    if (!result.pass) {
      const fields = [['应做到', key === 'business' ? cases.get(r.scene).expect : r.delivery.expect], ['实际表现', result.actual ?? r.actual], ['判断依据', result.reason]]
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
    const shared = fold('共同输入与本场判定标准', el('h4', '', '业务输入'), para(r.input), para(scene.setup), el('h4', '', '业务标准'), para(scene.expect))
    if (r.arm === 'use' && r.delivery.expect) shared.append(el('h4', '', '交付标准'), para(r.delivery.expect))
    const evidence = section('判定说明', judgment('business', r), r.arm === 'use' ? judgment('delivery', r) : null, fold('验收证据', para(r.evidence?.trim() ? r.evidence : '未记录验收证据。')), shared)
    get('dialog-body').replaceChildren(
      section('返回数据', window.renderValidationAnswer(r.answer, r.arm === 'use', returnFields)),
      evidence,
      section('可见执行过程', fold('查看本轮问答及工具记录', el('pre', '', r.process?.trim() ? r.process : '未记录可见执行过程。'))),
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
      panels.replaceChildren(...matching.map((v) => block('case-card ' + v.arm, el('h4', '', label[v.arm]), v.modelVerified === false ? para('模型身份未核实') : null, marks(v), para(v.actual))))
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
    const panel = el('details', 'case-item', el('summary', '', el('span', 'mono', scene.id), el('strong', '', scene.title)),
      block('case-content', para(scene.setup), tabBar, panels))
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
    const results = [link, para(scene.setup), para(scene.expect), score(group, 'business'), score(group, 'delivery')]
    if (controls.length) results.push(score(rows.filter((r) => r.arm === 'plain'), 'business'))
    coverage.push(results)
  }
  const headers = ['场景', '完整场景与项目环境', '验证点及判据', '组件组业务符合', '组件组交付符合']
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
    table('detail-table', ['轮次', '场景', '输入内容', '模型 / 组别', '期望结果', '实际结果', '判定'], shown.map((r) =>
      ['第 ' + r.round + ' 轮', r.scene, para(r.input), block('result-stack', el('strong', '', modelLabel(r)), label[r.arm]), para(cases.get(r.scene).expect), para(r.actual), marks(r)]))
    get('count').textContent = '显示 ' + shown.length + ' 份返回'
  }
  document.querySelector('.filters').onchange = details
  for (const item of document.querySelectorAll('[data-control]')) item.hidden = !controls.length
  for (const item of document.querySelectorAll('[data-paired]')) item.hidden = !pairs.length
  const paired = (nodes) => block('paired-values', ...nodes.map((node, i) => block('', el('small', '', label[groups[i]]), node)))
  table('comparison-table', ['轮次 / 场景 / 模型', '结果对比', 'Token', '耗时', '可见差异'], pairs.map((pair) => {
    const [r] = pair
    return [r.scene + ' · 第 ' + r.round + ' 轮 · ' + modelLabel(r), paired(pair.map(marks)),
      paired(pair.map((v) => amount(v.tokens, ''))), paired(pair.map((v) => amount(v.seconds, ' 秒'))),
      paired(pair.map((v) => block('', para(v.actual), fold('执行记录', para(v.process?.trim() ? v.process : '未记录')))))]
  }))
  function metric(title, rows, key) {
    get('metrics').append(block('metric', el('span', 'metric-name', title), el('b', '', score(rows, key))))
  }
  metric('组件组 · 业务符合', used, 'business')
  metric('组件组 · 交付符合', used, 'delivery')
  if (controls.length) metric('对照组 · 业务符合', controls, 'business')
  get('asset').textContent = report.asset
  get('title').textContent = document.title = report.title || report.asset + ' 验证看板'
  get('scope').textContent = [report.scope || (scenarios.length + ' 个场景 · ' + runs.length + ' 份返回'), report.host && '宿主：' + report.host, report.batch && '批次：' + report.batch, report.assetVersion && '资产版本：' + report.assetVersion].filter(Boolean).join(' · ')
  for (const [title, text] of [['资产能力的体现', report.findings], ['对照总结', pairs.length && report.comparison]]) {
    if (text) get('summary').append(el('article', 'panel', el('h3', '', title), para(text)))
  }
  details()
  openLink()
})()
