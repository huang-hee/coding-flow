# 方案在 Claude Code 插件上的可行性

结论：方案的每个模块在 Claude Code 插件里都有对应机制，可以落地。「前台任务」都由主会话自己做，派给子代理的全部是后台任务；流程文件 `state.yaml` 只由主会话读写，不需要加锁，并发写入的实测结果留在 §6。Dynamic workflows 不适合承载核心编排，只适合三期的大规模并行场景。依据全部来自官方文档和本机实测，未确认的点单列在最后。

## 1. 逐项对照

<!-- prettier-ignore -->
| 方案要点 | Claude Code 机制 | 可行性 | 说明 |
| --- | ---- | --- | --- |
| tech-leader 是主会话身份 | 调用 `start-flow` 时读取 `roles/tech-leader.md` 正文；可选 `claude --agent coding-flow:tech-leader` | 可行 | 不用 hook，流程走完、暂停、终止或中断时由 `start-flow` 在返回前释放；插件根 `settings.json` 的 `agent` 键已被 `validate` 提示弃用且后续将停止应用，插件不再提供；职责以消息注入方式生效，不替换系统提示，遵循程度在验证 `start-flow` 时确认 |
| 五种后台角色 | 清单显式引用 `roles/<name>.md` | 可行 | 字段见 §2 |
| 后台任务派出不等 | Agent 工具 + 完工通知 | 可行 | 交互会话里子代理默认全在后台 |
| 前台任务做完才往后 | 主会话自己做，不派子代理 | 可行 | 见 §3 |
| `wait` 等待：等的任务完成后接着派给原实例 | SendMessage 续跑已停下的子代理 | 可行 | 在跑的实例也能发，下一个工具轮次送达，见 §4 |
| 卡口用 AskUserQuestion | 主会话可用 | 可行，已实测 | 子代理没有这个工具；`-p` 下工具根本不存在，见 §5 |
| 流程文件只由主会话读写 | 主会话用 Write / Edit 读写，派出去的实例不碰这份文件 | 可行 | 只有一个写入方，不需要加锁；子代理并发写同一份文件的实测见 §6 |
| 技能引用模板 | 模板放在 `skills/start-flow/templates/`，按技能基准目录定位 | 可行 | 不用宿主变量，见 §7 |
| 跨会话恢复 | 新会话里触发 `start-flow`，按当前分支找 `state.yaml` | 可行 | 不用 hook，见 §7；插件不能贡献 rules |
| `roles/`、`code/`、`docs/`、`tests/` 这些非标准目录 | 不被识别也不被拒绝 | 可行，已实测 | `claude plugin validate --strict` 通过 |
| Dynamic workflows 承载编排 | 插件 `workflows/*.js` | 不适合核心，适合增强 | 见 §8 |

## 2. 角色：插件 agent 能写什么

插件 agent 的 frontmatter 支持 `name`、`description`、`model`、`effort`、`maxTurns`、`tools`、`disallowedTools`、`skills`、`memory`、`background`、`omitClaudeMd`、`isolation`、`color`。不支持 `hooks`、`mcpServers`、`permissionMode`、`initialPrompt`，写了被忽略。

对方案的影响：

