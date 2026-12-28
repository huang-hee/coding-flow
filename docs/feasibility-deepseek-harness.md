# 方案在 DeepSeek Harness 上的可行性

结论：技能、模板、流程文件、多 agent 派发和结构化提问在 DeepSeek Harness 里都有对应机制，没有需要降级的地方。和其他端的差别在分发和角色两处。分发上它不读 `.claude-plugin/` 等其他平台的清单，插件是一个 pnpm 包，声明写在仓库根 `package.json`，技能由 `adapters/dsh/` 的入口注册。角色上它没有 Markdown 角色文件，六个共享角色仍只维护 `roles/*.md`：主会话调用 `start-flow` 时读取 `tech-leader` 正文，后台任务由 `start-flow` 派发时在任务说明开头让子代理先读所需角色的正文。依据来自本机安装包里的源码、随包自述文档和本机实测。实测有两种：一种是 `dsh` 命令行实测，另一种用真实模型在桌面端跑一般档的流程。只读过自述、还没跑过的点单列在最后。

「DeepSeek Harness」指桌面端和命令行 `dsh`，命令行就是桌面端安装包里带的那一份，两者共用同一套插件加载。

## 1. 逐项对照

<!-- prettier-ignore -->
| 方案要点 | DeepSeek Harness 机制 | 可行性 | 说明 |
| --- | --- | --- | --- |
| tech-leader 是主会话身份 | 调用 `start-flow` 时读取 `roles/tech-leader.md` 正文 | 可行，已实测 | 插件不接管默认主会话；读包内文件不触发审批，见 §5 |
| 六种岗位角色定义 | 共享 `roles/*.md`，委派工具 `subagent` 的任务消息开头让子代理先读角色正文 | 可行，已实测 | 没有 Markdown 角色文件，原生形态是模式，不采用，见 §4 |
| 后台任务派出不等、完工唤醒 | `subagent` 立即返回子代理名称，结束后运行时自动递送完成通知，空闲的主会话收到通知会起一次模型请求 | 可行，已实测 | 没有 Codex「空闲主会话收不到回调」的限制 |
| 前台任务做完才往后 | 主会话自己做，不派子代理 | 可行 | 与 Claude Code 口径一致 |
| `wait` 等待：等的任务完成后接着派给原实例 | `send_message` 按名称联系已有子代理，已结束的本地子代理会被恢复 | 可行，已实测 | 保留子代理上下文，无需重派 |
| 多实例并发 | 每棵子代理树同时在线默认上限 8，委派深度默认 1 | 可行 | 子代理结束后名额自动归还 |
| 流程文件只由主会话读写 | 子代理从主会话的当前目录启动，共用工作区 | 可行 | 只有一个写入方，不需要加锁 |
| 卡口向用户提问 | 主会话的 `ask_user_question` | 可行，已实测 | 子代理调用会被拒绝，和卡口只在主会话的口径一致，见 §5 |
| 技能与模板相对路径 | `skill` 工具返回正文时带技能目录的绝对路径，相对路径按它解析 | 可行，已实测 | 技能正文不用宿主变量 |
| 跨会话靠 `state.yaml` 恢复 | 新会话里触发 `start-flow`，按当前分支找 `state.yaml` | 可行，已实测 | 不用 hook |
| 插件清单与分发 | 根 `package.json` 的 `dsh` 声明，从 Git 地址或本地目录安装 | 可行，已实测 | 不读其他平台的清单和市场，不建插件索引，见 §2 |
| 编排引擎（`workflow`） | JavaScript 脚本把工作扇出给多个子代理 | 不适合核心，适合增强 | 定位同 Claude Code Dynamic Workflows，见 §6 |

## 2. 插件清单、安装与本地验证

DeepSeek Harness 的插件是一个 pnpm 包，没有单独的清单文件。安装时只看包自己的 `package.json`，不读 `.claude-plugin/`、`.codex-plugin/`、`.antigravity-plugin/`、`.github/plugin/`、`.cursor-plugin/`、`.grok-plugin/` 下的清单，也不读 Claude Code 的市场文件。

