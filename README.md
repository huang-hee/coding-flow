# coding-flow

面向多个 AI 编码工具的 agent coding 流程插件市场。只有一个插件 `coding-flow` 把一次需求从诉求、需求、开发、自测、测试、review 到提交、推送的全过程装进你自己的工具里：零后端、零账号、零审批，纯流程，不含公司规范。

![溪流汇成河](docs/assets/d1-cover.png)

## 仓库里有什么

| 路径                              | 内容                                                                                      |
| --------------------------------- | ----------------------------------------------------------------------------------------- |
| `.claude-plugin/marketplace.json` | Claude Code 与 Codex 共用的市场清单，市场名与唯一插件名均为 `coding-flow`，插件根即仓库根 |
| `.claude-plugin/plugin.json`      | Claude Code 插件清单，显式声明共享角色，版本号由 `package.json` 同步                      |
| `.codex-plugin/plugin.json`       | Codex 技能入口与展示信息，直接引用共享技能                                                |
| `.antigravity-plugin/plugin.json` | Antigravity 平台原生清单，直接复用共享技能、模板与脚本                                    |
| `roles/`                          | 六个角色的共享定义，Claude Code 通过清单注册命名角色                                      |
| `skills/`                         | 插件的技能                                                                                |
| `code/`                           | 角色和技能的逻辑代码、类型定义                                                            |
| `skills/start-flow/templates/`    | 默认流程 `flow.yaml` 与五份文档模板                                                       |
| `hooks/`、`scripts/`              | 数据红线的 hook 入口与扫描脚本                                                            |
| `tests/`                          | 脚本回归测试，以及技能、角色的验证记录                                                    |
| `docs/`                           | 方案文档、流程文件定义、各平台可行性报告、分享用的图和 PPT                                |
| `.scripts/`                       | 仓库自己的检查与校验脚本，不属于插件功能                                                  |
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

清单在 `agents` 数组逐项列出 `roles/*.md`，注册为 `coding-flow:<角色名>`。默认主会话在调用 `start-flow` 时加载 tech-leader 职责，流程结束后释放。需要整场会话都按 tech-leader 跑时，手动指定：

```bash
claude --agent coding-flow:tech-leader
```

或在自己的 settings 里把 `agent` 设成同一个名字。

### Codex

两端共用 `.claude-plugin/marketplace.json`，其中 `source: "./"` 直接指向仓库根。Codex 通过 `.codex-plugin/plugin.json` 引用共享技能，安装器直接把插件源文件放入本地缓存。

在本仓库注册本地市场并安装：

```bash
codex plugin marketplace add .
codex plugin add coding-flow@coding-flow
```

