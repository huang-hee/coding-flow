import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { redactText } from '../scripts/redline-rules.mjs'

const repo = fileURLToPath(new URL('../', import.meta.url))
const hookPath = join(repo, 'scripts/redline-hook.mjs')
const keyText = 'abcdefghijklmnopqrstuvwxyz012345'
const github = `ghp_${keyText}6789`
const claudeKey = `sk-ant-api03-${keyText}`
const openaiKey = `sk-proj-${keyText}`
const marker = (rule) => `__REDACTED_${rule}__`
const pemStart = '-----BEGIN RSA PRIVATE KEY-----'
const pemEnd = '-----END RSA PRIVATE KEY-----'
const pem = `${pemStart}\nsynthetic-private-key\n${pemEnd}`

function runHook(host, event, { raw = false } = {}) {
  return spawnSync(process.execPath, [hookPath, '--host', host], {
    encoding: 'utf8',
    input: raw ? event : JSON.stringify(event),
    timeout: 5000,
  })
}

function eventFor(host, name, input) {
  // 在事件元数据放入合成令牌，确认改写范围始终限于工具入参。
  return host === 'antigravity'
    ? { toolCall: { name, args: input }, lastUserInput: github }
    : { tool_name: name, tool_input: input, session_id: github, cwd: github }
}

function checkHook(host, tool, input, expected) {
  const result = runHook(host, eventFor(host, tool, input))
  assert.ifError(result.error)
  assert.equal(result.status, 0)
  assert.equal(result.stderr, '')
  assert.deepEqual(result.stdout ? JSON.parse(result.stdout) : undefined, expected)
}

function updated(host, input) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      ...(host === 'codex' ? { permissionDecision: 'allow' } : {}),
      updatedInput: input,
    },
  }
}

function checkText(before, after, context) {
  assert.deepEqual(redactText(before, context), { text: after, changed: before !== after })
  // 所有规则用例同时检查二次脱敏不会触发改写。
  assert.deepEqual(redactText(after, context), { text: after, changed: false })
}

test('旧规则回归：日常鉴权代码原样保留', () => {
  const samples = [
    'const token = accessToken;',
    'const password = passwordInput;',
    'apiKey: configValue',
    'const secret = undefined;',
    'token: bearerToken',
    'password: formValues.password',
    'const apiKey = process.env.API_KEY;',
    'if (token === undefined) return null;',
    "token: localStorage.getItem('auth_token')",
    'const token = mockToken1;',
    'password: testPassword1',
    'token: user1.accessToken',
    'const secret = crypto.randomBytes(32);',
    'type="password"',
    'const { token, secret } = useAuth();',
    'apiKey: config.API_KEY_V2',
  ]
  for (const sample of samples) checkText(sample, sample)
})

test('旧规则回归：凭证只替换秘密值，未闭合的 PEM 保留', () => {
  const credential = marker('CREDENTIAL')
  const samples = [
    [pemStart, pemStart],
    [`sk-${keyText}`, marker('API_KEY')],
    ['AKIAIOSFODNN7EXAMPLE', marker('AWS_KEY')],
    [github, marker('GITHUB_TOKEN')],
    ['https://admin:S3cretP4ss@internal.example.com/db', `https://${marker('URL_CREDENTIAL')}@internal.example.com/db`],
    ['password = "Xk9dP2mQ7vLz"', `password = "${credential}"`],
    ["apiKey: 'a1b2c3d4e5f6'", `apiKey: '${credential}'`],
    ['token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9"', `token: "${credential}"`],
    ['DB_PASSWORD=Str0ngP4ssw0rd', `DB_PASSWORD=${credential}`],
    ['API_KEY=abc123def456ghi789', `API_KEY=${credential}`],
    ['SECRET=9f8e7d6c5b4a3210', `SECRET=${credential}`],
    [`${pemStart}\n`, `${pemStart}\n`],
  ]
  for (const [before, after] of samples) checkText(before, after)
})

