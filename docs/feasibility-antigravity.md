# 方案在 Antigravity 上的可行性

结论：方案的各个模块在 Antigravity（反重力）里都有原生对应机制，适配成本低于 Codex。共享的 `skills/`（含流程与文档模板）、`agents/`、`scripts/`、`assets/` 均可直接复用，只需在仓库增加 `.antigravity-plugin/plugin.json`，无需像 Codex 那样写 `SubagentStart` 角色注入 hook，也不需要维护自定义 `marketplace.json`。主会话不常驻接管，调用 `start-flow` 时加载 `tech-leader` 职责，流程结束后由它释放。依据来自 Antigravity 官方文档、内置定制规范和本机 `agy` CLI 实测，未确认的点单列在最后。

「Antigravity」覆盖共用同一插件体系的 Antigravity CLI（`agy`）、Antigravity 桌面端与 Antigravity IDE；旧版个人向 Gemini CLI 已被 Antigravity CLI 替代，方案不再单独做 Gemini CLI 扩展适配。

## 1. 逐项对照

| 方案要点                         | Antigravity 机制                                                                            | 可行性               | 说明                                                              |
| -------------------------------- | ------------------------------------------------------------------------------------------- | -------------------- | ----------------------------------------------------------------- |
| tech-leader 是主会话身份         | 调用 `start-flow` 时读取 `agents/tech-leader.md` 正文；可选 `--agent tech-leader` / UI 切换 | 可行                 | 插件不能安装即强制接管默认主会话，正好避免影响日常对话；见 §3     |
| 六种岗位角色定义                 | 插件原生加载 `agents/*.md`                                                                  | 可行，已实测         | 现有仅含 `name`、`description` 的 6 份文件全部直接通过校验，见 §3 |
| 后台任务派出不等、完工唤醒       | `invoke_subagent` 默认后台异步并发，完工自动唤醒父会话                                      | 可行                 | 无 Codex「空闲主会话收不到回调」的限制                            |
| 前台任务做完才往后               | 主会话自己执行，或派子代理后等通知返回再推进                                                | 可行                 | 与 Claude Code 口径一致                                           |
| `ref` 等待：结果送达等待中的实例 | `send_message` 按 `conversationId` 续跑已有子代理                                           | 可行                 | 保留子代理上下文，无需重派                                        |
| 工作区共享与隔离                 | `invoke_subagent` 的 `Workspace` 支持 `inherit` / `share` / `branch`                        | 可行                 | 写业务仓库与 `flow.yaml` 用 `inherit`                             |
| 五个卡口向用户提问               | 主会话内置 `ask_question` 结构化提问工具                                                    | 可行                 | 非交互 `-p` 模式下同样应停在卡口，见 §4                           |
| 技能与模板相对路径               | 原生加载 `skills/*/SKILL.md` 并注入绝对路径                                                 | 可行                 | `start-flow` 的文档模板相对路径为 `./templates/<名>.md`          |
| 数据边界 hook 改写入参           | 根 `hooks.json` 的 `PreToolUse` 返回 `{"decision":"allow","overwrite":{...}}`               | 可行                 | 与 Claude / Codex 路径零冲突，当前暂未启用，见 §5                 |
| 跨会话靠 `flow.yaml` 恢复        | 新会话里触发 `start-flow`，按当前分支找 `flow.yaml`                                         | 可行                 | 不用 hook，tech-leader 职责随 `start-flow` 一起加载，见 §3        |
| 插件清单与分发                   | `.antigravity-plugin/plugin.json` + `agy plugin install <仓库URL或本地目录>`                | 可行，已实测         | 不放根 `plugin.json`、不建自定义 `marketplace.json`，见 §2        |
| 编排引擎（`run_workflow`）       | Python 脚本编排 `agent` / `parallel` / `pipeline` / `phase`                                 | 不适合核心，适合增强 | 定位同 Claude Code Dynamic Workflows，留给三期大规模并行，见 §6   |

## 2. 插件清单、安装与开发加载

Antigravity 原生识别三个清单路径：仓库根 `plugin.json`、`.antigravity-plugin/plugin.json`、`.gemini-plugin/plugin.json`。