也可以在 Codex 插件界面选择 `coding-flow` 本地市场安装。远端市场使用 `codex plugin marketplace add huang-hee/coding-flow`。市场路径和安装机制见 [官方插件文档](https://developers.openai.com/plugins/build/plugins#how-local-marketplaces-work)。

安装并启用后，新开会话即可使用共享技能。角色职责仍存放在 `roles/`，`start-flow` 调起时直接读取 tech-leader 正文。

若旧版在已有项目生成过 `.codex/agents/*.toml`，迁移时先用 `.codex/.coding-flow-agents.json` 核对归属与内容哈希，只清理未被手改的受管文件及旧状态。项目自定义角色继续由项目维护。

本地开发可在本仓库私有的 `.codex/config.toml` 中配置 hook，调用 `.scripts/refresh-codex-plugin-hook.mjs`，无需常驻监听：启动和输入时检查已安装且在当前项目启用的本地插件，有运行时文件变化才刷新缓存；编辑或 shell 执行后的检查异步执行，明确的纯查询 Bash 直接跳过。未安装或当前项目禁用时不自动安装、启用。外部编辑器保存后在下一次上述事件同步；仅选中侧边栏项目不会触发。新增组件或安装后使用新会话验收。

刷新使用临时 Codex 配置调用原生安装器，仅连接目标市场的真实缓存。安装器对 `enabled` 的写入留在临时配置中，用户级与项目级配置保持原样。开发脚本可以随仓库提交，`.codex/` 本机配置全部忽略。开发 hook 由本仓库私有配置注册，按当前项目的有效启用状态决定是否更新缓存。

手动刷新已安装的本地插件：

```bash
npm run plugin:reload
```

提交前检查三端清单、版本和组件引用，不注册角色、不刷新安装缓存、不自动暂存；提交共享源文件与必要适配文件即可。

主会话职责随 `start-flow` 加载：调用即生效，新会话里要继续流程时同样触发它，流程结束后由它释放，不用 hook。流程进度继续由既有 YAML 机制负责，不写入角色定义。

### Antigravity

Antigravity CLI（`agy`）、桌面端与 IDE 共用同一套插件加载体系。仓库通过 `.antigravity-plugin/plugin.json` 声明原生插件，直接复用 `skills/`（含流程与文档模板）、`scripts/` 与 `assets/`。角色正文存放在 `roles/`，避开 Antigravity 对根 `agents/` 的自动注册。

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

加载后可直接使用共享技能。调用 `start-flow` 时，它从 `roles/tech-leader.md` 读取职责，流程结束后释放。Antigravity 的内置 `self` 子代理可继承父会话的工具集。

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
| `flow-switch-branch` | 自动触发，或 `/coding-flow:flow-switch-branch [目标分支] [源分支] [要求]`                | 切到工作分支，本地或远端已有就切换，否则从源分支或标签新建，省略来源时取默认分支。保护本地被忽略的文件，submodule 随目标切换。已在目标分支时直接返回，跳过远端查询，实际切换后列出带过去的未提交文件          |
| `implement`          | 自动触发，或 `/coding-flow:implement [场景类型] [内容] [工作分支] [要求] [最大自测轮次]` | 按场景类型（默认需求实现、联调、问题修复、CR 项处理）把内容（未传时从上下文提取）实现到当前或指定工作分支项目中并自测，不通过的修完再测到最大自测轮次；返回任务列表和自测总结，状态分完成、部分完成、中断     |
| `code-review`        | 自动触发，或 `/coding-flow:code-review [审查内容] [要求]`                                | 按 CR 方案、技术方案实现约束和适用规范对代码改动做审查，必要时用静态检查核实疑点；返回状态、审查覆盖、意见清单和快照，默认只审不改                                                                            |
| `run-test`           | 自动触发，或 `/coding-flow:run-test [测试内容] [要求]`                                   | 按验收标准补全用例并建立链路，有主流程时先做冒烟，满足继续条件后执行剩余用例；没有主流程时直接逐项测试，支持修复后的回归。返回状态、用例结果、缺陷和验收覆盖，只测不修                                        |
| `start-flow`         | 按开发流程推进需求或继续流程时自动触发，或 `/coding-flow:start-flow`                     | 调用即让 tech-leader 主导会话；跟踪需求的流程进度，调度各节点，按 `references/` 下的同名文件处理各技能的返回，并处理卡点；流程结束后释放                                                                      |
| `update-file`        | 处理 Markdown 文件时自动触发，或 `/coding-flow:update-file`                              | 按给定的改动内容修改已有文档，不补全、不修正参数本身                                                                                                                                                          |
| `write-file`         | 自动触发，或 `/coding-flow:write-file`                                                   | 根据内容、模板和要求重新编排并生成文档（新建文档，或整份覆盖已有文件）                                                                                                                                        |

Claude Code、Codex 和 Antigravity 共用上述技能目录。

## 其他组件

| 组件                           | 作用                                                                                                               | 状态                                      |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| `hooks/data-redline-guard.sh`  | 数据红线的 PreToolUse 兜底：工具调用前扫描输入，命中疑似凭证就阻断                                                 | 还没有写进 `hooks/hooks.json`，目前不生效 |
| `scripts/data-redline-lib.sh`  | 凭证模式表，guard 与扫描器共用                                                                                     | 可用                                      |
| `scripts/data-redline-scan.sh` | 在内容进入 Git 之前逐文件扫描真实凭证                                                                              | 可用                                      |
| `code/types/`                  | 公共类型和各技能的类型定义，`flow.yaml` 的在 `common.ts`                                                           | 可用                                      |
| `skills/start-flow/templates/` | 默认流程 `flow.yaml`，以及需求、UI 方案、技术方案、测试方案、交付总结五份文档模板                                  | 可用                                      |
| `code/index.ts`                | 流程入口                                                                                                           | 空壳                                      |
| `tests/`                       | 数据红线模式的正反例回归，`bash tests/data-redline.test.sh`；`tests/skills/`、`tests/agents/` 下是各组件的验证记录 | 可用                                      |

`roles/` 定义六个岗位。tech-leader 主导流程和任务派发，pd-assistant、ui、engineer、tester、reviewer 承担后台任务。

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

方案已定稿，插件在搭建中。已有的部分：六个角色 agent、[技能索引](#技能)中列出的技能，流程文件类型、默认流程模板与五份文档模板，Claude Code / Codex / Antigravity 三端清单与校验，数据红线的扫描脚本、hook 入口和回归测试。其余技能与 hooks 配置逐步补齐。

路线：

| 期   | 内容                                                                 |
| ---- | -------------------------------------------------------------------- |
| 一期 | Claude Code、Codex 与 Antigravity 均跑通默认流程，在真实业务仓库试点 |
| 二期 | WorkBuddy、Cursor 适配；流程点可配置；按诉求难度选默认流程           |
| 三期 | MCP 接入、企业私有化部署、用量与规范叠加                             |

## 约定

- 技能正文必须有 `name` 和 `description` 两个 frontmatter 字段，其他agent平台兼容字段可以存在，正文不出现角色名和宿主工具的变量，保证跨平台能用。
- 插件不含任何公司专属内容；公司规范放业务仓库自己的规则文件。
- 图的源文件是 `docs/assets/*.html`，改字后重新导出 PNG。

## 开发与发版

clone 后执行一次：

```bash
git config core.hooksPath .githooks   # 启用 pre-commit 和 pre-push
npm install                           # 安装 changesets，以及类型检查用的 TypeScript
```

`pre-commit` 运行仓库一致性检查和本机可用的 Claude / Antigravity 清单校验。`npm run test:codex` 使用本机 Codex CLI 验证共享市场安装、启用范围、旧缓存清理与并发刷新。

### 未发布阶段的提交与推送

插件尚未发布，所有分支（包括 main）的提交和推送均保持现有版本号。运行时改动不新增 changeset，不执行升版本命令，不生成发版 CHANGELOG 或版本 tag。`pre-push` 不进行发版检查；`pre-commit` 继续检查仓库和三端清单的一致性。

本地开发时，Codex 通过 `npm run plugin:reload` 或开发 hook 刷新已安装缓存；Antigravity 用 `plugins.json` 的 entries 直读源码，无需刷新。两端都不需要升版本。

磁盘缓存、桌面插件清单缓存与已有会话的配置快照分别更新。同版本、同安装路径更新后，运行中的桌面后端可能继续使用旧清单。在当前项目聊天中按 `⌘⇧P` 或 `⌘K` 打开命令菜单，执行「强制重新加载技能」可清除插件与技能清单缓存；这不是通过 `/`、`@` 或 `$` 调用的技能，普通 MCP 刷新也不能替代这一步。本仓库的开发 hook 若显示待审核，在 Settings → Hooks 中确认其刷新脚本后再信任。

新开会话可核对更新后的插件与技能。已有会话及其子代理可能继续使用启动时的配置快照。

### 首次发布

changesets 配置、依赖和版本同步脚本保留。明确要求首次发布或恢复版本管理后，再确定发布版本并启用发版流程；普通提交和推送不触发发布。
