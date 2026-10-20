# agents-workflow

面向多个 AI 编码工具的 agent 插件市场。第一个插件 `agent-dev-flow` 把一次需求从诉求、需求、开发、自测、测试、review 到提交、推送的全过程装进你自己的工具里：零后端、零账号、零审批，纯流程，不含公司规范。

![溪流汇成河](docs/assets/d1-cover.png)

## 仓库里有什么

| 路径                              | 内容                                                                               |
| --------------------------------- | ---------------------------------------------------------------------------------- |
| `.claude-plugin/marketplace.json` | 市场清单，市场名 `agents-workflow`。Claude Code 原生读取，Codex 也能直接把它当市场 |
| `plugins/agent-dev-flow/`         | 开发流程插件：技能、流程文件类型、模板、数据红线脚本与测试                         |
| `plugins/learn/`                  | 练习插件，用来验证技能、agent 的各种写法，不面向使用者                             |
| `docs/`                           | 方案文档、流程文件定义、两份可行性报告、分享用的图和 PPT                           |
| `AGENTS.md`                       | 给 AI 编码工具看的仓库规则，`CLAUDE.md` 只导入它                                   |

## 安装

### Claude Code

```bash
claude plugin marketplace add huang-hee/agents-workflow
```

```bash
claude plugin install agent-dev-flow@agents-workflow
```

更新：

```bash
claude plugin marketplace update agents-workflow && claude plugin update agent-dev-flow@agents-workflow
```

卸载：

```bash
claude plugin uninstall agent-dev-flow@agents-workflow
```

连市场一起移除。移除市场时，从这个市场装的插件会一并卸载：

```bash
claude plugin marketplace remove agents-workflow
```

### Codex

Codex 能直接读取本仓库的 Claude 格式市场清单，技能、hooks 可用；agent 定义不随插件分发，见 [feasibility-codex.md](docs/feasibility-codex.md)。

```bash
codex plugin marketplace add huang-hee/agents-workflow
```

```bash
codex plugin add agent-dev-flow@agents-workflow
```

## agent-dev-flow 方案速览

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

| 文档                                                          | 读什么                                                                                                     |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| [plugin-plan.md](docs/plugin-plan.md)                         | 方案全文：背景、目标、六个模块、默认流程、编排规则、卡口、数据边界、多平台、三期路线                       |
| [flow-schema.md](docs/flow-schema.md)                         | 流程文件 `flow.yaml` 的逐层字段定义与默认流程；类型在 [flow.ts](plugins/agent-dev-flow/code/types/flow.ts) |
| [feasibility-claude-code.md](docs/feasibility-claude-code.md) | 方案在 Claude Code 插件上的可行性，含本机实测结论                                                          |
| [feasibility-codex.md](docs/feasibility-codex.md)             | 方案在 Codex 上的可行性，哪些要降级                                                                        |
| [agent-dev-flow-share.pptx](docs/agent-dev-flow-share.pptx)   | 团队分享用的 PPT                                                                                           |

## 当前状态

方案已定稿，插件在搭建中。已有的部分：`write-file`、`update-file`、`flow-commit` 三份技能，流程文件类型与默认流程模板，数据红线的扫描脚本、hook 入口和回归测试。角色定义、其余技能、入口技能、hooks 配置逐步补齐。

路线：

| 期   | 内容                                                              |
| ---- | ----------------------------------------------------------------- |
| 一期 | Claude Code 上跑通默认流程，在一个真实业务仓库试点                |
| 二期 | Codex、WorkBuddy、Cursor 适配；流程点可配置；按诉求难度选默认流程 |
| 三期 | MCP 接入、企业私有化部署、用量与规范叠加                          |

## 约定

- 技能正文只用 `name` 和 `description` 两个 frontmatter 字段，正文不出现角色名和宿主工具的变量，保证跨平台能用。
- 插件不含任何公司专属内容；公司规范放业务仓库自己的规则文件，公司专属的凭证模式放业务仓库的 `ai-workflow/redline.patterns`。
- 图的源文件是 `docs/assets/*.html`，改字后重新导出 PNG。
