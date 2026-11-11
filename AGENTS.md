# coding-flow

单插件市场：市场`coding-flow`只有 `coding-flow` 一个插件，插件根就是仓库根。除 `.git` 外整个仓库都会随插件分发给安装者。

## 目录

```text
coding-flow/
├── .claude-plugin/
│   ├── marketplace.json        # 市场清单，市场名 coding-flow，只有一个条目，source 为 "./"
│   └── plugin.json             # 插件清单，version 由 npm run version 从 package.json 同步
├── agents/                     # 六个角色 agent，tech-leader 是主 agent
├── settings.json               # 插件设置，agent 键把 tech-leader 提为主线程 agent
├── skills/                     # flow-commit、flow-switch-branch、implement、update-file、write-file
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
├── .githooks/                  # pre-commit 与 pre-push
├── CHANGELOG.md                # changesets 生成，不手改
├── package.json                # 版本号的来源；私有包，开发依赖是 changesets 和类型检查用的 typescript、@types/node
├── tsconfig.json               # code/ 的类型检查配置
├── README.md
├── .prettierrc.json
└── .editorconfig
```

- 仓库根下的 `skills/`、`agents/`、`hooks/`、`bin/`、`.mcp.json` 等会被当成插件组件加载，不要用这些名字放与插件无关的内容
- 仓库自己的开发脚本放 `.scripts/`，插件运行时脚本放 `scripts/`
- 仓库根不放 `.mcp.json`：在仓库里启动 Claude Code 时它也会被当成项目级 MCP 配置，`${CLAUDE_PLUGIN_ROOT}` 展开不了，server 连不上。MCP 配置写在 `mcp/servers.json`，由 `plugin.json` 的 `mcpServers` 引用

## 命名

- 插件名用 kebab-case，且 `plugin.json` 的 `name` 与市场条目的 `name` 一致
- skill 的目录名和 `SKILL.md` frontmatter 的 `name` 一致
- 插件名发生更改，需要定义好`renames`字段，`renames`字段不知道如何定义查询文档
- 增删技能时同步 README 的技能索引

## 版本

- 版本号以 `package.json` 的 `version` 为准，格式 `x.y.z`；`npm run version` 升版本后会同步写进 `plugin.json`，两处必须一致，市场条目里不写
- 不手改这两处的 version，也不直接跑 `npx changeset version`，它不会同步 `plugin.json`
- 只有运行时文件变了才升版本。工程文件列在 `.changeset/config.json` 的 `changedFilePatterns` 里，其余都算运行时；新增一类工程文件时同步加进去
- 改了运行时文件，在同一个提交里带上一条 changeset：在 `.changeset/` 下新建 `<描述改动的名字>.md`，frontmatter 写 `'coding-flow': patch`，新增技能、mcp、agent 或 hook 写 `minor`，正文写一句给使用者看的变更说明

```md
---
'coding-flow': patch
---

修正 flow-commit 提交信息的类型判断
```

## 提交前

- `git config core.hooksPath` 的输出不是 `.githooks` 时 pre-commit 不会执行，先执行 `git config core.hooksPath .githooks`
- 每次 `git commit` 都会由 pre-commit 自动执行 `node .scripts/check.mjs`，本机装了 Claude Cli 时再执行 `bash .scripts/validate-claude.sh`；你不用在提交前手动再跑
- 提交或推送被拦下时，提示我被拦下的原因，并且调用提问工具问我是你修还是我修（Claude Code 里是 AskUserQuestion），不要用 `--no-verify` 跳过

## 发版

- 推送 main 前，`.changeset/` 里有待发版的 changeset 时，按顺序发版：
  1. `npm run version`：消费 changeset，升 `package.json` 的版本、同步 `plugin.json`、写 `CHANGELOG.md`
  2. 提交，提交信息写 `chore: 发布 vX.Y.Z`
  3. `npx changeset git-tag`：打tag: `vX.Y.Z`
  4. `git push --follow-tags`

## 同步后

- `clone` 后执行一次 `git config core.hooksPath .githooks`

## 跨平台约定

- skill 的 frontmatter 必须有 `name` 和 `description` 两个 frontmatter 字段，其他agent平台兼容字段可以存在
- 插件里不允许放任何团队或者用户个人专属内容，如团队工具使用、规范、API等等

## 文档

- 不写过程流水账，只写知识和结论，不写日期、版本号、改动记录
- 文档写完必须我确认无误后才能提交推送

## 关于code目录下的逻辑代码

这里说明一下，代码逻辑是体现一个事件的执行逻辑，真实的agent模型的思考、调用和执行的方式会有所不同，你要做的是从代码的逻辑中总结出符合模型执行逻辑的资产内容，而不是照搬逻辑。

## 验证插件组件资产时

- 先基于逻辑代码和组件的属性和逻辑，构建完整的验证场景。不要为了验证逻辑硬造那种互相打架的场景；比如，把六楼装修一下然后把整栋楼都推平，这种正常人都想不出的奇葩场景。
- 分派子agent在后台通过不同的模型（定模型你自己来即可，不要用fable），每个场景执行至少3轮验证（不同的轮次用不同的模型），比如20个场景就20个后台任务执行3轮验证，分派时根据验证的组件构建对应的环境；同时按照不使用该组件资产下同样执行相同的场景和轮次，用做对比。
- 每此验证都要产出线上看板页面，没有此能力的产出本地html，每轮单独一个，地址落进该轮的记录里。看板除了基础信息和总结之外还有3张表；第1张场景表：列为：序号、场景信息（完整的场景内容）、验证的逻辑点、结果(成功数/总轮数)；第二张是细节表：列为：轮次、场景号、输入内容、模型、期望结果、实际结果，是否符合；符合/不符合点击会弹窗展示（弹窗居中显示）：返回数据、思考过程、结果为啥不对；第三张则是使用和不使用时的对比表：列为：轮次、场景号，结果对比（用/不用），token消耗对比（用/不用），耗时对比（用/不用），差异点（思考过程，执行过程）（按行展示）；页面最后给出总结，分为资产能力的体现和对比的总结。
- 是否成功按结果算，不考虑执行过程。
- 在线看板资源的URL存入tests/目录下，按照<组件类型>/<组件名称>.md存储，内部是一个表格，有：验证时间(精确到分钟)、验证详情（URL）、验证资产、场景数、结果概览（总成功数/总轮数），按时间倒序排列。比如验证update-file这个skill，就在test/skills/update-file.md文档中记录。
- 验证记录不受「文档」一节约束。