test('旧 hook 用例按新协议验证普通输入、JSON 引号和命令', () => {
  const file_path = 'a.ts'
  checkHook('claude', 'Write', { file_path, content: 'const token = accessToken;' }, undefined)
  checkHook(
    'claude',
    'Write',
    { file_path, content: 'const password = "Xk9dP2mQ7vLz";' },
    updated('claude', { file_path, content: `const password = "${marker('CREDENTIAL')}";` }),
  )
  checkHook('claude', 'Bash', { command: 'grep -r password src/' }, undefined)
})

test('固定格式独立匹配并保留相邻标点与普通类名', () => {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256' })).toString('base64url')
  const noAlg = Buffer.from(JSON.stringify({ typ: 'JWT' })).toString('base64url')
  const emptyAlg = Buffer.from(JSON.stringify({ alg: ' ' })).toString('base64url')
  const samples = [
    [claudeKey, 'API_KEY'],
    [`sk-ant-api01-${keyText}`, 'API_KEY'],
    [`sk-ant-admin01-${keyText}`, 'API_KEY'],
    [openaiKey, 'API_KEY'],
    [`sk-svcacct-${keyText}`, 'API_KEY'],
    [`sk-admin-${keyText}`, 'API_KEY'],
    [`pk_test-${keyText}`, undefined],
    [`pk-test_${keyText}`, 'API_KEY'],
    [`sk-live_${keyText}`, 'API_KEY'],
    [`github_pat_${keyText}_demo`, 'GITHUB_TOKEN'],
    [`ghs_456_${header}.cGF5bG9hZA.c2lnbmF0dXJl`, 'GITHUB_TOKEN'],
    ['ASIAIOSFODNN7EXAMPLE', 'AWS_KEY'],
    ['sk-ant-design-notification-component-container', undefined],
    ['pk-user-profile-avatar-container', undefined],
    ['ghs_1_handler', undefined],
    ['ghs_1_a.b.c', undefined],
    ['ghs_12_v1.0.0', undefined],
    [`ghs_456_${noAlg}.cGF5bG9hZA.c2lnbmF0dXJl`, undefined],
    [`ghs_456_${emptyAlg}.cGF5bG9hZA.c2lnbmF0dXJl`, undefined],
  ]
  for (const [before, rule] of samples) {
    checkText(`plain text ${before}. Next line`, `plain text ${rule ? marker(rule) : before}. Next line`)
  }
})

test('识别真实换行、字面换行和多段 PEM，保留中间代码', () => {
  const escapedPem = pem.replace(/\n/g, '\\n')
  const otherPem = pem.replace(/RSA/g, 'OPENSSH')
  const replacement = marker('PRIVATE_KEY')
  checkText(`a="${escapedPem}";`, `a="${replacement}";`)
  checkText(`${pem}\r\nkeep()\r\n${otherPem}`, `${replacement}\r\nkeep()\r\n${replacement}`)
  checkText(`${pemStart}\nkeep()\n${otherPem}`, `${pemStart}\nkeep()\n${replacement}`)
})

test('HTTP Authorization 文本和结构化值保留头部与认证方案', () => {
  const replacement = marker('AUTH_HEADER')
  checkText('Authorization: Bearer mockToken1', `Authorization: Bearer ${replacement}`)
  checkText('proxy-authorization: Basic bW9ja1Bhc3M=', `proxy-authorization: Basic ${replacement}`)
  checkText('{"Authorization": "Bearer mockToken1", "other": false}', `{"Authorization": "Bearer ${replacement}", "other": false}`)
  checkText(String.raw`{\"Authorization\": \"Basic bW9ja1Bhc3M=\"}`, String.raw`{\"Authorization\": \"Basic ${replacement}\"}`)
  checkText('  Bearer mockToken1  ', `  Bearer ${replacement}  `, { key: 'Authorization' })
  checkText('Basic bW9ja1Bhc3M=', `Basic ${replacement}`, { key: 'Proxy-Authorization' })
  for (const value of ['$MOCK_TOKEN', '${MOCK_TOKEN}', '%MOCK_TOKEN%', '{mockToken}', 'process.env.MOCK_TOKEN', 'config.mockToken', 'token']) {
    checkText(`Authorization: Bearer ${value}`, `Authorization: Bearer ${value}`)
    checkText(`Bearer ${value}`, `Bearer ${value}`, { key: 'Authorization' })
  }
})

