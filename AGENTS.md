# coding-flow

Claude Code 与 Codex 共用 `.claude-plugin/marketplace.json`，市场名与唯一插件名均为 `coding-flow`，插件根就是仓库根。三端（Claude Code、Codex、Antigravity）共享资产只维护一份。`.codex-plugin/plugin.json` 声明 Codex 的技能入口和展示信息，`.antigravity-plugin/plugin.json` 声明 Antigravity 原生插件清单，均直接引用源文件。

- 仓库根下的 `skills/`、`hooks/`、`bin/` 等会被当成插件组件加载，不要用这些名字放与插件无关的内容
- 仓库根不放 `plugin.json`。Codex 会优先加载根 `plugin.json`，需要保留 `.codex-plugin/plugin.json` 作为 Codex 的清单入口。Antigravity 清单固定放 `.antigravity-plugin/plugin.json`
- 不把仓库根的 `AGENTS.md` 挪进 `rules/`：它是本仓库开发规则，挪进 `rules/` 会作为 Antigravity 插件规则注入业务项目
- 仓库自己的开发脚本放 `.scripts/`，插件运行时脚本放 `scripts/`
- 仓库根不放 `.mcp.json`：在仓库里启动 Claude Code 时它也会被当成项目级 MCP 配置，`${CLAUDE_PLUGIN_ROOT}` 展开不了，server 连不上。MCP 配置写在 `mcp/servers.json`，由 `plugin.json` 的 `mcpServers` 引用

## 命名

- 插件名用 kebab-case，且 `plugin.json` 的 `name` 与市场条目的 `name` 一致
- skill 的目录名和 `SKILL.md` frontmatter 的 `name` 一致
- 插件名发生更改，需要定义好`renames`字段，`renames`字段不知道如何定义查询文档
- 增删技能时同步 README 的技能索引

## 版本

- 插件处于未发布开发阶段，所有分支（包括 main）的提交和推送均保持现有版本号，不因运行时文件变化升版本
- 不新增 changeset，不执行升版本命令，不生成发版 CHANGELOG 或版本 tag；收到我明确的首次发布或恢复版本管理指令后，再启用发版流程
- 版本号以 `package.json` 的 `version` 为准，格式 `x.y.z`；三端插件清单（`.claude-plugin/plugin.json`、`.codex-plugin/plugin.json`、`.antigravity-plugin/plugin.json`）与 package.json 必须一致，市场条目里不写。不要单独改动其中一处版本号
- 保留 changesets 配置和版本同步脚本供正式发布使用；本地插件更新通过缓存刷新生效，不以升版本作为前提

## 提交前

- `git config core.hooksPath` 的输出不是 `.githooks` 时 pre-commit 不会执行，先执行 `git config core.hooksPath .githooks`
- 每次 `git commit` 都会由 pre-commit 执行 `node .scripts/check.mjs` 检查三端清单版本、组件引用和共享资产，本机装了 Claude CLI 时执行 `bash .scripts/validate-claude.sh`，本机装了 Antigravity CLI（`agy`）时执行 `node .scripts/validate-antigravity.mjs`；你不用在提交前手动再跑。提交检查不生成插件目录、不刷新缓存、不自动暂存
- 提交或推送被拦下时，提示我被拦下的原因，并且调用提问工具问我是你修还是我修（Claude Code 里是 AskUserQuestion），不要用 `--no-verify` 跳过

## 发版

- 未发布开发阶段不执行发版。`pre-push` 不要求 changeset、版本 tag 或运行时变更已发布；`pre-commit` 继续执行仓库一致性检查和可用的 Claude / Antigravity 清单校验
- 首次发布须由我明确发起，再确定发布版本并恢复发版规则；不要将提交或推送请求视为发版授权

## 同步后

- `clone` 后执行一次 `git config core.hooksPath .githooks`

## 跨平台约定

- skill 的 frontmatter 必须有 `name` 和 `description` 两个 frontmatter 字段，其他agent平台兼容字段可以存在
- 插件里不允许放任何团队或者用户个人专属内容，如团队工具使用、规范、API等等
- 角色定义只维护 `roles/*.md`，`name` 与文件名一致，`description` 必填。Claude Code 在 `.claude-plugin/plugin.json` 的 `agents` 数组中逐个声明文件。仓库根禁止设置 `agents/`，避免 Antigravity 自动注册工具权限受限的自定义角色。Codex 清单只声明共享技能，角色职责由需要它的流程环节读取正文
- Antigravity 通过 `.antigravity-plugin/plugin.json` 直接从仓库 URL 或本地目录安装。接入 Antigravity hook 时使用仓库根 `hooks.json`（若有 Antigravity 专属脚本放 `adapters/antigravity/`），与 Claude Code 的 `hooks/claude.json`、Codex 的 `hooks/codex.json` 路径隔离，不放置 `hooks/hooks.json`
- 不生成 `.agents/plugins/marketplace.json`，不直接复制资产到开发项目的识别目录代替插件安装；`npm run plugin:reload` 只刷新 Codex 已安装的本地缓存
- Antigravity 本地验证只用 `plugins.json` 的 entries 直读源码，无需刷新：本仓库内写被忽略的 `.agents/plugins.json`，跨仓库写全局 `~/.gemini/config/plugins.json`；`agy plugin install` 只装到全局并复制一份，只作正式安装方式
- 开发 hook 写在本仓库忽略的 `.codex/config.toml`，调用 `.scripts/refresh-codex-plugin-hook.mjs`，只刷新已安装且在当前项目启用的本地缓存。启动和输入时同步检查，执行后异步检查。开发 hook 须通过 Codex 的信任审核
- `.scripts/` 的开发脚本可以提交；安装缓存中可能包含这些文件，但不得通过插件清单注册，不得在使用插件的项目中自动执行。`.codex/` 的本机配置全部忽略，不提交
- 自动刷新使用临时 Codex 配置调用原生安装器，仅连接目标市场的安装缓存；用户级和项目级的启用配置均须保持原样。纯查询 Bash 跳过执行后刷新，未知命令先比较运行时文件；没有变化不调用安装器

## 文档

- 不写过程流水账，只写知识和结论，不写日期、版本号、改动记录
- 文档写完必须我确认无误后才能提交推送

## 关于code目录下的逻辑代码

这里说明一下，代码逻辑是体现一个事件的执行逻辑，真实的agent模型的思考、调用和执行的方式会有所不同，你要做的是从代码的逻辑中总结出符合模型执行逻辑的资产内容，而不是照搬逻辑。

## 验证插件组件资产时

验证插件组件资产或修改验证看板时，读取并遵循[组件验证和验证看板](.scripts/validation-dashboard/README.md)操作。
