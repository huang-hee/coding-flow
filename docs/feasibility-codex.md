# 方案在 Codex 上的可行性

结论：技能、模板、脚本、hooks、流程文件、多 agent 派发都有对应机制，Codex 能直接读 Claude Code 的市场和纯 Claude 格式插件；两处要降级：卡口不能稳定弹结构化提问，后台子代理完成不会唤醒空闲的主会话。另有一处要先配置：默认最多 3 个子代理同时跑，两个项目、有页面的需求会超出，跑流程前要调大并发上限。插件通过清单加载共享技能，角色职责集中维护在 `roles/`。后台任务由 `start-flow` 派给通用子 agent，任务说明前面带上角色正文。依据来自 OpenAI 官方文档、`openai/codex` 源码和本机 CLI 自述，未确认的点单列在最后。

「Codex」指用 ChatGPT 账号登录的 Codex CLI 和桌面 app。IDE 扩展不支持插件，ChatGPT 网页端不在讨论范围。

## 1. 逐项对照

<!-- prettier-ignore -->
| 方案要点 | Codex 机制 | 可行性 | 说明 |
| --- | --- | --- | --- |
| tech-leader 是主会话身份 | 调用 `start-flow` 时读取 `roles/tech-leader.md` 正文 | 可行 | 流程走完、暂停、终止或中断时，由 `start-flow` 在返回前释放 |
| 五种后台角色 | 通用子 agent 的任务说明前面带上 `roles/<角色>.md` 正文 | 可行，待实测 | 选哪个角色、续派给哪个子会话由 `start-flow` 的派发规则定，见 §4 |
| 前台任务做完才往后 | 主会话自己做，不派子代理 | 可行 | 讨论、写总结、提交推送都在主会话里 |
| 后台任务：派出不等，完成后通知 | 子代理异步跑，完成消息排队投递给父线程 | 有条件可行 | 只在主会话同一回合内收得到；回合交还用户后，要等下一次用户输入才读到 |
| `wait` 等待：等的任务完成后接着派给原实例 | `followup_task`；第一代工具集用 `send_input` | 可行，已实测 | 做完的实例保留上下文，直接接着派 |
| 多实例并发 | 默认最多 3 个子代理同时跑，可以在配置里调大 | 有条件可行 | 只数正在跑的；复杂档、两个项目的一般档会超过默认值，见 §4 |
| 流程文件只由主会话读写 | 子代理继承父会话沙箱和 cwd，可写工作区，但不碰流程文件 | 可行 | 没有子代理级 worktree 隔离；只有一个写入方，不需要加锁 |
| 卡口向用户提问 | `request_user_input` 只在 Plan 模式可用，`codex exec` 直接拒绝 | 有条件可行 | 第一版降级为纯文本列选项并结束回合 |
| 测试、CR 和返修由主会话派 tester / reviewer / engineer | SKILL.md + `spawn_agent` | 可行 | 技能正文要明确写派子 agent |
| 10 份 SKILL.md | `.agents/skills/` 等目录，插件 `skills/` | 可行 | 没有 `$ARGUMENTS` 和 `${CLAUDE_SKILL_DIR}`，和方案约束天然一致 |
| 跨会话靠 `state.yaml` 恢复 | `codex resume`、`codex fork`；新会话里触发 `start-flow`，按当前分支找 `state.yaml` | 可行 | 不用 hook，见 §7 |
| 读 Claude Code 的 `.claude-plugin/marketplace.json` | 清单发现顺序：根 `plugin.json` → `.codex-plugin/` → `.claude-plugin/` → `.cursor-plugin/` | 可行 | 本机已装两个纯 Claude 格式插件，skills、MCP、hooks 可用 |
| Codex 清单声明共享技能入口与展示信息 | `.codex-plugin/plugin.json`，市场共用 `.claude-plugin/marketplace.json` | 可行 | 直接引用共享 `skills/` |
| 企业集中分发 | 管理后台导入 GitHub 市场，每日同步 | 有条件可行 | 直接认 `.claude-plugin/marketplace.json`；含 MCP 的插件只限桌面；hook 脚本不随网页安装分发 |

## 2. 插件与市场

