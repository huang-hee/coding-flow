# 方案在 WorkBuddy 上的可行性

结论：不用加文件。WorkBuddy 桌面端内嵌的是 CodeBuddy 命令行的运行时，它读 `.claude-plugin/` 的市场清单和插件清单。技能、角色、多 agent 派发和结构化提问都有对应机制，后台子代理完工会通知主会话，能接着发给原实例，没有需要降级的地方。和 Claude Code 的差别主要有三处：技能和角色都没有插件前缀；子代理能直接向用户提问，靠任务说明约束；插件版本号不变时更新拿不到新内容，要删掉缓存再装。其余见 §7。依据来自安装包里的代码、官方文档和命令行实测，桌面端本身没有运行过，没验证的点单列在最后。

「WorkBuddy」指桌面端和命令行 `codebuddy`。两边是同一套运行时，配置目录不同。下文的命令和实测都是命令行的。

## 1. 逐项对照

<!-- prettier-ignore -->
| 方案要点 | WorkBuddy 机制 | 可行性 | 说明 |
| --- | --- | --- | --- |
| tech-leader 是主会话身份 | 调用 `start-flow` 时读取 `roles/tech-leader.md` 正文 | 可行 | 读缓存目录里的文件要不要审批未确认，见 §5 |
| 六种岗位角色定义 | 清单 `agents` 列的角色文件注册成不带前缀的角色 | 可行，已实测 | 见 §4 |
| 后台任务派出不等、完工唤醒 | `Agent` 工具的 `run_in_background`，完成后通知主会话 | 可行 | 与 Claude Code 口径一致 |
| 前台任务做完才往后 | 主会话自己做，不派子代理 | 可行 | 与 Claude Code 口径一致 |
| `wait` 等待：等的任务完成后接着派给原实例 | `Agent` 工具的 `resume` 传子代理 ID | 可行 | 保留原来的对话 |
| 多实例并发 | 并发上限默认 20，一个会话最多派 200 次 | 可行 | 方案只由主会话派发 |
| 流程文件只由主会话读写 | 方案约定只有一个写入方 | 可行 | 不需要加锁 |
| 卡口向用户提问 | 主会话的 `AskUserQuestion` | 可行 | `-p` 下不可用，见 §5 |
| 技能与模板相对路径 | `Skill` 工具返回正文时带上技能目录 | 可行 | 按它拼出模板和角色文件的路径 |
| 技能互调 | 技能注册成不带前缀的名字，按 `coding-flow:<技能名>` 也能查到 | 可行 | 模型按带前缀的名字调用待实测 |
| 跨会话靠 `state.yaml` 恢复 | 新会话里触发 `start-flow`，按当前分支找 `state.yaml` | 可行 | 新会话能否续旧会话的子代理未确认 |
| 清单与分发 | 读 `.claude-plugin/` 的两份清单，加市场后安装 | 可行，本地目录已实测 | 见 §2 |
| 编排引擎 | 未确认 | 不涉及 | 核心编排本来就在主会话的技能里 |

## 2. 清单、市场与安装