test('认证头只替换合法凭证字符，保留 shell 分组和变量引用', () => {
  const replacement = marker('AUTH_HEADER')
  const command = '(echo Authorization: Bearer mockToken1)'
  const after = `(echo Authorization: Bearer ${replacement})`
  checkText(command, after)
  if (process.platform !== 'win32') {
    const checked = spawnSync('/bin/sh', ['-n', '-c', after], { encoding: 'utf8' })
    assert.equal(checked.status, 0, checked.stderr)
  }
  checkText('(echo Authorization: Basic bW9ja1Bhc3M=); echo keep', `(echo Authorization: Basic ${replacement}); echo keep`)
  checkText('Authorization: Bearer Abcd-efg_01/~.+=', `Authorization: Bearer ${replacement}`)
  checkText('Authorization: Basic Abcd-efg_01', 'Authorization: Basic Abcd-efg_01')
  checkText('Basic Abcd-efg_01', 'Basic Abcd-efg_01', { key: 'Authorization' })
  checkText('Authorization: Bearer mockToken1${SUFFIX}', 'Authorization: Bearer mockToken1${SUFFIX}')
})

test('带引号的字面值与代码引用、结构化字面值、游标各自按约定处理', () => {
  const replacement = marker('CREDENTIAL')
  checkText('const token = mockToken1;', 'const token = mockToken1;')
  checkText('const token = "mockToken1";', `const token = "${replacement}";`)
  checkText(String.raw`password = \"Xk9dP2mQ7vLz\";`, String.raw`password = \"${replacement}\";`)
  checkText(String.raw`password = "demo\"Password1";`, `password = "${replacement}";`)
  checkText('mockToken1', replacement, { key: 'token' })
  checkText('API_KEY_V2', replacement, { key: 'apiKey' })
  checkText('mockToken1', replacement, { key: 'client-secret' })
  checkText('mockToken1', replacement, { key: 'IDToken' })
  for (const value of ['$DB_PASSWORD', '${DB_PASSWORD}', '%DB_PASSWORD%', '{dbPassword}', 'process.env.DB_PASSWORD',
    'formValues.password', 'config.API_KEY_V2', 'import.meta.env.DB_PASSWORD', 'os.environ["DB_PASSWORD"]', 'os.getenv("DB_PASSWORD")']) {
    checkText(value, value, { key: 'password' })
  }
  for (const key of ['pageToken', 'resumeToken', 'cancelToken']) {
    checkText('mockToken123', 'mockToken123', { key })
    checkText(github, marker('GITHUB_TOKEN'), { key })
  }
})

test('裸凭证继续支持 .env，代码调用、索引和变量引用原样保留', () => {
  for (const sample of [
    'const token = loadToken12();',
    'const token = loadToken12 ();',
    'token = loadToken12?.();',
    'token = loadToken12\n();',
    'token=loadToken12\n();',
    'token=loadToken12 (sample);',
    'secret = credentials12["primary"];',
    'secret=credentials12 [lookup];',
    'secret = credentials12?.primary;',
    'secret = credentials12 .primary;',
    'let token = credentialReference12;',
    'var apiKey = credentialReference12;',
    'const password = credentials12.primaryKey;',
    'password = secret12${SUFFIX}',
    'password=string1with2=padding',
  ]) checkText(sample, sample)
  checkText('TOKEN=literalToken12', `TOKEN=${marker('CREDENTIAL')}`)
  checkText('DB_PASSWORD=pAssw0rd34', `DB_PASSWORD=${marker('CREDENTIAL')}`)
})

