# 方案在 Claude Code 插件上的可行性

结论：方案的每个模块在 Claude Code 插件里都有对应机制，可以落地。需要改口径的一处是「前台任务」；`flow.yaml` 的并发写入在同一会话内实测没有丢更新，跨进程写入仍要加锁。Dynamic workflows 不适合承载核心编排，只适合三期的大规模并行场景。依据全部来自官方文档和本机实测，未确认的点单列在最后。

## 1. 逐项对照

| 方案要点                                                | Claude Code 机制                                                                                     | 可行性               | 说明                                                                                                                                                                                                              |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| tech-leader 是主会话身份                                | 调用 `start-flow` 时读取 `agents/tech-leader.md` 正文；可选 `claude --agent coding-flow:tech-leader` | 可行                 | 不用 hook，流程结束后由 `start-flow` 释放；插件根 `settings.json` 的 `agent` 键已被 `validate` 提示弃用且后续将停止应用，插件不再提供；职责以消息注入方式生效，不替换系统提示，遵循程度在验证 `start-flow` 时确认 |
| 五种后台角色                                            | 插件 `agents/<name>.md`                                                                              | 可行                 | 字段见 §2                                                                                                                                                                                                         |
| 后台任务派出不等                                        | Agent 工具 + 完工通知                                                                                | 可行                 | 交互会话里子代理默认全在后台                                                                                                                                                                                      |
| 前台任务做完才往后                                      | tech-leader 派出后等完工通知再继续                                                                   | 可行，改口径         | 见 §3                                                                                                                                                                                                             |
| `ref` 等待：目标完成后结果送达                          | SendMessage 续跑已停下的子代理                                                                       | 可行                 | 运行中送达时序未确认，见 §4                                                                                                                                                                                       |
| 五个卡口用 AskUserQuestion                              | 主会话可用                                                                                           | 可行，已实测         | 子代理没有这个工具；`-p` 下工具根本不存在，见 §5                                                                                                                                                                  |
| 执行者各写自己的 `status`                               | 子代理有 Write / Edit                                                                                | 可行，已实测         | 同会话内各改各行没丢更新；跨进程写入要加锁，见 §6                                                                                                                                                                 |
| 技能引用模板                                            | `${CLAUDE_PLUGIN_ROOT}` 在插件技能正文里替换                                                         | 可行                 | 不想用宿主变量就把模板放进技能目录                                                                                                                                                                                |
| 数据边界 hook 改写入参                                  | PreToolUse 的 `hookSpecificOutput.updatedInput`                                                      | 可行                 | 对子代理的工具调用同样生效                                                                                                                                                                                        |
| 跨会话恢复                                              | SessionStart hook 在 startup / resume / compact 时注入                                               | 可行                 | 插件不能贡献 CLAUDE.md 或 rules                                                                                                                                                                                   |
| `templates/`、`scripts/`、`tests/`、`hooks/` 非标准目录 | 不被识别也不被拒绝                                                                                   | 可行，已实测         | `claude plugin validate --strict` 通过                                                                                                                                                                            |
| Dynamic workflows 承载编排                              | 插件 `workflows/*.js`                                                                                | 不适合核心，适合增强 | 见 §8                                                                                                                                                                                                             |

## 2. 角色：插件 agent 能写什么

插件 agent 的 frontmatter 支持 `name`、`description`、`model`、`effort`、`maxTurns`、`tools`、`disallowedTools`、`skills`、`memory`、`background`、`omitClaudeMd`、`isolation`、`color`。不支持 `hooks`、`mcpServers`、`permissionMode`、`initialPrompt`，写了被忽略。

对方案的影响：

