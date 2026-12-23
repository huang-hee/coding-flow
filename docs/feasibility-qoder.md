# 方案在 Qoder 上的可行性

结论：不用加文件。Qoder 命令行读 `.claude-plugin/` 的市场清单和插件清单，技能和角色都注册成带插件前缀的名字，和 Claude Code 一样。多 agent 派发、后台、完工通知和结构化提问都有对应机制。要降级的有一处：给做完的子代理接着派活的工具默认是关的，`wait` 等待之后只能新开一个实例、重新带上输入。只接命令行，桌面 App、IDE 和 JetBrains 插件只能导入 ZIP 包，不接。依据来自安装包里的代码、官方文档和不调模型的命令实测，要起一次模型会话才能确认的点单列在最后。

「Qoder」指命令行 `qodercli`，安装后还有一个同样的命令 `qoder`。桌面 App 和命令行是同一套运行时，IDE 和 JetBrains 插件是另一套内核。

## 1. 逐项对照

<!-- prettier-ignore -->
| 方案要点 | Qoder 机制 | 可行性 | 说明 |
| --- | --- | --- | --- |
| tech-leader 是主会话身份 | 调用 `start-flow` 时读取 `roles/tech-leader.md` 正文 | 可行，可能要审批 | 插件缓存在工作区外，读包内文件默认会问，见 §5 |
| 六种岗位角色定义 | 清单 `agents` 逐个列角色文件，注册为 `coding-flow:<角色名>` | 可行，已实测 | `agents` 只能写文件，见 §2 |
| 后台任务派出不等、完工唤醒 | `Agent` 工具默认后台，完成后通知主会话 | 可行 | 与 Claude Code 口径一致 |
| 前台任务做完才往后 | 主会话自己做，不派子代理 | 可行 | 与 Claude Code 口径一致 |
| `wait` 等待：等的任务完成后接着派给原实例 | 续发的工具默认不注册 | 降级 | 新开实例，重新带上输入和进度，见 §4 |
| 多实例并发 | 并发上限默认 20，嵌套深度默认 1 | 可行 | 方案只由主会话派发 |
| 流程文件只由主会话读写 | 方案约定只有一个写入方 | 可行 | 不需要加锁 |
| 卡口向用户提问 | 主会话的 `AskUserQuestion` | 可行 | `-p` 下没有这个工具，见 §5 |
| 技能与模板相对路径 | `Skill` 工具返回正文时带上技能目录 | 可行，可能要审批 | 同第一行 |
| 技能互调 | 插件技能注册成 `coding-flow:<技能名>` | 可行，注册已实测 | 和正文里的写法一致，模型按它调用待实测 |
| 跨会话靠 `state.yaml` 恢复 | 新会话里触发 `start-flow`，按当前分支找 `state.yaml` | 可行 | 子代理本来就续不上，都是新开 |
| 清单与分发 | 读 `.claude-plugin/` 的两份清单，加市场后安装 | 可行，本地目录已实测 | 见 §2 |
| 编排引擎 | 未确认 | 不涉及 | 核心编排本来就在主会话的技能里 |

## 2. 清单、市场与安装

