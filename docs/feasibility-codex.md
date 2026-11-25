# 方案在 Codex 上的可行性

结论：技能、模板、脚本、hooks、流程文件、多 agent 派发都有对应机制，Codex 能直接读 Claude Code 的市场和纯 Claude 格式插件；两处要降级：卡口不能稳定弹结构化提问，后台子代理完成不会唤醒空闲的主会话。插件通过 SessionStart 加载派发约定，通过 SubagentStart 为匹配的独立子任务加载共享角色职责，无需初始化技能或项目角色配置。依据来自 OpenAI 官方文档、`openai/codex` 源码和本机 CLI 自述，未确认的点单列在最后。

「Codex」指用 ChatGPT 账号登录的 Codex CLI 和桌面 app。IDE 扩展不支持插件，ChatGPT 网页端不在讨论范围。

## 1. 逐项对照

| 方案要点                                            | Codex 机制                                                                                | 可行性     | 说明                                                                                       |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------ |
| tech-leader 是主会话身份                            | 调用 `start-flow` 时读取 `agents/tech-leader.md` 正文                                     | 可行       | 不用 hook，流程结束后由 `start-flow` 释放；SessionStart 仍只加载派发约定，不赋予主会话身份 |
| 六种岗位的子任务职责                                | 默认子 agent + SubagentStart 注入共享职责                                                 | 有条件可行 | 依赖子会话内部记录中的任务路径；不注册命名角色                                             |
| 前台任务：派出后等完工                              | `spawn_agent` + `wait_agent`                                                              | 可行       | 默认工具集                                                                                 |
| 后台任务：派出不等，完成后通知                      | 子代理异步跑，完成消息排队投递给父线程                                                    | 有条件可行 | 只在主会话同一回合内收得到；回合交还用户后，要等下一次用户输入才读到                       |
| `ref` 等待：结果转给等待中的实例                    | `send_input`、`resume_agent`                                                              | 可行       | 已完成但未关闭的 agent 仍能收                                                              |
| 多实例并发                                          | 每会话并发线程默认 6，嵌套深度默认 1                                                      | 可行       | 完成但未 `close_agent` 的实例占配额                                                        |
| 执行者各写自己的 `status`                           | 子代理继承父会话沙箱和 cwd，可写工作区                                                    | 可行       | 没有子代理级 worktree 隔离，跨进程写入靠加锁脚本                                           |
| 五个卡口向用户提问                                  | `request_user_input` 只在 Plan 模式可用，`codex exec` 直接拒绝                            | 有条件可行 | 第一版降级为纯文本列选项并结束回合                                                         |
| 两个循环由主会话派 tester / engineer / reviewer     | SKILL.md + `spawn_agent`                                                                  | 可行       | 技能正文要明确写「派 N 个 agent」                                                          |
| 数据边界 hook 改写入参                              | PreToolUse 返回 `permissionDecision: allow` + `updatedInput`                              | 可行       | Bash 类工具的 `updatedInput` 必须含 `command`；hook 要用户在 `/hooks` 审核信任             |
| 写产物前、提交前扫描                                | PreToolUse 匹配 `apply_patch` / `Edit` / `Write` 和 `Bash`，或 PostToolUse                | 可行       | 托管工具不经过 hook                                                                        |
| 14 份 SKILL.md                                      | `.agents/skills/` 等目录，插件 `skills/`                                                  | 可行       | 没有 `$ARGUMENTS` 和 `${CLAUDE_SKILL_DIR}`，和方案约束天然一致                             |
| 跨会话靠 `flow.yaml` 恢复                           | `codex resume`、`codex fork`，SessionStart hook 的 `source` 区分 startup / resume / fork  | 可行       |                                                                                            |
| 读 Claude Code 的 `.claude-plugin/marketplace.json` | 清单发现顺序：根 `plugin.json` → `.codex-plugin/` → `.claude-plugin/` → `.cursor-plugin/` | 可行       | 本机已装两个纯 Claude 格式插件，skills、MCP、hooks 可用                                    |
| Codex 适配清单指向共享技能及专属适配                | `.codex-plugin/plugin.json`，市场共用 `.claude-plugin/marketplace.json`                   | 可行       | 只保留平台差异，不复制资产                                                                 |
| 企业集中分发                                        | 管理后台导入 GitHub 市场，每日同步                                                        | 有条件可行 | 直接认 `.claude-plugin/marketplace.json`；含 MCP 的插件只限桌面；hook 脚本不随网页安装分发 |