- **清单目录取第一个**：插件清单和市场清单都依次找 `.codebuddy-plugin/`、`.workbuddy-plugin/`、`.claude-plugin/`。本仓库前两个都不放，两份清单都落在 `.claude-plugin/` 上。官方文档只写了第一个目录，以实现为准。
- **`agents` 写文件或目录都行**：清单写了 `agents` 之后不再扫默认的 `agents/` 目录。本仓库沿用 `.claude-plugin/plugin.json` 里逐个列角色文件的写法。
- **安装**：命令行 `codebuddy plugin marketplace add <仓库>` 后执行 `codebuddy plugin install coding-flow@coding-flow`。桌面端在插件页面点 `+`，输入市场地址后安装。命令见 [README](../README.md#安装)。
- **安装是复制一份**：副本在配置目录的 `plugins/cache/` 下，整仓复制，只跳过 `.git`，不按 `files` 过滤。
- **版本号不变时更新不刷新**：它拿清单里的版本号和已装的比，一样就当作最新，不重写缓存。更新市场再更新插件、卸载重装、移除市场后重装，缓存里都还是旧内容。卸载后删掉 `plugins/cache/coding-flow` 再装才是新的。本插件在首次发布前版本号一直不变，更新都要走这一步。
- **直读源码**：`codebuddy --plugin-dir <目录>` 让这一次会话直接从目录加载，不复制。
- **桌面端和命令行各有配置目录**：桌面端用 `~/.workbuddy`，命令行用 `~/.codebuddy`。按这个推断两边装的插件互不相通，要各装一次，没有实测。
- **本地验证要连 `HOME` 一起换**：`CODEBUDDY_CONFIG_DIR` 换的是配置目录，它另外还会写系统的应用数据目录和 `~/.npm`。校验清单、加市场、安装都不用登录，技能和角色有没有加载要登录后在会话里看。做法见 [development.md](development.md#workbuddy)。

## 3. 技能

- **名字**：插件技能注册成不带前缀的名字，用户输入 `/start-flow`。和别的技能重名时才变成 `coding-flow:<技能名>`。
- **模型怎么读正文**：专门的 `Skill` 工具，返回的正文前面带着技能目录。
- **相对路径**：`./templates/<名>.md`、`../../roles/tech-leader.md` 按技能目录拼出来。安装是整仓复制，`roles/` 在副本里。
- **技能互调命名**：正文里写的 `coding-flow:deep-discuss` 带着插件前缀。查找技能时按 `<插件名>:<技能名>` 也能对上，这是读代码得的结论，模型实际调用列入待实测。
- **`code-review` 可能重名**：命令行自带一个 `/code-review` 命令。插件的 `code-review` 技能会不会因此改名、用户输入时进的是哪一个，未确认。
- **frontmatter**：认 `name`、`description`、`allowed-tools`、`disable-model-invocation`、`user-invocable` 等，多余的字段不报错。
- **压缩**：没有查到压缩后是否保留技能正文。流程状态和结论要落在流程文件里，不能只留在对话中。

## 4. 角色与多 Agent

- **注册和引用名**：角色用 `roles/*.md` 里的 `name`，不带前缀。派发时 `subagent_type` 必须填 `engineer` 这样的名字，填 `coding-flow:engineer` 会报这个角色不可用，这是读代码得的结论，没有实际派过。
- **角色文件的字段**：只有 `name` 和 `description` 就合法。
- **派发工具**：`Agent`，参数有 `description`、`prompt`、`subagent_type`、`model`、`resume`、`name`、`run_in_background` 等。子代理看不到主会话的对话历史，任务消息要写全。
- **前台和后台**：`run_in_background` 传真时派出就返回，完成后主会话收到通知；传假时阻塞到拿到结果。
- **续发**：`resume` 传子代理 ID，接着原来的对话往下做。方案里同一个任务一轮返回后才派下一轮，中途交回的也是停下来等答复，正好满足。能不能给还在跑的实例发消息没有实测，发不出去时按方案追加一轮。
- **上限**：并发默认 20，一个会话最多派 200 次，嵌套最多 5 层。自定义角色默认拿不到派发工具，不能再派子代理。方案里派发只由主会话的 `start-flow` 发起，不受影响。
- **子代理能调技能，也能向用户提问**：`start-flow` 的任务说明要求后台实例不问用户，把要问的事交回主会话。子代理会不会绕过这一条直接问用户，列入待实测。

## 5. 卡口与权限

- **卡口**：`AskUserQuestion` 一次一到四题，每题二到四个选项，问题的标题有长度上限。
- **`-p` 下不可用**：非交互运行时提问工具被禁用，流程的真实使用在交互界面里。
- **读缓存目录里的文件**：插件缓存在工作区外，读模板和角色文件要不要审批未确认。
- **写文件和 Git 命令**：按它自己的权限模式走，各模式下的表现列入待实测。

## 6. Hooks 与指令文件

- **方案不依赖 hook**。插件的 hook 只自动读 `hooks/hooks.json` 和清单的 `hooks` 字段，事件名和格式同 Claude Code。本仓库两处都没有。
- **指令文件**：每一层目录依次找 `CODEBUDDY.md`、`AGENTS.md`，取第一个，不读 `CLAUDE.md`。插件根的不注入，仓库根的 `AGENTS.md` 不会进到业务项目里。

## 7. 相对 Claude Code 的差异

1. 技能和角色都没有插件前缀，派发时角色名带前缀会失败。
2. 版本号不变时更新拿不到新内容，要删缓存重装。
3. 子代理能直接向用户提问。
4. 指令文件不读 `CLAUDE.md`。
5. 桌面端和命令行的配置目录不同。

## 8. 已实测与待实测

已实测（命令行，临时的 `HOME` 和 `CODEBUDDY_CONFIG_DIR`）：

- 仓库只有 `.claude-plugin/` 两份清单时，清单校验通过，本仓库目录加成市场、安装都成功，整仓复制进缓存。
- 登录后在会话里能看到全部共享技能和六个角色，名字都不带前缀。
- 版本号不变、源仓库有新提交时，更新市场再更新插件、卸载重装、移除市场后重装，缓存内容都不变；卸载后删掉缓存目录再装，拿到的是新内容。
- 卸载、移除市场的命令都能执行。
- 只换 `CODEBUDDY_CONFIG_DIR` 时，系统的应用数据目录和 `~/.npm` 下多出了文件。

待实测：

- 桌面端界面里添加市场和安装，入口取自官方文档，没有操作过。
- 桌面端和命令行装的插件是否互通。
- 从 GitHub 加市场、安装。
- 派出角色、完工通知主会话、`resume` 续发的全链路。
- 模型按 `coding-flow:<技能名>` 加载不带前缀的技能，以及 `start-flow` 读到 `roles/tech-leader.md`。
- `code-review` 和自带的同名命令。
- `AskUserQuestion` 承载卡口的实际表现，以及 `deep-discuss` 连续多轮提问时模型会不会每轮都用它。
- 读缓存目录里的文件、写文件、Git 命令在默认权限下的表现。
- 子代理会不会直接向用户提问。
- 换新会话后能否续旧会话派出的子代理。

## 附录

- 命令行文档：<https://www.codebuddy.ai/docs/zh/cli/plugins-reference>、<https://www.codebuddy.ai/docs/zh/cli/plugin-marketplaces>
- 桌面端文档：<https://www.workbuddy.cn/docs/workbuddy/Plugins>
- 同类报告：[feasibility-claude-code.md](feasibility-claude-code.md)、[feasibility-codex.md](feasibility-codex.md)、[feasibility-antigravity.md](feasibility-antigravity.md)、[feasibility-copilot.md](feasibility-copilot.md)、[feasibility-deepseek-harness.md](feasibility-deepseek-harness.md)、[feasibility-cursor.md](feasibility-cursor.md)、[feasibility-grok.md](feasibility-grok.md)、[feasibility-opencode.md](feasibility-opencode.md)、[feasibility-pi.md](feasibility-pi.md)、[feasibility-qwen-code.md](feasibility-qwen-code.md)、[feasibility-qoder.md](feasibility-qoder.md)
- 方案文档：[plugin-plan.md](plugin-plan.md)；流程文件：[flow-schema.md](flow-schema.md)