test('Shell 裸赋值与相邻的测试或子 shell 命令各自保留语法', () => {
  for (const before of [
    'DB_PASSWORD=mockPass12\n[ -n "$DB_PASSWORD" ]',
    'DB_PASSWORD=mockPass12\n(echo ready)',
    'DB_PASSWORD=mockPass12 [ -f foo ]',
    'TOKEN=mockPass12\n(echo ready)',
    '  export TOKEN=mockPass12\n[ -n "$TOKEN" ]',
    'USER_NAME=example TOKEN=mockPass12 [ -f foo ]',
    'echo ready; TOKEN=mockPass12 [ -f foo ]',
    'echo ready && TOKEN=mockPass12 [ -f foo ]',
    'test -f other || TOKEN=mockPass12 [ -f foo ]',
  ]) {
    const after = before.replace('mockPass12', marker('CREDENTIAL'))
    checkText(before, after)
    if (process.platform !== 'win32') {
      const checked = spawnSync('/bin/sh', ['-n', '-c', after], { encoding: 'utf8' })
      assert.equal(checked.status, 0, checked.stderr)
    }
  }
  const command = 'TOKEN=mockPass12 [ -f foo ]; '
  checkText(command.repeat(2000), command.replace('mockPass12', marker('CREDENTIAL')).repeat(2000))
  checkText('token = loadToken12\n();', 'token = loadToken12\n();')
})

test('三宿主按正文语言区分 Shell 裸赋值与 JavaScript 引用', () => {
  const fragment = 'token=loadToken12\n (userId);'
  const js = `export function readToken(userId) {\n let token;\n ${fragment}\n return token;\n}`
  const password = 'const password="mockPass12";'
  const masked = `const password="${marker('CREDENTIAL')}";`
  const content = `${js}\n${password}`
  const expected = `${js}\n${masked}`
  const syntax = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: expected, encoding: 'utf8' })
  assert.equal(syntax.status, 0, syntax.stderr)

  checkHook('claude', 'Write', { file_path: 'credentials.js', content },
    updated('claude', { file_path: 'credentials.js', content: expected }))
  checkHook('claude', 'Edit', { file_path: 'credentials.TSX', old_string: github, new_string: content },
    updated('claude', { file_path: 'credentials.TSX', old_string: github, new_string: expected }))
  checkHook('claude', 'MultiEdit', { file_path: 'credentials.mts', edits: [{ old_string: github, new_string: content }] },
    updated('claude', { file_path: 'credentials.mts', edits: [{ old_string: github, new_string: expected }] }))
  checkHook('antigravity', 'write_file', { Path: 'credentials.js', Content: content },
    { decision: 'allow', overwrite: { Content: expected } })
  checkHook('antigravity', 'edit_file', { Path: 'credentials.cjs', Target: github, Replacement: content },
    { decision: 'allow', overwrite: { Replacement: expected } })
  checkHook('antigravity', 'write_to_file', { TargetFile: 'credentials.jsx', CodeContent: content },
    { decision: 'allow', overwrite: { CodeContent: expected } })
  checkHook('antigravity', 'replace_file_content', { TargetFile: 'credentials.ts', TargetContent: github, ReplacementContent: content },
    { decision: 'allow', overwrite: { ReplacementContent: expected } })
  checkHook('antigravity', 'multi_replace_file_content', {
    TargetFile: 'credentials.mjs',
    ReplacementChunks: [{ TargetContent: github, ReplacementContent: content, StartLine: 1 }],
  }, { decision: 'allow', overwrite: {
    ReplacementChunks: [{ TargetContent: github, ReplacementContent: expected, StartLine: 1 }],
  } })

  for (const [command, secret] of [
    [fragment, 'loadToken12'],
    ['printf ready | TOKEN=mockPass12 [ -f foo ]', 'mockPass12'],
    ['if TOKEN=mockPass12 [ -f foo ]; then echo ready; fi', 'mockPass12'],
  ]) {
    const updatedCommand = command.replace(secret, marker('CREDENTIAL'))
    checkHook('claude', 'Bash', { command }, updated('claude', { command: updatedCommand }))
    if (process.platform !== 'win32') {
      const checked = spawnSync('/bin/sh', ['-n', '-c', updatedCommand], { encoding: 'utf8' })
      assert.equal(checked.status, 0, checked.stderr)
      checkHook('codex', 'Bash', { command }, updated('codex', { command: updatedCommand }))
      checkHook('antigravity', 'run_command', { CommandLine: command, Cwd: '/tmp' },
        { decision: 'allow', overwrite: { CommandLine: updatedCommand } })
    }
  }
})

