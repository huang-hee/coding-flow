# coding-flow

Claude Code 与 Codex 共用 `.claude-plugin/marketplace.json`，市场名与唯一插件名均为 `coding-flow`，插件根就是仓库根。三端（Claude Code、Codex、Antigravity）共享资产只维护一份；`.codex-plugin/plugin.json` 仅声明 Codex 的技能入口与角色派发 hook，`.antigravity-plugin/plugin.json` 声明 Antigravity 原生插件清单，均直接引用源文件，不生成另一套插件目录。

## 目录

```text
coding-flow/
├── .claude-plugin/
│   ├── marketplace.json        # Claude Code 与 Codex 共用的市场清单，市场名 coding-flow，只有一个条目，source 为 "./"
│   └── plugin.json             # Claude Code 插件清单，version 由 npm run version 从 package.json 同步
├── .codex-plugin/plugin.json   # Codex 平台适配清单，直接引用共享资产和适配文件
├── .antigravity-plugin/plugin.json # Antigravity 平台原生清单，直接复用共享资产
├── agents/                     # 六个角色 agent，tech-leader 是主 agent
├── settings.json               # 插件设置，agent 键把 tech-leader 提为主线程 agent
├── skills/                     # flow-commit、flow-switch-branch、implement、update-file、write-file 等
├── code/
│   ├── index.ts                # 流程入口
│   ├── agents/                 # 六个角色的逻辑定义
│   ├── skills/                 # 各技能的逻辑代码
│   └── types/                  # 公共类型与各技能的类型定义，flow.yaml 的在 common.ts
├── templates/                  # flow.yaml 与五份文档模板
├── hooks/                      # 插件 hook 入口
├── scripts/                    # 插件运行时用到的脚本
├── tests/                      # 回归测试与各组件的验证记录
├── docs/                       # 方案、流程定义、可行性报告
│   └── assets/                 # 配图与图的 HTML 源文件
├── .changeset/                 # changesets 配置与待发版的 changeset
├── .scripts/                   # 仓库检查与版本同步脚本，不属于插件功能
├── adapters/codex/             # Codex 专属派发约定和插件 hook 配置
├── .codex/config.toml           # 本仓库私有配置及开发 hook，忽略、不提交
├── .githooks/                  # pre-commit 与 pre-push
├── CHANGELOG.md                # changesets 生成，不手改
├── package.json                # 版本号的来源；私有包，开发依赖是 changesets 和类型检查用的 typescript、@types/node
├── tsconfig.json               # code/ 的类型检查配置
├── README.md
├── .prettierrc.json
└── .editorconfig
```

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
- 不生成 `.agents/plugins/`，不直接复制资产到开发项目的识别目录代替插件安装；手动刷新已安装的本地插件使用 `npm run plugin:reload`
- 开发 hook 写在本仓库忽略的 `.codex/config.toml`，调用 `.scripts/refresh-codex-plugin-hook.mjs`，只刷新已安装且在当前项目启用的本地缓存；插件清单只注册 `adapters/codex/hooks.json` 中的 SessionStart 与 SubagentStart。开发缓存刷新在执行后异步检查，启动、输入和派发前同步检查；角色注入同步完成，不创建同步状态或锁。两类 hook 都须通过 Codex 的信任审核
- `.scripts/` 的开发脚本可以提交；安装缓存中可能包含这些文件，但不得通过插件清单注册，不得在使用插件的项目中自动执行。`.codex/` 的本机配置全部忽略，不提交
- 自动刷新使用临时 Codex 配置调用原生安装器，仅连接目标市场的安装缓存；用户级和项目级的启用配置均须保持原样。纯查询 Bash 跳过执行后刷新，未知命令先比较运行时文件；没有变化不调用安装器

## 文档

- 不写过程流水账，只写知识和结论，不写日期、版本号、改动记录
- 文档写完必须我确认无误后才能提交推送

## 关于code目录下的逻辑代码

这里说明一下，代码逻辑是体现一个事件的执行逻辑，真实的agent模型的思考、调用和执行的方式会有所不同，你要做的是从代码的逻辑中总结出符合模型执行逻辑的资产内容，而不是照搬逻辑。

## 验证插件组件资产时

- 先基于逻辑代码和组件的属性和逻辑，构建完整的验证场景。不要为了验证逻辑硬造那种互相打架的场景；比如，把六楼装修一下然后把整栋楼都推平，这种正常人都想不出的奇葩场景。
- 分派子agent在后台通过不同的模型（定模型你自己来即可，claude不要用fable,codex不要用astra），每个场景执行至少3轮验证（不同的轮次用不同的模型），比如20个场景就20个后台任务执行3轮验证，分派时根据验证的组件构建对应的环境；同时按照不使用该组件资产下同样执行相同的场景和轮次，用做对比。
- 每次所有场景轮次和模型验证完都要分派子agent在后台执行如下内容：产出线上看板或站点页面，没有产出线上页面能力的产出本地html，地址落进本次验证的记录里。页面除了基础信息和总结之外还有3张表；第1张场景表：列为：序号、场景信息（完整的场景内容）、验证的逻辑点、结果(成功数/总轮数)；第二张是细节表（提供使用技能、不使用技能、符合、不符合筛选）：列为：轮次、场景号、输入内容、模型、期望结果、实际结果，是否符合；是否符合展示：符合或不符合，点击会弹窗展示（弹窗居中显示）：返回数据、思考过程、结果为啥不对（展示哪里不对和原因）；第三张则是使用和不使用时的对比表：列为：轮次、场景号，结果对比（用/不用），token消耗对比（用/不用），耗时对比（用/不用），差异点（思考过程，执行过程）（按行展示）；页面最后给出总结，分为资产能力的体现和对比的总结。
- 有产出线上页面能力时，页面发布后，每次验证产出的本地文件不保留，删除。
- 看板或者站点资源的URL存入tests/<组件类型>/<组件名称>.md文档中；内部是一个表格，有：验证时间(精确到分钟)、验证详情（填写URL，线上页面填写在线URL，本地的填写相对URL）、验证资产、场景数、结果概览（使用技能的 总成功数/总轮数），按时间倒序排列；一次验证填写一条记录，不要按轮或者场景填写条，比如验证update-file这个skill，验证之后，就在test/skills/update-file.md文档中记录一条记录。
- 是否成功按结果算，不考虑执行过程；验证记录不受「文档」一节约束。
