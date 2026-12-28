# 方案在 Cursor 上的可行性

结论：技能、角色、多 agent 派发和结构化提问在 Cursor 里都有对应机制，后台子代理完工会唤醒空闲的主会话，没有需要降级的地方。和 Claude Code 的差别在命名和提问两处。命名上技能和角色都没有插件前缀，插件角色的 `tools`、`model` 也不生效。提问上工具等回答期间 agent 可能接着做事，卡口要在技能里写明没收到明确选择不往下走。清单放 `.cursor-plugin/`，一份插件清单加一份市场清单。依据来自本机安装包里的源码和官方文档，清单部分用安装包自带的解析代码离线跑过，流程部分用真实模型在桌面端跑过简单档，没有测的点单列在最后。

「Cursor」指桌面端，应用现在叫 Grok Build。命令行 `grok` 是另一套实现，读的是 `.grok-plugin/`，见 [feasibility-grok.md](feasibility-grok.md)，两边的插件不共享，见 §2。

## 1. 逐项对照

<!-- prettier-ignore -->
| 方案要点 | Cursor 机制 | 可行性 | 说明 |
| --- | --- | --- | --- |
| tech-leader 是主会话身份 | 调用 `start-flow` 时读取 `roles/tech-leader.md` 正文 | 可行，已实测 | 读工作区外的文件默认不审批，见 §5 |
| 六种岗位角色定义 | 清单 `agents` 指向 `roles/`，注册成插件角色，派发时 `subagent_type` 填角色名 | 可行，已实测 | 引用名不带插件前缀；角色的 `tools`、`model` 不生效，见 §4 |
| 后台任务派出不等、完工唤醒 | `Task` 的 `run_in_background`，完成后主会话收到通知并起一轮新请求 | 可行 | 主会话正在跑或有提问没答时，通知先扣住；后台派发没有实测，见 §4 |
| 前台任务做完才往后 | 主会话自己做，不派子代理 | 可行，已实测 | 阻塞式的派发方案不用 |
| `wait` 等待：等的任务完成后接着派给原实例 | `Task` 的 `resume` 传 agent ID | 可行，已实测 | 还在跑的续不了；换新会话后旧 ID 失效 |
| 多实例并发 | 本地子代理并发上限默认 32，超出直接报错、不排队 | 可行 | 子代理能否再派子代理由服务端开关决定，方案只由主会话派 |
| 流程文件只由主会话读写 | 子代理默认和主会话共用工作目录 | 可行 | 只有一个写入方，不需要加锁 |
| 卡口向用户提问 | 主会话的 `AskQuestion` | 可行，有条件，已实测 | 子代理拿不到这个工具；等回答期间 agent 可能接着做事，见 §5 |
| 技能与模板相对路径 | 技能清单和斜杠调起都带 `SKILL.md` 的绝对路径 | 可行，已实测 | 没有专门的技能工具，模型用读文件工具取正文 |
| 技能互调 | 正文里的 `coding-flow:<技能名>` 没有对应的解析机制 | 可行，已实测 | 技能在 Cursor 里是不带前缀的名字，实测模型能按清单里的路径对上，见 §3 |
| 跨会话靠 `state.yaml` 恢复 | 新会话里触发 `start-flow`，按当前分支找 `state.yaml` | 可行，已实测 | 不用 hook |
| 插件清单与分发 | `.cursor-plugin/` 下的插件清单和市场清单，在界面里从 GitHub 或本地目录添加市场 | 可行，已实测 | 见 §2 |

## 2. 插件清单、市场与安装

