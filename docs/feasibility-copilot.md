# 方案在 GitHub Copilot 上的可行性

结论：技能、角色、多 agent 派发和结构化提问在 Copilot 里都有对应机制，后台子代理完工会唤醒主会话，核心流程不用降级。要按它的规则来的有三处：前台派出的子代理之后续不了，返修要找回原实例就得用后台派；插件角色当子代理时默认读不到业务项目的指令文件；子代理没有提问工具，卡口只能由主会话问。清单单独放在 `.github/plugin/`。依据来自命令行自述、官方文档和本机实测。实测用离线模式把模型请求指到本机的假服务，假服务按剧本回工具调用，看到的是真实的请求体和工具返回；真实模型自己会怎么选没有测，这类点单列在最后。

「Copilot」指命令行 `copilot`。桌面端内置同一套命令行程序，结论通用。VS Code 里的 Copilot 是另一套加载代码，和插件有关的差异见 §8。

## 1. 逐项对照

<!-- prettier-ignore -->
| 方案要点 | Copilot 机制 | 可行性 | 说明 |
| --- | --- | --- | --- |
| tech-leader 是主会话身份 | 调用 `start-flow` 时读取 `roles/tech-leader.md` 正文 | 可行 | 从 GitHub 安装的副本免审批可读，本地目录注册的市场要审批，见 §5 |
| 六种岗位角色定义 | 清单 `agents` 指向 `roles/` 目录，注册为 `coding-flow:<角色名>` | 可行，已实测 | 见 §2 |
| 后台任务派出不等、完工唤醒 | `task` 的 `mode: background`，完成后通知并唤醒主会话 | 可行，已实测 | 系统提示默认让模型用前台，派发时写明 |
| 前台任务做完才往后 | 主会话自己做，不派子代理 | 可行 | 阻塞式的 `mode: sync` 方案不用，这样派出的实例之后续不了，见 §4 |
| `wait` 等待：等的任务完成后接着派给原实例 | `write_agent` 给实例发后续消息 | 可行，有条件 | 只对后台派出的实例有效，要用实例 ID |
| 多实例并发 | 并发上限跟着套餐走，从 2 到 32 | 可行，看套餐 | 空闲的实例不占名额，超出直接拒绝，见 §4 |
| 流程文件只由主会话读写 | 子代理和主会话共用工作目录 | 可行 | 只有一个写入方，不需要加锁 |
| 卡口向用户提问 | 主会话的 `ask_user` | 可行 | 子代理没有这个工具，`copilot -p` 下也没有，见 §5 |
| 技能与模板相对路径 | 技能正文注入时带技能目录的绝对路径和目录里的文件清单 | 可行 | 相对路径不会自动解析，由模型拼成绝对路径，见 §3 |
| 技能互调 | `skill` 工具，带前缀和不带前缀的名字都能加载 | 可行，已实测 | 正文保持 `coding-flow:<技能名>` 的写法 |
| 跨会话靠 `state.yaml` 恢复 | 新会话里触发 `start-flow`，按当前分支找 `state.yaml` | 可行 | 恢复原会话时旧实例还能续，全新会话里找不到 |
| 插件清单与分发 | `.github/plugin/` 下的插件清单和市场清单，`copilot plugin marketplace add` 加 `install` | 可行，已实测 | 见 §2 |
| 编排引擎 | `/fleet` 让主会话拆待办、并行派子代理 | 不适合核心 | 提示词层面的并行，不保证顺序和卡口，见 §6 |

## 2. 插件清单、市场与安装