## 2. 插件与市场

Codex 的插件清单发现顺序是根 `plugin.json`（Agent Plugins 格式）、`.codex-plugin/plugin.json`、`.claude-plugin/plugin.json`、`.cursor-plugin/plugin.json`。共享技能可直接使用 Claude 清单；本仓库保留一份 Codex 适配清单，用于只在 Codex 暴露派发约定及角色注入 hook。

插件能打包的组件：`skills/`、`mcp.json`、`.app.json`、`hooks/hooks.json`、`assets/`。清单结构里没有 `agents` 字段，Claude 插件的 `agents/` 和 `commands/` 目录不会被加载；官方给 Claude 插件作者的指引是把它们转成技能。

市场文件可以是仓库里的 `.agents/plugins/marketplace.json` 或 `.claude-plugin/marketplace.json`，`codex plugin marketplace add` 接本地路径、GitHub 仓库或 git URL，`codex plugin add <插件>@<市场>` 安装，安装后开新会话技能才可见。

两端共用 `.claude-plugin/marketplace.json`，市场条目的 `source: "./"` 指向仓库根。技能、角色、模板与脚本直接从源目录安装；`.codex-plugin/plugin.json` 的 `skills` 引用共享技能，hook 直接引用 `adapters/codex/hooks.json`。仓库不生成 `.agents/plugins/`，安装不向开发项目注册角色。

## 3. 技能

技能发现目录从 cwd 的 `.agents/skills` 逐层向上到仓库根，再到 `~/.agents/skills`、`/etc/codex/skills`、插件 `skills/`，支持符号链接。frontmatter 必填 `name`、`description`；要禁止自动触发，在技能目录加 `agents/openai.yaml` 写 `policy.allow_implicit_invocation: false`，Claude Code 会忽略这个文件。

没有 `$ARGUMENTS` 这类占位，那是已弃用的自定义 prompt 才有；也没有 `${CLAUDE_SKILL_DIR}`。技能清单每条自带 SKILL.md 的绝对路径，系统提示要求相对路径按 SKILL.md 所在目录解析。这和方案「技能正文不用宿主变量、引用放技能目录内」的约束正好一致。

技能清单的上下文预算默认 2%，技能多时先缩描述再省略，和 Claude Code 的预算机制同类。

## 4. 多 agent

默认开启的工具集：`spawn_agent`（可指定 `agent_type`、模型、推理强度）、`send_input`（可打断或排队）、`resume_agent`、`wait_agent`（带超时）、`close_agent`。第二代工具集加了 `send_message`、`followup_task`、`list_agents`，默认关。

自定义 agent 是 TOML 文件，放 `~/.codex/agents/` 或业务仓库 `.codex/agents/`（后者要项目被信任），必填 `name`、`description`、`developer_instructions`，可选模型和推理强度；沙箱、审批策略、MCP 写了也不生效，继承父会话。`/import` 能把 Claude 的 `.claude/agents/*.md` 转成这种 TOML。

本插件以 `agents/*.md` 为唯一角色来源。Codex 使用原生默认子 agent 与独立上下文，按 `cf_<岗位标记>__<任务标识>` 派发。SessionStart 加载 `adapters/codex/dispatch.md`，SubagentStart 从当前子会话的 `transcript_path` 首条元数据校验子会话 ID、根会话 ID、直接父会话及任务路径，再选择角色正文作为 developer 上下文。不生成项目角色配置，不需要初始化技能。