- 角色正文只存一份在技能里、agent 文件做薄壳的做法成立：`skills` 字段会在启动时把指定技能全文注入。
- `memory` 取 `user` / `project` / `local`。实测：`memory: project` 的插件 agent 存在 `<项目根>/.claude/agent-memory/<插件名>-<agent名>/MEMORY.md`，纯文本；记忆按 agent 类型存，不按实例或会话存，跨会话的新实例能读到旧实例写的内容，同一会话并发的多个实例读写的也是同一份文件。`MEMORY.md` 在实例启动时注入系统提示，是启动那一刻的快照，启动后别的实例再写，已在跑的实例只能自己再读文件。写记忆就是普通 Write / Edit，没有锁。所以 engineer「写方案再实现」靠记忆接续能成立，但多个 engineer 实例会互相看到、互相改，任务私有的上下文要写进按任务区分的文件，不进 agent memory。
- tech-leader 作为主线程时，`tools` 白名单里派插件 agent 要写全名 `Agent(coding-flow:<agent名>)`。实测 `Agent(memo-probe:memo-agent)` 能派且确实限制类型；`Agent(memo-agent)` 不带前缀匹配不到，可派列表变空，到派发时才报错；裸写 `Agent` 不限制类型。一行里写多个全名的写法没测。
- `isolation: worktree` 会让子代理在临时工作树里干活，无改动自动清理。会写业务仓库的角色不要设它，否则 `flow.yaml` 和代码写进临时目录。
- tech-leader 作为主会话身份时，`initialPrompt` 不生效，开场要靠入口技能或 SessionStart hook。

## 3. 前台与后台：口径要改

交互会话默认开启 fork 模式，子代理不分前后台，全部在后台跑，Claude 不能要求前台执行；Agent 工具的 `run_in_background` 参数也被移除。完工结果以通知形式在后面的轮次到达。

所以方案里的「前台任务」在 Claude Code 上不是一个派发选项，而是 tech-leader 的行为：派出去之后，不做别的，等完工通知到了再往下走。「后台任务」则是派出去之后继续处理下一个任务。这与 `flow.yaml` 里 `background` 字段的语义完全一致，只是实现方式是「等不等通知」而不是「同步还是异步调用」。

默认流程里所有前台任务（聊需求、聊方案、draw-flow、聊 CR 方案、总结、commit）都是 tech-leader 自己做，不经过 Agent 工具，天然同步；test-fix 和 review-code-test 两个循环也是它的前台任务，但内部要派 tester、engineer、reviewer，每轮都是派出去等通知。

并发上限：一个会话同时跑的子代理默认最多 20 个，默认流程的峰值是 6 个，够用。子代理需要授权的工具调用会把提示冒到主会话并标明是哪个子代理在问。

`-p` 非交互下实测一致：同一条消息里的 6 个 Agent 调用按流式输出逐个启动、相邻约 1 到 2 秒，6 个确实同时在跑；不传 `run_in_background` 时默认后台启动，主会话等所有完工通知到齐才输出最终结果。后台子代理的 Bash 没被放行规则覆盖时直接被拒，不会挂起等人，而且顶层 `permission_denials` 不统计后台子代理的拒绝。

## 4. `ref` 等待：靠续跑实现

等待中的实例（联调等两个实现、前端等设计稿）的做法：实例做到需要目标结果的地方就结束本轮，回报「等 X」并把自己标成 `waiting`；tech-leader 收到目标任务的完工通知后，用 SendMessage 把结果发给这个实例，它在后台接着跑，上下文不丢。文档明确写了「向已完成的子代理发消息会让它在后台续跑，不需要重新派」。

向仍在运行的子代理发消息文档也允许，但送达时机没有说明，不要把「实例一边跑一边等消息」当成设计前提。

注意：子代理之间互发消息，被续跑的那个会向发消息的子代理回报，不回主会话。所以转结果只能由 tech-leader 做，这也是方案里「只有 tech-leader 派任务」的依据。

## 5. 卡口：只能在主会话

AskUserQuestion 在所有子代理里都被移除，即使写进 `tools` 也不行；`context: fork` 的技能跑在子代理里，同样不能用。五个卡口都挂在前台任务上，提问都由 tech-leader 在主会话发起；默认流程里五个卡口所在的任务都是 tech-leader 自己做的。这和方案一致。

