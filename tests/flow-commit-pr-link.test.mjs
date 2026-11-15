import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

// 逻辑文件含工具声明，只提取链接函数执行；测试不访问远端，也不创建提交或 PR。
const source = readFileSync(new URL('../code/skills/flow-commit.ts', import.meta.url), 'utf8')
const ast = ts.createSourceFile('flow-commit.ts', source, ts.ScriptTarget.ESNext, true)
const names = ['toWebUrl', 'getPullRequestLink']
const functions = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && names.includes(node.name?.text))
assert.equal(functions.length, names.length, '应从逻辑源码中找到两个链接函数')
const { outputText } = ts.transpileModule(functions.map((node) => node.getText(ast)).join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.CommonJS },
})

function link(remote, branch, default_branch) {
  return runInNewContext(`${outputText}\ngetPullRequestLink(branch)`, {
    URL,
    branch,
    getRemoteUrl: () => remote,
    getDefaultBranch: () => default_branch,
  })
}

const platforms = [
  ['github.com', 'team/order', 'https://github.com/team/order/compare/feat%2Forder-export?expand=1'],
  ['gitlab.com', 'team/services/order', 'https://gitlab.com/team/services/order/-/merge_requests/new?merge_request[source_branch]=feat%2Forder-export'],
  ['gitee.com', 'team/order', 'https://gitee.com/team/order/pull/new/team:feat%2Forder-export...team:main'],
  ['gitea.com', 'team/order', 'https://gitea.com/team/order/compare/main...feat%2Forder-export?expand=true'],
]

for (const [host, path, expected] of platforms) {
  for (const remote of [`https://${host}/${path}.git`, `git@${host}:${path}.git`, `ssh://git@${host}:2222/${path}.git`]) {
    test(`${host} 从 ${remote} 生成同仓库入口`, () => {
      assert.equal(link(remote, 'feat/order-export', 'main'), expected)
    })
  }
  test(`${host} 推送默认分支时不返回入口`, () => {
    assert.equal(link(`https://${host}/${path}.git`, 'main', 'main'), undefined)
  })
}

const cases = [
  {
    name: 'Gitee 的普通分支按源、目标顺序排列，不携带仓库 ID',
    remote: 'https://gitee.com/team/order.git',
    branch: 'test',
    default_branch: 'master',
    expected: 'https://gitee.com/team/order/pull/new/team:test...team:master',
  },
  {
    name: 'Gitee 对目标分支中的斜线和来源分支中的井号编码',
    remote: 'git@gitee.com:team/order.git',
    branch: 'fix#12',
    default_branch: 'release/2026.11',
    expected: 'https://gitee.com/team/order/pull/new/team:fix%2312...team:release%2F2026.11',
  },
  {
    name: 'Gitea 对目标分支中的斜线和来源分支中的百分号编码',
    remote: 'https://gitea.com/team/order.git',
    branch: 'fix/100%',
    default_branch: 'release/2026.11',
    expected: 'https://gitea.com/team/order/compare/release%2F2026.11...fix%2F100%25?expand=true',
  },
  {
    name: 'GitHub 对分支中的加号编码',
    remote: 'git@github.com:team/order.git',
    branch: 'feat/a+b',
    default_branch: 'main',
    expected: 'https://github.com/team/order/compare/feat%2Fa%2Bb?expand=1',
  },
  {
    name: 'GitLab 的来源分支不能截断查询参数',
    remote: 'https://gitlab.com/team/order.git',
    branch: 'fix/orders&invoices',
    default_branch: 'main',
    expected: 'https://gitlab.com/team/order/-/merge_requests/new?merge_request[source_branch]=fix%2Forders%26invoices',
  },
  {
    name: 'Gitee 支持中文分支名',
    remote: 'https://gitee.com/team/order.git',
    branch: 'feat/订单',
    default_branch: 'main',
    expected: 'https://gitee.com/team/order/pull/new/team:feat%2F%E8%AE%A2%E5%8D%95...team:main',
  },
  {
    name: '网页地址剔除认证信息、克隆后缀、末尾斜线和查询内容',
    remote: 'https://sample-user:sample-password@gitee.com/team/order.git/?ref=main#readme',
    branch: 'test',
    default_branch: 'master',
    expected: 'https://gitee.com/team/order/pull/new/team:test...team:master',
  },
  {
    name: 'HTTPS 默认端口不影响官方域名识别',
    remote: 'https://gitee.com:443/team/order.git',
    branch: 'test',
    default_branch: 'master',
    expected: 'https://gitee.com/team/order/pull/new/team:test...team:master',
  },
  {
    name: 'GitHub 默认分支未知时仍可使用网页默认目标',
    remote: 'https://github.com/team/order.git',
    branch: 'test',
    expected: 'https://github.com/team/order/compare/test?expand=1',
  },
  {
    name: 'GitLab 默认分支未知时仍可使用网页默认目标',
    remote: 'https://gitlab.com/team/order.git',
    branch: 'test',
    expected: 'https://gitlab.com/team/order/-/merge_requests/new?merge_request[source_branch]=test',
  },
  { name: 'Gitee 默认目标分支未知时不给链接', remote: 'https://gitee.com/team/order.git', branch: 'test' },
  { name: 'Gitea 默认目标分支未知时不给链接', remote: 'https://gitea.com/team/order.git', branch: 'test' },
]

for (const { name, remote, branch, default_branch, expected } of cases) {
  test(name, () => assert.equal(link(remote, branch, default_branch), expected))
}

const unsupported = [
  ['没有 origin', undefined],
  ['绝对本地路径', '/tmp/origin.git'],
  ['相对本地路径', '../origin.git'],
  ['Windows 本地路径', 'C:\\work\\origin.git'],
  ['file 本地远端', 'file:///tmp/origin.git'],
  ['file 地址即使含官方主机名也不是平台入口', 'file://gitee.com/team/order.git'],
  ['不支持的协议', 'ftp://gitee.com/team/order.git'],
  ['公司自定义 SSH 入口', 'ssh://git@git.example.com:2222/team/order.git'],
  ['域名含 gitlab 的自定义服务', 'https://gitlab.example.com/team/order.git'],
  ['域名含 github 的自定义服务', 'git@github.company.example:team/order.git'],
  ['官方域名只是其他域名的前缀', 'https://github.com.example.org/team/order.git'],
  ['Gitea Cloud 服务入口不是已确认的仓库域名', 'https://cloud.gitea.com/team/order.git'],
  ['不按 Gitea 子域名通配匹配', 'https://tenant.gitea.com/team/order.git'],
  ['自定义网页端口', 'https://gitlab.com:8443/team/order.git'],
]

for (const [name, remote] of unsupported) {
  test(name, () => assert.equal(link(remote, 'feat/order-export', 'main'), undefined))
}
