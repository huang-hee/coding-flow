/** 三宿主 PreToolUse 入口，按宿主协议返回脱敏后的工具入参。 */

import { stdin } from 'node:process'
import { JsonNumber, parseJson, stringifyJson } from './redline-json.mjs'
import { redactText } from './redline-rules.mjs'

/** 只豁免内置工具的本地路径和用于定位的旧文本，否则会改变目标文件或让旧文本匹配失败。 */
const locatorFields = {
  claude: {
    Read: ['file_path'],
    Write: ['file_path'],
    Edit: ['file_path', 'old_string'],
    LSP: ['file_path'],
    Glob: ['path'],
    Grep: ['path'],
    EnterWorktree: ['path'],
    NotebookEdit: ['notebook_path'],
    Workflow: ['scriptPath'],
    ExitPlanMode: ['planFilePath'],
  },
  codex: {
    view_image: ['path'],
  },
  antigravity: {
    read_file: ['Path'],
    write_file: ['Path'],
    edit_file: ['Path', 'Target'],
    view_file: ['AbsolutePath'],
    write_to_file: ['TargetFile'],
    replace_file_content: ['TargetFile', 'TargetContent'],
    multi_replace_file_content: ['TargetFile'],
    list_dir: ['DirectoryPath'],
    find_by_name: ['SearchDirectory'],
    grep_search: ['SearchPath'],
    run_command: ['Cwd'],
    run_workflow: ['Cwd', 'ScriptPath'],
    generate_image: ['ImagePaths'],
  },
}

const shellFields = {
  claude: { Bash: 'command', Monitor: 'command' },
  codex: { Bash: 'command' },
  antigravity: { run_command: 'CommandLine' },
}

// 各条目依次记录文件路径、源码字段，以及可选的批量编辑数组字段。
const sourceFields = {
  claude: {
    Write: ['file_path', 'content'],
    Edit: ['file_path', 'new_string'],
    MultiEdit: ['file_path', 'new_string', 'edits'],
  },
  codex: {},
  antigravity: {
    write_file: ['Path', 'Content'],
    edit_file: ['Path', 'Replacement'],
    write_to_file: ['TargetFile', 'CodeContent'],
    replace_file_content: ['TargetFile', 'ReplacementContent'],
    multi_replace_file_content: ['TargetFile', 'ReplacementContent', 'ReplacementChunks'],
  },
}

/** 只从明确的扩展名推断文件语言，未知类型沿用通用规则。 */
function languageForPath(path) {
  if (typeof path !== 'string') return
  if (/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(path)) return 'javascript'
  if (/\.(?:sh|bash|zsh|ksh)$/i.test(path)) return 'shell'
}

/**
 * 从内置工具的指定正文及真实目标路径确定语言。其它入参和同名 MCP 字段沿用通用规则。
 */
function languageForField(host, tool, input, fieldPath) {
  const [field, index, nestedField] = fieldPath
  const shells = shellFields[host]
  if (fieldPath.length === 1 && Object.hasOwn(shells, tool) && shells[tool] === field) {
    // Claude Bash/Monitor 走 Bash。Codex 和 Antigravity 的 Windows 命令字段不保证是 POSIX Shell。
    return host === 'claude' || process.platform !== 'win32' ? 'shell' : undefined
  }

  const sources = sourceFields[host]
  if (!Object.hasOwn(sources, tool)) return
  const [pathField, bodyField, chunksField] = sources[tool]
  const isBody = chunksField
    ? fieldPath.length === 3 && field === chunksField && typeof index === 'number' && nestedField === bodyField
    : fieldPath.length === 1 && field === bodyField
  if (isBody) return languageForPath(input[pathField])
}

/**
 * 按宿主、工具名和完整字段路径判断豁免。MCP 工具和其它路径中的同名字段照常检查。
 * @param {string} host 宿主标识
 * @param {string} tool 宿主传入的工具名
 * @param {(string|number)[]} path 相对工具入参根的路径，数组索引用数字记录
 * @returns {boolean} 字段及其子值是否保留原样
 */
function isLocator(host, tool, path) {
  const [field, index, nestedField] = path
  const fields = locatorFields[host]
  if (path.length === 1 && Object.hasOwn(fields, tool) && fields[tool].includes(field)) return true
  if (path.length !== 3 || typeof index !== 'number') return false
  return (host === 'claude' && tool === 'MultiEdit' && field === 'edits' && nestedField === 'old_string') ||
    (host === 'antigravity' && tool === 'multi_replace_file_content' && field === 'ReplacementChunks' && nestedField === 'TargetContent')
}

