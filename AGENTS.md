# coding-flow

Claude Code 与 Codex 共用 `.claude-plugin/marketplace.json`，市场名与唯一插件名均为 `coding-flow`，插件根就是仓库根。各端（Claude Code、Codex、Antigravity、GitHub Copilot、DeepSeek Harness、Cursor、Grok、opencode、Pi、Qwen Code、TRAE CLI、Qoder、WorkBuddy）共享资产只维护一份。`.codex-plugin/plugin.json` 声明 Codex 的技能入口和展示信息，`.antigravity-plugin/plugin.json` 声明 Antigravity 原生插件清单，`.github/plugin/`、`.cursor-plugin/`、`.grok-plugin/` 下的 `plugin.json` 与 `marketplace.json` 分别是 GitHub Copilot、Cursor、Grok 的插件清单和市场清单，均直接引用源文件。DeepSeek Harness 的 bundle 声明写在仓库根 `package.json`，入口和补丁放 `adapters/dsh/`。opencode 的入口声明和 Pi 的包声明也写在仓库根 `package.json`，opencode 的入口放 `adapters/opencode/`。Qwen Code、TRAE CLI、Qoder 命令行和 WorkBuddy 不加文件，直接读已有的清单。

- 仓库根下的 `skills/`、`hooks/`、`bin/` 等会被当成插件组件加载，不要用这些名字放与插件无关的内容
- 仓库根不放 `plugin.json`。Codex 会优先加载根 `plugin.json`，需要保留 `.codex-plugin/plugin.json` 作为 Codex 的清单入口。Antigravity 清单固定放 `.antigravity-plugin/plugin.json`
- 不把仓库根的 `AGENTS.md` 挪进 `rules/`：它是本仓库开发规则，挪进 `rules/` 会作为 Antigravity 插件规则注入业务项目
- 仓库自己的开发脚本放 `.scripts/`，插件运行时脚本放 `scripts/`
- 仓库根不放 `.mcp.json`：在仓库里启动 Claude Code 时它也会被当成项目级 MCP 配置，`${CLAUDE_PLUGIN_ROOT}` 展开不了，server 连不上。现在没有 MCP；要接时配置写在 `mcp/servers.json`，由 `plugin.json` 的 `mcpServers` 引用

## 命名

- 插件名用 kebab-case，且 `plugin.json` 的 `name` 与市场条目的 `name` 一致
- skill 的目录名和 `SKILL.md` frontmatter 的 `name` 一致
- 插件名发生更改，需要定义好`renames`字段，`renames`字段不知道如何定义查询文档
- 增删技能时同步 README 的技能索引

## 版本

- 版本号以 `package.json` 的 `version` 为准，格式 `x.y.z`；`npm run version` 升版本后会同步写进各平台插件清单（`.claude-plugin/plugin.json`、`.codex-plugin/plugin.json`、`.antigravity-plugin/plugin.json`、`.github/plugin/plugin.json`、`.cursor-plugin/plugin.json`、`.grok-plugin/plugin.json`），这几处与 package.json 必须一致，市场条目里不写
- 不手改这几处的 version，也不直接跑 `npx changeset version`，它不会同步各平台插件清单
- 只有运行时文件变了才升版本。工程文件列在 `.changeset/config.json` 的 `changedFilePatterns` 里，其余都算运行时；新增一类工程文件时同步加进去
- 改了运行时文件，在同一个提交里带上一条 changeset：在 `.changeset/` 下新建 `<描述改动的名字>.md`，frontmatter 写 `'coding-flow': patch`，新增技能、mcp、agent 或 hook 写 `minor`，正文写一句给使用者看的变更说明
- 本地插件更新通过缓存刷新生效，不以升版本作为前提

```md
---
'coding-flow': patch
---

修正 flow-commit 提交信息的类型判断
```

## 提交前

- `git config core.hooksPath` 的输出不是 `.githooks` 时 pre-commit 不会执行，先执行 `git config core.hooksPath .githooks`
- 每次 `git commit` 都会由 pre-commit 执行 `node .scripts/check.mjs` 检查各平台清单版本、组件引用、共享资产，以及 `package.json` 里 DeepSeek Harness、opencode、Pi 的声明，本机装了 Claude CLI 时执行 `bash .scripts/validate-claude.sh`，本机装了 Antigravity CLI（`agy`）时执行 `node .scripts/validate-antigravity.mjs`；你不用在提交前手动再跑。提交检查不生成插件目录、不刷新缓存、不自动暂存
- 提交或推送被拦下时，提示我被拦下的原因，并且调用提问工具问我是你修还是我修（Claude Code 里是 AskUserQuestion），不要用 `--no-verify` 跳过