Codex 的插件清单发现顺序是根 `plugin.json`（Agent Plugins 格式）、`.codex-plugin/plugin.json`、`.claude-plugin/plugin.json`、`.cursor-plugin/plugin.json`。共享技能可直接使用 Claude 清单；本仓库用 Codex 适配清单声明共享技能入口与展示信息。

插件能打包的组件：`skills/`、`mcp.json`、`.app.json`、`hooks/hooks.json`（或清单 `hooks` 字段指向的 JSON）、`assets/`。清单结构里没有 `agents` 字段，Claude 插件的 `agents/` 和 `commands/` 目录不会被加载；官方给 Claude 插件作者的指引是把它们转成技能。

市场文件可以是仓库里的 `.agents/plugins/marketplace.json` 或 `.claude-plugin/marketplace.json`，`codex plugin marketplace add` 接本地路径、GitHub 仓库或 git URL，`codex plugin add <插件>@<市场>` 安装，安装后开新会话技能才可见。

两端共用 `.claude-plugin/marketplace.json`，市场条目的 `source: "./"` 指向仓库根。技能、角色与模板直接从源目录安装；`.codex-plugin/plugin.json` 通过 `skills` 引用共享技能。

## 3. 技能

技能发现目录从 cwd 的 `.agents/skills` 逐层向上到仓库根，再到 `~/.agents/skills`、`/etc/codex/skills`、插件 `skills/`，支持符号链接。插件技能带插件名前缀，是 `coding-flow:<技能名>`。frontmatter 必填 `name`、`description`；要禁止自动触发，在技能目录加 `agents/openai.yaml` 写 `policy.allow_implicit_invocation: false`，Claude Code 会忽略这个文件。

没有 `$ARGUMENTS` 这类占位，那是已弃用的自定义 prompt 才有；也没有 `${CLAUDE_SKILL_DIR}`。技能清单每条自带 SKILL.md 的绝对路径，系统提示要求相对路径按 SKILL.md 所在目录解析。这和方案「技能正文不用宿主变量、引用放技能目录内」的约束正好一致。

技能清单的上下文预算默认 2%，技能多时先缩描述再省略，和 Claude Code 的预算机制同类。

## 4. 多 agent

多 agent 工具有两代，用哪一代由所选模型决定，现在的主力模型用的都是第二代：`spawn_agent`（可指定模型、推理强度）、`followup_task`（给已有实例派下一轮，空闲的会开始新一轮，在跑的在下一个消息边界收到）、`send_message`（只送消息，不触发新一轮）、`wait_agent`（带超时）、`interrupt_agent`、`list_agents`。没有关闭和重新打开实例的工具，做完的实例一直可以接着派。少数模型还用第一代：`spawn_agent`、`send_input`、`resume_agent`、`wait_agent`、`close_agent`。`codex features list` 里 `multi_agent_v2` 显示为关，不代表用的是第一代。

自定义 agent 是 TOML 文件，放 `~/.codex/agents/` 或业务仓库 `.codex/agents/`（后者要项目被信任），必填 `name`、`description`、`developer_instructions`，可选模型和推理强度；沙箱、审批策略、MCP 写了也不生效，继承父会话。`/import` 能把 Claude 的 `.claude/agents/*.md` 转成这种 TOML。

共享角色定义位于 `roles/*.md`。`start-flow` 的派发规则是：首次创建通用子会话时，把所需角色的正文放在任务说明前面；同一个任务后面的轮次、中途交回的答复都发给原来的子会话，沿用已有上下文；内容有变动、写着它的那一轮正在跑时也给它发消息，发不出去就追加一轮；续不上的新开，重新带上角色正文、做完的内容和这一轮要做的。