无人值守时它不可用，而且比文档写的更干脆：实测 `-p` 下 AskUserQuestion 根本不在工具列表里，默认如此，`--allowedTools AskUserQuestion`、`--tools default`、`--input-format stream-json` 都加不回来；模型查不到这个工具，就改用文字提问然后正常结束，结果是 `is_error: false`、`terminal_reason: completed`，`permission_denials` 为空。调用方只看退出码看不出卡口没问成。所以流程不能在 CI 或 `-p` 里跑完整圈，这是设计上接受的；入口技能要先确认 AskUserQuestion 可用，不可用就停在卡口、不往下走。`askUserQuestionTimeout` 可以设 60s 到 10m 自动继续，但后台会话里计时器不启动。

## 6. `flow.yaml` 并发写入：同会话内没丢，跨进程要加锁

子代理有 Write 和 Edit，可以改业务仓库，受用户的权限规则约束。方案定的是每个执行者只改自己那条任务的 `status`。

实测结果和我原先的判断相反：同一个会话里并行派 6 个子代理，各用 Edit 把自己那行 `todo` 改成 `done`，3 轮都是 6/6，没有丢更新。其中 15 次 Edit 落在「自己读完之后、别的实例已经改过文件」的窗口里，全部成功且结果正确。原因是 Edit 按当前磁盘内容做 `old_string → new_string` 替换，不拿自己读到的旧快照整份覆盖；6 个子代理在同一个 Claude Code 进程里，写入是临时文件加 rename。

这个结论的前提很窄：同一个进程内、用 Edit 做局部替换、各改各的不重叠片段。脱离 Claude 的对照实验里，6 个 shell 进程同时写同一文件，不加锁 5 轮都只剩 1 条更新，加锁 5 轮都是 6 条。所以跨进程的写入（hook 脚本、外部脚本、两个会话同时跑）一定会互相覆盖。

结论：执行者用 Edit 改自己那行在当前实现下是安全的；加锁脚本 `scripts/flow-status.sh <任务> <状态>` 仍建议保留，用途改为兜住跨进程写入，并把执行者的改动约束在 `status` 一行。

## 7. 模板、hook、恢复、目录

**模板引用**。`${CLAUDE_PLUGIN_ROOT}` 在插件技能正文里会被替换成安装目录，这是官方写法；它不是环境变量，Bash 进程里读不到。方案约束技能正文不用宿主变量，那就放插件根 `templates/`，技能正文写 `../../templates/<名>.md`；Claude Code 和 Codex 都把 SKILL.md 里的相对路径按它所在目录解析，穿出技能目录这一层文档没有单独写明，属于模型按路径读文件的常规行为。技能被调用时 Claude 看到的「Base directory for this skill」是观察到的行为，文档没写。

**数据边界 hook**。PreToolUse 返回 `{"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "allow", "updatedInput": {...}}}` 即可改写入参后放行，`updatedInput` 替换整个入参对象，没改的字段也要带上。用户配置的 deny 和 ask 规则仍然生效。插件的 `hooks/hooks.json` 对子代理的工具调用同样生效，输入里带 `agent_id` 和 `agent_type`。插件 agent 自己不能带 hooks，所以这道门只能挂在插件级。

**跨会话恢复**。不用 hook：新会话里要继续流程时触发 `start-flow`，由它按当前分支找 `coding-flow/<需求名>/flow.yaml` 接着推进，tech-leader 职责随它一起加载。插件根的 CLAUDE.md 不会被加载，`.claude/rules` 也没有插件来源，别走这条路。

**目录与校验**。`skills/`、`agents/`、`hooks/hooks.json`、`workflows/`、`bin/`、`settings.json` 是被识别的；`scripts/`、`templates/`、`tests/` 只是约定，不被识别也不被拒绝，`validate --strict` 本地通过。注意 `agents/` 下的子目录会递归加载成 agent，模板不要放在那里。

**插件下发不了的东西**。插件 `settings.json` 只认 `agent` 和 `subagentStatusLine`（且 `agent` 键已被 `validate` 提示弃用、后续将停止应用，不能作为长期接管主会话的依赖），不能下发环境变量和权限 allow 规则。子代理写文件、调脚本需要的授权，由用户在自己的 settings 里配，或者用 auto 权限模式。README 要写清。