- 角色正文只存一份在 `roles/<角色>.md`，由清单的 `agents` 引用。`skills` 字段会在启动时把指定技能全文注入，角色不写它：用哪个技能由任务说明写明，实例自己调。
- `memory` 取 `user` / `project` / `local`。实测：`memory: project` 的插件 agent 存在 `<项目根>/.claude/agent-memory/<插件名>-<agent名>/MEMORY.md`，纯文本；记忆按 agent 类型存，不按实例或会话存，跨会话的新实例能读到旧实例写的内容，同一会话并发的多个实例读写的也是同一份文件。`MEMORY.md` 在实例启动时注入系统提示，是启动那一刻的快照，启动后别的实例再写，已在跑的实例只能自己再读文件。写记忆就是普通 Write / Edit，没有锁。多个 engineer 实例会互相看到、互相改，所以角色不写 `memory`：任务要用的内容写在任务说明里，同一件事后面的轮次接着派给原来的实例。
- tech-leader 作为主线程时，`tools` 白名单里派插件 agent 要写全名 `Agent(coding-flow:<agent名>)`。实测 `Agent(memo-probe:memo-agent)` 能派且确实限制类型；`Agent(memo-agent)` 不带前缀匹配不到，可派列表变空，到派发时才报错；裸写 `Agent` 不限制类型。一行里写多个全名也生效，`Agent(p:a, p:b)` 和 `Agent(p:a), Agent(p:b)` 都行。本仓库的角色都不写 `tools`，用不到这条。
- `isolation: worktree` 会让子代理在临时工作树里干活，无改动自动清理。会写业务仓库的角色不要设它，否则代码和文档写进临时目录。
- tech-leader 作为主会话身份时，`initialPrompt` 不生效，开场靠入口技能 `start-flow`。

## 3. 前台与后台

交互会话默认开启 fork 模式，子代理不分前后台，全部在后台跑，Claude 不能要求前台执行；Agent 工具的 `run_in_background` 参数也被移除。完工结果以通知形式在后面的轮次到达。

方案里的「前台任务」不是一个派发选项，是 tech-leader 自己做的事：讨论、切分支、写总结、提交推送，不经过 Agent 工具，天然同步。派给子代理的全部是后台任务，派出去之后 tech-leader 接着做清单里的下一件前台任务；没有前台任务可做时，等一条完工通知再往下。`state.yaml` 里的 `background` 字段记的就是这个区别。

测试和 CR 的返修也这样走，没有单独的循环技能：tech-leader 处理返回，要修的给实现任务追加一轮，派给原来的后台实例，修完再给执行测试、CR 追加一轮。

并发上限：一个会话同时跑的子代理默认最多 20 个。方案里能同时跑的是写文档、出稿和每个项目一个的实现。两个项目、有页面时，复杂档最多 7 个（四份文档、出稿、两个实现）；一般档的文档写在同一份里、一次只写一个，最多 4 个，都够用。这两个数是按任务清单推算的，没有实测。子代理需要授权的工具调用会把提示冒到主会话并标明是哪个子代理在问。

`-p` 非交互下实测一致：同一条消息里的 6 个 Agent 调用按流式输出逐个启动、相邻约 1 到 2 秒，6 个确实同时在跑；不传 `run_in_background` 时默认后台启动，主会话等所有完工通知到齐才输出最终结果。后台子代理的 Bash 没被放行规则覆盖时直接被拒，不会挂起等人，而且顶层 `permission_denials` 不统计后台子代理的拒绝。

## 4. `wait` 等待：靠续跑实现

要等别的任务的活（对接等另一个项目的实现、前端调样式等设计稿）在流程文件里是同一个任务的后一轮：实例做完这一轮就返回，不用自己记状态；后一轮等的任务完成后，tech-leader 用 SendMessage 把这一轮的参数发给原来的实例，它在后台接着跑，上下文不丢。文档明确写了「向已完成的子代理发消息会让它在后台续跑，不需要重新派」。

中途交回也靠它：实例遇到定不了的问题，先做不受影响的部分，写明「不是最终返回」交回来；tech-leader 定了，或者问过用户之后，把答复发给同一个实例接着做。实例续不上的，比如换了会话，就新开一个，任务说明里带上已经做完的和这一轮要做的。

向仍在运行的子代理发消息也可以：消息先排队，在它下一个工具轮次送达，它接着做、不重做；它先做完了，就带着这条消息被续起来，再通知一次（这一种来自工具自述，没有实测）。所以返回可能是一次，也可能是两次，方案不依赖次数。方案只在一种情况下这么做：内容有变动，写着它的那一轮正在跑。消息发不出去就追加一轮，不要求实例一边跑一边等消息。

注意：子代理之间互发消息，被续跑的那个会向发消息的子代理回报，不回主会话。所以转结果只能由 tech-leader 做，这也是方案里「只有 tech-leader 派任务」的依据。

## 5. 卡口：只能在主会话