test('缺少可信语言信息或 MCP 同名字段继续按通用规则识别', () => {
  const content = 'TOKEN=mockPass12\n(echo ready)'
  const expected = content.replace('mockPass12', marker('CREDENTIAL'))
  checkHook('claude', 'Write', { content }, updated('claude', { content: expected }))
  checkHook('claude', 'Write', { file_path: 'capture.txt', content },
    updated('claude', { file_path: 'capture.txt', content: expected }))
  checkHook('claude', 'mcp__sample__Write', { file_path: 'capture.js', content },
    updated('claude', { file_path: 'capture.js', content: expected }))
  checkHook('antigravity', 'call_mcp_tool', { Path: 'capture.ts', Content: content },
    { decision: 'allow', overwrite: { Content: expected } })
  const command = 'if TOKEN=mockPass12 [ -f foo ]; then echo ready; fi'
  checkHook('antigravity', 'call_mcp_tool', { CommandLine: command }, { decision: 'allow' })
})

test('带引号的多词凭证整段替换，变量、说明和结构化含空白值按各自规则保留', () => {
  const replacement = marker('CREDENTIAL')
  checkText('password="mockPass12 second word"', `password="${replacement}"`)
  checkText(String.raw`password=\"mockPass12 second word\"`, String.raw`password=\"${replacement}\"`)
  checkText('password="mockPass12 second word"', `password="${replacement}"`, { key: 'pageToken' })
  checkText('mockPass12 second word', 'mockPass12 second word', { key: 'password' })
  checkText('password="this is explanatory text"', 'password="this is explanatory text"')
  checkText('password="temporary credentials for development"', 'password="temporary credentials for development"')
  checkText('password="${ENV_PASSWORD} suffix"', 'password="${ENV_PASSWORD} suffix"')
})

test('重叠区间取并集并按实际跨度和规则优先级生成一个占位符', () => {
  checkText(`Authorization: Bearer ${github}`, `Authorization: Bearer ${marker('GITHUB_TOKEN')}`)
  checkText(github, marker('GITHUB_TOKEN'), { key: 'token' })
  checkText(`token = "${claudeKey}"`, `token = "${marker('API_KEY')}"`)
  checkText(`https://user:${github}@example.test`, `https://${marker('URL_CREDENTIAL')}@example.test`)
  checkText(`{"token":"${github}","apiKey":"${openaiKey}"}`, `{"token":"${marker('GITHUB_TOKEN')}","apiKey":"${marker('API_KEY')}"}`)
})

test('Claude 编辑保留旧文本与本地路径，嵌套同名字段仍按规则处理', () => {
  const githubReplacement = marker('GITHUB_TOKEN')
  const file_path = `/tmp/${github}/index.ts`
  const old_string = `const token = "${github}";`
  const new_string = `const token = "${claudeKey}";`
  const newText = `const token = "${marker('API_KEY')}";`
  checkHook('claude', 'Edit', { file_path, old_string, new_string, replace_all: true },
    updated('claude', { file_path, old_string, new_string: newText, replace_all: true }))
  checkHook('claude', 'MultiEdit', { edits: [{ old_string, new_string }, { old_string, new_string: 'stable' }] },
    updated('claude', { edits: [{ old_string, new_string: newText }, { old_string, new_string: 'stable' }] }))
  checkHook('claude', 'NotebookEdit', { notebook_path: file_path, new_source: github },
    updated('claude', { notebook_path: file_path, new_source: githubReplacement }))
  checkHook('claude', 'ExitPlanMode', { planFilePath: file_path }, undefined)
  checkHook('claude', 'Edit', { old_string, nested: { old_string } },
    updated('claude', { old_string, nested: { old_string: `const token = "${githubReplacement}";` } }))
})