## 8. Dynamic workflows：做增强，不做核心

workflow 脚本是纯 JavaScript，能做的是 `agent()`、`parallel()`、`pipeline()`、`phase()` 这几件事，agent 可以指定插件里的 agent 定义并结构化返回。它做不到的正是方案的核心：

| 方案需要                       | workflow 能否                                                      |
| ------------------------------ | ------------------------------------------------------------------ |
| 中途向用户确认（卡口）         | 不能，官方明确「no mid-run user input」，要确认就拆成多个 workflow |
| 读写 `flow.yaml`               | 脚本不能访问文件系统，只有 agent 能写                              |
| 跨会话恢复                     | `resumeFromRunId` 只在同一会话有效                                 |
| 每轮 1 到 3 个串行子代理的循环 | 能做，但没有并行收益                                               |
| 用户不显式要求时自动启动       | 不在官方列出的 opt-in 路径里                                       |

官方两个插件的分工就是答案：入口、卡口、落盘在主会话的技能或命令里，workflow 只做只读、并行、结构化返回的大规模扇出。对应到本方案：

- 核心编排、九个节点、五个卡口、test 和 review 两个循环节点，全部留在主会话技能里。
- 三期可以把两类场景升级成 workflow：大仓库的多模块并行审查（reviewer 多实例加对抗复核），以及用户批准后的大批量同构改造。
- 插件里加 workflow 时要做可用性检查并给回退，Pro 计划要在设置里打开 Dynamic workflows，`-p` 下要有 `Workflow(<插件>:<名>)` 的 allow 规则。

这与路线图里「workflow 只做增强，核心流程不依赖它」的既定方向一致。

## 9. 已实测与待实测

已实测（`-p` 非交互、本机）：主会话按插件 agent 跑；非标准目录过 `validate --strict`；同名实例共享 `memory` 且启动时是快照；同会话 6 个子代理并发 Edit 不丢更新，跨进程不加锁会丢；`-p` 下 AskUserQuestion 不存在且会话照常 success；`tools` 白名单要写 `Agent(<插件>:<agent>)` 全名；validate 提示插件 agent 键已弃用（--strict 下仍通过）。

待实测：

- 向运行中的子代理 SendMessage，消息何时送达。
- 多个实例同时写同一份 agent memory。
- `tools` 一行里写多个 `Agent(<插件>:<agent>)` 的语法。
- `--agent` 在交互会话里的表现。
- 用 Write 整份重写、或两个实例改同一段文本时的并发表现。

## 10. 对方案的三处调整

1. **前台任务**：交付总结改由 tech-leader 自己写之后，默认流程的前台任务全部是 tech-leader 自己做的，不存在「派出后等」的前台任务；「派出后等完工通知」只发生在两个循环技能内部。
2. **加锁脚本保留**：执行者改 `status` 统一调 `scripts/flow-status.sh`，降低跨进程竞态，并把改动约束在一行。
3. **模板放插件根 `templates/`**：技能正文用 `../../templates/<名>.md` 引用，不用 `${CLAUDE_PLUGIN_ROOT}`。

另加两条实现约束：入口技能先确认 AskUserQuestion 可用，不可用就停在卡口；tech-leader 的 `tools` 白名单写 `Agent(coding-flow:<agent名>)` 全名。

## 附录

- 官方文档：<https://code.claude.com/docs/en/plugins>、<https://code.claude.com/docs/en/plugins-reference>、<https://code.claude.com/docs/en/sub-agents>、<https://code.claude.com/docs/en/hooks>、<https://code.claude.com/docs/en/skills>、<https://code.claude.com/docs/en/workflows>
- 本机官方插件示例：`~/.claude/plugins/marketplaces/claude-plugins-official/plugins/code-modernization/`、`claude-security/`
- 方案文档：[plugin-plan.md](plugin-plan.md)；流程文件：[flow-schema.md](flow-schema.md)