- **清单固定放 `.antigravity-plugin/plugin.json`**：Codex 的清单发现优先级是「根 `plugin.json` 优先于 `.codex-plugin/plugin.json`」。在仓库根放 `plugin.json` 会导致 Codex 跳过自己的适配清单并丢失角色派发 hook，因此仓库根禁止放 `plugin.json`，由 `.scripts/check.mjs` 强制拦截。
- **白名单顶层字段**：Antigravity 只认 `name`、`displayName`、`version`、`description`、`logo`、`author`、`homepage`、`repository`、`suggestedPrompts`、`disabled`；未识别的顶层字段会被静默忽略。`suggestedPrompts` 最多 3 条，写流程级引导语，不绑定单个技能。
- **不维护 Antigravity 版 `marketplace.json`**：实测 `agy plugin validate` 对 `.claude-plugin/marketplace.json` 报错（Claude / Codex 市场条目的 `source` 是字符串 `"./"`，Antigravity 的 `marketplace.json` 要求对象且仅支持 `type: "archive"` 搭配 `https://` 归档地址与 `sha256`）。同时 `agy plugin` 没有注册自定义第三方市场的命令（内置仅认官方与合作市场）。Antigravity 直接通过 GitHub URL 或本地目录安装，把加市场与安装合并为一步：
  - 远端安装：`agy plugin install https://github.com/huang-hee/coding-flow`（本机实测确认会直接 `git clone` 仓库并安装）
  - 本地安装：`agy plugin install /path/to/coding-flow`（统一拷贝安装到 `~/.gemini/config/plugins/<插件名>/` 并在 `~/.gemini/config/import_manifest.json` 登记；不支持 Claude 风格的 `--scope` 参数；本地安装会整目录拷贝，包括 `.git`、`node_modules` 等，与 Codex 行为一致）
- **本地开发调试（已实测）**：
  - 在 `coding-flow` 本仓库内直接热验证：在仓库忽略的 `.agents/plugins.json` 中写 `{"entries": [{"path": "."}]}`，即可把当前仓库根直接作为工作区插件加载，只在当前项目生效、改源码实时生效、无需拷贝缓存；
  - 在其他业务仓库试用本地源码：Antigravity 对**工作区级** `.agents/plugins.json` 和 `.agents/plugins/` 均强制限制路径不得越出当前工作区根（绝对路径、`~/`、`../` 与越界符号链接都会被静默忽略）；因此跨项目引用本地源码改用全局 `~/.gemini/config/plugins.json` 的 entries，写插件根的绝对路径，或写父目录加 `include_only: ["coding-flow"]`；`agy plugin install` 只装到全局并复制一份，改源码后要重装，不用于本地验证；
  - `agy plugin enable / disable` 修改的是全局 `~/.gemini/config/config.json`（按目录名匹配），当前不支持「全局禁用 + 单项目重新启用」覆盖；仅在单项目启用时应卸载全局副本、只在目标项目加载。
  - 不需要像 Codex 那样写缓存刷新 hook，也不在仓库内生成 `.agents/plugins/marketplace.json`。
- **根 `AGENTS.md` 告警处理**：本机实测 `agy plugin validate` 会对仓库根的 `AGENTS.md` 报一条 warning（提示插件规则应放 `rules/AGENTS.md`）。本仓库根的 `AGENTS.md` 是仓库自身的开发规范，绝不能挪进 `rules/` 注入业务项目；校验脚本 `.scripts/validate-antigravity.mjs` 显式放行这一条预期 warning，对其余任何 error / warning 保持严格拦截。

## 3. 角色与多 Agent

`agents/*.md` 在 Antigravity 里原生生效，6 个共享角色（`tech-leader`、`pd-assistant`、`ui`、`engineer`、`tester`、`reviewer`）保持只含 `name` 和 `description` 的纯净 frontmatter，零改动通过校验：

- **默认属性与命名（已实测）**：省略 `mainAgent` 与 `subagent` 时两者默认均为 `true`；省略 `tools` 时默认具备全部内置工具（含 `send_message`），不写宿主专属工具名即可读写文件、执行命令和调用技能。安装后 6 个角色在 `invoke_subagent` 的 `TypeName` 中直接以裸名注册（`tech-leader`、`pd-assistant`、`ui`、`engineer`、`tester`、`reviewer`），不带插件前缀。为保持三端共享资产纯净，不向 5 个后台角色添加 Antigravity 专属字段 `mainAgent: false`。
- **后台角色派发**：由主会话直接通过 `invoke_subagent` 派出，独立上下文并发执行，完工自动唤醒父会话；上游产出就绪后用 `send_message` 按 `conversationId` 续跑等待中的子代理。涉及修改业务仓库与 `flow.yaml` 的任务保持默认 `Workspace: "inherit"`，避免改动落进隔离工作树。
- **主会话职责（随 `start-flow` 加载与释放）**：插件不安装即接管默认会话，三端做法一致——平时保持默认主会话、不打扰日常编码；调用 `start-flow` 即加载共享的 `agents/tech-leader.md` 正文进入职责，新会话里要继续流程时同样触发它，`flow.yaml` 变为 `finished` / `abandoned` 后由它输出释放声明，不用 hook。需要整场会话都按 tech-leader 跑时，用户可主动通过 `agy --agent tech-leader` 或界面切换主 agent。