AskUserQuestion 在所有子代理里都被移除，即使写进 `tools` 也不行；`context: fork` 的技能跑在子代理里，同样不能用。方案的卡口都由 tech-leader 在主会话提问，后台实例要问的事交回来由它问，两边一致。

无人值守时它不可用，而且比文档写的更干脆：实测 `-p` 下 AskUserQuestion 根本不在工具列表里，默认如此，`--allowedTools AskUserQuestion`、`--tools default`、`--input-format stream-json` 都加不回来；模型查不到这个工具，就改用文字提问然后正常结束，结果是 `is_error: false`、`terminal_reason: completed`，`permission_denials` 为空。调用方只看退出码看不出卡口没问成。所以流程不能在 CI 或 `-p` 里跑完整圈，这是设计上接受的；入口技能写的是询问后等待回复，没有得到明确选择就停在卡口、不往下走。`askUserQuestionTimeout` 可以设 60s 到 10m 自动继续，但后台会话里计时器不启动。

## 6. `state.yaml` 写入：主会话一处写，不用加锁

子代理有 Write 和 Edit，可以改业务仓库，受用户的权限规则约束。方案定的是流程文件只由主会话读写，派出去的实例不碰这份文件，所以没有并发写入。下面是子代理并发写同一份文件的实测，以后有多方写入时用得上。

实测结果：同一个会话里并行派 6 个子代理，各用 Edit 把自己那行 `todo` 改成 `done`，3 轮都是 6/6，没有丢更新。其中 15 次 Edit 落在「自己读完之后、别的实例已经改过文件」的窗口里，全部成功且结果正确。原因是 Edit 按当前磁盘内容做 `old_string → new_string` 替换，不拿自己读到的旧快照整份覆盖；6 个子代理在同一个 Claude Code 进程里，写入是临时文件加 rename。

这个结论的前提很窄：同一个进程内、用 Edit 做局部替换、各改各的不重叠片段。脱离 Claude 的对照实验里，6 个 shell 进程同时写同一文件，不加锁 5 轮都只剩 1 条更新，加锁 5 轮都是 6 条。所以跨进程的写入（hook 脚本、外部脚本、两个会话同时跑）一定会互相覆盖。

结论：现在只有主会话写流程文件，不需要加锁。以后要让实例或别的进程也写这份文件，同一个会话内用 Edit 各改各行是安全的，跨进程的写入要加锁。

## 7. 模板、恢复与目录

**模板引用**。五份文档模板随 `start-flow` 技能分发。Claude Code 调用技能时会提供技能基准目录，从这个目录可定位 `./templates/<名>.md`，无需宿主变量。

**跨会话恢复**。不用 hook：新会话里要继续流程时触发 `start-flow`，由它按当前分支找 `.coding-flow/<分支名>/state.yaml` 接着推进，tech-leader 职责随它一起加载。`.claude/rules` 也没有插件来源，别走这条路。

**目录与校验**。角色定义放在 `roles/`。在 `.claude-plugin/plugin.json` 的 `agents` 中列出每个 `./roles/<name>.md`，宿主按 `coding-flow:<name>` 注册。严格校验要求路径以 `.md` 结尾。角色省略 `tools` 时使用默认工具集。

**插件下发不了的东西**。插件 `settings.json` 只认 `agent` 和 `subagentStatusLine`（且 `agent` 键已被 `validate` 提示弃用、后续将停止应用，不能作为长期接管主会话的依赖），不能下发环境变量和权限 allow 规则。子代理写文件、调脚本需要的授权，由用户在自己的 settings 里配，或者用 auto 权限模式。README 要写清。

## 8. Dynamic workflows：做增强，不做核心

workflow 脚本是纯 JavaScript，能做的是 `agent()`、`parallel()`、`pipeline()`、`phase()` 这几件事，agent 可以指定插件里的 agent 定义并结构化返回。它做不到的正是方案的核心：

