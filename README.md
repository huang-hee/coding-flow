# coding-flow

面向多个 AI 编码工具的 agent coding 流程插件市场。只有一个插件 `coding-flow` 把一次需求从诉求、需求、开发、自测、测试、review 到提交、推送的全过程装进你自己的工具里：零后端、零账号、零审批，纯流程，不含公司规范。

![溪流汇成河](docs/assets/d1-cover.png)

## 仓库里有什么

| 路径                              | 内容                                                                          |
| --------------------------------- | ----------------------------------------------------------------------------- |
| `.claude-plugin/marketplace.json` | 市场清单，市场名 `coding-flow`，只有 `coding-flow` 一个插件，插件根就是仓库根 |
| `.claude-plugin/plugin.json`      | 插件清单，版本号写在这里                                                      |
| `settings.json`                   | 插件设置，`agent` 键把 tech-leader 提为主线程 agent，启用插件后整个会话按它跑 |
| `agents/`                         | 插件的六个角色 agent                                                          |
| `skills/`                         | 插件的技能                                                                    |
| `code/`                           | 角色和技能的逻辑代码、类型定义                                                |
| `templates/`                      | 默认流程 `flow.yaml` 与五份文档模板                                           |
| `hooks/`、`scripts/`              | 数据红线的 hook 入口与扫描脚本                                                |
| `tests/`                          | 脚本回归测试，以及技能、角色的验证记录                                        |
| `docs/`                           | 方案文档、流程文件定义、两份可行性报告、分享用的图和 PPT                      |
| `.scripts/`                       | 仓库自己的检查脚本，不属于插件功能                                            |
| `AGENTS.md`                       | 给 AI 编码工具看的仓库规则，Claude Code 也直接读它                            |

## 安装

### Claude Code

```bash
claude plugin marketplace add huang-hee/coding-flow
```

```bash
claude plugin install coding-flow@coding-flow
```

更新：

```bash
claude plugin marketplace update coding-flow && claude plugin update coding-flow@coding-flow
```

卸载：

```bash
claude plugin uninstall coding-flow@coding-flow
```

连市场一起移除。移除市场时，从这个市场装的插件会一并卸载：

```bash
claude plugin marketplace remove coding-flow
```

### Codex

Codex 能直接读取本仓库的 Claude 格式市场清单，技能、hooks 可用；agent 定义不随插件分发，见 [feasibility-codex.md](docs/feasibility-codex.md)。

```bash
codex plugin marketplace add huang-hee/coding-flow
```

```bash
codex plugin add coding-flow@coding-flow
```

## 技能

