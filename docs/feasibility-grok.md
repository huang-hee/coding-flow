# 方案在 Grok 上的可行性

结论：技能、角色、多 agent 派发和结构化提问在 Grok 里都有对应机制，后台子代理完工会唤醒主会话，没有需要降级的地方。清单要单独放一份。Grok 能读 `.claude-plugin/`，但它把清单 `agents` 的每一项当目录扫，Claude Code 的校验又要求每一项是 `.md` 文件，同一份清单两边满足不了，所以在 `.grok-plugin/` 另放插件清单和市场清单。依据来自随安装包带的本地文档、命令行自述和本机实测。实测有两种：一种是不调模型的命令实测，另一种用真实模型在交互界面里跑简单档的流程。没有测的点单列在最后。

「Grok」指命令行 `grok`。桌面端应用是另一套实现，读的是 `.cursor-plugin/`，见 [feasibility-cursor.md](feasibility-cursor.md)，两边的插件不共享，见 §2。

本地文档把运行方式分成 shell 和 daemon 两条路由，同一种工具在两边名字不同：派发子代理是 `spawn_subagent` 和 `Task`，提问是 `ask_user_question` 和 `AskQuestion`。用真实模型在交互界面里跑流程时，实际用的是 `Task` 和 `AskQuestion`。技能正文不写宿主的工具名，不受影响。下文讲本地文档时用 shell 路由的名字，讲实测时用实际出现的名字。

## 1. 逐项对照

<!-- prettier-ignore -->
| 方案要点 | Grok 机制 | 可行性 | 说明 |
| --- | --- | --- | --- |
| tech-leader 是主会话身份 | 调用 `start-flow` 时读取 `roles/tech-leader.md` 正文 | 可行，已实测 | 读文件在所有权限模式下都不审批，见 §5 |
| 六种岗位角色定义 | 清单 `agents` 指向 `roles/` 目录，注册为 `coding-flow:<角色名>` | 可行，已实测 | `agents` 只能写目录，见 §2 |
| 后台任务派出不等、完工唤醒 | `spawn_subagent` 的 `run_in_background`，完成后自动唤醒主会话 | 可行 | 省略时的默认值两条路由不一定一样，派发时写明；后台派发没有实测，见 §4 |
| 前台任务做完才往后 | 主会话自己做，不派子代理 | 可行，已实测 | 与 Claude Code 口径一致 |
| `wait` 等待：等的任务完成后接着派给原实例 | `resume_from` 传子代理 ID，实测用的是 `Task` 的 `resume` | 可行，已实测 | 要求子代理已结束、属于当前会话、角色相同，见 §4 |
| 多实例并发 | 并发上限默认 32，嵌套深度有上限 | 可行 | 方案只由主会话派发 |
| 流程文件只由主会话读写 | 子代理默认和主会话共用工作目录 | 可行 | 只有一个写入方，不需要加锁 |
| 卡口向用户提问 | 主会话的 `ask_user_question`，实测用的是 `AskQuestion` | 可行，已实测 | 默认 30 分钟超时；`grok -p` 下没人回答，见 §5 |
| 技能与模板相对路径 | 技能来源带 `SKILL.md` 的绝对路径 | 可行，已实测 | 相对路径以哪里为基准，文档没写；实测由模型按 `SKILL.md` 的绝对路径拼出来，见 §3 |
| 技能互调 | 插件技能保留 `coding-flow:<技能名>` 这个带前缀的名字 | 可行，已实测 | `code-review` 和 Grok 自带的技能重名，实测用的是本插件的，见 §3 |
| 跨会话靠 `state.yaml` 恢复 | 新会话里触发 `start-flow`，按当前分支找 `state.yaml` | 可行，已实测 | 新会话续不了旧会话的子代理 |
| 插件清单与分发 | `.grok-plugin/` 下的插件清单和市场清单，`grok plugin marketplace add` 加 `install --trust` | 可行，已实测 | 见 §2 |
| 编排引擎 | 工作流脚本把工作扇出给多个子代理 | 不适合核心，适合增强 | 定位同 Claude Code Dynamic Workflows，见 §6 |

## 2. 插件清单、市场与安装