- **清单查找顺序**：插件清单依次找 `.plugin/plugin.json`、根 `plugin.json`、`.github/plugin/plugin.json`、`.claude-plugin/plugin.json`，市场清单依次找根 `marketplace.json`、`.plugin/`、`.github/plugin/`、`.claude-plugin/` 下的同名文件，各取第一个找到的。前两处仓库都不放，根 `plugin.json` 会被 Codex 优先加载，所以清单落在 `.github/plugin/`。
- **两份清单成对放**：查找按文件逐个进行，少哪一份就用回 `.claude-plugin/` 的那份，不报错。
- **只靠 `.claude-plugin/` 的效果**：市场能加，技能和角色都能加载。`.github/plugin/` 这份只写 Copilot 认的字段。
- **认哪些字段**：
  - 插件清单按官方文档的字段表，认 `name`（必填）、`description`、`version`、`author`、`homepage`、`repository`、`license`、`keywords`、`category`、`tags`、`skills`、`agents`、`commands`、`hooks`、`mcpServers`、`lspServers`、`extensions`。没有图标和显示名字段。
  - 市场清单顶层认 `name`、`owner`、`plugins`、`metadata`，条目认 `name`、`source`、`description`、`author`、`category`、`tags`。
  - 插件清单不校验类型，字段写错也照样安装成功。市场清单严格校验，认识的字段类型写错就报错。
