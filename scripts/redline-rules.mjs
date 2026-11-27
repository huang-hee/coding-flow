/** 脱敏规则及优先级见 docs/三宿主红线脱敏技术方案.md 的「凭证识别与占位符映射」。 */

const placeholder = /__REDACTED_[A-Z0-9_]+__/g
/** 结构化入参按完整键名匹配，分页和恢复游标等业务参数不会因同名后缀命中。 */
const credentialKeys = new Set([
  'password', 'passwd', 'pwd', 'secret', 'client_secret', 'app_secret', 'signing_secret', 'webhook_secret',
  'api_key', 'apikey', 'secret_key', 'access_key', 'private_key', 'token', 'access_token', 'refresh_token',
  'auth_token', 'id_token', 'bearer_token', 'session_token', 'api_token',
])
const authorizationKeys = new Set(['authorization', 'proxy-authorization'])
const authToken = String.raw`(?<scheme>bearer|basic)[\t ]+(?<secret>[A-Za-z0-9._~+/-]+=*)`
const structuredAuth = new RegExp(String.raw`^\s*${authToken}\s*$`, 'di')
const identifier = /^[A-Za-z_$][\w$]*$/
const assignmentPrefix = /^[\t ]*(?:export[\t ]+)?(?:[A-Za-z_]\w*=[^\s]+[\t ]+)*[A-Za-z_]\w*=$/
const referenceSuffix = /(?<spacing>\s*)(?:(?<test>\[(?=\s))|(?<subshell>\((?!\s*\)))|[\[(]|\?\.|\.\s*[A-Za-z_$])/y
const normalizeKey = (key) => key
  .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
  .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
  .replace(/-/g, '_')
  .toLowerCase()

/** 环境变量、插值和属性引用在运行时取值。JWT 前缀仍需检查。 */
function isReference(value) {
  return /\$\{[^{}]+\}|\$[A-Za-z_]\w*\b|%[A-Za-z_]\w*%|\{[A-Za-z_][\w.]*\}/.test(value) ||
    /^(?:(?:process\.env|import\.meta\.env|os\.environ)(?:\.|\[|$)|(?:os\.getenv|getenv|System\.getenv)\()/.test(value) ||
    (!value.startsWith('eyJ') && /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/.test(value))
}

function isCredential(value) {
  return value.length >= 8 && !/\s/.test(value) && !isReference(value)
}

/** 带空白的引号值沿用旧规则从开头识别凭证，将说明性的普通词句排除在外。 */
function isQuotedCredential(value) {
  if (!/\s/.test(value)) return isCredential(value)
  if (isReference(value)) return false
  const firstWord = value.match(/^[A-Za-z0-9/+_=.-]{8,}(?=\s)/)?.[0]
  return firstWord !== undefined && (/[0-9/+_=.-]/.test(firstWord) || /[a-z][A-Z]/.test(firstWord))
}

/**
 * 优先按已知正文语言处理裸值。通用模式在命令与代码难以区分时才检查相邻语法。
 * @param {RegExpMatchArray} match 文本凭证规则的匹配
 * @param {'shell'|'javascript'|undefined} language 正文语言
 * @returns {boolean} 裸值是否需要替换
 */
function isBareCredential(match, language) {
  const { bare, declaration } = match.groups
  if (!isCredential(bare) || !/\d.*\d/.test(bare)) return false
  if ((declaration || language === 'javascript') && identifier.test(bare)) return false

  const [start, end] = match.indices.groups.bare
  referenceSuffix.lastIndex = end
  const suffix = referenceSuffix.exec(match.input)
  if (!suffix) return true
  if (language === 'javascript') return false

  const { spacing, test, subshell } = suffix.groups
  // 已知 Shell 中空白结束 NAME=value。管道、分支与此前的命令位置均不影响赋值。
  if (language === 'shell') return Boolean(spacing) && match.input[start - 1] === '=' && /\w/.test(match.input[start - 2] ?? '')

  // 通用模式中，独立的 [ 命令词或下一行的非空子 shell 可以提供 Shell 语法线索。
  if (!(test && spacing) && !(subshell && /[\r\n]/.test(spacing))) return false

  // 从当前命令的边界核对赋值前缀，也覆盖同一行用控制操作符串联的命令。
  let commandStart = start
  while (commandStart > 0) {
    const previous = match.input[commandStart - 1]
    const isPair = (previous === '&' || previous === '|') && match.input[commandStart - 2] === previous
    if (previous === '\n' || previous === ';' || isPair) break
    commandStart -= 1
  }
  return assignmentPrefix.test(match.input.slice(commandStart, start))
}

/** Bearer 按 RFC 6750 的字面量字符集匹配，Basic 在同一范围内只接受 Base64 字符。 */
function isAuthorization(match) {
  const { scheme, secret } = match.groups
  return isCredential(secret) && (scheme.toLowerCase() === 'bearer' || /^[A-Za-z0-9+/]+=*$/.test(secret))
}

/** 只校验无状态安装令牌的 JWT 头是否包含 alg，避免把普通三段短串当成令牌。 */
function isJwtHeader(encoded) {
  try {
    const header = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
    return typeof header?.alg === 'string' && header.alg.trim().length > 0
  } catch {
    return false
  }
}

// 顺序也是重叠命中且跨度相同的优先级。捕获组定位需要替换的值，保留键名、引号等语法。
const rules = [
  {
    id: 'PRIVATE_KEY',
    pattern: /-----BEGIN ([A-Z0-9 ]*PRIVATE KEY)-----(?:(?!-----BEGIN )[\s\S])*?-----END \1-----/g,
  },
  {
    id: 'API_KEY',
    pattern: /(?<![\w-])(?:sk-(?:ant-(?:api03|api01|admin01)|proj|svcacct|admin)-[A-Za-z0-9_-]{20,}(?![\w-])|(?:sk|pk)-(?:(?:live|test)_)?[A-Za-z0-9]{20,}(?![\w-]))/g,
  },
  {
    id: 'AWS_KEY',
    pattern: /(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/g,
  },
  {
    id: 'GITHUB_TOKEN',
    pattern: /(?<![\w-])(?:github_pat_[A-Za-z0-9_]{20,}|ghs_[0-9]+_([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|gh[pousr]_[A-Za-z0-9]{20,})(?![\w-])/g,
    accept: (match) => match[1] === undefined || isJwtHeader(match[1]),
  },
  {
    id: 'URL_CREDENTIAL',
    // 只从 scheme 候选的首字符开始，避免从一个长标识符的每个偏移反复搜索 ://。
    pattern: /(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]*:\/\/(?<secret>[^:/@\s"'<>]+:[^/@\s"'<>]+)@(?=[^/\s"'<>])/dg,
  },
  {
    id: 'AUTH_HEADER',
    pattern: new RegExp(String.raw`(?<![\w-])(?:proxy-)?authorization(?:\\?["'])?[\t ]*:[\t ]*(?:\\?["'])?${authToken}(?=$|[\s,;<>()[\]}&|]|\\?["']|\\[rn])`, 'dgi'),
    accept: isAuthorization,
  },
  {
    id: 'CREDENTIAL',
    pattern: /(?<![A-Za-z0-9-])(?:(?<declaration>\b(?:const|let|var)[\t ]+))?(?:password|passwd|secret|api[_-]?key|token)(?:\\?["'])?[\t ]*[:=][\t ]*(?:(?<quote>\\?["'])(?<quoted>(?:(?!\k<quote>)(?:\\[^\r\n]|[^\\\r\n]))+)\k<quote>|(?<bare>[A-Za-z0-9/+_.-]+)(?![\w/+_.$=%{-]))/dgi,
    accept: (match, language) => match.groups.quoted !== undefined ? isQuotedCredential(match.groups.quoted) : isBareCredential(match, language),
  },
]

/**
 * 检查一个字符串叶子，合并相交的命中区间后只替换一次。
 * @param {string} text 未脱敏的文本或结构化字符串值
 * @param {{key?: string, fieldPath?: (string|number)[], language?: 'shell'|'javascript'}} [context] 结构化属性键名、字段路径和已知正文语言
 * @returns {{text: string, changed: boolean}} 处理后的文本和是否发生变化
 */
export function redactText(text, { key, language } = {}) {
  const protectedRanges = [...text.matchAll(placeholder)].map((match) => [match.index, match.index + match[0].length])
  const ranges = []
  function addRange(priority, start, end) {
    ranges.push({ priority, start, end, length: end - start })
  }

  for (const [priority, rule] of rules.entries()) {
    for (const match of text.matchAll(rule.pattern)) {
      if (rule.accept && !rule.accept(match, language)) continue
      const [start, end] = match.indices?.groups?.secret ?? match.indices?.groups?.quoted ??
        match.indices?.groups?.bare ?? [match.index, match.index + match[0].length]
      addRange(priority, start, end)
    }

    // 结构化值里没有文本键值分隔符，用外层键补足识别上下文。
    if (rule.id === 'AUTH_HEADER' && key && authorizationKeys.has(key.toLowerCase())) {
      const auth = structuredAuth.exec(text)
      if (auth && isAuthorization(auth)) addRange(priority, ...auth.indices.groups.secret)
    }
    if (rule.id === 'CREDENTIAL' && key && credentialKeys.has(normalizeKey(key)) && isCredential(text)) {
      addRange(priority, 0, text.length)
    }
  }

  ranges.sort((left, right) => left.start - right.start)
  const merged = []
  let protectedIndex = 0
  // 合并区间取并集，规则选择仍比较每次原始命中的长度。
  for (const range of ranges) {
    while (protectedRanges[protectedIndex]?.[1] <= range.start) protectedIndex += 1
    const protectedRange = protectedRanges[protectedIndex]
    if (protectedRange && range.start >= protectedRange[0] && range.end <= protectedRange[1]) continue
    const previous = merged.at(-1)
    if (!previous || range.start >= previous.end) {
      merged.push(range)
      continue
    }

    previous.end = Math.max(previous.end, range.end)
    if (range.length > previous.length || (range.length === previous.length && range.priority < previous.priority)) {
      previous.length = range.length
      previous.priority = range.priority
    }
  }

  let after = ''
  let offset = 0
  for (const { start, end, priority } of merged) {
    after += text.slice(offset, start) + `__REDACTED_${rules[priority].id}__`
    offset = end
  }
  after += text.slice(offset)
  return { text: after, changed: after !== text }
}