本仓库的私有 `.codex/config.toml` 调用 `.scripts/refresh-codex-plugin-hook.mjs`，检查并刷新已安装、在当前项目启用的本地插件缓存。纯查询 Bash 跳过执行后检查。刷新在临时 Codex 配置下调用原生安装器，仅连接目标市场缓存，保留用户与项目的启用设置。也可运行 `npm run plugin:reload` 手动刷新。使用新会话验收插件更新，运行中的会话继续使用自己的配置快照。开发 hook 的审核遵循 [插件与 hook 文档](https://developers.openai.com/plugins/build/plugins#bundled-mcp-servers-and-lifecycle-hooks)。

三条要注意的：

1. **完成通知不唤醒空闲的主会话**。子代理完成时把消息排队给父线程，父线程在当前回合的下一次模型请求里能看到；但主会话一旦把话交还给用户，就要等用户下一次输入才读到。方案里「tech-leader 聊 CR 方案期间收到后台完工通知」在 Codex 上只能在一个长回合里成立，用户在这期间只能用 steer 插话。
2. **嵌套深度只在第一代工具集里限制为 1**（`agents.max_depth`）。第二代不看这个配置，子代理也能再派子代理。测试、CR 和返修都由主会话派，这是方案自己的约定，不依赖宿主来拦。
3. **默认最多 3 个子代理同时跑**（默认上限 4 个，含主会话）。只数正在跑的，做完的不占名额，超出时派发直接报错。两个项目、有页面的需求会超：复杂档最多同时跑 7 个（四份文档、出稿、两个实现）；一般档的文档写在同一份里、一次只写一个，最多 4 个。只有一个项目时，复杂档有页面最多 6 个，也会超。这几个数是按任务清单推算的，没有实测。`start-flow` 遇到派不成的轮次按中断处理，所以跑流程前要在 `~/.codex/config.toml` 的 `[agents]` 下把 `max_concurrent_threads_per_session` 调大，填的是子代理个数，两个项目时至少 7。第一代工具集默认 6 个，做完没关的也占名额。

## 5. 主会话身份与卡口

主会话职责随 `start-flow` 加载：调用即读取 `roles/tech-leader.md` 正文生效，新会话里要继续流程时同样触发它，流程完成、终止、暂停或者中断时由它在返回前释放，不用 hook。角色只定义通用职责，不包含流程步骤和状态存储规则；流程进度记在 `state.yaml` 里，由 `start-flow` 读写。

卡口的等价物是 `request_user_input`（1 到 3 题、每题 2 到 3 个选项、自动追加自由输入），但只在 Plan 模式可用；默认模式要开一个仍在开发中的开关；`codex exec` 直接拒绝。第一版的降级：卡口处由主会话用纯文本列出选项并结束回合，用户回复后继续；或在技能里提示用户先切 `/plan` 再问。

## 6. Hooks

事件覆盖 PreToolUse、PostToolUse、PermissionRequest、UserPromptSubmit、SessionStart（`source` 区分 startup / resume / clear / compact / fork）、SubagentStart、SubagentStop、Stop 等。PreToolUse 的输出协议和 Claude Code 同形：`{"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "allow", "updatedInput": {...}}}`；阻断用 `permissionDecision: deny` 或退出码 2 加 stderr。差别有三：`updatedInput` 只能配 `allow`，不支持 `ask`；Bash 和 `apply_patch` 的 `updatedInput` 必须含字符串 `command`；所有非托管 hook 必须由用户在 `/hooks` 里按哈希审核信任，改了要重审，插件 hook 同样。

插件 hook 命令能拿到 `PLUGIN_ROOT`、`PLUGIN_DATA`，以及兼容的 `CLAUDE_PLUGIN_ROOT`、`CLAUDE_PLUGIN_DATA`。

## 7. 文件、恢复、记忆

子代理继承父会话的沙箱、审批策略和 cwd，`workspace-write` 下可写工作区，没有子代理级 worktree 隔离。会话级 worktree 有（`codex --worktree`、`/worktree`），但 `spawn_agent` 没有这个参数。`state.yaml` 只由主会话读写，子代理不碰，不需要加锁。

恢复：`codex resume`、`codex exec resume --last`、`codex fork`；新会话里要继续流程时触发 `start-flow`，由它按当前分支找 `.coding-flow/<分支名>/state.yaml` 接着推进，不用 hook。

记忆：Codex 有跨会话记忆（`~/.codex/memories/`），是后台流水线从会话里抽取合并的生成物，官方明确不要当主控制面，也跳过子代理会话。不能拿它当流程状态，`state.yaml` 仍是唯一恢复源。方案另有几样过程记录（决策、没按方案执行的内容等）要按分支存进宿主的项目记忆，Codex 上怎么存、能不能读回未确认。

## 8. 分发

Plus、Pro、Business、Enterprise 账号都能用 CLI、技能、子代理、插件；API key 用插件受限；Free 和 Go 能否用 CLI 和插件未确认。企业管理员在后台导入 GitHub 市场，直接认 `.claude-plugin/marketplace.json`，每日同步，安装策略由管理员按角色设；含 MCP 的插件只在桌面可用；hook 脚本不随网页安装分发，要走设备管理。本地也能用系统级 `config.toml` 预置市场和插件，并限制允许的市场来源。

## 9. 相对 Claude Code 的差距

1. 插件支持共享技能入口，后台角色需要通过通用子 agent 消费角色正文。
2. 卡口没有默认模式下可用的结构化提问。
3. 后台子代理完成不唤醒空闲主会话。
4. 子代理无 worktree 隔离。
5. 技能没有参数占位，禁自动触发要额外文件。
6. 主会话没有「按某角色跑」的配置。
7. Hooks 要逐条审核信任。
8. 插件在 IDE 扩展不可用；企业导入只认 GitHub。
9. 项目层 `.codex/` 只在受信任项目生效。

## 10. 第一版在 Codex 上怎么降级

1. **卡口**：主会话纯文本列选项并结束回合，不依赖 `request_user_input`。
2. **后台通知**：主会话在一个调度回合内派出、做自己的事、`wait_agent` 收尾；不承诺「用户说话之间自动回报」。用户下一次输入后，`start-flow` 接着往下走时先处理已经返回、还没处理的轮次。
3. **agent 定义**：`roles/*.md` 是共享角色来源。后台角色的正文由 `start-flow` 派发任务时带上，主会话通过 `start-flow` 读取 tech-leader 正文。
4. **嵌套**：派发都由主会话做，不让子代理再派；和方案一致。
5. **技能传参**：不依赖 `$ARGUMENTS`。入口技能从用户消息和 `state.yaml` 读，派给子代理的参数按技能入参的顺序写在任务说明里。
6. **开发缓存刷新**：仓库私有配置可注册开发 hook，在启动和输入时同步检查，执行后异步检查。
7. **分发**：两端共用 `.claude-plugin/marketplace.json`，安装同一套源文件。Codex 清单单独声明技能入口与展示信息。
8. **并发**：跑流程前在 `~/.codex/config.toml` 的 `[agents]` 下调大 `max_concurrent_threads_per_session`，原因和取值见 §4。
9. **不做**：worktree 隔离、拿记忆当流程状态。

## 11. 未确认

- 通用子 agent 带角色正文派出、续派、等完工的全链路，以及并发占满时的表现。
- 过程记录存进项目记忆后能不能按分支读回。
- `~/.codex/skills` 是否仍被扫描。
- `request_user_input` 从子代理线程发起时的表现。
- 默认模式结构化提问的开关何时稳定。
- Free、Go 计划能否用 CLI 与插件。
- 纯 Claude 格式插件里 `.mcp.json` 的传输层兼容细节。

## 附录

- 官方文档：<https://developers.openai.com/codex/>、<https://developers.openai.com/plugins/>、<https://developers.openai.com/plugins/guides/submit-claude-plugin>
- 源码：<https://github.com/openai/codex>
- 同类报告：[feasibility-claude-code.md](feasibility-claude-code.md)、[feasibility-antigravity.md](feasibility-antigravity.md)、[feasibility-copilot.md](feasibility-copilot.md)、[feasibility-deepseek-harness.md](feasibility-deepseek-harness.md)、[feasibility-cursor.md](feasibility-cursor.md)、[feasibility-grok.md](feasibility-grok.md)、[feasibility-opencode.md](feasibility-opencode.md)、[feasibility-pi.md](feasibility-pi.md)、[feasibility-qwen-code.md](feasibility-qwen-code.md)、[feasibility-qoder.md](feasibility-qoder.md)、[feasibility-workbuddy.md](feasibility-workbuddy.md)
- 方案文档：[plugin-plan.md](plugin-plan.md)
