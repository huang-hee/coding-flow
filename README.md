# coding-flow

面向多个 AI 编码工具的 agent coding 流程插件市场。只有一个插件 `coding-flow` 把一次需求从诉求、需求、开发、自测、测试、review 到提交、推送的全过程装进你自己的工具里：零后端、零账号、零审批，纯流程，不含公司规范。

![溪流汇成河](docs/assets/d1-cover.png)

## 仓库里有什么

| 路径                              | 内容                                                                                      |
| --------------------------------- | ----------------------------------------------------------------------------------------- |
| `.claude-plugin/marketplace.json` | Claude Code 与 Codex 共用的市场清单，市场名与唯一插件名均为 `coding-flow`，插件根即仓库根 |
| `.claude-plugin/plugin.json`      | Claude Code 插件清单，版本号由 `package.json` 同步                                        |
| `.codex-plugin/plugin.json`       | Codex 技能入口与角色派发 hook 的适配清单，直接引用源文件                                  |
| `.antigravity-plugin/plugin.json` | Antigravity 平台原生清单，直接复用共享角色、技能、模板与脚本                              |
| `agents/`                         | 六个角色的共享定义；Claude Code 与 Antigravity 直接加载，Codex 在子任务启动时读取正文     |
| `skills/`                         | 插件的技能                                                                                |
| `code/`                           | 角色和技能的逻辑代码、类型定义                                                            |
| `templates/`                      | 默认流程 `flow.yaml` 与五份文档模板                                                       |
| `hooks/`、`scripts/`              | 数据红线的 hook 入口与扫描脚本、Codex 角色注入脚本                                        |
| `tests/`                          | 脚本回归测试，以及技能、角色的验证记录                                                    |
| `docs/`                           | 方案文档、流程文件定义、各平台可行性报告、分享用的图和 PPT                                |
| `.scripts/`                       | 仓库自己的检查与校验脚本，不属于插件功能                                                  |
| `adapters/codex/`                 | Codex 专属派发约定与插件 hook 配置                                                        |
| `.codex/config.toml`              | 本仓库私有配置及开发 hook，忽略、不提交                                                   |
| `AGENTS.md`                       | 给 AI 编码工具看的仓库规则，Claude Code 也直接读它                                        |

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

插件不接管默认主会话：调用 `start-flow` 时由它加载 tech-leader 职责，流程结束后释放。需要整场会话都按 tech-leader 跑时，手动指定：

```bash
claude --agent coding-flow:tech-leader
```

或在自己的 settings 里把 `agent` 设成同一个名字。

### Codex

两端共用 `.claude-plugin/marketplace.json`，其中 `source: "./"` 直接指向仓库根。Codex 通过 `.codex-plugin/plugin.json` 引用共享技能和 `adapters/codex/` 下的派发约定、hook；安装器将插件安装到自己的缓存。不需要构建或提交另一套插件资产。

在本仓库注册本地市场并安装：

```bash
codex plugin marketplace add .
codex plugin add coding-flow@coding-flow
```