## 4. 技能、模板与卡口

- **技能发现与 frontmatter**：Antigravity 原生按渐进披露加载 `skills/*/SKILL.md`，本机实测对 `argument-hint`、`allowed-tools`、`disable-model-invocation` 均零报错零警告。Antigravity 不解析 Claude 风格的 `allowed-tools`，权限按用户自己的 Antigravity 策略与沙箱规则执行。
- **技能互调命名**：Antigravity 注入技能清单时展示裸名与 `SKILL.md` 绝对路径（例如 `flow-switch-branch`），而技能正文里为兼容 Claude Code / Codex 使用了 `coding-flow:flow-switch-branch`。正文保持带前缀写法，模型按路径与技能名对应识别；实际稳定度列入安装后实测项。
- **入口触发口径（已实测）**：`disable-model-invocation: true` 在 Antigravity 下实际生效——带该字段的技能不会出现在模型的自动触发技能列表里。`start-flow` 已去掉该字段，允许按自然语言触发，触发边界写在 `description` 里，插件卡片的自然语言 `suggestedPrompts` 由此进入流程入口。
- **模板引用**：技能正文不含 `${CLAUDE_PLUGIN_ROOT}` 等宿主变量，Antigravity 会在技能列表中给出 `SKILL.md` 的绝对路径，以 `start-flow/SKILL.md` 所在目录为基准，默认流程位于 `./templates/flow.yaml`，文档模板位于 `./templates/<名>.md`。
- **卡口与终端沙箱**：`deep-discuss` 等技能要求使用结构化提问工具，Antigravity 原生提供 `ask_question`（支持单选、多选与推荐项），可直接承载五个固定卡口和轮次卡口；非交互 `-p` 模式下应停在卡口而不自动继续。`flow-commit` 等技能禁用的 `$?`、变量、`$(…)`、`xargs` 写法也天然契合 Antigravity 终端沙箱的前缀自动放行规则；联网 Git 命令（`ls-remote`、`fetch`、`push`）在默认沙箱下按需申请放行。

## 5. Hooks 与数据边界

Antigravity 原生插件只加载**仓库根 `hooks.json`**（Claude Code 加载 `hooks/hooks.json`，Codex 加载 `adapters/codex/hooks.json`），三端路径完全隔离，互不冲突。hook 命令以插件根目录为工作目录运行，并自动注入 `PLUGIN_ROOT` 与 `PLUGIN_DATA` 环境变量，后续适配脚本统一放 `adapters/antigravity/`（与 `adapters/codex/` 对称），不得注册 `.scripts/` 下的开发脚本。

与 Claude Code / Codex 的协议差异：

| 项目                  | Claude Code / Codex                              | Antigravity                                                      |
| --------------------- | ------------------------------------------------ | ---------------------------------------------------------------- |
| 配置文件位置          | `hooks/hooks.json` / `adapters/codex/hooks.json` | 仓库根 `hooks.json`                                              |
| 顶层结构              | `{"hooks": {"PreToolUse": [...]}}`               | 具名 map：`{"<hook名>": {"PreToolUse": [...]}}`                  |
| 工具名匹配            | `Bash / Write / Edit`（Codex 含 `apply_patch`）  | `run_command / write_file / edit_file`                           |
| stdin 入参字段        | snake_case（`.tool_input`）                      | camelCase（`.toolCall.args`）                                    |
| `PreToolUse` 改写放行 | `hookSpecificOutput.updatedInput`                | `{"decision": "allow", "overwrite": {...}}`（浅层替换顶层键）    |
| `PreToolUse` 阻断     | 退出码 2 或 `permissionDecision: "deny"`         | `{"decision": "deny", "reason": "..."}`                          |
| `SessionStart` 注入   | `hookSpecificOutput.additionalContext`           | `{"injectSteps": [{"systemMessage": {"systemMessage": "..."}}]}` |

Antigravity hook 当前仅支持 `type: "command"` 的同步执行，脚本须保持轻量并设置较短超时。当前三端的数据红线脱敏改写未启用，流程恢复由 `start-flow` 负责、不用 hook，因此暂不创建仓库根 `hooks.json`，待数据红线三端统一接入时一并落地。

