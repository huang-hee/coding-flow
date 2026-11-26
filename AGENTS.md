# coding-flow

Claude Code 与 Codex 共用 `.claude-plugin/marketplace.json`，市场名与唯一插件名均为 `coding-flow`，插件根就是仓库根。三端（Claude Code、Codex、Antigravity）共享资产只维护一份；`.codex-plugin/plugin.json` 仅声明 Codex 的技能入口与角色派发 hook，`.antigravity-plugin/plugin.json` 声明 Antigravity 原生插件清单，均直接引用源文件，不生成另一套插件目录。

- 仓库根下的 `skills/`、`agents/`、`hooks/`、`bin/`、`.mcp.json` 等会被当成插件组件加载，不要用这些名字放与插件无关的内容
- 仓库根不放 `plugin.json`：Codex 会优先加载根 `plugin.json` 而跳过 `.codex-plugin/plugin.json`，导致 Codex 角色派发 hook 失效；Antigravity 清单固定放 `.antigravity-plugin/plugin.json`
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
- 角色定义只维护 `agents/*.md`。Claude Code 与 Antigravity 原生读取 `agents/*.md`，无需角色注入 hook；Codex 通过共享市场安装插件，由 SessionStart 加载平台派发约定，SubagentStart 从当前子会话的已校验任务路径选择共享职责，不注册命名角色、不生成项目角色文件。角色任务使用原生 default、独立上下文和 `cf_<岗位标记>__<任务标识>`，具体约定在 `adapters/codex/dispatch.md`
- Antigravity 通过 `.antigravity-plugin/plugin.json` 直接从仓库 URL 或本地目录安装，不在仓库维护自定义 `marketplace.json`；后续接入 Antigravity hook 时使用仓库根 `hooks.json` 与 `adapters/antigravity/`，与 Claude Code（`hooks/hooks.json`）及 Codex（`adapters/codex/hooks.json`）路径隔离
- 不生成 `.agents/plugins/marketplace.json`，不直接复制资产到开发项目的识别目录代替插件安装；`npm run plugin:reload` 只刷新 Codex 已安装的本地缓存
- Antigravity 本地验证只用 `plugins.json` 的 entries 直读源码，无需刷新：本仓库内写被忽略的 `.agents/plugins.json`，跨仓库写全局 `~/.gemini/config/plugins.json`；`agy plugin install` 只装到全局并复制一份，只作正式安装方式
- 开发 hook 写在本仓库忽略的 `.codex/config.toml`，调用 `.scripts/refresh-codex-plugin-hook.mjs`，只刷新已安装且在当前项目启用的本地缓存；插件清单只注册 `adapters/codex/hooks.json` 中的 SessionStart 与 SubagentStart。开发缓存刷新在执行后异步检查，启动、输入和派发前同步检查；角色注入同步完成，不创建同步状态或锁。两类 hook 都须通过 Codex 的信任审核
- `.scripts/` 的开发脚本可以提交；安装缓存中可能包含这些文件，但不得通过插件清单注册，不得在使用插件的项目中自动执行。`.codex/` 的本机配置全部忽略，不提交
- 自动刷新使用临时 Codex 配置调用原生安装器，仅连接目标市场的安装缓存；用户级和项目级的启用配置均须保持原样。纯查询 Bash 跳过执行后刷新，未知命令先比较运行时文件；没有变化不调用安装器

## 文档

- 不写过程流水账，只写知识和结论，不写日期、版本号、改动记录
- 文档写完必须我确认无误后才能提交推送

## 关于code目录下的逻辑代码

这里说明一下，代码逻辑是体现一个事件的执行逻辑，真实的agent模型的思考、调用和执行的方式会有所不同，你要做的是从代码的逻辑中总结出符合模型执行逻辑的资产内容，而不是照搬逻辑。

## 验证插件组件资产时

- 以下是本仓库自身的开发验证规则，Claude Code、Codex、Antigravity 及其他宿主统一遵守；不作为插件运行时规则注入业务项目。宿主未自动加载本文件时，验证主 agent 先显式读取本文件及看板说明，再把必要的任务契约交给子 agent；不将仓库规则注入隔离的被测会话。
- 先基于逻辑代码和组件的属性和逻辑，构建完整的验证场景。不要为了验证逻辑硬造那种互相打架的场景；比如，把六楼装修一下然后把整栋楼都推平，这种正常人都想不出的奇葩场景。
- 在独立验证环境中运行组件组和对照组，隔离真实项目的指令（含父目录继承的指令）和用户级全局指令。执行前核对两组实际加载的指令。场景需要验证项目或全局指令的影响时，在隔离环境的对应层级设置该场景指定的指令，两组使用相同设置。
- 分派子agent在后台通过不同的模型（定模型你自己来即可，claude不要用fable,codex不要用astra），每个场景执行至少3轮验证（不同的轮次用不同的模型），比如20个场景就20个后台任务执行3轮验证，分派时根据验证的组件构建对应的环境；同时按照不使用该组件资产下同样执行相同的场景和轮次，用做对比。宿主不支持后台派发或模型选择时，用可用的独立会话串行验证；无法满足隔离、模型或轮次条件时如实记录覆盖缺口，不虚构运行或把不足的样本称为全量验证。
- 各场景及轮次验证完成后，分派后台子 agent 汇总数据，不支持派发时由主 agent 汇总。先读[验证看板使用说明](.scripts/validation-dashboard/README.md)，按 `report.schema.json` 生成报告，每份报告只包含一个宿主、一个验证批次和一个资产版本。保留实际原答和证据；未采集的用量、过程或模型身份如实标明。单组抽验只展示本轮实际数据。
- 所有宿主必须执行 `.scripts/validation-dashboard/render.mjs --strict <report.json> <index.html>`（通过 `node` 调用），渲染器内置数据校验，禁止自行编写替代 HTML/CSS/JS 或绕过校验。执行不了 Node.js 时保留真实报告并明确未生成页面，转交具备能力的环境，不得宣称已完成。既有站点更新须保留旧页面或使用原始报告重新渲染，保持可访问的场景、轮次链接。
- 看板实现或数据契约变更时执行 `npm run test:dashboard`；每批交付按看板说明验收实际页面。浏览器或发布能力不足时标明未验收项；不能把固定测试数据的通过结果当成该批真实页面验收，更不能把模拟宿主测试当作真实宿主验证。
- 看板依次展示概览、按场景查判定、场景与覆盖、逐轮细节、同轮对照和总结。按场景展开查看，细节表按组别和判定筛选。业务按实际结果判定，交付按组件约定的最终返回判定，对照组只判业务。点击判定打开居中弹窗，依次展示返回数据、判定说明、可见执行过程。优先产出线上页面，无法发布时产出可离线打开的本地 HTML，地址写入验证记录。
- 有产出线上页面能力时，页面发布后，每次验证产出的本地文件不保留，删除。
- 看板或者站点资源的URL存入tests/<组件类型>/<组件名称>.md文档中；内部是一个表格，有：验证时间(精确到分钟)、验证详情（填写URL，线上页面填写在线URL，本地的填写相对URL）、验证资产、场景数、结果概览（只写使用组件时的业务符合数/总轮数），按时间倒序排列；一次验证填写一条记录，不要按轮或者场景填写条，比如验证update-file这个skill，验证之后，就在test/skills/update-file.md文档中记录一条记录。
- 是否成功按结果算，不考虑执行过程；验证记录不受「文档」一节约束。