- **清单目录取第一个**：插件清单先找 `.qoder-plugin/`，没有才读 `.claude-plugin/`。市场清单依次找 `.qoder-plugin/marketplace.json`、`.claude-plugin/marketplace.json`、仓库根的 `marketplace.json`。本仓库不放 `.qoder-plugin/`，两份都落在 `.claude-plugin/` 上。
- **`agents` 只能写文件**：每一项是一个角色文件的路径，写成目录时清单解析失败。这和 Claude Code 一致，和只收目录的 Grok 相反，Cursor 两种写法都收，所以 `.claude-plugin/plugin.json` 里逐个列角色文件的写法不能改成目录。
- **不认识的字段只警告**：清单里的 `icon` 它不认识，校验时报一条警告，不影响安装。
- **安装**：`qodercli plugins marketplace add <仓库>` 后执行 `qodercli plugins install coding-flow@coding-flow`。命令见 [README](../README.md#安装)。官方文档写着市场命令受功能开关控制，实测时默认就能用。
- **安装是复制一份**：副本在用户目录的插件缓存里，复制时跳过 `.git`、`node_modules` 和 `.env` 一类的文件，不按 `files` 过滤。
- **更新**：`qodercli plugins marketplace update coding-flow` 后执行 `qodercli plugins update coding-flow@coding-flow`。
- **直读源码**：`--plugin-dir <目录>` 让这一次会话直接从目录加载，不复制。
- **本地验证要连 `HOME` 一起换**：`QODER_CLI_HOME` 换的是它自己的目录，它另外还会往全局的 Git 忽略文件里写两条规则。校验清单、加市场、安装、查技能和角色都不用登录。做法见 [development.md](development.md#qoder)。
- **桌面 App、IDE、JetBrains 插件不接**：这三个只能导入单个 ZIP 包。IDE 和 JetBrains 插件还只认 `.qoder-plugin/plugin.json`，要接得另出清单和打包流程。

## 3. 技能

- **名字**：插件技能注册成 `coding-flow:<技能名>`。
- **模型怎么读正文**：专门的 `Skill` 工具，返回的正文前面带着技能目录。
- **相对路径**：`./templates/<名>.md`、`../../roles/tech-leader.md` 按技能目录拼出来。安装是整仓复制，`roles/` 在副本里。
- **技能互调命名**：正文里写的 `coding-flow:deep-discuss` 和注册的名字一致。
- **读包内文件可能要审批**：插件缓存在工作区外，不在默认放行的目录里，读模板和角色文件默认会问一次。配置里的 `permissions.additionalDirectories` 可以把缓存目录放行。实际会不会问、问几次，列入待实测。
- **压缩**：没有查到压缩后是否保留技能正文。流程状态和结论要落在流程文件里，不能只留在对话中。

## 4. 角色与多 Agent

- **注册和引用名**：插件角色的引用名是 `coding-flow:<角色名>`，派发时 `subagent_type` 填它。
- **派发工具**：`Agent`，参数有 `description`、`prompt`、`subagent_type`、`run_in_background`、`isolation`。默认在后台跑，完成后通知主会话。
- **续发默认用不了**：给已有实例发消息的工具要打开实验开关才注册，开关有两个，开任意一个都行。关着的时候，派发工具的说明里直接写着之前派出的子代理不能从这里接着做。
- **降级的做法**：`start-flow` 的派发本来就写了续不上的处理，新开一个后台实例，任务说明里带上输入和做完的轮次。中途交回的答复也这样带给新实例；内容有变动、写着它的那一轮正在跑时发不了消息，追加一轮。代价是每一轮都从头读一遍上下文，同一个任务多轮往返时更费。
- **上限**：并发默认 20，嵌套深度默认 1，子代理不能再派子代理。方案里派发只由主会话的 `start-flow` 发起，不受影响。
- **子代理能调技能，不能向用户提问**：要问的事带回主会话问，和卡口只在主会话的口径一致。
- **工作区**：`isolation` 可以让子代理在隔离的目录里跑，方案不用。

## 5. 卡口与权限

- **卡口**：`AskUserQuestion` 一次一到四题，每题二到四个选项。
- **`-p` 下没有提问工具**：非交互运行时这个工具不提供给模型，流程的真实使用在交互界面里。
- **读包内文件**：见 §3，默认可能要审批。
- **写文件和 Git 命令**：按 Qoder 自己的权限设置走，各种设置下的表现列入待实测。

## 6. Hooks 与指令文件

- **方案不依赖 hook**。插件的 hook 只认 `hooks/hooks.json` 和清单的 `hooks` 字段，本仓库两处都没有。
- **指令文件**：读用户目录和项目里的 `AGENTS.md`、`AGENTS.local.md` 和 `.qoder/rules`，不读 `CLAUDE.md`。插件缓存不在受信任的目录里，仓库根的 `AGENTS.md` 不会被注入到业务项目里。

## 7. 相对 Claude Code 的差异

1. 做完的子代理默认不能接着派，每一轮新开。
2. 读插件缓存里的文件默认可能要审批。
3. 指令文件不读 `CLAUDE.md`。
4. 只有命令行能从市场安装，桌面 App 和 IDE 只能导入 ZIP 包。

## 8. 已实测与待实测

已实测（本机命令行，临时的 `HOME` 和 `QODER_CLI_HOME`，不登录、不调模型）：

- 仓库不加 `.qoder-plugin/` 时，清单校验通过，只对 `icon` 报一条警告。
- 本仓库目录加成市场、安装都成功。
- 技能列表里有全部共享技能，名字是 `coding-flow:<技能名>`；角色列表里有六个 `coding-flow:<角色名>`。
- 更新市场、更新插件、卸载、移除市场的命令都能执行。
- 只换 `QODER_CLI_HOME` 时，全局的 Git 忽略文件里被写进两条规则。

待实测，除标明的以外都要登录后起一次模型会话：

- 从 GitHub 加市场、安装（不用登录）。
- 派出插件角色、完工通知主会话的全链路，以及续不上时新开实例的实际表现。
- 模型按 `coding-flow:<技能名>` 加载技能，以及 `start-flow` 读 `roles/tech-leader.md` 时会不会被审批拦住。
- `AskUserQuestion` 承载卡口的实际表现，以及 `deep-discuss` 连续多轮提问时模型会不会每轮都用它。
- 写文件和 Git 命令在默认权限下的表现。
- 打开实验开关后续发能不能用。
- 国内版命令行。

## 附录

- 官方文档：<https://docs.qoder.com/>
- 同类报告：[feasibility-claude-code.md](feasibility-claude-code.md)、[feasibility-codex.md](feasibility-codex.md)、[feasibility-antigravity.md](feasibility-antigravity.md)、[feasibility-copilot.md](feasibility-copilot.md)、[feasibility-deepseek-harness.md](feasibility-deepseek-harness.md)、[feasibility-cursor.md](feasibility-cursor.md)、[feasibility-grok.md](feasibility-grok.md)、[feasibility-opencode.md](feasibility-opencode.md)、[feasibility-pi.md](feasibility-pi.md)、[feasibility-qwen-code.md](feasibility-qwen-code.md)、[feasibility-workbuddy.md](feasibility-workbuddy.md)
- 方案文档：[plugin-plan.md](plugin-plan.md)；流程文件：[flow-schema.md](flow-schema.md)