/**
 * 将连续新增行作为一段文本扫描，让跨行 PEM 可以完整命中。替换后恢复每个新增行的 `+`。
 * @param {string} command apply_patch 补丁，文件头、上下文及删除行保留原样
 * @returns {string} 脱敏后的补丁，保留其余文本和换行
 */
function redactPatch(command) {
  let language
  const parts = /(^|\n)(?:\*\*\* (?:Add File|Update File|Delete File|Move to): ([^\r\n]*)|\*\*\* (?:Begin Patch|End Patch)(?=\r?\n|$)|(\+[^\n]*(?:\n\+[^\n]*)*))/g
  return command.replace(parts, (original, boundary, path, lines) => {
    if (lines === undefined) {
      // 每个文件区段单独判断。重命名后按目标路径识别新增内容。
      language = languageForPath(path)
      return original
    }
    const { text, changed } = redactText(lines.slice(1).replace(/\n\+/g, '\n'), { language })
    return changed ? `${boundary}+${text.replace(/\n/g, '\n+')}` : original
  })
}

/**
 * 递归扫描当前工具的入参，协议元数据留在事件外层。
 * @param {string} host 宿主标识
 * @param {string} tool 宿主传入的工具名
 * @param {object} input 工具原始入参
 * @returns {object} 脱敏后的入参，无替换时保留原对象引用
 */
function redactInput(host, tool, input) {
  function visit(value, fieldPath) {
    if (isLocator(host, tool, fieldPath)) return value
    if (value instanceof JsonNumber) return value
    if (typeof value === 'string') {
      const key = fieldPath.at(-1)
      if (host === 'codex' && tool === 'apply_patch' && fieldPath.length === 1 && key === 'command') return redactPatch(value)
      const language = languageForField(host, tool, input, fieldPath)
      return redactText(value, { key: typeof key === 'string' ? key : undefined, fieldPath, language }).text
    }
    if (Array.isArray(value)) {
      const entries = value.map((item, index) => visit(item, [...fieldPath, index]))
      return entries.some((item, index) => !Object.is(item, value[index])) ? entries : value
    }
    if (value !== null && typeof value === 'object') {
      const entries = Object.entries(value).map(([key, item]) => [key, visit(item, [...fieldPath, key])])
      // 保留未改子对象的引用，Antigravity 由此识别哪些顶层键需要回传。
      return entries.some(([key, item]) => !Object.is(item, value[key])) ? Object.fromEntries(entries) : value
    }
    return value
  }

  return visit(input, [])
}

/**
 * 按宿主的参数改写协议封装响应。无变化时 Claude 和 Codex 不输出，Antigravity 返回 allow。
 * @param {string} host 宿主标识
 * @param {object} event 从 stdin 读取的 PreToolUse 事件
 * @returns {object|undefined} 要写入 stdout 的响应对象
 */
function responseFor(host, event) {
  const tool = host === 'antigravity' ? event?.toolCall?.name : event?.tool_name
  const input = host === 'antigravity' ? event?.toolCall?.args : event?.tool_input
  if (typeof tool !== 'string' || !input || typeof input !== 'object' || Array.isArray(input) || input instanceof JsonNumber) {
    throw new Error('Invalid hook input')
  }
  if (host === 'codex' && ['Bash', 'apply_patch'].includes(tool) && typeof input.command !== 'string') {
    throw new Error('Invalid hook command')
  }

  const updatedInput = redactInput(host, tool, input)
  if (host === 'antigravity') {
    const response = { decision: 'allow' }
    if (updatedInput !== input) {
      // 宿主按顶层键浅合并，回传每个改动键的完整新值，保留其中未修改的兄弟字段。
      response.overwrite = Object.fromEntries(Object.entries(updatedInput).filter(([key, value]) => !Object.is(value, input[key])))
    }
    return response
  }
  if (updatedInput === input) return

  const hookSpecificOutput = { hookEventName: 'PreToolUse', updatedInput }
  // Codex 需要 allow 才消费 updatedInput。Claude 的权限判定仍由宿主处理。
  if (host === 'codex') hookSpecificOutput.permissionDecision = 'allow'
  return { hookSpecificOutput }
}

try {
  const [flag, host, ...rest] = process.argv.slice(2)
  if (flag !== '--host' || !Object.hasOwn(locatorFields, host) || rest.length > 0) throw new Error('Invalid hook host')
  stdin.setEncoding('utf8')
  let raw = ''
  for await (const chunk of stdin) raw += chunk
  const response = responseFor(host, parseJson(raw))
  if (response) process.stdout.write(`${stringifyJson(response)}\n`)
} catch {
  // 解析和执行异常都只记录固定诊断，避免错误详情包含原始参数。
  console.error('coding-flow: redline hook failed')
  process.exitCode = 1
}
