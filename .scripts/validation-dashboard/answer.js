;(() => {
  'use strict'
  const node = (tag, text, className) => {
    const element = document.createElement(tag)
    if (text != null) element.textContent = String(text)
    if (className) element.className = className
    return element
  }
  // 返回中的文件路径按文本呈现。
  function inline(parent, value) {
    const pattern = /(`+)([^\n]*?)\1|\*\*([^\n]+?)\*\*|__([^\n]+?)__|\[([^\]\n]+)\]\(([^\n]*?)\)/g
    let cursor = 0
    for (const match of value.matchAll(pattern)) {
      parent.append(document.createTextNode(value.slice(cursor, match.index)))
      if (match[1]) parent.append(node('code', match[2]))
      else if (match[3] != null || match[4] != null) inline(parent.appendChild(node('strong')), match[3] ?? match[4])
      else {
        inline(parent, match[5])
        parent.append(document.createTextNode(` (${match[6]})`))
      }
      cursor = match.index + match[0].length
    }
    parent.append(document.createTextNode(value.slice(cursor)))
  }
  function cells(line) {
    let value = line.trim()
    if (value.startsWith('|')) value = value.slice(1)
    if (value.endsWith('|') && !value.endsWith('\\|')) value = value.slice(0, -1)
    const result = []
    let cell = '',
      ticks = 0
    for (let i = 0; i < value.length; i++) {
      if (value[i] === '\\' && value[i + 1] === '|') {
        cell += '|'
        i++
        continue
      }
      if (value[i] === '`') {
        let end = i
        while (value[end] === '`') end++
        const count = end - i
        ticks = ticks === count ? 0 : ticks || count
        cell += value.slice(i, end)
        i = end - 1
        continue
      }
      if (value[i] === '|' && !ticks) {
        result.push(cell.trim())
        cell = ''
      } else cell += value[i]
    }
    result.push(cell.trim())
    return result
  }
  const divider = (line) => line != null && cells(line).every((cell) => /^:?-{3,}:?$/.test(cell))
  const listItem = (line) => /^(\s*)([-+*]|\d+[.)])\s+(.*)$/.exec(line)
  function markdown(source) {
    const root = node('div', null, 'answer-prose')
    const lines = String(source ?? '')
      .replace(/\r\n?/g, '\n')
      .split('\n')
    const special = (i) =>
      /^\s*(`{3,}|~{3,})/.test(lines[i]) ||
      /^#{1,6}\s/.test(lines[i]) ||
      listItem(lines[i]) ||
      /^\s*>/.test(lines[i]) ||
      /^\s*(?:---+|\*\*\*+)\s*$/.test(lines[i]) ||
      (lines[i].includes('|') && divider(lines[i + 1]))
    for (let i = 0; i < lines.length;) {
      if (!lines[i].trim()) {
        i++
        continue
      }
      const fence = /^\s*(`{3,}|~{3,})(.*)$/.exec(lines[i])
      if (fence) {
        const content = []
        i++
        while (i < lines.length && !new RegExp(`^\\s*${fence[1][0]}{${fence[1].length},}\\s*$`).test(lines[i])) content.push(lines[i++])
        if (i < lines.length) i++
        const block = node('pre')
        block.append(node('code', content.join('\n')))
        if (fence[2].trim()) block.setAttribute('aria-label', `代码：${fence[2].trim()}`)
        root.append(block)
        continue
      }
      if (lines[i].includes('|') && divider(lines[i + 1])) {
        const table = node('table', null, 'answer-table'),
          head = node('thead'),
          header = node('tr'),
          body = node('tbody')
        for (const value of cells(lines[i])) inline(header.appendChild(node('th')), value)
        head.append(header)
        i += 2
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          const row = node('tr')
          for (const value of cells(lines[i++])) inline(row.appendChild(node('td')), value)
          body.append(row)
        }
        table.append(head, body)
        const wrap = node('div', null, 'answer-table-wrap')
        wrap.append(table)
        root.append(wrap)
        continue
      }
      const heading = /^(#{1,6})\s+(.*)$/.exec(lines[i])
      if (heading) {
        inline(root.appendChild(node(`h${Math.min(6, heading[1].length + 2)}`)), heading[2])
        i++
        continue
      }
      if (/^\s*(?:---+|\*\*\*+)\s*$/.test(lines[i])) {
        root.append(node('hr'))
        i++
        continue
      }
      if (/^\s*>/.test(lines[i])) {
        const content = []
        while (i < lines.length && /^\s*>/.test(lines[i])) content.push(lines[i++].replace(/^\s*> ?/, ''))
        root.appendChild(node('blockquote')).append(markdown(content.join('\n')))
        continue
      }
      const first = listItem(lines[i])
      if (first) {
        const ordered = /^\d/.test(first[2]),
          list = node(ordered ? 'ol' : 'ul')
        if (ordered) list.start = parseInt(first[2], 10)
        while (i < lines.length) {
          const item = listItem(lines[i])
          if (!item || item[1].length !== first[1].length || /^\d/.test(item[2]) !== ordered) break
          const li = node('li'),
            content = [item[3]]
          i++
          if (ordered) li.value = parseInt(item[2], 10)
          while (i < lines.length && lines[i].trim() && /^\s/.test(lines[i]) && (!listItem(lines[i]) || listItem(lines[i])[1].length > first[1].length))
            content.push(lines[i++].slice(first[1].length + 2))
          if (content.length > 1) li.append(markdown(content.join('\n')))
          else inline(li, content[0])
          list.append(li)
        }
        root.append(list)
        continue
      }
      const paragraph = node('p')
      inline(paragraph, lines[i++])
      while (i < lines.length && lines[i].trim() && !special(i)) {
        paragraph.append(node('br'))
        inline(paragraph, lines[i++])
      }
      root.append(paragraph)
    }
    return root
  }
  function renderAnswer(source, skill, labels) {
    const raw = String(source ?? '')
    const result = node('div', null, 'stage-return')
    if (!raw.trim()) {
      result.append(node('p', '本轮未记录最终返回。'))
      return result
    }
    // 只提取原答明确标出的字段；未标字段的段落和表格保留在原位置。
    const lines = raw.split(/\r?\n/)
    const heading = (line) => {
      const cleaned = line.trim().replace(/^(?:#{1,6}|[-*])\s+/, '').replace(/\*\*/g, '')
      const name = labels.find((label) => cleaned.startsWith(label) && /^(?:$|[：:｜|\s])/.test(cleaned.slice(label.length)))
      return name ? [name, cleaned.slice(name.length).replace(/^\s*[：:｜|]?\s*/, '')] : null
    }
    if (!skill || !lines.some(heading)) {
      result.append(node('p', skill ? '实际交付 · 普通文本' : '对照组实际交付 · 普通文本', 'reading-meta'), markdown(raw))
      return result
    }
    let pending = []
    function flushText() {
      if (pending.some(line => line.trim())) result.append(markdown(pending.join('\n')))
      pending = []
    }
    for (const line of lines) {
      const match = heading(line)
      if (!match) { pending.push(line); continue }
      flushText()
      const fields = node('dl', null, 'returned-field')
      fields.append(node('dt', match[0]))
      if (match[1]) {
        const value = node('dd')
        value.append(markdown(match[1]))
        fields.append(value)
      }
      result.append(fields)
    }
    flushText()
    const original = node('details')
    original.append(node('summary', '查看返回原文'), node('pre', raw))
    result.append(original)
    return result
  }
  window.renderValidationAnswerMarkdown = markdown
  window.renderValidationAnswer = renderAnswer
})()