test('Codex 补丁保留增量语法、旧值和本地定位，支持 CRLF 与连续新增多行私钥', () => {
  const lines = [
    '*** Begin Patch',
    `*** Update File: ${github}.js`,
    `@@ function ${github}()`,
    ` const token = "${github}";`,
    `-password = "${github}"`,
    '+const key = `' + pemStart,
    '+synthetic-private-key',
    '+' + pemEnd + '`;',
    `+const token = "${openaiKey}";`,
    '+',
    `+console.log(${github});`,
    `*** Delete File: ${github}.txt`,
    '*** End Patch',
    '',
  ]
  const expected = [
    ...lines.slice(0, 5),
    '+const key = `' + marker('PRIVATE_KEY') + '`;',
    `+const token = "${marker('API_KEY')}";`,
    '+',
    `+console.log(${marker('GITHUB_TOKEN')});`,
    ...lines.slice(-3),
  ]
  for (const eol of ['\n', '\r\n']) {
    checkHook('codex', 'apply_patch', { command: lines.join(eol) }, updated('codex', { command: expected.join(eol) }))
    checkHook('codex', 'apply_patch', { command: expected.join(eol) }, undefined)
  }
  checkHook('codex', 'view_image', { path: `/tmp/${github}/image.png` }, undefined)
  checkHook('codex', 'Bash', { command: `printf %s "${github}"`, timeout_ms: 123 },
    updated('codex', { command: `printf %s "${marker('GITHUB_TOKEN')}"`, timeout_ms: 123 }))
})

test('Codex 补丁按每个新增、更新和重命名文件的路径分别判断语言', () => {
  const fragment = '+token=loadToken12\n+ (userId);'
  const shell = '+if TOKEN=mockPass12 [ -f foo ]; then echo ready; fi'
  const sections = [
    '*** Begin Patch',
    '*** Add File: credentials.ts',
    fragment,
    '*** Update File: existing.js',
    '@@',
    fragment,
    '*** Update File: old.sh',
    '*** Move to: new source.mjs',
    '@@',
    fragment,
    '*** Add File: fixture.sh',
    shell,
    '*** Add File: capture.txt',
    fragment,
    '*** End Patch',
  ]
  const expected = [...sections]
  expected[11] = shell.replace('mockPass12', marker('CREDENTIAL'))
  expected[13] = fragment.replace('loadToken12', marker('CREDENTIAL'))
  for (const eol of ['\n', '\r\n']) {
    const patch = (lines) => lines.join('\n').replace(/\n/g, eol)
    checkHook('codex', 'apply_patch', { command: patch(sections) },
      updated('codex', { command: patch(expected) }))
  }
})

test('Antigravity 浅合并完整的修改顶层值并保留未改字段', () => {
  const replacement = marker('GITHUB_TOKEN')
  const Path = `/tmp/${github}/document.md`
  checkHook('antigravity', 'edit_file', { Path, Target: github, Replacement: github, Comment: 'keep' },
    { decision: 'allow', overwrite: { Replacement: replacement } })
  const first = { TargetContent: github, ReplacementContent: github, StartLine: 3 }
  const second = { TargetContent: github, ReplacementContent: 'keep', StartLine: 8 }
  checkHook('antigravity', 'multi_replace_file_content',
    { TargetFile: Path, Description: 'keep', ReplacementChunks: [first, second] },
    { decision: 'allow', overwrite: { ReplacementChunks: [{ ...first, ReplacementContent: replacement }, second] } })
  checkHook('antigravity', 'generate_image', { ImagePaths: [Path, { value: github }], Prompt: 'keep' },
    { decision: 'allow' })
  checkHook('antigravity', 'run_workflow', { Cwd: Path, ScriptPath: Path, Input: github },
    { decision: 'allow', overwrite: { Input: replacement } })
})