也可以在 Codex 插件界面选择 `coding-flow` 本地市场安装。远端市场使用 `codex plugin marketplace add huang-hee/coding-flow`。市场路径和安装机制见 [官方插件文档](https://developers.openai.com/plugins/build/plugins#how-local-marketplaces-work)。

安装并启用后，在 **Settings → Hooks** 或 CLI 的 `/hooks` 中审核并信任插件 hook，再新开会话。无需运行设置技能，也不生成 `.codex/agents/*.toml` 或角色同步状态。hook 变更后需要重新审核，见 [官方 Hooks 文档](https://learn.chatgpt.com/docs/hooks#review-and-trust-hooks)。

SessionStart 只加载 Codex 的派发约定，不设置主会话角色。需要某个岗位时，主会话派出独立上下文的原生默认子 agent，并使用 `cf_engineer__login` 这样的任务名。SubagentStart 校验该子会话的身份和任务路径，再从**已安装插件**的 `agents/*.md` 读取对应正文，注入 developer 上下文。普通任务不使用角色标记，不注入职责。具体规则在 `adapters/codex/dispatch.md`，调用者无需手动加载技能。

每个子任务从自身会话记录匹配岗位，多个角色并发、同岗位多任务和跨主会话同名任务不共享匹配状态。已安装缓存、宿主加载的插件清单和 hook 信任均更新后，新派发的任务读取更新后的正文；已经运行的任务保留原职责。停用或卸载插件不会留下本方案生成的项目角色文件。

此适配依赖本地会话记录内部格式，要求宿主提供带 `task_name` 与独立上下文的派发工具。元数据缺失或不一致时不注入职责；任务消息同时要求未收到匹配的加载标识时返回 `coding-flow-role-unavailable`。这属于任务启动约定，SubagentStart 本身不能硬阻断子 agent 启动；当前不承诺其他客户端、远端会话或共享上下文派发兼容。

旧方案生成的项目 TOML 不会被新 hook 自动删除。已有项目若保留这些文件，迁移时先核对 `.codex/.coding-flow-agents.json` 的归属与内容哈希，只移除未被手改的受管文件及旧状态；自定义角色保留。新安装不需要此步骤。

本地开发可在本仓库私有的 `.codex/config.toml` 中配置 hook，调用 `.scripts/refresh-codex-plugin-hook.mjs`，无需常驻监听：启动、输入、派发前检查已安装且在当前项目启用的本地插件，有运行时文件变化才刷新缓存；编辑或 shell 执行后的检查异步执行，明确的纯查询 Bash 直接跳过。未安装或当前项目禁用时不自动安装、启用。外部编辑器保存后在下一次上述事件同步；仅选中侧边栏项目不会触发。新增组件或安装后使用新会话验收。

刷新使用临时 Codex 配置调用原生安装器，仅连接目标市场的真实缓存。安装器对 `enabled` 的写入留在临时配置中，用户级与项目级配置保持原样。开发脚本可以随仓库提交，`.codex/` 本机配置全部忽略。安装缓存中可能包含开发脚本，但插件清单不注册它们；使用插件的项目只加载派发约定与角色注入 hook。仓库开发 hook 与插件 hook 是独立来源；关闭插件不会移除开发 hook，但刷新脚本会按当前项目的有效启用状态决定是否更新缓存。

手动刷新已安装的本地插件：

```bash
npm run plugin:reload
```

提交前检查两端清单、版本和组件引用，不注册角色、不刷新安装缓存、不自动暂存；提交共享源文件与必要适配文件即可。

主会话职责随 `start-flow` 加载：调用即生效，新会话里要继续流程时同样触发它，流程结束后由它释放，不用 hook。流程进度继续由既有 YAML 机制负责，不写入角色定义。

### Antigravity

Antigravity CLI（`agy`）、桌面端与 IDE 共用同一套插件加载体系。仓库通过 `.antigravity-plugin/plugin.json` 声明原生插件，直接复用 `skills/`、`agents/`、`templates/`、`scripts/` 与 `assets/`，不需要维护自定义 `marketplace.json`，也不需要角色注入 hook。

直接从 GitHub 安装：

```bash
agy plugin install https://github.com/huang-hee/coding-flow
```

从本地克隆目录安装：

```bash
agy plugin install /path/to/coding-flow
```

本地验证不走安装命令：`agy plugin install` 只装到全局并复制一份，改源码后要重装。改用 `plugins.json` 的 entries 直读源码，改动实时生效：

- 在本仓库内调试：在被 `.gitignore` 忽略的 `.agents/plugins.json` 中写入 `{"entries": [{"path": "."}]}`，仅当前仓库生效。
- 跨业务仓库试用：工作区 `.agents/plugins.json` 不能指向工作区以外的路径，改在全局 `~/.gemini/config/plugins.json` 中写入 `{"entries": [{"path": "/path/to/coding-flow"}]}`，对所有项目生效。

加载后 6 个角色与共享技能自动可用；平时不接管默认主会话，调用 `start-flow` 时由它加载 tech-leader 职责，流程结束后释放。需要整场会话都按 tech-leader 跑时，执行 `agy --agent tech-leader` 或在界面切换。

检验清单与共享组件：

```bash
node .scripts/validate-antigravity.mjs
```

> 仓库根不放置 `plugin.json`（Codex 会优先加载根 `plugin.json` 而跳过 `.codex-plugin/plugin.json`），也不把仓库自用的 `AGENTS.md` 移入 `rules/`。详情见 [feasibility-antigravity.md](docs/feasibility-antigravity.md)。

## 技能

| 技能                 | 调用方式                                                                                 | 作用                                                                                                                                                                                                          |
| -------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deep-discuss`       | 自动触发，或 `/coding-flow:deep-discuss [场景] [讨论主体] [要求]`                        | 按场景（需求、技术、UI、测试、CR 方案）把一件事聊清楚：列出需要的事项，明确的往下细化、模糊的先框范围再问细节，分批提问聊，直到场景要的结论都有着落；返回结论清单。变更就是带着上一次的结论再进一次同一个场景 |
| `flow-commit`        | 自动触发，或 `/coding-flow:flow-commit [文件范围] [目标分支] [提交信息] [要求]`          | 只提交给定范围的改动：先查分支状态，生成带署名的提交信息（也可以传入），按清单提交；提交后问要不要推送                                                                                                        |
| `flow-switch-branch` | 自动触发，或 `/coding-flow:flow-switch-branch [目标分支] [源分支] [要求]`                | 切到工作分支：本地或远端已有就直接切过去，都没有就从源分支（分支或标签，默认取默认分支）新建；不覆盖本地被忽略的文件，submodule 跟着切，返回带过去的没提交的文件                                              |
| `implement`          | 自动触发，或 `/coding-flow:implement [场景类型] [内容] [工作分支] [要求] [最大自测轮次]` | 按场景类型（需求实现、联调、问题修复、CR 项处理）把内容改进项目并自测，自测不通过的修完再测，直到都通过或者到最大自测轮次；返回任务列表和做了、没做的记录，状态分完成、部分完成、中断                         |
| `run-review`         | 自动触发，或 `/coding-flow:run-review [审查内容] [实现内容] [实现结果] [要求]`           | 按 CR 方案、实现要求和适用规范审查当前实现，必要时核实疑点；分别返回执行状态、审查结论、覆盖情况和带处理标记的意见，不修改被审查资产、不组织返修循环                                                          |
| `run-test`           | 自动触发，或 `/coding-flow:run-test [测试内容] [要求]`                                   | 提取验收标准、用例和测试方案，没有用例时按验收标准补设计；按业务链路逐条执行，支持修复后的回归；返回状态、用例结果、缺陷清单和验收覆盖，只测不修                                                              |
| `start-flow`         | 按开发流程推进需求或继续流程时自动触发，或 `/coding-flow:start-flow`                     | 调用即让 tech-leader 主导会话；跟踪需求的流程进度，调度各节点，按 `references/` 下的同名文件处理各技能的返回，并处理卡点；流程结束后释放                                                                      |
| `update-file`        | 处理 Markdown 文件时自动触发，或 `/coding-flow:update-file`                              | 按给定的改动内容修改已有文档，不补全、不修正参数本身                                                                                                                                                          |
| `write-file`         | 自动触发，或 `/coding-flow:write-file`                                                   | 根据内容、模板和要求重新编排并生成文档（新建文档，或整份覆盖已有文件）                                                                                                                                        |

两端共用上述技能目录；Codex 的角色派发由插件 hook 适配，不另设初始化技能。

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
| [feasibility-antigravity.md](docs/feasibility-antigravity.md) | 方案在 Antigravity 上的可行性、三端防冲突布局与实测结论                                 |

## 当前状态

方案已定稿，插件在搭建中。已有的部分：六个角色 agent，`deep-discuss`、`implement`、`write-file`、`update-file`、`flow-commit`、`flow-switch-branch` 六份技能，流程文件类型、默认流程模板与五份文档模板，Claude Code / Codex / Antigravity 三端清单与校验，数据红线的扫描脚本、hook 入口和回归测试。其余技能、入口技能、hooks 配置逐步补齐。

路线：

| 期   | 内容                                                                 |
| ---- | -------------------------------------------------------------------- |
| 一期 | Claude Code、Codex 与 Antigravity 均跑通默认流程，在真实业务仓库试点 |
| 二期 | WorkBuddy、Cursor 适配；流程点可配置；按诉求难度选默认流程           |
| 三期 | MCP 接入、企业私有化部署、用量与规范叠加                             |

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

`pre-commit` 运行仓库一致性检查和本机可用的 Claude / Antigravity 清单校验。`npm run test:codex` 验证共享市场安装、刷新前后启用范围保持不变，以及角色注入、并发身份隔离和异常输入保护；安装验证需要本机有 Codex CLI。真实模型的并发配对结果见 [角色注入验证记录](tests/hooks/codex-role.md)。

### 未发布阶段的提交与推送

插件尚未发布，所有分支（包括 main）的提交和推送均保持现有版本号。运行时改动不新增 changeset，不执行升版本命令，不生成发版 CHANGELOG 或版本 tag。`pre-push` 不进行发版检查；`pre-commit` 继续检查仓库和两端清单的一致性。

本地开发时，Codex 通过 `npm run plugin:reload` 或开发 hook 刷新已安装缓存；Antigravity 用 `plugins.json` 的 entries 直读源码，无需刷新。两端都不需要升版本。

磁盘缓存、桌面插件清单缓存与已有会话的配置快照分别更新。同版本、同安装路径更新后，运行中的桌面后端可能继续使用旧清单。在当前项目聊天中按 `⌘⇧P` 或 `⌘K` 打开命令菜单，执行「强制重新加载技能」可清除插件与技能清单缓存；这不是通过 `/`、`@` 或 `$` 调用的技能，普通 MCP 刷新也不能替代这一步。随后检查 Settings → Hooks 的信任状态。脚本或插件内容变化需要重新审核时，完成审核后再继续。

强制重新加载技能不保证替换已有会话保留的配置或 hook 状态，独立上下文的子代理也会继承父会话的配置。若仍返回 `coding-flow-role-unavailable`，先保留该结果，在同项目新开桌面会话检查；需要继续原会话时，可重新启动桌面并恢复会话后复测。以桌面原生子代理收到匹配的角色加载标识为恢复依据，单独的 CLI 验证或新会话验证通过不代表原桌面会话已恢复。

### 首次发布

changesets 配置、依赖和版本同步脚本保留。明确要求首次发布或恢复版本管理后，再确定发布版本并启用发版流程；普通提交和推送不触发发布。