## 发版

- 推送 main 时 pre-push 会检查运行时文件的改动已经发版：没有待发版的 changeset、当前版本有对应的 tag、从这个 tag 到现在运行时文件没有未写 changeset 的改动
- 推送 main 用 `npm run release`，不直接 `git push`。只能在 main 上、工作区干净、远端 main 没有本地没有的提交时执行，建 Release 用本机在 github.com 上已登录的 `gh`。它按仓库状态依次做下面四步，已经做完的跳过；`.changeset/` 里没有待发版的 changeset 时不升版本，tag 和 Release 都不缺就只推送：
  1. 升版本：`npm run version` 消费 changeset，升 `package.json` 的版本、同步各平台插件清单、写 `CHANGELOG.md`，提交 `chore: 发布 vX.Y.Z`
  2. 打 tag：`changeset git-tag` 打 `vX.Y.Z`
  3. 推送：`git push --follow-tags origin main`
  4. 建 GitHub Release：`CHANGELOG.md` 里有、远端有 tag、还没有 Release 的版本从低到高逐个建，标题 `vX.Y.Z`，说明取 `CHANGELOG.md` 里该版本的段落
- `npm run release -- --dry-run` 只打印将要执行的步骤，不改任何东西
- `npm run release` 中途失败时停在那一步、不回滚；修好后重新执行，做完的步骤会跳过

## 同步后

- `clone` 后执行一次 `git config core.hooksPath .githooks`

## 跨平台约定