- **bundle 声明写在根 `package.json`**：`dsh.bundle.patch` 指向补丁文件，补丁往 profile 里插入一条插件行，行的 `name` 是包名。`exports` 的 `.` 是这条插件行加载的入口，`./locale/*.json` 提供插件页显示的标题和简介，`./icon` 是图标（不超过 256 KiB）。`engines.dsh` 写兼容的宿主版本范围，下界照抄当前运行的版本，带预发布后缀。语言文件里没写 `meta.detail` 时，详情页显示包的 README。
- **`files` 是白名单**：从 Git 地址安装只带 `files` 列出的路径，本地目录安装是软链接、不过滤。新增运行时要读的目录却没列进 `files`，本地验证发现不了，装到别人机器上才缺文件。
- **安装来源**：`dsh plugin --profile <名> add <来源>` 把参数原样交给宿主自带的 pnpm，来源可以是 Git 地址、本地目录、npm 包名或压缩包；桌面端「插件 → 添加插件 → 安装第三方插件」接受同样的来源。装完包名自动登记进该 profile 的 bundle 列表。命令见 [README](../README.md#安装)。
- **从 GitHub 安装（已实测）**：桌面端「安装第三方插件」填 `git+https://github.com/huang-hee/coding-flow.git` 安装成功；命令行装到 `desktop`，用同一个地址或者 `github:huang-hee/coding-flow` 都成功。卸载再重装也执行过。
- **桌面端的 profile 由桌面应用独占**：命令行不能启动 `desktop` 这个 profile，也导不出它的组合结果。`dsh plugin --profile desktop` 要求桌面端至少启动过一次，并且已经完全退出。
- **不建插件索引**：插件索引是用户自己添加的一份 JSON，列出 bundle 和各个版本，官方没有公共索引。不靠索引也能装。索引按版本号判断有没有更新。
- **更新**：本地目录安装改了源码直接生效。从 Git 安装的是安装时那个提交的副本，不跟着仓库走，更新要卸载后重装。
- **本地验证用临时 `DSH_HOME`**：装进临时目录下的 `web` profile，用 `--dump-config` 看组合结果里有没有插件行，不动 `~/.dsh` 下已有的 profile。`DSH_HOME` 不隔离 `~/.agents/skills`，会话的技能目录里会混进用户级技能。
- **提交检查**：`.scripts/check.mjs` 校验 `dsh.bundle.patch`、`engines.dsh`、`exports` 的入口、语言文件和图标都存在、没有被 Git 忽略，补丁里有 `name` 等于包名的插件行。`npm run test:dsh` 另外验证入口能列出并加载全部共享技能。

## 3. 技能

- **注册方式**：技能注册表在宿主层。入口 `adapters/dsh/index.mjs` 声明依赖 `skills` 服务，注册一个名为 `coding-flow` 的技能来源，按入口文件自身的位置找到包内的 `skills/`，逐个读 `SKILL.md`。包装到哪个目录由 pnpm 决定，路径不能写死在补丁里。
- **frontmatter**：入口只取 `name`、`description`、`whenToUse`、`disable-model-invocation`、`user-invocable`，其他平台的兼容字段忽略。`name` 要是 kebab-case 并且和目录名一致，不满足的技能被跳过，日志里记一条警告。
- **技能名没有插件前缀**：技能目录里是裸名 `start-flow`，用户输入 `/start-flow`。重名时项目和用户目录（`.dsh/skills`、`.agents/skills`、`~/.dsh/skills`、`~/.agents/skills`）里的技能优先，插件这份不会出现在技能目录里。`code-review`、`implement` 这类常见名字有撞名的可能。
- **技能互调命名（已实测）**：正文为兼容 Claude Code 和 Codex 写的是 `coding-flow:deep-discuss` 这种带前缀的名字，DeepSeek Harness 的技能目录里只有裸名。模型用 `skill` 工具加载时自己换成了不带前缀的名字，全部加载成功。
- **相对路径**：`skill` 工具返回技能正文时附带技能目录的绝对路径，并要求相对路径按它解析。实测 `start-flow` 里的 `../../roles/tech-leader.md` 能解析到包内的角色文件。文档模板在 `./templates/<名>.md`，同样按技能目录解析。
- **跨技能目录的引用文件读得到（已实测）**：`start-flow` 读到了 `skills/deep-discuss/references/ask-and-wait.md`。
- **哪些模式看得到技能**：`standard`、`ptc`、`cordis` 三个模式挂了技能工具，`chat` 和 `minimal` 没有。
- **缓存**：技能正文每次调起都重新读。技能目录（名称、描述、增删）在 profile 重新组合时才刷新，改了要重启宿主。

## 4. 角色与多 Agent

DeepSeek Harness 没有 Markdown 角色文件。它的角色形态是模式（preset）：一份 YAML 写的插件列表，人设是系统提示插件里的一段前缀文本。

- **角色不做成模式，由任务消息让子代理先读角色正文**：和 Codex、Antigravity 的做法一致。做成模式实测能挂上：bundle 插入一条模式行，人设前缀读包内的 `roles/*.md`，再加一条带模式白名单的委派工具。不采用是因为代价偏高：
  - 模式不能继承，每个角色都要把标准模式的插件列表整份抄一遍，宿主升级后会和官方的标准模式走偏；
  - 补丁对插件行的 `config` 是整体替换，不做深合并；用户自己的 profile 层排在 bundle 之后，会盖掉 bundle 对已有行的改动；
  - 委派工具配了白名单，模型才有 `agent_preset` 参数，而且枚举里只有模式 id，没有描述；
  - 六个角色会全部出现在宿主的模式名册里。
- **委派工具**：标准模式挂了 `subagent`（全新上下文）和 `subagent_fork`（继承主会话已记录的全部事件，包括本轮已完成的步骤，不含正在执行的那一步）。调用后立即返回 `started subagent <名称>`，名称可以在派发时指定，省略时依次是 `agent-1`、`agent-2`。子代理沿用派发者的模式和工具集，从主会话的当前目录启动，和主会话共用工作区。
- **派发与读角色文件（已实测）**：用真实模型在桌面端跑的是一般档、只做服务端接口的需求，从讨论走到提交，中途提了一次变更。主会话只读了 `roles/tech-leader.md`，没有读其他角色文件。写文档、实现、测试、审查都用 `subagent` 派给默认子代理，任务说明第一句让子代理先读插件里的角色文件，路径正确，子代理都读到了。
- **完成通知会唤醒空闲的主会话**：子代理结束后，运行时自动把完成通知递给派它的会话，通知里带最终回答。主会话空闲时收到通知会起一次独立的模型请求。宿主给模型的委派指引也是这个口径：只剩等结果时结束本轮，不休眠、不轮询。
- **等结果（已实测）**：派出后主会话结束回合，子代理做完自动唤醒主会话，不用用户说话。主会话正在等用户答题时，完成通知在用户答完之后才送到。实现在后台跑的同时，主会话接着和用户聊测试方案、CR 方案。
- **续跑**：`send_message` 按名称把后续工作发给同一棵子代理树里的成员，正在工作的在下一步收到，已经结束的会被恢复。`list_agents` 列出树里的成员，`wait_agent` 等自己的下一条收件。标准模式关掉了 `interrupt_agent`。两种方案都用：同一个任务后面的轮次、中途交回的答复，发给已经结束的子代理；内容有变动、写着它的那一轮正在跑时，发给在跑的子代理，发不出去就追加一轮。实测返修和变更之后用 `send_message` 续派给原来的实例，都成功。
- **上限**：委派深度默认 1，子代理不能再派子代理。方案里派发本来就由主会话的 `start-flow` 发起，不受影响。每棵子代理树同时在线的子代理默认上限 8，子代理结束并清理后名额自动归还，恢复已结束的子代理会重新占一个。
- **子代理不能向用户提问**：被主会话派出的子代理调用 `ask_user_question` 会被拒绝，没解决的问题和待定的决定要写进最终结果带回。
- **主会话职责随 `start-flow` 加载**：调用时从 `roles/tech-leader.md` 读取正文，沿用当前模式的工具集。新会话继续流程时再次调用。

## 5. 卡口与权限

- **卡口**：`ask_user_question` 一次可以发多个问题，每题带选项，推荐项放在第一个并在标签末尾加 `(Recommended)`，用户也可以自己输入。默认一直等到用户回答。`standard`、`ptc`、`cordis` 三个模式都挂了它。
- **提问的表现（已实测）**：显示成卡片，选项文字里的「（推荐）」显示成「推荐」标签，理由显示在选项下面。提问时用户看得到前面输出的方案正文。
- **读包内文件不审批**：默认权限预设是 `workspace-write`，审批策略是 `ask`。文件沙箱只限制写入、编辑、删除和移动，不限制读取。角色、模板、引用文件都在安装目录里，不在工作区内，读它们不触发审批，实测如此。
- **写流程文件**：流程文件写在工作区内的 `.coding-flow/` 下，按 `workspace-write` 的定义在可写范围里。
- **Git 命令**：默认权限下 Git 命令怎么审批还没测，联网的 `ls-remote`、`fetch`、`push` 尤其要看。
- **自动审查（已实测）**：权限选「自动审查」时，走流程没有出现审批。
- **换会话接着做（已实测）**：流程进行中换新会话，只说「接着做」，模型自己调起了 `start-flow`，重新请求确认之后才提交。

## 6. 工作流引擎（`workflow`）

标准模式挂了 `workflow` 工具：模型写一段 JavaScript 脚本，把工作扇出给多个子代理并返回最终结果，可以放到后台跑。官方自述要求只在用户明确要工作流或大规模多 agent 编排时使用，一两项委派用普通的 `subagent`。定位和 Claude Code Dynamic Workflows、Antigravity 的 `run_workflow` 相同，不承担交互卡口和主流程状态，核心编排留在主会话技能里。

## 7. 指令文件与 Hooks

- **指令文件**：宿主读业务项目里的 `AGENTS.md` 和 `CLAUDE.md`，从项目根到会话工作目录逐层加载。这是业务项目自己的规则，插件不往里写。
- **Hooks**：默认组合里没有 hook 相关的插件行。官方有一个运行 Claude 格式 `hooks.json` 的实验包，不随桌面端发布，要单独安装。方案不依赖 hook，不受影响。

## 8. 相对 Claude Code、Codex、Antigravity 的差异

相对 Claude Code：

1. 不读 `.claude-plugin/` 的清单和市场，装法是装一个包，不是加市场。
2. 没有插件角色。Claude Code 在清单的 `agents` 里声明 `roles/*.md`，这里靠任务消息让子代理先读角色正文。
3. 技能名没有 `coding-flow:` 前缀。

相对 Codex：

1. 后台子代理完工会唤醒空闲的主会话。
2. 默认模式下就有结构化提问，卡口不用降级成纯文本。
3. 同时在线的子代理默认上限是 8 个，Codex 默认最多 3 个同时跑。
4. 本地目录安装是软链接，改源码不用刷新缓存。

相对 Antigravity：

1. 两边都是从仓库地址或本地目录直接安装。Antigravity 整目录拷贝，这里从 Git 安装按 `files` 白名单取文件。
2. 两边都由通用子代理按任务消息先读角色正文来承载角色。Antigravity 用内置的 `self` 子代理，这里用 `subagent`。

## 9. 已实测与待实测

命令行已实测（本机 `dsh`，临时 `DSH_HOME`）：

- 仓库根从本地目录和 Git 地址两种来源装进 `web` profile 都成功。本地目录安装存成软链接依赖；Git 地址安装只带 `files` 白名单里的路径，外加 `package.json` 和 README。
- 插件行在宿主层处于活动状态，插件页能解析出标题、简介和图标。
- 标准模式的会话里，技能目录有全部共享技能，路径指向安装副本。
- 真实会话（默认权限 `workspace-write`、审批策略 `ask`）：模型用 `skill` 工具按裸名加载 `start-flow`，再读 `../../roles/tech-leader.md`，整个过程没有出现审批请求。
- 角色做成模式的接法能挂上：模式行和带白名单的委派工具行都处于活动状态，能用该模式建会话。方案没有采用。
- 命令行启动 `desktop` profile 被拒绝；桌面端没初始化过时，`dsh plugin --profile desktop` 报错并提示先启动一次再完全退出。

用真实模型已实测（从 GitHub 安装，在桌面端跑一般档、只做服务端接口的需求）：

- 桌面端「安装第三方插件」和命令行装到 `desktop` 都从 GitHub 安装成功，卸载再重装也执行过，见 §2。
- 技能正文里 `coding-flow:<技能名>` 带前缀的写法，模型自己换成了裸名，全部加载成功；跨技能目录的引用文件读得到，见 §3。
- 后台任务用 `subagent` 派给默认子代理，子代理自己读角色文件；做完自动唤醒主会话；返修和变更之后用 `send_message` 续派给原来的实例，见 §4。
- `ask_user_question` 显示成卡片，提问时看得到前面输出的方案正文；权限选「自动审查」时没有出现审批，见 §5。
- 换会话接着做：流程进行中换新会话说「接着做」，调起了 `start-flow`，重新请求确认之后才提交，见 §5。

待实测：

- 复杂档的流程。
- `dsh headless` 没有回答界面时停不停在卡口。
- 默认权限下 Git 命令的审批。
- 从 GitHub 私有仓库的 Git 地址安装。
- 桌面端 `desktop` profile 的模式和工具是否和 `web` 一致。本文的模式和工具清单取自 `web` profile 的组合结果。
- 新会话续接流程后，能否联系到旧会话派出的子代理。自述里联系无关的子代理树会报错。
- 项目或用户目录里有同名技能时的遮蔽表现，依据是技能注册表的优先规则，没有构造过撞名场景。
- 增删技能或改描述后技能目录的刷新时机，依据是注册表的缓存规则。

## 附录

- 官方仓库：<https://github.com/deepseek-ai/deepseek-harness>
- 随包文档：安装包里各 `@deepseek-ai/dsh-*` 包的 README，以及内置技能 `dsh-doc` 的引用文件
- 同类报告：[feasibility-claude-code.md](feasibility-claude-code.md)、[feasibility-codex.md](feasibility-codex.md)、[feasibility-antigravity.md](feasibility-antigravity.md)、[feasibility-copilot.md](feasibility-copilot.md)、[feasibility-cursor.md](feasibility-cursor.md)、[feasibility-grok.md](feasibility-grok.md)、[feasibility-opencode.md](feasibility-opencode.md)、[feasibility-pi.md](feasibility-pi.md)、[feasibility-qwen-code.md](feasibility-qwen-code.md)、[feasibility-qoder.md](feasibility-qoder.md)、[feasibility-workbuddy.md](feasibility-workbuddy.md)
- 方案文档：[plugin-plan.md](plugin-plan.md)；流程文件：[flow-schema.md](flow-schema.md)