- **清单目录是整目录二选一**：仓库里有 `.grok-plugin/` 就只读它，没有这个目录才读 `.claude-plugin/`，不按文件回退，两份清单也不合并。只放插件清单、不放市场清单时，`grok plugin marketplace add` 报找不到可安装的插件。所以两份清单成对存在。
- **`agents` 的每一项按目录扫**：取目录里的 `.md` 文件。写成角色文件的数组时，`grok plugin validate` 照样通过，实际一个角色都加载不出来。Claude Code 的校验要求每一项以 `.md` 结尾，`.claude-plugin/plugin.json` 没法两边兼顾，这是单独放一份清单的原因。
- **只靠 `.claude-plugin/` 的效果**：市场能加，技能都能加载，角色是零个。
- **认哪些字段**：官方文档没有字段表，下面这份是把字段写成错误的类型、看它报不报错试出来的。
  - 插件清单认 `name`、`version`、`description`、`author`（`name`、`email`、`url`）、`homepage`、`repository`、`license`、`keywords`、`skills`、`commands`、`agents`、`mcpServers`、`lspServers`。没有图标和显示名字段，`category`、`tags` 也不认。
  - 市场清单顶层认 `name`、`description`、`owner`、`plugins`，条目认 `name`、`source`、`description`、`category`、`version`、`author`、`homepage`、`tags`、`keywords`。
  - 不认识的字段不报错。市场清单里认识的字段类型写错，整份解析失败，表现同样是找不到可安装的插件。
