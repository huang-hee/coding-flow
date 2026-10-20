# coding-flow

面向多个 AI 编码工具的 agent coding 流程插件市场。只有一个插件 `coding-flow` 把一次需求从诉求、需求、开发、自测、测试、review 到提交、推送的全过程装进你自己的工具里：零后端、零账号、零审批，纯流程，不含公司规范。

![溪流汇成河](docs/assets/d1-cover.png)

## 仓库里有什么

| 路径                              | 内容                                                                          |
| --------------------------------- | ----------------------------------------------------------------------------- |
| `.claude-plugin/marketplace.json` | 市场清单，市场名 `coding-flow`，只有 `coding-flow` 一个插件，插件根就是仓库根 |
| `.claude-plugin/plugin.json`      | 插件清单，版本号写在这里                                                      |
| `skills/`                         | 插件的技能                                                                    |
| `code/`                           | 流程文件类型、默认流程与文档模板                                              |
| `hooks/`、`scripts/`              | 数据红线的 hook 入口与扫描脚本                                                |
| `tests/`                          | 脚本回归测试                                                                  |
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

| 技能          | 调用方式                                                      | 作用                                                                         |
| ------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `flow-commit` | 自动触发，或 `/coding-flow:flow-commit [文件范围] [目标分支]` | 只提交给定范围的改动：先确认分支，再按清单暂存，生成带署名的提交信息；不推送 |
| `update-file` | 处理 Markdown 文件时自动触发，或 `/coding-flow:update-file`   | 按给定的改动内容修改已有文档，不补全、不修正参数本身                         |
| `write-file`  | 处理 Markdown 文件时自动触发，或 `/coding-flow:write-file`    | 按给定的内容写入文档，不补全、不修正参数本身                                 |

## 其他组件

| 组件                           | 作用                                                                              | 状态                                      |
| ------------------------------ | --------------------------------------------------------------------------------- | ----------------------------------------- |
| `hooks/data-redline-guard.sh`  | 数据红线的 PreToolUse 兜底：工具调用前扫描输入，命中疑似凭证就阻断                | 还没有写进 `hooks/hooks.json`，目前不生效 |
| `scripts/data-redline-lib.sh`  | 凭证模式表，guard 与扫描器共用                                                    | 可用                                      |
| `scripts/data-redline-scan.sh` | 在内容进入 Git 之前逐文件扫描真实凭证                                             | 可用                                      |
| `code/types/flow.ts`           | 流程文件 `flow.yaml` 的类型定义                                                   | 可用                                      |
| `code/templates/`              | 默认流程 `flow.yaml`，以及需求、UI 方案、技术方案、测试方案、交付总结五份文档模板 | 可用                                      |
| `code/index.ts`                | 流程入口                                                                          | 空壳                                      |
| `tests/`                       | 数据红线模式的正反例回归，`bash tests/data-redline.test.sh`                       | 可用                                      |

角色 agent 还没有加入插件，见下文「当前状态」。

## coding-flow 方案速览

![六个模块，一层一层组成流程](docs/assets/d2-modules-layers.png)

六个模块各管一件事：

| 模块        | 回答的问题                                                                                                                |
| ----------- | ------------------------------------------------------------------------------------------------------------------------- |
| 角色 + 专业 | 谁做、负责什么。6 个角色：tech-leader 是唯一和用户对话的主 agent，pd-assistant、ui、engineer、tester、reviewer 在后台跑   |
| 技能        | 怎么做。13 份 SKILL.md，做法不绑定角色，谁的任务需要谁调                                                                  |
| 编排 + 并行 | 先做什么后做什么、哪些同时做。流程状态落在业务仓库的 `ai-workflow/<需求名>/flow.yaml`，节点串行、任务并行，依赖只用 `ref` |
| 卡口        | 哪里要人确认。5 个固定卡口加轮次卡口，确认必须是用户的明确选择                                                            |
| 模板        | 文档长什么样。需求、UI 方案、技术方案、测试方案、交付总结五份骨架                                                         |
| 数据边界    | 什么不能出本机。真实凭证不进对话、产物、提交，扫到就脱敏，不停不问不拦                                                    |

默认流程九个节点：clarify → specs → docs → develop → integrate → prepare-review → test → review → deliver。想看它动起来，在浏览器里打开 [docs/assets/flow-demo.html](docs/assets/flow-demo.html)。

## 文档导航

| 文档                                                          | 读什么                                                                               |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| [plugin-plan.md](docs/plugin-plan.md)                         | 方案全文：背景、目标、六个模块、默认流程、编排规则、卡口、数据边界、多平台、三期路线 |
| [flow-schema.md](docs/flow-schema.md)                         | 流程文件 `flow.yaml` 的逐层字段定义与默认流程；类型在 [flow.ts](code/types/flow.ts)  |
| [feasibility-claude-code.md](docs/feasibility-claude-code.md) | 方案在 Claude Code 插件上的可行性，含本机实测结论                                    |
| [feasibility-codex.md](docs/feasibility-codex.md)             | 方案在 Codex 上的可行性，哪些要降级                                                  |
| [coding-flow-share.pptx](docs/coding-flow-share.pptx)         | 团队分享用的 PPT                                                                     |

## 当前状态

方案已定稿，插件在搭建中。已有的部分：`write-file`、`update-file`、`flow-commit` 三份技能，流程文件类型与默认流程模板，数据红线的扫描脚本、hook 入口和回归测试。角色定义、其余技能、入口技能、hooks 配置逐步补齐。

路线：

| 期   | 内容                                                              |
| ---- | ----------------------------------------------------------------- |
| 一期 | Claude Code 上跑通默认流程，在一个真实业务仓库试点                |
| 二期 | Codex、WorkBuddy、Cursor 适配；流程点可配置；按诉求难度选默认流程 |
| 三期 | MCP 接入、企业私有化部署、用量与规范叠加                          |

## 约定

- 技能正文必须有 `name` 和 `description` 两个 frontmatter 字段，其他agent平台兼容字段可以存在，正文不出现角色名和宿主工具的变量，保证跨平台能用。
- 插件不含任何公司专属内容；公司规范放业务仓库自己的规则文件，公司专属的凭证模式放业务仓库的 `ai-workflow/redline.patterns`。
- 图的源文件是 `docs/assets/*.html`，改字后重新导出 PNG。