- **清单的查找顺序**：插件清单依次找 `.cursor-plugin/plugin.json`、`.claude-plugin/plugin.json`、根 `plugin.json`，市场清单依次找 `.cursor-plugin/marketplace.json`、`.claude-plugin/marketplace.json`。按文件一个一个试，自己那份读不到或校验没通过时不报错，直接用下一份。官方文档只写了 `.cursor-plugin/` 和根 `plugin.json`，没提 `.claude-plugin/`。
- **为什么还要放自己的清单**：只靠回退也能把仓库加成市场，技能和角色都能加载出来。放自己的清单是因为图标字段不一样，Cursor 认 `logo`、不认 Claude 清单的 `icon`，而且回退这条路没写进官方文档。
- **两份成对**：只放其中一份时，缺的那份会用回 `.claude-plugin/` 的，两份清单来自两个目录，出了问题不好查。`.scripts/check.mjs` 要求两份都在。
- **插件清单的校验**：认识的字段类型不对，整份清单失败：`name` 要小写 kebab-case，`author.email` 要是合法邮箱，`homepage`、`repository` 要是 URL。不认识的字段直接丢掉，不报错。`author` 只留 `name` 和 `email`。
- **组件路径**：`skills`、`agents` 写字符串时按目录扫，写数组时逐个文件取，写了就不再自动发现默认目录。本仓库写 `./skills/` 和 `./roles/`。
- **`category` 和 `tags` 两处说法相反**：官方仓库的清单 schema 把它们列在插件清单里，市场条目只有 `name`、`source`、`description`、`minClientVersions`。本机客户端读的是市场条目里的，插件清单里的会被丢掉。本仓库两处都写：插件清单按官方 schema 写，市场条目里的给客户端读。市场条目里的 `author`、`category`、`tags` 不在官方 schema 里，拿官方 schema 校验市场清单会不通过。
- **安装**：在侧栏的 Customize 里点 `Add Marketplace`，选 `Import from GitHub` 填仓库地址，再对插件点 Install，范围选用户或项目。安装副本在 `~/.cursor/plugins/cache/<市场标识>/coding-flow/<提交号>/`，整仓取出，按提交缓存。市场标识由填的地址生成，和市场清单的 `name` 无关，同一个仓库用两种写法各加一次会留两份。
- **从 GitHub 安装（已实测）**：在界面里从 GitHub 加市场、安装成功，插件详情页列出全部共享技能和六个子智能体。卸载执行过，更新没有执行过。
- **和 Grok 命令行不共享（已实测）**：Cursor 桌面端和 Grok 命令行的插件要各装各的，卸载也是。
- **本地目录**：`Add Marketplace` 里选 `Import from Disk`，读本地目录的市场清单，按 Git 提交号登记。`~/.cursor/plugins/local/<名>` 只能放真实目录，指到这个目录以外的软链接会被拒，不能把仓库软链接进去。
- **团队和企业**：在 Dashboard 里把仓库导入成团队市场。Teams 只能有一个团队市场，Enterprise 不限但只有管理员能加。Enterprise 默认关闭本地导入。
- **更新**：团队市场有手动刷新和自动刷新。个人添加的市场推了新提交后怎么更新，没查到。
- **没有校验命令**：清单写得对不对靠 `.scripts/check.mjs`，它检查两份清单成对、`name` 和 `version` 与共享插件一致、组件路径和 `logo` 指向的文件存在、市场条目只有一个并指向仓库根。
- **和 Claude Code 的插件可能重复**：设置里「Include Third-Party Plugins, Skills, and Other Configs」默认开着，Cursor 会把 Claude Code 里已装的插件一并加载。两边都装了本插件时，技能和角色会不会各出现两份，列入待实测。

## 3. 技能

- **名字没有插件前缀**：斜杠菜单里显示的是技能的目录名，输入 `/start-flow`。
- **用户输入（已实测）**：`/` 能选技能，也能选角色，选中后在输入框里显示成标签，不带前缀。
- **模型怎么读正文（已实测）**：没有专门的技能工具。技能清单每条给出 `SKILL.md` 的绝对路径和描述，模型用读文件工具取正文。用户用斜杠调起时，整份正文连同技能名和绝对路径直接附在消息里，超过十万字符会截断并提示分段读。
- **相对路径**：两种方式模型都拿得到 `SKILL.md` 的绝对路径，`./templates/<名>.md`、`../../roles/tech-leader.md` 由模型按它拼出来，宿主不做改写。
- **跨技能目录的引用文件读得到（已实测）**：`start-flow` 读到了 `skills/deep-discuss/references/ask-and-wait.md`。
- **技能互调命名（已实测）**：正文为兼容 Claude Code 和 Codex 写的是 `coding-flow:deep-discuss` 这种带前缀的名字，Cursor 里没有这个名字，也没有把它对到技能上的机制。清单里的路径带着 `coding-flow/<提交号>/skills/deep-discuss/SKILL.md`，模型按这个路径读到了对应的 `SKILL.md`。
- **frontmatter**：认 `name`、`description`、`paths`、`disable-model-invocation`、`user-invocable`、`argument-hint`、`metadata` 等。本仓库只有 `update-file` 写了 `paths`，匹配所有 `.md` 文件，会话里还没碰过 `.md` 文件时会不会影响模型调用它，没有实测。
- **清单占用**：技能清单的预算是上下文上限的 2%，超出后先缩短描述，再省略部分技能。
- **子代理也能读技能**：子代理拿到的是同一种带路径的技能清单。

## 4. 角色与多 Agent