<!-- prettier-ignore -->
| 方案需要 | workflow 能否 |
| --- | --- |
| 中途向用户确认（卡口） | 不能，官方明确「no mid-run user input」，要确认就拆成多个 workflow |
| 读写 `state.yaml` | 脚本不能访问文件系统，只有 agent 能写 |
| 跨会话恢复 | `resumeFromRunId` 只在同一会话有效 |
| 测试、CR 返修的来回 | 能做，但都是串行的，没有并行收益 |
| 用户不显式要求时自动启动 | 不在官方列出的 opt-in 路径里 |

官方两个插件的分工就是答案：入口、卡口、落盘在主会话的技能或命令里，workflow 只做只读、并行、结构化返回的大规模扇出。对应到本方案：

- 核心编排、任务清单、卡口、测试和 CR 的返修，全部留在主会话技能里。
- 三期可以把两类场景升级成 workflow：大仓库的多模块并行审查（reviewer 多实例加对抗复核），以及用户批准后的大批量同构改造。
- 插件里加 workflow 时要做可用性检查并给回退，Pro 计划要在设置里打开 Dynamic workflows，`-p` 下要有 `Workflow(<插件>:<名>)` 的 allow 规则。

这和[方案](plugin-plan.md)第 11 节的安排一致：workflow 放在三期，只做大仓库的多模块并行审查和批量同构改造。

## 9. 已实测与待实测

已实测（`-p` 非交互、本机）：主会话按插件 agent 跑；非标准目录过 `validate --strict`；同名实例共享 `memory` 且启动时是快照；同会话 6 个子代理并发 Edit 不丢更新，跨进程不加锁会丢；向运行中的子代理 SendMessage，在下一个工具轮次送达；`-p` 下 AskUserQuestion 不存在且会话照常 success；`tools` 白名单要写 `Agent(<插件>:<agent>)` 全名；validate 提示插件 agent 键已弃用（--strict 下仍通过）。

清单的 `agents` 数组逐项引用 `./roles/<name>.md` 时，隔离插件通过 `claude plugin validate --strict`，会话初始化按 `coding-flow:<name>` 列出角色。

待实测：

- 多个实例同时写同一份 agent memory。
- `--agent` 在交互会话里的表现。
- 用 Write 整份重写、或两个实例改同一段文本时的并发表现。

## 10. 对方案的三处调整

1. **前台任务**：讨论、写总结、提交推送都由 tech-leader 自己做，派给子代理的全部是后台任务，不存在「派出后等」的前台任务。
2. **流程文件只由主会话写**：派出去的实例不改流程文件，不需要加锁脚本。
3. **模板随 `start-flow` 分发**。仓库路径为 `skills/start-flow/templates/`，相对路径以 `start-flow/SKILL.md` 所在目录为基准。

另加一条实现约束：卡口没有得到用户的明确选择就停下，不往下走。

## 附录

- 官方文档：<https://code.claude.com/docs/en/plugins>、<https://code.claude.com/docs/en/plugins-reference>、<https://code.claude.com/docs/en/sub-agents>、<https://code.claude.com/docs/en/hooks>、<https://code.claude.com/docs/en/skills>、<https://code.claude.com/docs/en/workflows>
- 本机官方插件示例：`~/.claude/plugins/marketplaces/claude-plugins-official/plugins/code-modernization/`、`claude-security/`
- 同类报告：[feasibility-codex.md](feasibility-codex.md)、[feasibility-antigravity.md](feasibility-antigravity.md)、[feasibility-copilot.md](feasibility-copilot.md)、[feasibility-deepseek-harness.md](feasibility-deepseek-harness.md)、[feasibility-cursor.md](feasibility-cursor.md)、[feasibility-grok.md](feasibility-grok.md)、[feasibility-opencode.md](feasibility-opencode.md)、[feasibility-pi.md](feasibility-pi.md)、[feasibility-qwen-code.md](feasibility-qwen-code.md)、[feasibility-qoder.md](feasibility-qoder.md)、[feasibility-workbuddy.md](feasibility-workbuddy.md)
- 方案文档：[plugin-plan.md](plugin-plan.md)；流程文件：[flow-schema.md](flow-schema.md)