- skill 的 frontmatter 必须有 `name` 和 `description` 两个 frontmatter 字段，其他agent平台兼容字段可以存在
- 插件里不允许放任何团队或者用户个人专属内容，如团队工具使用、规范、API等等
- 角色定义只维护 `roles/*.md`，`name` 与文件名一致，`description` 必填。Claude Code 在 `.claude-plugin/plugin.json` 的 `agents` 数组中逐个声明文件，GitHub Copilot、Cursor、Grok 在各自插件清单的 `agents` 里声明 `roles/` 目录；Grok 的 `agents` 只能写目录，写成角色文件时一个角色都加载不出来。仓库根禁止设置 `agents/`，避免 Antigravity 自动注册工具权限受限的自定义角色。opencode 由入口逐个注册 `roles/*.md`，Pi 在 `package.json` 的 `pi.subagents.agents` 里声明 `roles/` 目录，Qwen Code、Qoder 和 WorkBuddy 读 `.claude-plugin/plugin.json` 的 `agents` 数组。Codex 清单只声明共享技能，TRAE CLI 读的也是这份，角色职责由需要它的流程环节读取正文
- Antigravity 通过 `.antigravity-plugin/plugin.json` 直接从仓库 URL 或本地目录安装。现在没有任何 hook；接入时 Claude Code 用 `hooks/claude.json`、Codex 用 `hooks/codex.json`、Antigravity 用仓库根 `hooks.json`（若有 Antigravity 专属脚本放 `adapters/antigravity/`），三处路径隔离，不放置 `hooks/hooks.json`
- 不生成 `.agents/plugins/marketplace.json`，不直接复制资产到开发项目的识别目录代替插件安装；`npm run plugin:reload` 只刷新 Codex 已安装的本地缓存
- Antigravity 本地验证只用 `plugins.json` 的 entries 直读源码，无需刷新：本仓库内写被忽略的 `.agents/plugins.json`，跨仓库写全局 `~/.gemini/config/plugins.json`；`agy plugin install` 只装到全局并复制一份，只作正式安装方式
- GitHub Copilot 的清单固定放 `.github/plugin/`，`plugin.json` 与 `marketplace.json` 成对存在，市场名与 `.claude-plugin/marketplace.json` 一致。Copilot 会先读 `.plugin/` 和仓库根的同名清单，这两处不放文件。命令行和桌面端读 `.github/plugin/` 的两份；VS Code 只从这里读市场清单，插件清单仍读 `.claude-plugin/plugin.json`
- GitHub Copilot 本地验证用临时 `COPILOT_HOME`，不动 `~/.copilot` 下已有的登记：`copilot plugin marketplace add <仓库目录>` 后执行 `copilot plugin install coding-flow@coding-flow`，本地目录注册的市场直读源码、不复制；`copilot skill list` 确认技能已加载
- Cursor 的清单固定放 `.cursor-plugin/`，Grok 的清单固定放 `.grok-plugin/`，各自的 `plugin.json` 与 `marketplace.json` 成对存在，市场名与 `.claude-plugin/marketplace.json` 一致。Grok 只要仓库里有 `.grok-plugin/` 就不再读 `.claude-plugin/`，缺市场清单时加不了市场；Cursor 缺哪一份就改读 `.claude-plugin/` 的同名文件，不报错
- Grok 本地验证用临时 `GROK_HOME`，不动 `~/.grok` 下已有的登记：`grok plugin marketplace add <仓库目录>` 后执行 `grok plugin install coding-flow --trust`，`grok inspect --json` 确认技能和角色已加载。`grok plugin validate` 只检查清单，不代表角色能加载。Cursor 没有校验清单的命令
- DeepSeek Harness 没有单独的清单文件，bundle 声明是仓库根 `package.json` 的 `dsh`、`exports`、`files`、`engines.dsh`。入口 `adapters/dsh/index.mjs` 把 `skills/` 注册成技能来源，补丁 `adapters/dsh/cordis.patch.yml` 声明插件行，行的 `name` 与 `package.json` 的 `name` 一致
- 新增运行时要读的目录或文件时同步 `package.json` 的 `files`：从 Git 安装只带 `files` 列出的路径，本地目录安装是软链接、不过滤，漏列时本地验证发现不了
- DeepSeek Harness 本地验证用临时 `DSH_HOME`，不动 `~/.dsh` 下已有的 profile：`dsh plugin --profile web add <仓库目录>` 安装，`dsh --profile web --dump-config` 确认插件行在组合结果里
- opencode 没有单独的清单文件，入口声明是仓库根 `package.json` 的 `exports["./server"]`，只接 2.x。入口 `adapters/opencode/index.mjs` 把 `skills/` 注册成 `coding-flow:<技能名>`，把 `roles/` 注册成子代理 `coding-flow:<角色名>`，角色正文写进 `instructions`、不写 `system`。`exports["."]` 留给 DeepSeek Harness，不改指向
- opencode 入口的 `setup` 和编辑回调里抛错时宿主会禁用整个插件，读取和注册按条目各自兜住，单个技能或角色出错只跳过它自己
- opencode 本地验证用临时的 `XDG_CONFIG_HOME`、`XDG_DATA_HOME`、`XDG_CACHE_HOME`、`XDG_STATE_HOME` 和 `OPENCODE_CONFIG_DIR`，不动用户目录下已有的配置：配置的 `plugins` 写仓库目录的绝对路径，`opencode debug agents --standalone` 确认角色。技能在第一个请求之后才加载，起 `opencode serve` 后请求两次 `/api/skill` 确认。`opencode --version` 这类命令不带这些变量执行也会在用户目录下建目录
- Pi 的包声明是仓库根 `package.json` 的 `pi` 字段：`pi.skills` 指向 `skills/`，`pi.subagents.agents` 指向 `roles/`。Pi 自己只读 `pi.skills`，角色由子代理包 `@tintinweb/pi-subagents` 按 `pi.subagents.agents` 注册。`pi` 下写了资源键后 Pi 不再自动发现包根的其他目录
- Pi 本地验证用临时 `PI_CODING_AGENT_DIR`，不动 `~/.pi`：`pi install <仓库目录>` 后用 RPC 模式发 `get_commands` 确认技能。确认角色要先 `pi install npm:@tintinweb/pi-subagents`，它不读 `pi -e` 临时加载的包
- Qwen Code 读 `.claude-plugin/` 的市场清单和插件清单并转换成自己的扩展，TRAE CLI 读 `.codex-plugin/plugin.json`，都不加文件。仓库里不放 `qwen-extension.json` 和 `gemini-extension.json`：Qwen Code 先认这两个文件，放了就不再转换 Claude 清单
- Qwen Code 本地验证用临时 `QWEN_HOME`，不动 `~/.qwen`：`qwen extensions install <仓库目录>:coding-flow --consent` 后 `qwen extensions list` 确认技能和角色已列出
- Qoder 只接命令行 `qodercli`，不加文件，它读 `.claude-plugin/` 的市场清单和插件清单。`.claude-plugin/plugin.json` 的 `agents` 保持逐个列角色文件：写成目录时 Qoder 的清单解析失败。桌面 App、IDE、JetBrains 插件只能导入 ZIP 包，不接；要接时先问我
- Qoder 本地验证用临时的 `HOME` 和 `QODER_CLI_HOME`，不动 `~/.qoder`；只换 `QODER_CLI_HOME` 时它还会写 `~/.config/git/ignore`：`qodercli plugins marketplace add <仓库目录>` 后执行 `qodercli plugins install coding-flow@coding-flow`，`qodercli skills list`、`qodercli agents list` 确认技能和角色已加载
- WorkBuddy 不加文件：桌面端内嵌 CodeBuddy 命令行 `codebuddy` 的运行时，按 `.codebuddy-plugin/`、`.workbuddy-plugin/`、`.claude-plugin/` 的顺序找市场清单和插件清单，本仓库用最后一个。技能和角色注册成不带前缀的名字。版本号不变时更新、卸载重装都不刷新缓存，改了源码后删掉配置目录下的 `plugins/cache/coding-flow` 再装
- WorkBuddy 本地验证用临时的 `HOME` 和 `CODEBUDDY_CONFIG_DIR`，不动 `~/.codebuddy`；只换 `CODEBUDDY_CONFIG_DIR` 时它还会写 `~/Library/Application Support/CodeBuddyExtension/` 和 `~/.npm`：`codebuddy plugin marketplace add <仓库目录>` 后执行 `codebuddy plugin install coding-flow@coding-flow`，`codebuddy plugin list --json` 确认已安装。技能和角色有没有加载要登录后在会话里看，需要时让我来登录
- OpenClaw 和 TRAE 桌面端不接入：OpenClaw 给出的技能位置是软链接，技能引用的 `../../roles/` 可能读不到；TRAE 桌面端没有安装自定义插件的入口。要接入时先问我
- Hermes Agent 暂不接入：它按子目录里 `plugin.json` 的 `name` 选插件目录，仓库里有 `.antigravity-plugin/`、`.grok-plugin/` 时 `.hermes-plugin/` 布局安装后启用被拒。要接入时先问我
- 开发 hook 写在本仓库忽略的 `.codex/config.toml`，调用 `.scripts/refresh-codex-plugin-hook.mjs`，只刷新已安装且在当前项目启用的本地缓存。启动和输入时同步检查，执行后异步检查。开发 hook 须通过 Codex 的信任审核
- `.scripts/` 的开发脚本可以提交；安装缓存中可能包含这些文件，但不得通过插件清单注册，不得在使用插件的项目中自动执行。`.codex/` 的本机配置全部忽略，不提交
- 自动刷新使用临时 Codex 配置调用原生安装器，仅连接目标市场的安装缓存；用户级和项目级的启用配置均须保持原样。纯查询 Bash 跳过执行后刷新，未知命令先比较运行时文件；没有变化不调用安装器

## 文档

- 不写过程流水账，只写知识和结论，不写日期、版本号、改动记录
- README 只写从 GitHub 安装和使用的内容；本地安装、验证、开发和发版的说明写在 `docs/development.md`
- 文档里的图片每张不超过 500KB，出图后执行 `python3 .scripts/compress-doc-images.py <图片或目录>` 压缩；带渐变的图加 `--method liq`
- 文档写完必须我确认无误后才能提交推送

## 关于code目录下的逻辑代码

这里说明一下，代码逻辑是体现一个事件的执行逻辑，真实的agent模型的思考、调用和执行的方式会有所不同，你要做的是从代码的逻辑中总结出符合模型执行逻辑的资产内容，而不是照搬逻辑。

## 验证插件组件资产时

验证插件组件资产或修改验证看板时，读取并遵循[组件验证和验证看板](.scripts/validation-dashboard/README.md)操作。