- **`agents` 写目录或文件都行**：目录字符串、文件数组都能加载出角色。角色的引用名是 `coding-flow:<角色名>`。
- **技能有两个名字**：发给模型的技能清单里是不带前缀的名字，用户输入的斜杠命令是 `/coding-flow:<技能名>`。
- **安装**：`copilot plugin marketplace add huang-hee/coding-flow` 后执行 `copilot plugin install coding-flow@coding-flow`。把仓库、Git 地址或本地目录直接交给 `install` 的写法已经标了弃用。命令见 [README](../README.md#安装)。
- **从 GitHub 安装是复制一份**：副本在 `~/.copilot/installed-plugins/<市场名>/<插件名>/`，整仓复制，安装登记里记着来源的提交号。
- **本地目录注册的市场直读源码**：不复制，改动在下一次会话生效。本地路径即使以 `.git` 结尾也按目录处理，`git://`、`file://` 开头的地址被当成相对路径；Git 来源要写 `owner/repo` 或 HTTP 地址。
- **更新**：`copilot plugin update coding-flow@coding-flow` 更新插件，`copilot plugin marketplace update coding-flow` 只刷新市场的插件目录。自己加的市场默认不随会话启动自动更新，要在用户级 `settings.json` 的 `extraKnownMarketplaces.<市场名>` 里写 `"autoUpdate": true`，写在仓库级设置里不算。版本号不变时 `update` 能不能拿到新提交，列入待实测。
- **移除市场**：还装着它的插件时会拒绝，先卸载插件，或者加 `--force` 连插件一起卸。
- **本地验证的隔离**：`COPILOT_HOME` 换掉配置、市场登记和安装目录。缓存在另一个目录，不跟着 `COPILOT_HOME` 走，从 GitHub 加市场时会在那里留一份市场缓存；要连缓存一起隔离，再设 `COPILOT_CACHE_HOME`。
- **提交检查**：`.scripts/check.mjs` 检查两份清单成对、`name` 和 `version` 与共享插件一致、组件路径存在、市场条目只有一个并指向仓库根。

## 3. 技能

- **加载**：模型用 `skill` 工具，参数只有技能名。工具返回一句加载成功，正文随后作为一条用户消息注入。
- **带技能目录的绝对路径**：注入内容的开头是 `Base directory for this skill: <绝对路径>`，后面列出目录里其他文件的绝对路径。
- **相对路径不会自动解析**：正文里的 `./templates/x.md` 直接拿去读，是按工作目录找的，会报文件不存在，要由模型用上面那个目录拼成绝对路径。`${CLAUDE_PLUGIN_ROOT}`、`${CLAUDE_SKILL_DIR}` 这类变量在正文里原样保留，不替换。
- **带前缀和不带前缀的名字都能加载**：`coding-flow:write-file` 和 `write-file` 在主会话、子代理里都能对上，技能正文保持带前缀的写法不用改。
- **frontmatter**：认 `name`、`description`、`argument-hint`、`allowed-tools`、`user-invocable`、`disable-model-invocation`，`description` 上限 1024 个字符。
- **`allowed-tools` 先不要依赖**：文档说技能声明的工具会自动放行，`copilot -p` 下试了几种写法都没有放行，交互模式没试。仓库里 `flow-commit`、`flow-switch-branch`、`write-file`、`update-file` 写了这个字段，在 Copilot 上先按要审批算。
- **技能清单没有截断**：全部技能的描述都完整发给模型。
- **压缩后按预算保留技能正文**：摘要后面附上这场会话调起过的技能，最近用的保留全文，放不下的只留路径并提示重新调起。一场会话里加载三个技能时全部保留；一口气加载十个时有三个只剩路径，其中有 `start-flow`。预算的数值没查到。

## 4. 角色与多 Agent

- **派发工具是 `task`**：`agent_type` 填 `coding-flow:<角色名>`，`prompt` 是任务消息，`mode` 取 `sync` 或 `background`。配套的 `list_agents`、`read_agent`、`write_agent` 用来查实例、取结果、发后续消息。
- **子代理的系统提示就是角色正文**：整份替换默认提示，不带主会话的对话历史，任务消息要自带全部上下文。子代理有 `skill` 和 `task`，能调起插件技能。
- **前台**：`sync` 阻塞到子代理结束，工具返回就是它最后的输出，不带实例 ID。
- **后台**：`background` 立即返回实例 ID。完成后主会话收到一条通知并起新一轮，运行时自动附上一次 `read_agent` 的结果；主会话已经把话交还用户、处于空闲时也会被唤醒。系统提示默认让模型用前台，要后台派就在派发时写明。
- **续跑只对后台派出的实例有效**：后台实例做完后停在空闲状态，`write_agent` 给它发消息，它带着原来的上下文接着做，做完再通知一次。前台派出的实例发不进去，报 `write_agent only supports background agents`。方案里等的任务完成后接着派、返修追加轮次、答复中途交回都要找回原实例，派给实例的任务全部用后台派。
- **实例只认 ID**：`write_agent` 用派发时起的名字找不到实例，ID 可以用 `list_agents` 查。给还在跑的实例发消息不会打断它，消息在它下一次请求模型之前插进去。方案在内容有变动、写着它的那一轮正在跑时用这一条。
- **并发上限跟着套餐走**：官方文档列的默认值是 Free 和 Education 2、Pro 和 Pro+ 4、Max 8、Business 16、Enterprise 和按量计费 32。超出直接拒绝，不排队。空闲的实例不占名额。套餐低时，同时在跑的后台任务数受这个限制，派不成的轮次 `start-flow` 按中断处理，继续时再派。
- **嵌套**：子代理能再派子代理，深度上限实测是 4；官方文档同一页一处写 6、一处写 4。方案只由主会话派发，用不到。
- **工作目录共用**：子代理和主会话在同一个目录，`task` 没有隔离工作区的参数。
- **角色 frontmatter**：`description` 必填，另外认 `name`、`tools`、`model`、`reasoning-effort`、`skills`、`hooks`、`mcp-servers`、`include-custom-instructions` 等字段，不认识的字段忽略并告警。不写 `tools` 就是全部工具。

## 5. 卡口与权限

- **提问工具 `ask_user`**：一次调用是一张表单，每个字段一题，可以放多题。字段支持单选、多选、是否、文本和数字，单选、多选允许用户自己填。没有「推荐项」字段，推荐写进选项标题，或者设成默认值。
- **只有主会话能问**：子代理的工具里没有 `ask_user`。方案的卡口本来就在主会话。
- **`copilot -p` 下没有提问工具**：系统提示要求不要停下来提问。autopilot 模式下提问会被自动答成用户不在，由模型自己往下猜。走流程要在交互会话里。
- **读文件**：默认只能访问工作目录和系统临时目录。从 GitHub 安装的副本，整个插件目录可以直接读，`roles/tech-leader.md` 免审批。本地目录注册的市场不一样：已加载技能的目录免审批，`roles/` 下的文件要审批，`copilot -p` 下直接被拒。本地验证时加 `--add-dir <仓库>/roles`。
- **写文件和 Git 命令**：写文件、`git switch`、`git commit`、`git fetch`、`git push` 默认都要审批，`git status`、`git log` 这类只读命令自动放行。交互模式里可以选只放行这一次，或者这个仓库以后不再问。
- **`copilot -p` 下要审批的调用直接被拒**，会话继续往下走。放行用 `--allow-tool`，比如 `--allow-tool=write --allow-tool='shell(git:*)' --deny-tool='shell(git push)'`，拒绝规则优先于所有放行。`--allow-all-tools` 不含路径权限。
- **子代理的审批弹在主会话界面**：后台子代理写文件时，主会话弹出确认，批准后它继续。子代理的权限继承主会话，不能自己提升。
- **提交署名**：Copilot 默认要求模型在提交信息里加一行 `Co-authored-by`，设置 `includeCoAuthoredBy: false` 可以关。它和 `flow-commit` 自己写的署名会不会重复，列入待实测。

## 6. 编排机制

- **`/fleet`**：让主会话把任务拆成待办、把互不依赖的并行派给子代理、再汇总回同一场对话。它是提示词层面的并行，不保证顺序，也没有卡口。方案的流程用 `skill` 加 `task` 就能表达，不依赖它。
- **会话自带的待办表**：模型可以往里记待办和依赖，只在当前会话里可见，代替不了业务仓库里的 `state.yaml`。
- **dynamic workflows**：需要实验模式，还要求按量计费一类的套餐，不作依赖。

## 7. Hooks 与指令文件

- **插件 hook 的默认位置**：插件根的 `hooks.json` 和 `hooks/hooks.json`，清单的 `hooks` 字段可以另指。
- **Claude Code 格式的 `hooks/hooks.json` 会被自动加载并执行**：清单不写 `hooks` 也一样，输入是 Claude Code 的字段写法，环境里有 `CLAUDE_PLUGIN_ROOT`。输出不完全兼容：`SessionStart` 里 Claude Code 的 `hookSpecificOutput.additionalContext` 进不了上下文，要写成顶层的 `additionalContext`；`UserPromptSubmit` 打印的纯文本也不注入。
- **仓库现在没有会被它读到的 hook 文件**。接 hook 时要留意，仓库根的 `hooks.json` 是 Copilot 的默认位置，放了会被 Copilot 一起加载。这一条依据官方文档，根文件没有实测。
- **指令文件**：主会话加载 Git 根和当前目录的 `AGENTS.md`、`CLAUDE.md`、`GEMINI.md`、`.github/copilot-instructions.md`，以及 `.claude/rules/`、`.github/instructions/` 下的规则。子目录里的指令文件和带匹配条件的规则，读到那个目录或匹配的文件后才加进来。
- **插件角色当子代理时默认收不到这些指令文件**：角色 frontmatter 写了 `include-custom-instructions: true` 才有。业务项目的规范写在这些文件里，后台角色要按规范做事，要么加这个字段，要么由任务消息把规则带过去。

## 8. 桌面端与 VS Code

- **桌面端**是宿主壳，内置同一套命令行程序，配置目录和独立命令行是同一个 `~/.copilot`。清单查找、角色加载的实测结果和命令行一样。界面里派发插件角色、提问的实际表现没有测。
- **桌面端的新会话可以开在新的 worktree 里**。流程的分支切换和 `.coding-flow/` 落在哪个目录跟着这个选择走，列入待实测。
- **VS Code 的插件清单读 `.claude-plugin/plugin.json`**：它的查找顺序里 `.claude-plugin/` 排在 `.github/plugin/` 前面。市场清单读的是 `.github/plugin/marketplace.json`。在设置 `chat.plugins.marketplaces` 里加上 `huang-hee/coding-flow`，或者用命令面板的 `Chat: Manage Plugin Marketplaces` 添加。
- **VS Code 的派发分两套**：按官方文档，Copilot harness 用和命令行一样的 `task`；Local harness 用 `runSubagent`，每次调用没有状态、不能续跑。走流程要用前一套。
- **VS Code 对技能名的要求**：`name` 要是不带前缀的 kebab-case，否则不加载也不提示。仓库的技能名符合。
- VS Code 里插件角色能不能被点名派发、引用名是什么，未确认。

## 9. 相对 Claude Code 的差异

1. 清单另放在 `.github/plugin/`，VS Code 的插件清单仍读 `.claude-plugin/`。
2. 前台派出的子代理续不了，要续的任务用后台派。
3. 插件角色当子代理时默认读不到业务项目的指令文件。
4. 并发上限跟着套餐走，最低的套餐同时只能跑两个。
5. 自己加的市场默认不自动更新。
6. 本地目录注册的市场直读源码，读 `roles/` 要审批；从 GitHub 安装的副本不用。
7. 仓库根的 `hooks.json` 和 `hooks/hooks.json` 都是默认的 hook 位置。

## 10. 已实测与待实测

已实测（本机 `copilot` 命令行，临时的配置目录，模型请求指到本机假服务）：

- 本仓库目录加成市场、安装都成功，全部共享技能和六个 `coding-flow:<角色名>` 都加载出来。
- 从 GitHub 仓库加市场、安装、卸载、移除市场的命令都能执行，副本是整仓复制。
- `task` 派给插件角色：子代理的系统提示是角色正文，能用 `skill` 调起插件技能，带前缀和不带前缀的名字都行。
- 后台派发立即返回实例 ID，完成后通知并唤醒空闲的主会话；`write_agent` 续跑保留原来的上下文；前台派出的实例续不了。
- 并发超过上限、嵌套超过 4 层时直接报错。
- 恢复原会话后旧实例还能续，全新会话里找不到。
- 子代理没有 `ask_user`；`copilot -p` 下没有提问工具，要审批的调用被拒。
- 读文件、写文件和 Git 命令的审批规则，`--allow-tool`、`--deny-tool`、`--add-dir` 的效果。
- 插件角色当子代理时收不到指令文件，加了 `include-custom-instructions: true` 后收到。
- Claude Code 格式的 `hooks/hooks.json` 被自动加载并执行，用的是另一个测试插件。
- 压缩后技能正文的保留情况。

待实测，要起真实模型会话或者登录账号：

- 真实模型按技能的指引会不会用后台模式派发。
- 登录后的并发上限和嵌套深度是否和官方文档一致。
- 空闲实例在长会话里会不会过期，会话中断时还在跑的实例恢复后是什么状态。
- 版本号不变时 `copilot plugin update` 能不能拿到新提交。
- `ask_user` 承载卡口的实际表现，以及 `deep-discuss` 连续多轮提问时模型会不会每轮都用它。
- `allowed-tools` 在交互模式里是否生效。
- 提交署名和 `flow-commit` 的署名会不会重复。
- 桌面端界面里派发插件角色、提问的表现，新会话开在 worktree 时流程文件落在哪。
- VS Code 里插件角色能否被派发。

## 附录

- 命令行自述：`copilot help` 列出的各个主题，插件、技能、角色、权限、配置各有一篇
- 官方文档：<https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference>、<https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference>、<https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/plugins-marketplace>、<https://docs.github.com/en/copilot/concepts/customizations/plugins>、<https://docs.github.com/en/copilot/reference/hooks-reference>、<https://docs.github.com/en/copilot/how-tos/github-copilot-app/customize-github-copilot-app>、<https://code.visualstudio.com/docs/copilot/customization/agent-plugins>
- 同类报告：[feasibility-claude-code.md](feasibility-claude-code.md)、[feasibility-codex.md](feasibility-codex.md)、[feasibility-antigravity.md](feasibility-antigravity.md)、[feasibility-deepseek-harness.md](feasibility-deepseek-harness.md)、[feasibility-cursor.md](feasibility-cursor.md)、[feasibility-grok.md](feasibility-grok.md)、[feasibility-opencode.md](feasibility-opencode.md)、[feasibility-pi.md](feasibility-pi.md)、[feasibility-qwen-code.md](feasibility-qwen-code.md)、[feasibility-qoder.md](feasibility-qoder.md)、[feasibility-workbuddy.md](feasibility-workbuddy.md)
- 方案文档：[plugin-plan.md](plugin-plan.md)；流程文件：[flow-schema.md](flow-schema.md)