- **注册和引用名**：清单 `agents` 指向的目录下每个 `.md` 是一个角色，名字取 frontmatter 的 `name`，没写才用文件名。引用名不带插件前缀，派发时 `subagent_type` 填 `engineer`。匹配时不分大小写，也不分 `-` 和 `_`，重名的以先加载的为准。
- **生效的字段**：插件角色只有 `name`、`description`、正文和只读权限生效。`model` 固定继承主会话，`tools` 被清掉。要只读得写 `permissionMode: readonly`，官方文档写的 `readonly: true` 只对 `.cursor/agents/` 下的角色生效。本仓库的角色不写这些字段，不受影响。
- **派发工具**：`Task`，部分模型下叫 `Subagent`，参数有 `description`、`prompt`、`subagent_type`、`resume`、`run_in_background` 等。不给 `subagent_type` 就是通用子代理。子代理继承主会话的工具，去掉提问工具；它看不到主会话的对话历史，任务消息要写全。
- **派发给插件角色（已实测）**：用真实模型跑的是简单档的缺陷修复，从讨论走到提交，中途提了一次变更。代码审查用 `Task` 派发，角色名传 `reviewer`，不带前缀，角色正文由宿主放进子任务的上下文。
- **自定义角色会被加一句提醒**：系统提示里多一句不要创建不必要的 Markdown 文件。pd-assistant、engineer、ui、tester 都有写文档的任务，派发时任务消息要写明写哪个文件。
- **前台和后台**：`run_in_background` 为假时主会话阻塞到子代理结束，为真时派出就返回。省略时的默认值由服务端下发，派发时写明用后台。
- **完工会唤醒空闲的主会话**：后台子代理结束后，主会话收到一条系统通知并起一轮新的模型请求，最终结果随通知带回。主会话正在跑、有等用户决定的事项、提问还没回答时，通知先扣住，等这些结束再递。
- **等结果（前台已实测）**：实测简单档只有审查一个后台任务，派发时用的是前台，主会话在同一回合里等到结果后接着处理。后台派发、多个后台角色同时在跑没有实测。
- **续跑**：`Task` 返回 agent ID，之后传 `resume` 就带着原来的上下文继续。同一个任务后面的轮次、中途交回的答复都这样发。还在跑的续不了：内容有变动、写着它的那一轮正在跑时，消息发不过去，按方案追加一轮。实测返修和变更之后用 `resume` 续派给原来的审查实例，都成功。
- **换新会话后旧 ID 失效**：续跑时校验父会话和根会话，新会话里用旧 ID 会报找不到子代理。新会话要重新派发，上下文靠流程文件交代。
- **上限**：本地子代理并发上限默认 32，超出直接报错、不排队。子代理能否再派子代理由服务端开关决定，方案里派发只由主会话的 `start-flow` 发起，不受影响。
- **工作区**：子代理默认和主会话共用同一份检出，同一个文件并行改会互相影响。可以要求隔离到独立的 worktree，方案不用。
- **审批**：子代理里要审批的操作会弹给用户，后台任务可能停在审批上。

## 5. 卡口与权限

- **卡口**：`AskQuestion` 一次可以发多个问题，每题至少两个选项，可以多选，用户总能自己填或跳过。选项只有标签，没有说明字段，推荐项放第一个并在标签末尾加 `(Recommended)`。
- **等回答期间可能不停**：官方文档写的是等待期间 agent 会继续读文件、改文件、跑命令。用户跳过时，实测工具返回的是用户跳过了问题，主会话没有往下走，改用文字再问了一次并停下等答复。跳过不等于确认，卡口要在技能里写明：没收到明确选择不往下做。
- **提问的表现（已实测）**：`AskQuestion` 显示成卡片，推荐标在选项文字里，发出后停下等答复，没有接着做别的事。
- **子代理不能提问**：所有子代理都拿不到提问工具，要问的事带回主会话问，和卡口只在主会话的口径一致。
- **读包内文件不审批**：读取范围默认是整个系统，读工作区外的文件不用批准。改成只读工作区后，`~/.cursor` 下的插件目录仍在可读范围里。角色、模板、引用文件都在安装目录里，都读得到。
- **写工作区**：改工作区内的文件自动应用。`.git/config`、`.git/hooks/`、`.cursor/*.json`、`.vscode/` 等另有保护。
- **在工作区之外创建文件要审批（已实测）**：在工作区之外创建文件时会弹出审批，自测的临时文件会碰到，可以在设置里改这个行为。
- **终端命令**：看 Run Mode。推荐的默认档先查允许表，再尽量放进沙箱跑，进不了沙箱的交给分类器，被拦下的才弹审批。可以在 `.cursor/permissions.json` 里按命令前缀预先放行。
- **Git 命令**：`git switch`、`git commit` 写的对象和引用不在沙箱的保护名单里，`git push` 要到沙箱外跑。这几条的实际审批表现没有实测。
- **内置的提交规则**：Cursor 的系统提示要求只在用户要求时才创建提交。`flow-commit` 在这条规则下的表现，列入待实测。
- **换会话接着做（已实测）**：流程进行中换新会话，只说「接着做」，模型自己调起了 `start-flow`，重新请求确认之后才提交。

## 6. Hooks 与指令文件