test('三宿主 MCP 同名字段照常脱敏，事件元数据不参与扫描', () => {
  for (const host of ['claude', 'codex', 'antigravity']) {
    const tool = host === 'antigravity' ? 'call_mcp_tool' : 'mcp__example__edit'
    const path = `/tmp/${github}/file`
    const replacement = marker('GITHUB_TOKEN')
    const matched = {
      path,
      old_string: github,
      Target: github,
      headers: { Authorization: 'Bearer mockToken1', 'X-Page': 'keep' },
      auth: { password: 'mockPass1', user: 'test' },
      token: 'mockToken1',
      apiKey: 'API_KEY_V2',
      content: '{"token": "mockToken1"}',
      nested: [true, null, 5, { token: github }],
    }
    const changed = {
      path: `/tmp/${replacement}/file`,
      old_string: replacement,
      Target: replacement,
      headers: { Authorization: `Bearer ${marker('AUTH_HEADER')}`, 'X-Page': 'keep' },
      auth: { password: marker('CREDENTIAL'), user: 'test' },
      token: marker('CREDENTIAL'),
      apiKey: marker('CREDENTIAL'),
      content: `{"token": "${marker('CREDENTIAL')}"}`,
      nested: [true, null, 5, { token: replacement }],
    }
    const stable = { pageToken: 'mockToken1', resumeToken: 'mockToken2', timeout: 200 }
    checkHook(host, tool, { ...matched, ...stable }, host === 'antigravity'
      ? { decision: 'allow', overwrite: changed }
      : updated(host, { ...changed, ...stable }))
    checkHook(host, tool, { ...changed, ...stable }, host === 'antigravity' ? { decision: 'allow' } : undefined)
  }
})

test('三宿主改写回传保留兄弟字段和嵌套值的原始 JSON 数字', () => {
  // 用原始 JSON 输入和输出断言数值，避免测试端的 JSON.parse 先丢精度。
  const auth = String.raw`{"password":"mockPass12","2":9007199254740993,"1":-9007199254740995,"list":[1E+420,4e-500,-0,1.00000000000000000000001],"text":"\u006E9007199254740993"}`
  const input = `{"stable":-1.40E-05,"auth":${auth}}`
  for (const host of ['claude', 'codex', 'antigravity']) {
    const event = host === 'antigravity'
      ? `{"toolCall":{"name":"call_mcp_tool","args":${input}}}`
      : `{"tool_name":"mcp__sample__run","tool_input":${input}}`
    const result = runHook(host, event, { raw: true })
    assert.ifError(result.error)
    assert.equal(result.status, 0)
    assert.equal(result.stderr, '')
    assert.match(result.stdout, /"password":"__REDACTED_CREDENTIAL__"/)
    assert.match(result.stdout, /"2":9007199254740993,"password"/)
    assert.match(result.stdout, /"1":-9007199254740995/)
    assert.match(result.stdout, /"list":\[1E\+420,4e-500,-0,1\.00000000000000000000001\]/)
    assert.match(result.stdout, /"text":"n9007199254740993"/)
    if (host === 'antigravity') assert.doesNotMatch(result.stdout, /"stable"/)
    else assert.match(result.stdout, /"stable":-1\.40E-05/)
  }
})

test('长普通文本和大量占位符在同一输入中仍可完成脱敏', () => {
  // 通过子进程超时捕获扫描退化，同时检查普通内容和已有占位符逐字保留。
  const ordinary = 'a'.repeat(200000)
  const before = `${ordinary}\n${`item ${marker('API_KEY')} ${github}\n`.repeat(8000)}`
  const after = `${ordinary}\n${`item ${marker('API_KEY')} ${marker('GITHUB_TOKEN')}\n`.repeat(8000)}`
  checkHook('claude', 'Write', { content: before }, updated('claude', { content: after }))
})