## 6. 工作流引擎（`run_workflow`）

Antigravity 内置的 `run_workflow` 通过 Python 脚本编排 `agent`、`parallel`、`pipeline`、`phase`，与 Claude Code Dynamic Workflows 定位相同：适合只读扇出、多模块并行审查或批准后的批量同构改造，不承担交互卡口与主流程状态机。核心编排与卡口留在主会话技能中，`run_workflow` 留作三期大规模并行场景的可选增强。

## 7. 相对 Claude Code 与 Codex 的差异

相对 Claude Code：

1. 原生插件 hook 放在仓库根 `hooks.json`，且输入输出协议与 Claude Code 不同，需单独包一层薄适配脚本。
2. 不复用 `.claude-plugin/marketplace.json`，直接通过 GitHub URL 或本地目录安装。

相对 Codex：

1. 原生识别 `agents/*.md`，不需要 `SubagentStart` 角色注入 hook 与 `cf_<岗位>__<任务>` 命名约定。
2. 后台子代理完工自动唤醒父会话，没有「空闲主会话收不到回调」的限制。
3. 原生提供默认模式下可用的结构化提问 `ask_question`，卡口无需降级为纯文本。
4. 本地开发可通过 `plugins.json` 指向源码目录，无需维护缓存刷新开发 hook。

## 8. 已实测与待实测

已实测（本机 `agy` CLI 与真实安装会话）：

- `.antigravity-plugin/plugin.json` 与 `.claude-plugin/`、`.codex-plugin/` 共存并通过 `agy plugin validate --json`，识别 6 个共享角色与全部带 frontmatter 的共享技能，`logo` 与 `suggestedPrompts` 零告警。
- 仓库根 `AGENTS.md` 触发预期 warning，`.scripts/validate-antigravity.mjs` 精确过滤该条并严格拦截其余错误与警告。
- `.claude-plugin/marketplace.json` 无法被 Antigravity 解析；Antigravity `marketplace.json` 仅接受对象形式的 `archive` 源（`https://` + `sha256`）与条目 `version`，且 CLI 无自定义市场注册命令。
- `agy plugin install https://github.com/huang-hee/coding-flow` 直接走 `git clone` 安装，无需市场清单；`agy plugin install ./` 整目录拷贝到 `~/.gemini/config/plugins/coding-flow/` 并登记到 `~/.gemini/config/import_manifest.json`，不支持 `--scope` 参数。
- 安装后 6 个共享角色在 `invoke_subagent` 中直接以裸名（`engineer`、`tester` 等）加载；共享技能按裸名与绝对路径注入上下文；`disable-model-invocation: true` 实际生效，带该字段的技能不会进入自动触发技能列表。
- 工作区 `.agents/plugins.json` 仅允许工作区根内的相对路径（绝对路径、`~/`、`../` 及越界符号链接均会被静默忽略）；在本仓库 `.agents/plugins.json` 中写 `{"entries": [{"path": "."}]}` 可直接加载本仓库为工作区插件（仅当前项目生效，6 个角色与 8 个技能全部加载）。
- 全局 `~/.gemini/config/plugins.json` 的 entries 写插件根绝对路径，或写父目录加 `include_only: ["coding-flow"]`，在任意目录都能加载 6 个共享角色，且直读源码，源目录新增文件后无需重装即可见；与本仓库的工作区 entries 同时存在时角色不重复。
- 对已安装的副本重跑 `agy plugin install <目录>` 会整份替换，源码新增和删除的文件都会同步。
- 临时副本验证仓库根 `hooks.json` 可被原生加载为 hook 组件。

待实测：

- 技能正文里 `coding-flow:flow-switch-branch` 写法在 Antigravity 技能互调时的命中稳定度。
- 点击插件卡片的 `suggestedPrompts` 时能否稳定路由到 `start-flow`（需待 `start-flow` 完成后验收）。
- 多子代理通过 `Workspace: "inherit"` 并发编辑同一 `flow.yaml` 时的竞态表现与 `PreToolUse` `overwrite` 脱敏脚本的实际改写效果。

## 附录

- 官方文档：<https://antigravity.google/docs/plugins.md>、<https://antigravity.google/docs/skills.md>、<https://antigravity.google/docs/hooks.md>、<https://antigravity.google/docs/cli/reference.md>
- 同类报告：[feasibility-claude-code.md](feasibility-claude-code.md)、[feasibility-codex.md](feasibility-codex.md)
- 方案文档：[plugin-plan.md](plugin-plan.md)；流程文件：[flow-schema.md](flow-schema.md)