角色匹配没有跨任务队列或当前角色变量，普通任务没有角色标记时不注入。任务标记、原生 agent 类型或身份校验不通过时不加载角色；派发消息要求子任务在未收到匹配的职责加载标识时报告不可用。SubagentStart 的失败提示不是启动硬阻断。会话记录格式是内部接口，可能变化；适配仅覆盖已验证的本地独立子会话，不能据此承诺全部客户端兼容。机制与边界见 [官方 Hooks 文档](https://learn.chatgpt.com/docs/hooks)。

插件更新后新派发的任务读取安装缓存内的新正文，既有子会话不切换职责。本方案的停用与卸载没有项目生成文件需要清理；旧方案的遗留 TOML 需在核对受管状态和内容后单独清理，不能删除自定义或手改角色。

开发 hook 配置在仓库私有的 `.codex/config.toml`，调用 `.scripts/refresh-codex-plugin-hook.mjs`，只检查并刷新已经安装、在当前项目启用的本地插件缓存，不直接注册开发项目的角色。纯查询 Bash 跳过执行后检查。派发 `cf_` 岗位任务前，即使缓存内容一致，也会向 Codex 确认当前项目的 `SubagentStart` 已启用并获准执行。待审核时阻止本次派发，并提示在 `/hooks` 或 Settings → Hooks 中审核。刷新在临时 Codex 配置下调用原生安装器，仅连接目标市场缓存；安装器写入的启用状态留在临时配置，用户与项目的启用范围保持原样。开发脚本可以提交，但不在插件清单中注册；`.codex/` 本机配置忽略、不提交。插件使用项目只加载派发约定与角色注入 hook。Git 提交前检查共享源文件和两端清单，不构建插件副本、不刷新缓存。手动运行 `npm run plugin:reload` 可刷新已安装缓存；安装或 hook 配置变化后新开会话验收，磁盘更新不替换已经运行的 agent。两类 hook 均需要经过信任审核，见 [插件与 hook 文档](https://developers.openai.com/plugins/build/plugins#bundled-mcp-servers-and-lifecycle-hooks)。

三条硬约束：

1. **完成通知不唤醒空闲的主会话**。子代理完成时把消息排队给父线程，父线程在当前回合的下一次模型请求里能看到；但主会话一旦把话交还给用户，就要等用户下一次输入才读到。方案里「tech-leader 聊 CR 方案期间收到后台完工通知」在 Codex 上只能在一个长回合里成立，用户在这期间只能用 steer 插话。
2. **嵌套深度默认 1**。子代理不能再派子代理，循环技能必须由主会话自己派 tester、engineer、reviewer。方案本来就这么定，正好。要开嵌套得改 `agents.max_depth`。
3. **并发默认 6 个线程**，完成但没关闭的实例占配额。默认流程峰值 6 个，刚好够，技能里要记得 `close_agent`。

## 5. 主会话身份与卡口

当前 SessionStart 仅加载派发约定，不设置主会话身份；`cf_tech_leader__<任务标识>` 只为明确派出的子任务加载 tech-leader 职责。主会话职责随 `start-flow` 加载：调用即读取 `agents/tech-leader.md` 正文生效，新会话里要继续流程时同样触发它，`flow.yaml` 变为 `finished` 或 `abandoned` 后由它输出释放声明，不用 hook。角色只定义通用职责，不包含具体流程节点或状态存储规则；流程进度继续由既有 YAML 机制负责。当前任务确认完成后解除会话主导权的职责表达，记录在 `agents/tech-leader.md` 的待办中，尚未生效。

卡口的等价物是 `request_user_input`（1 到 3 题、每题 2 到 3 个选项、自动追加自由输入），但只在 Plan 模式可用；默认模式要开一个仍在开发中的开关；`codex exec` 直接拒绝。第一版的降级：卡口处由主会话用纯文本列出选项并结束回合，用户回复后继续；或在技能里提示用户先切 `/plan` 再问。

## 6. Hooks

事件覆盖 PreToolUse、PostToolUse、PermissionRequest、UserPromptSubmit、SessionStart（`source` 区分 startup / resume / clear / compact / fork）、SubagentStart、SubagentStop、Stop 等。PreToolUse 的输出协议和 Claude Code 同形：`{"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "allow", "updatedInput": {...}}}`；阻断用 `permissionDecision: deny` 或退出码 2 加 stderr。差别有三：`updatedInput` 只能配 `allow`，不支持 `ask`；Bash 和 `apply_patch` 的 `updatedInput` 必须含字符串 `command`；所有非托管 hook 必须由用户在 `/hooks` 里按哈希审核信任，改了要重审，插件 hook 同样。

插件 hook 命令能拿到 `PLUGIN_ROOT`、`PLUGIN_DATA`，以及兼容的 `CLAUDE_PLUGIN_ROOT`、`CLAUDE_PLUGIN_DATA`。数据边界的 guard 脚本可以直接移植。

## 7. 文件、恢复、记忆

子代理继承父会话的沙箱、审批策略和 cwd，`workspace-write` 下可写工作区，没有子代理级 worktree 隔离。会话级 worktree 有（`codex --worktree`、`/worktree`），但 `spawn_agent` 没有这个参数。`flow.yaml` 方案成立，跨进程写入靠加锁脚本。

恢复：`codex resume`、`codex exec resume --last`、`codex fork`；SessionStart hook 在 resume 时可以把 `coding-flow/<需求名>/flow.yaml` 摘要注入上下文。

记忆：Codex 有跨会话记忆（`~/.codex/memories/`），是后台流水线从会话里抽取合并的生成物，官方明确不要当主控制面，也跳过子代理会话。不能拿它当流程状态，`flow.yaml` 仍是唯一恢复源。

## 8. 分发

Plus、Pro、Business、Enterprise 账号都能用 CLI、技能、子代理、插件；API key 用插件受限；Free 和 Go 能否用 CLI 和插件未确认。企业管理员在后台导入 GitHub 市场，直接认 `.claude-plugin/marketplace.json`，每日同步，安装策略由管理员按角色设；含 MCP 的插件只在桌面可用；hook 脚本不随网页安装分发，要走设备管理。本地也能用系统级 `config.toml` 预置市场和插件，并限制允许的市场来源。

## 9. 相对 Claude Code 的差距

1. 插件不能直接注册命名 agent；SubagentStart 适配通过内部会话记录匹配岗位，需维护兼容性。
2. 卡口没有默认模式下可用的结构化提问。
3. 后台子代理完成不唤醒空闲主会话。
4. 子代理无 worktree 隔离。
5. 嵌套深度默认 1。
6. 技能没有参数占位，禁自动触发要额外文件。
7. 主会话没有「按某角色跑」的配置。
8. Hooks 要逐条审核信任。
9. 插件在 IDE 扩展不可用；企业导入只认 GitHub。
10. 项目层 `.codex/` 只在受信任项目生效。

## 10. 第一版在 Codex 上怎么降级

1. **卡口**：主会话纯文本列选项并结束回合，不依赖 `request_user_input`。
2. **后台通知**：主会话在一个调度回合内派出、做自己的事、`wait_agent` 收尾；不承诺「用户说话之间自动回报」。技能里写明下一次用户输入时先读 `flow.yaml` 收尾。
3. **agent 定义**：`agents/*.md` 是共享角色来源。SessionStart 加载派发约定；原生 default 子 agent 使用独立上下文和 `cf_<岗位标记>__<任务标识>`，SubagentStart 校验身份后加载对应职责。不依赖 setup-codex，不注册命名角色，不生成项目角色配置，不设置主会话身份。
4. **嵌套**：循环由主会话自己派，不让子代理再派；和方案一致。
5. **技能传参**：不依赖 `$ARGUMENTS`，从用户消息和 `flow.yaml` 读。
6. **Hooks**：插件的 SessionStart 与 SubagentStart 同步加载派发约定和角色职责。开发用的缓存刷新仅在本仓库私有配置中注册：启动、输入和派发前同步检查，执行后异步检查；不注册项目角色更新 hook。两类 hook 均需审核并信任。
7. **分发**：两端共用 `.claude-plugin/marketplace.json`，安装同一套源文件；Codex 仅另保留必要的角色与 hook 适配。
8. **不做**：worktree 隔离、记忆复用。

## 11. 未确认

- `~/.codex/skills` 是否仍被扫描。
- `request_user_input` 从子代理线程发起时的表现。
- 默认模式结构化提问的开关何时稳定。
- 插件内技能是否带插件命名空间前缀。
- Free、Go 计划能否用 CLI 与插件。
- 第二代多 agent 工具集的实际稳定度。
- 纯 Claude 格式插件里 `.mcp.json` 的传输层兼容细节。

## 附录

- 官方文档：<https://developers.openai.com/codex/>、<https://developers.openai.com/plugins/>、<https://developers.openai.com/plugins/guides/submit-claude-plugin>
- 源码：<https://github.com/openai/codex>
- Claude Code 那份：[feasibility-claude-code.md](feasibility-claude-code.md)；方案：[plugin-plan.md](plugin-plan.md)