test('畸形事件或失败只输出固定诊断，退出状态不阻断工具', () => {
  const diagnostics = 'coding-flow: redline hook failed'
  const results = [
    runHook('claude', `{"payload":"${github}"`, { raw: true }),
    runHook('claude', '{"tool_name":"Write","tool_input":42}', { raw: true }),
    runHook('claude', '{"tool_name":"Write","tool_input":{"2":01}}', { raw: true }),
    runHook('claude', '{"tool_name":"Write","tool_input":{1:2}}', { raw: true }),
    runHook('codex', { tool_name: 'Bash', tool_input: { command: [github] } }),
    runHook('antigravity', { toolCall: { name: 'run_command', args: github } }),
    runHook('unknown', eventFor('claude', 'Write', { content: github })),
    runHook('claude', eventFor('claude', 'Write', { content: '[' + github + ']' }).tool_input),
  ]
  for (const result of results) {
    assert.ifError(result.error)
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.equal(result.stderr.trim(), diagnostics)
  }
})

test('三宿主配置能从含空格和字面量 $ 的目录启动 Node 入口', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'coding flow $hook-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  cpSync(join(repo, 'scripts'), join(root, 'scripts'), { recursive: true })
  cpSync(join(repo, 'hooks'), join(root, 'hooks'), { recursive: true })
  const config = (path) => JSON.parse(readFileSync(join(repo, path), 'utf8'))
  const claude = config('hooks/claude.json').hooks.PreToolUse[0].hooks[0]
  const codex = config('hooks/codex.json').hooks.PreToolUse[0].hooks[0]
  const antigravity = config('hooks.json')['coding-flow-redline'].PreToolUse[0].hooks[0]

  const calls = [
    { host: 'claude', command: claude.command, args: claude.args, env: { CLAUDE_PLUGIN_ROOT: root } },
    {
      host: 'codex',
      command: process.platform === 'win32' ? codex.commandWindows : codex.command,
      env: { PLUGIN_ROOT: root },
    },
    { host: 'antigravity', command: antigravity.command, cwd: root },
  ]
  // 从配置读取原命令，覆盖路径展开以及 argv 和 stdin 的传递。
  for (const { host, command, args, env, cwd = tmpdir() } of calls) {
    const result = spawnSync(command, args ?? [], {
      shell: !args,
      cwd,
      env: { ...process.env, ...env },
      encoding: 'utf8',
      input: JSON.stringify(eventFor(host, 'test', { text: github })),
      timeout: 5000,
    })
    assert.ifError(result.error)
    assert.equal(result.status, 0, host)
    assert.equal(result.stderr, '', host)
    const text = marker('GITHUB_TOKEN')
    assert.deepEqual(JSON.parse(result.stdout), host === 'antigravity'
      ? { decision: 'allow', overwrite: { text } }
      : updated(host, { text }))
  }
})

test('Antigravity 缺少 Node 时返回显式 allow，保留默认权限策略', (t) => {
  const config = JSON.parse(readFileSync(join(repo, 'hooks.json'), 'utf8'))
  const { command } = config['coding-flow-redline'].PreToolUse[0].hooks[0]
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'PATH'))
  if (process.platform === 'win32') {
    env.PATH = join(process.env.SystemRoot, 'System32')
  } else {
    // 隔离 PATH 只暴露系统 more，避免测试机器将 Node 安装在 /usr/bin。
    const root = mkdtempSync(join(tmpdir(), 'coding-flow-no-node-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const systemMore = spawnSync('/bin/sh', ['-c', 'command -v more'], { encoding: 'utf8' })
    assert.equal(systemMore.status, 0)
    env.PATH = join(root, 'bin')
    mkdirSync(env.PATH)
    symlinkSync(systemMore.stdout.trim(), join(env.PATH, 'more'))
  }
  assert.notEqual(spawnSync('node', ['--version'], { env }).status, 0)

  const result = spawnSync(command, [], {
    shell: true,
    cwd: repo,
    env,
    encoding: 'utf8',
    input: JSON.stringify(eventFor('antigravity', 'write_file', { Content: github })),
    timeout: 5000,
  })
  assert.ifError(result.error)
  assert.equal(result.status, 0)
  assert.match(result.stderr, /node/i)
  assert.deepEqual(JSON.parse(result.stdout), { decision: 'allow' })
})