| 技能                 | 调用方式                                                                                 | 作用                                                                                                                                                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deep-discuss`       | 自动触发，或 `/coding-flow:deep-discuss [场景] [讨论主体] [要求]`                        | 按场景（需求、技术、UI、测试、CR 方案）把一件事聊清楚：列出需要的事项，明确的往下细化、模糊的先框范围再问细节，分批提问聊，直到场景要的结论都有着落；返回结论清单。变更就是带着上一次的结论再进一次同一个场景 |
| `flow-commit`        | 自动触发，或 `/coding-flow:flow-commit [文件范围] [目标分支] [提交信息] [要求]`          | 只提交给定范围的改动：先查分支状态，生成带署名的提交信息（也可以传入），按清单提交；提交后问要不要推送                                                                                                                |
| `flow-switch-branch` | 自动触发，或 `/coding-flow:flow-switch-branch [目标分支] [源分支] [要求]`                | 切到工作分支：本地或远端已有就直接切过去，都没有就从源分支（分支或标签，默认取默认分支）新建；不覆盖本地被忽略的文件，submodule 跟着切，返回带过去的没提交的文件                                                      |
| `implement`          | 自动触发，或 `/coding-flow:implement [场景类型] [内容] [工作分支] [要求] [最大自测轮次]` | 按场景类型（需求实现、联调、问题修复、CR 项处理）把内容改进项目并自测，自测不通过的修完再测，直到都通过或者到最大自测轮次；返回任务列表和做了、没做的记录，状态分完成、部分完成、中断                                 |
| `update-file`        | 处理 Markdown 文件时自动触发，或 `/coding-flow:update-file`                              | 按给定的改动内容修改已有文档，不补全、不修正参数本身                                                                                                                                                                  |
| `write-file`         | 自动触发，或 `/coding-flow:write-file`                                                   | 根据内容、模板和要求重新编排并生成文档（新建文档，或整份覆盖已有文件）                                                                                                                                                |

## 其他组件

| 组件                           | 作用                                                                                                   | 状态                                      |
| ------------------------------ | ------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| `hooks/data-redline-guard.sh`  | 数据红线的 PreToolUse 兜底：工具调用前扫描输入，命中疑似凭证就阻断                                     | 还没有写进 `hooks/hooks.json`，目前不生效 |
| `scripts/data-redline-lib.sh`  | 凭证模式表，guard 与扫描器共用                                                                         | 可用                                      |
| `scripts/data-redline-scan.sh` | 在内容进入 Git 之前逐文件扫描真实凭证                                                                  | 可用                                      |
| `code/types/`                  | 公共类型和各技能的类型定义，`flow.yaml` 的在 `common.ts`                                               | 可用                                      |
| `templates/`                   | 默认流程 `flow.yaml`，以及需求、UI 方案、技术方案、测试方案、交付总结五份文档模板                      | 可用                                      |
| `code/index.ts`                | 流程入口                                                                                               | 空壳                                      |
| `tests/`                       | 数据红线模式的正反例回归，`bash tests/data-redline.test.sh`；`skills/`、`agents/` 下是各组件的验证记录 | 可用                                      |

角色 agent 在 `agents/`，六个：tech-leader 是主 agent，和用户对话、派任务；pd-assistant、ui、engineer、tester、reviewer 在后台跑。

## coding-flow 方案速览

![六个模块，一层一层组成流程](docs/assets/d2-modules-layers.png)

六个模块各管一件事：

| 模块        | 回答的问题                                                                                                                |
| ----------- | ------------------------------------------------------------------------------------------------------------------------- |
| 角色 + 专业 | 谁做、负责什么。6 个角色：tech-leader 是唯一和用户对话的主 agent，pd-assistant、ui、engineer、tester、reviewer 在后台跑   |
| 技能        | 怎么做。14 份 SKILL.md，做法不绑定角色，谁的任务需要谁调                                                                  |
| 编排 + 并行 | 先做什么后做什么、哪些同时做。流程状态落在业务仓库的 `coding-flow/<需求名>/flow.yaml`，节点串行、任务并行，依赖只用 `ref` |
| 卡口        | 哪里要人确认。5 个固定卡口加轮次卡口，确认必须是用户的明确选择                                                            |
| 模板        | 文档长什么样。需求、UI 方案、技术方案、测试方案、交付总结五份骨架                                                         |
| 数据边界    | 什么不能出本机。真实凭证不进对话、产物、提交，扫到就脱敏，不停不问不拦                                                    |

默认流程九个节点：clarify → specs → docs → develop → integrate → prepare-review → test → review → deliver。想看它动起来，在浏览器里打开 [docs/assets/flow-demo.html](docs/assets/flow-demo.html)。

## 文档导航

| 文档                                                          | 读什么                                                                                  |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [plugin-plan.md](docs/plugin-plan.md)                         | 方案全文：背景、目标、六个模块、默认流程、编排规则、卡口、数据边界、多平台、三期路线    |
| [flow-schema.md](docs/flow-schema.md)                         | 流程文件 `flow.yaml` 的逐层字段定义与默认流程；类型在 [common.ts](code/types/common.ts) |
| [feasibility-claude-code.md](docs/feasibility-claude-code.md) | 方案在 Claude Code 插件上的可行性，含本机实测结论                                       |
| [feasibility-codex.md](docs/feasibility-codex.md)             | 方案在 Codex 上的可行性，哪些要降级                                                     |
| [coding-flow-share.pptx](docs/coding-flow-share.pptx)         | 团队分享用的 PPT                                                                        |

## 当前状态

方案已定稿，插件在搭建中。已有的部分：六个角色 agent，`write-file`、`update-file`、`flow-commit`、`flow-switch-branch` 四份技能，流程文件类型与默认流程模板，数据红线的扫描脚本、hook 入口和回归测试。其余技能、入口技能、hooks 配置逐步补齐。

路线：

| 期   | 内容                                                              |
| ---- | ----------------------------------------------------------------- |
| 一期 | Claude Code 上跑通默认流程，在一个真实业务仓库试点                |
| 二期 | Codex、WorkBuddy、Cursor 适配；流程点可配置；按诉求难度选默认流程 |
| 三期 | MCP 接入、企业私有化部署、用量与规范叠加                          |

## 约定

- 技能正文必须有 `name` 和 `description` 两个 frontmatter 字段，其他agent平台兼容字段可以存在，正文不出现角色名和宿主工具的变量，保证跨平台能用。
- 插件不含任何公司专属内容；公司规范放业务仓库自己的规则文件，公司专属的凭证模式放业务仓库的 `coding-flow/redline.patterns`。
- 图的源文件是 `docs/assets/*.html`，改字后重新导出 PNG。

## 开发与发版

clone 后执行一次：

```bash
git config core.hooksPath .githooks   # 启用 pre-commit 和 pre-push
npm install                           # 安装 changesets，以及类型检查用的 TypeScript
```

### 记录改动

改了插件运行时会用到的文件（`skills/`、`code/`、`hooks/`、`scripts/`、`.claude-plugin/` 等，不算的工程文件列在 `.changeset/config.json` 的 `changedFilePatterns`）时，写一条 changeset：

```bash
npx changeset
```

按提示选 `patch`，新增技能、MCP、agent 或 hook 选 `minor`，再写一句给使用者看的变更说明，`.changeset/` 下会生成一个 md 文件。之后按下面两种发版方式之一提交。

### 发版

推送 main 前，写好的 changeset 都要发版。两种方式 pre-push 都会放行，漏了哪一步，推送时 pre-push 会拦下并提示。

**改完马上发**：改动和发版放在同一个提交里，一次提交、一次推送。

```bash
npx changeset                   # 写 changeset，先不提交
npm run version                 # 消费 changeset：升 package.json 的版本、同步 plugin.json、写 CHANGELOG.md
git add -A
git commit -m "fix: 修正……"
npx changeset git-tag           # 打 vX.Y.Z tag，必须在提交之后，tag 打在当前提交上
git push --follow-tags
```

这样 CHANGELOG 条目不带提交哈希：changeset 没有单独提交过，生成器找不到它是哪个提交加进来的。

**攒几次再发**：每次改动和它的 changeset 一起提交，要发版时再统一发。CHANGELOG 每条会带上引入改动的提交哈希。

```bash
# 每次改动
npx changeset
git add -A
git commit -m "fix: 修正……"

# 攒够了，发版
npm run version
git add -A
git commit -m "chore: 发布 vX.Y.Z"
npx changeset git-tag
git push --follow-tags
```

### 手动指定版本号

不经过 changeset，直接定一个版本号，比如跳到 `1.0.0`：

```bash
npm pkg set version=1.0.0                # 只改 package.json
node .scripts/sync-plugin-version.mjs    # 同步到 plugin.json
git add -A
git commit -m "chore: 发布 v1.0.0"
npx changeset git-tag
git push --follow-tags
```

这样不会生成 CHANGELOG 条目，需要的话手动补在 `CHANGELOG.md` 顶部；`.changeset/` 里还有待发版的 changeset 时，先用 `npm run version` 把它们发掉。

不要用 `npm version`：它会顺带执行 package.json 里同名的 `version` 脚本，也就是 `changeset version`，没有 changeset 时报错退出，留下 package.json 已改、plugin.json 没同步的半成品。