- **描述取插件清单的**：列表和详情里显示的描述来自插件清单，市场条目的描述被盖掉。
- **安装要 `--trust`**：`grok plugin marketplace add <仓库>` 后执行 `grok plugin install coding-flow --trust`。不加 `--trust` 只打印说明，不安装。没有信任的插件，技能、角色、hook 都不加载。命令见 [README](../README.md#安装)。
- **从 GitHub 安装（已实测）**：加市场、安装、更新、卸载都执行成功，装好后插件加载了全部共享技能和六个角色。给模型的技能清单里少一个 `update-file`，见 §3。
- **在禁用名单里时装了也不加载（已实测）**：`~/.grok/config.toml` 的 `[plugins] disabled` 里已经有 `coding-flow` 时，安装成功也不加载，技能和角色都是零个；执行 `grok plugin enable coding-flow` 之后才加载。
- **安装是复制一份**：副本在 `~/.grok/installed-plugins/` 下，整仓复制。复制时会丢掉符号链接，插件运行时要读的文件不能做成符号链接。
- **更新**：会话启动时默认自动更新。从本地目录加的市场，改了源码后执行 `grok plugin update coding-flow` 重新复制，版本号不变也会刷新。按路径直接安装的，更新命令不会刷新内容，要卸载重装。
- **和 Claude Code 的插件重复时（已实测）**：Grok 会发现 Claude Code 里已装的插件，同名的只留一份。两边都装了本插件时，生效的是 Grok 自己装的那份。在 Grok 里卸载后，Claude Code 的那份会重新出现，加不加载看 Grok 自己的启用和禁用名单，不看 Claude Code 里启用没有。Claude Code 的那份也带着 `.grok-plugin/`，加载时六个角色都在。留下的是哪一份，可以用 `grok inspect --json` 看。
- **和 Claude Code 的市场登记互相影响（已实测）**：分两种情况。Claude Code 先登记过这个市场时，`grok plugin marketplace add` 提示 `Marketplace source already configured`，不影响安装；Grok 自己的配置里不写登记，用的是 Claude Code 登记的那一份，这时执行 `grok plugin marketplace remove coding-flow` 会把 Claude Code 里的登记删掉，插件是不是 Grok 自己装的都一样。Grok 先自己加的市场，输出是 `Added marketplace`，登记写在 Grok 自己的配置里，移除一次只删自己的，Claude Code 的登记还在；这时市场列表里还会看到 Claude Code 的那一份，再移除一次才会删掉它。
- **和 Cursor 桌面端不共享（已实测）**：Grok 命令行和 Cursor 桌面端的插件要各装各的，卸载也是。
- **本地验证用临时 `GROK_HOME`**：加市场、安装都落在临时目录里，不动 `~/.grok` 下已有的登记，也不用登录。`grok plugin validate` 只看清单层面，报的是清单里写了几个角色目录；技能和角色实际加载了多少，看 `grok inspect --json`。
- **提交检查**：`.scripts/check.mjs` 检查两份清单成对、`name` 和 `version` 与共享插件一致、组件路径存在、`agents` 写的是目录、市场条目只有一个并指向仓库根。

## 3. 技能

- **名字**：技能默认用不带前缀的名字，输入 `/start-flow`。和 Grok 自带的技能重名时，自带的那个优先，插件这份要用 `/coding-flow:<技能名>`。本仓库只有 `code-review` 重名。
- **用户输入技能（已实测）**：输入 `/start-flow` 这样不带前缀的名字，只有和自带技能重名的 `code-review` 要带前缀。`/` 只能调起技能，不能调起角色。
- **模型怎么读正文（已实测）**：没有技能工具。用户用斜杠调起的技能，由宿主把正文附进消息；其余技能由模型按技能清单里的绝对路径直接读 `SKILL.md`。本地文档写的是模型用技能工具加载正文，和实测不一样。正文最多内联十万字节，超出会截断并提示读剩下的部分。
- **相对路径**：文档只说让技能按相对路径引用自己的文件，没写以哪里为基准。模型拿得到 `SKILL.md` 的绝对路径，`./templates/<名>.md`、`../../roles/tech-leader.md` 可以按它拼出来。模板和角色文件都随整仓复制进了安装目录。
- **跨技能目录的引用文件读得到（已实测）**：`start-flow` 读到了 `skills/deep-discuss/references/ask-and-wait.md`。
- **技能互调命名（已实测）**：正文里写的 `coding-flow:deep-discuss` 在 Grok 里是合法的带前缀名字，模型按它读到了对应的 `SKILL.md`。重名的 `code-review` 也没有找错，审查子任务用的是本插件的 `code-review`，不是自带的同名技能。
- **frontmatter**：认 `name`、`description`、`when-to-use`、`allowed-tools`、`argument-hint`、`user-invocable`、`disable-model-invocation`、`metadata` 等，其他平台的兼容字段忽略。
- **给模型的技能清单里没有 `update-file`（已实测）**：`grok inspect --json` 列出了全部共享技能，给模型的技能清单里少一个 `update-file`，其余的都在。本仓库只有它的 frontmatter 写了 `paths`，本地文档的 frontmatter 字段表里没有这个字段，是不是 `paths` 引起的未确认。
- **占位符**：用户用斜杠调起时，正文里的 `$ARGUMENTS`、`$1` 这类写法会被替换，模型自己加载时不替换。本仓库的技能正文里没有这类写法。
- **压缩**：没有文档说压缩后会保留技能正文。流程状态和结论要落在流程文件里，不能只留在对话中。

## 4. 角色与多 Agent

- **注册和引用名**：插件角色的引用名是 `coding-flow:<角色名>`，派发时 `subagent_type` 填它。填了不存在的类型，调用失败并列出合法的取值。省略 `subagent_type` 是通用子代理。实测角色在 agents 列表里显示成 `coding-flow:<角色名>`。
- **角色文件的字段**：文档里出现过 `name`、`description`、`tools`、`model`、`skills`、`permissionMode` 等，没有完整的字段表。插件角色不能声明 `mcpServers`、`hooks`，也不能把权限模式设成跳过审批。本仓库的角色只写 `name` 和 `description`，不受影响。
- **派发工具**：`spawn_subagent`，参数有 `prompt`、`description`、`subagent_type`、`run_in_background`、`isolation`、`resume_from` 等。子代理看不到主会话的对话历史，任务消息要写全。
- **派发给插件角色（已实测）**：用真实模型跑的是简单档的缺陷修复，从讨论走到提交，中途提了一次变更。代码审查用 `Task` 派发，角色名传 `coding-flow:reviewer`，角色正文由宿主放进子任务的上下文。
- **前台和后台**：`run_in_background` 传假时阻塞到拿到结果，传真时派出就返回。省略时的默认值两条路由不一定一样，派发时写明用后台。
- **完工会唤醒主会话**：后台子代理结束后自动唤醒派它的会话，由 `features.auto_wake` 控制，默认开。主会话也可以用等待工具主动等，一次最多等 20 个、最长一小时。
- **等结果（前台已实测）**：宿主对后台派发的说明是派出后结束回合、等完成通知。实测简单档只有审查一个后台任务，派发时用的是前台，主会话在同一回合里等到结果后接着处理。后台派发、多个后台角色同时在跑没有实测。
- **续派给原来的实例（已实测）**：返修和变更之后，主会话用 `Task` 的 `resume` 传同一个 ID，续派给原来的审查实例，都成功。
- **shell 路由的续跑**：按本地文档，`resume_from` 传子代理 ID，新开一个子代理，带着原来那个的对话和工具状态接着做。条件是原来的子代理已经结束、属于当前会话、角色相同。续跑后要记下新子代理的 ID，下一轮从它接着续；仍用最早的 ID，中间几轮的内容应该接不上，这一点是按它的自述推断的，没有实测。方案里同一个任务一轮返回后才派下一轮，中途交回的也是停下来等答复，正好满足。
- **给在跑的子代理发消息**：这个能力默认关着。方案在内容有变动、写着它的那一轮正在跑时要发消息，这里发不出去，按方案追加一轮。
- **换新会话后续不了**：续跑要求子代理属于当前会话，新会话要重新派发，上下文靠流程文件交代。
- **上限**：并发上限 `subagents.max_concurrent` 默认 32。嵌套深度 `subagents.max_depth` 有上限，到上限的子代理拿不到派发工具。方案里派发只由主会话的 `start-flow` 发起，不受影响。
- **工作区**：子代理默认和主会话共用工作目录。可以选 `isolation: "worktree"` 隔离，方案不用。

## 5. 卡口与权限

- **卡口**：`ask_user_question` 用问题卡片逐题展示，用户选选项或自己输入，也可以跳过。默认等 30 分钟，可以配置。
- **提问的表现（已实测）**：交互界面里用的是 `AskQuestion`，显示成卡片，推荐标在选项文字里，发出后停下等答复。
- **`grok -p` 下没人回答**：非交互运行时提问工具直接返回，让模型按自己的判断继续，卡口会被跳过。流程的真实使用在交互界面里。
- **子代理按不能提问设计**：文档和随装程序在这一点上说法不一致。要问的事带回主会话问，和卡口只在主会话的口径一致，两种情况都成立。
- **读包内文件不审批**：读文件、列目录、搜索在所有权限模式下都不提示。沙箱默认不开，开了以后各档也都读得到 `~/.grok` 下的安装目录。
- **写文件和 Git 命令**：交互界面默认是 auto 模式，由分类器判断，常规的本地操作多数直接放行。`grok -p` 默认是 ask 模式，写文件和 `git switch`、`git commit`、`git fetch` 都要审批，而非交互运行时要审批的调用直接被拒，退出码还是 0。
- **`git push`**：在危险命令名单里，按前缀记住的授权对它无效，只认整条命令的精确授权或配置里的显式放行。
- **文件夹信任**：没信任过的文件夹不加载项目里的指令文件和项目技能。
- **换会话接着做（已实测）**：流程进行中换新会话，只说「接着跑」，模型自己调起了 `start-flow`，读回流程文件，重新请求确认之后才提交。

## 6. 工作流引擎

Grok 有工作流：一段脚本把工作扇出给多个子代理，在后台跑，子代理的调用次数有预算上限。两条路由的写法不同，shell 路由是 Rhai 脚本，daemon 路由是 JavaScript 模块。定位和 Claude Code Dynamic Workflows、Antigravity 的 `run_workflow` 相同，不承担交互卡口和主流程状态，核心编排留在主会话的技能里。

## 7. Hooks 与指令文件

- **方案不依赖 hook**。
- **默认位置的 Claude 格式会被加载**：插件默认读 `hooks/hooks.json`，格式兼容 Claude Code，清单不写 `hooks` 字段也会自动发现，文件夹信任后运行。本仓库约定不放 `hooks/hooks.json`，Claude Code 和 Codex 的 hook 分别放 `hooks/claude.json`、`hooks/codex.json`，不在默认位置上。
- **指令文件**：业务项目里的 `AGENTS.md` 和 `CLAUDE.md` 都读，从仓库根逐级到当前目录，越深越优先，会话启动时加载。这是业务项目自己的规则，插件不往里写。

## 8. 相对 Claude Code 的差异

1. 清单要另放一份，`agents` 写目录。
2. 技能默认是不带前缀的名字，和自带技能重名时才用带前缀的。
3. 没有技能工具，模型按路径读 `SKILL.md`。
4. 安装要加 `--trust`。
5. 安装是复制，复制时丢掉符号链接。
6. `grok -p` 下卡口会被跳过，要审批的调用被拒后退出码仍是 0。

## 9. 已实测与待实测

不调模型已实测（本机 `grok` 命令行）：

- 本仓库目录加成市场、`install --trust` 安装都成功，`grok inspect --json` 列出全部共享技能和六个 `coding-flow:<角色名>`。
- 不加 `--trust` 不安装。
- 只放 `.grok-plugin/plugin.json`、不放市场清单时加市场失败；两份都放时正常。
- `agents` 写角色文件数组加载出零个角色，写目录是六个。
- 从 GitHub 仓库加市场、安装、更新、卸载、移除市场都执行成功，装好后插件加载了全部共享技能和六个角色。
- `coding-flow` 在禁用名单里时，安装成功也不加载，执行 `grok plugin enable coding-flow` 之后才加载，见 §2。
- Claude Code 和 Grok 都装了本插件时，生效的是 Grok 自己装的那份，见 §2。
- 加市场时用的是 Claude Code 登记的那一份，移除市场会把 Claude Code 里的登记删掉；市场是 Grok 先自己加的，移除一次只删 Grok 自己的登记，见 §2。
- 本地目录安装是整仓复制，符号链接没有被带进副本。
- 插件默认位置上的 Claude 格式 `hooks/hooks.json` 会被自动发现，用的是另一个测试插件。

用真实模型已实测（从 GitHub 安装，在交互界面里跑简单档的缺陷修复）：

- 用户输入技能的形式；没有技能工具，模型直接读 `SKILL.md`；跨技能目录的引用文件读得到；技能正文里 `coding-flow:<技能名>` 的写法能找对技能，重名的 `code-review` 也没有找错；给模型的技能清单里没有 `update-file`，见 §3。
- 代码审查用 `Task` 前台派给 `coding-flow:reviewer`，主会话在同一回合里等到结果后接着处理；返修和变更之后用 `resume` 续派给原来的实例，见 §4。
- `AskQuestion` 显示成卡片，发出后停下等答复，见 §5。
- 换会话接着做：流程进行中换新会话说「接着跑」，调起了 `start-flow`，读回流程文件，重新请求确认之后才提交，见 §5。

待实测，都要起一次模型会话：

- 一般档、复杂档的流程，后台派发和完工唤醒主会话，多个后台角色同时在跑。
- shell 路由的 `resume_from` 连着续跑两次时用哪个 ID、上下文全不全。
- `deep-discuss` 连续多轮提问时，模型会不会每轮都用提问工具。
- auto 模式下 `git switch`、`git commit`、`git fetch` 是否直接放行。
- 角色省略 `tools` 时，子代理的默认工具集。
- 恢复同一个会话后，能否续跑它原来派出的子代理。
- 交互启动时默认走哪条路由。

## 附录

- 本地文档：安装目录下的 `docs/user-guide/`，插件、技能、子代理、权限各有一篇
- 官方文档：<https://docs.x.ai/build/overview>
- 同类报告：[feasibility-claude-code.md](feasibility-claude-code.md)、[feasibility-codex.md](feasibility-codex.md)、[feasibility-antigravity.md](feasibility-antigravity.md)、[feasibility-copilot.md](feasibility-copilot.md)、[feasibility-deepseek-harness.md](feasibility-deepseek-harness.md)、[feasibility-cursor.md](feasibility-cursor.md)、[feasibility-opencode.md](feasibility-opencode.md)、[feasibility-pi.md](feasibility-pi.md)、[feasibility-qwen-code.md](feasibility-qwen-code.md)、[feasibility-qoder.md](feasibility-qoder.md)、[feasibility-workbuddy.md](feasibility-workbuddy.md)
- 方案文档：[plugin-plan.md](plugin-plan.md)；流程文件：[flow-schema.md](flow-schema.md)