- **方案不依赖 hook**。
- **插件 hook 的位置和格式**：清单写了 `hooks` 字段就读它指向的文件，否则读插件根的 `hooks/hooks.json`。原生格式是 `{"version": 1, "hooks": {…}}`，事件名小驼峰。
- **默认位置的 Claude 格式会被执行**：`hooks/hooks.json` 如果是 Claude Code 的格式，Cursor 能认出来，映射事件名和工具名后执行，官方文档没写这一条。本仓库约定不放 `hooks/hooks.json`，Claude Code 和 Codex 的 hook 分别放 `hooks/claude.json`、`hooks/codex.json`，不在默认位置上。
- **指令文件**：读业务项目里的 `AGENTS.md`，从工作区目录逐级向上找，子目录里的在处理该目录的文件时附加；读 `.cursor/rules/*.mdc`。第三方配置的开关开着时也读 `CLAUDE.md` 和 `CLAUDE.local.md`。这是业务项目自己的规则，插件不往里写。

## 7. 相对 Claude Code 的差异

1. 技能和角色都没有 `coding-flow:` 前缀。
2. 没有技能工具，模型按路径读 `SKILL.md`。
3. 插件角色的 `tools`、`model` 不生效。
4. 提问工具等回答期间 agent 可能接着做事。
5. 安装和添加市场在界面里做，没有校验清单的命令。
6. 默认位置的 Claude 格式 hook 会被 Cursor 一起执行。

## 8. 已核对、已实测与待实测

已核对（用安装包自带的清单解析和组件发现代码离线跑，没有启动应用）：

- `.cursor-plugin/marketplace.json` 解析成功，条目的 `source: "./"` 归到仓库根。
- `.cursor-plugin/plugin.json` 校验通过，除 `category`、`tags` 外写的字段都被保留。
- 组件发现得到全部共享技能和六个角色。
- 只有 `.claude-plugin/` 时也能回退加载，Claude 清单被丢掉的字段是 `icon` 和 `author.url`。
- 插件清单里写 `category`、`tags` 会被丢掉，市场条目里的被保留。

用真实模型已实测（在界面里从 GitHub 安装，在桌面端跑简单档的缺陷修复）：

- 从 GitHub 加市场、安装成功，插件详情页列出全部共享技能和六个子智能体；卸载执行过，见 §2。
- `/` 能选技能，也能选角色，都不带前缀；没有技能工具，模型直接读 `SKILL.md`；跨技能目录的引用文件读得到；技能正文里 `coding-flow:<技能名>` 带前缀的写法能对上不带前缀的名字，见 §3。
- 代码审查用 `Task` 前台派给 `reviewer`，主会话在同一回合里等到结果后接着处理；返修和变更之后用 `resume` 续派给原来的实例，见 §4。
- `AskQuestion` 显示成卡片，发出后停下等答复；在工作区之外创建文件时会弹出审批，见 §5。
- 换会话接着做：流程进行中换新会话说「接着做」，调起了 `start-flow`，重新请求确认之后才提交，见 §5。

待实测，都要启动应用：

- 一般档、复杂档的流程，后台派发和完工通知唤醒空闲的主会话，多个后台角色同时在跑。
- `update-file` 的 `paths` 字段会不会影响模型调用它，见 §3。
- 默认 Run Mode 下 Git 命令的审批，以及内置的提交规则对 `flow-commit` 的影响。
- 个人添加的市场推了新提交后怎么更新。
- `Import from Disk` 是否只认已经提交的内容。
- Claude Code 和 Cursor 都装了本插件时，技能和角色是否重复。
- 服务端下发的开关在当前账号下的取值：子代理默认前台还是后台、能否嵌套派发、并发上限。

## 附录

- 官方文档：<https://docs.grok.com/build/agents-window/plugins>、<https://docs.grok.com/build/agents-window/reference/plugins>
- 官方市场仓库，含清单 schema：<https://github.com/cursor/plugins>
- 同类报告：[feasibility-claude-code.md](feasibility-claude-code.md)、[feasibility-codex.md](feasibility-codex.md)、[feasibility-antigravity.md](feasibility-antigravity.md)、[feasibility-copilot.md](feasibility-copilot.md)、[feasibility-deepseek-harness.md](feasibility-deepseek-harness.md)、[feasibility-grok.md](feasibility-grok.md)、[feasibility-opencode.md](feasibility-opencode.md)、[feasibility-pi.md](feasibility-pi.md)、[feasibility-qwen-code.md](feasibility-qwen-code.md)、[feasibility-qoder.md](feasibility-qoder.md)、[feasibility-workbuddy.md](feasibility-workbuddy.md)
- 方案文档：[plugin-plan.md](plugin-plan.md)；流程文件：[flow-schema.md](flow-schema.md)
