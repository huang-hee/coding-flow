# 方案在 Qwen Code 上的可行性

结论：不用加文件。Qwen Code 能直接装 Claude Code 的市场，读 `.claude-plugin/` 的市场清单和插件清单，安装时转换成自己的扩展。技能、角色、多 agent 派发和结构化提问都有对应机制，后台子代理完工会通知主会话，能接着发给原实例，没有需要降级的地方。和 Claude Code 的差别在命名：技能带扩展名前缀，角色没有前缀。依据来自源码、官方文档和不调模型的命令实测，要起一次模型会话才能确认的点单列在最后。

「Qwen Code」指命令行 `qwen`。桌面端、IDE 插件和 Web 用的是同一套运行时，默认共用一个配置目录，这几端都没有实测。

## 1. 逐项对照

<!-- prettier-ignore -->
| 方案要点 | Qwen Code 机制 | 可行性 | 说明 |
| --- | --- | --- | --- |
| tech-leader 是主会话身份 | 调用 `start-flow` 时读取 `roles/tech-leader.md` 正文 | 可行 | 装在用户级目录时读扩展里的文件不审批，见 §5 |
| 六种岗位角色定义 | 安装时把清单 `agents` 列的角色文件转成扩展的角色 | 可行，已实测 | 名字不带前缀，见 §4 |
| 后台任务派出不等、完工唤醒 | `agent` 工具的 `run_in_background`，完成后通知主会话 | 可行 | 主会话派出的默认在后台 |
| 前台任务做完才往后 | 主会话自己做，不派子代理 | 可行 | 与 Claude Code 口径一致 |
| `wait` 等待：等的任务完成后接着派给原实例 | `send_message` 传任务 ID | 可行 | 任务 ID 可以用 `list_agents` 查 |
| 多实例并发 | 一次可以派出多个 | 可行 | 并发上限未确认 |
| 流程文件只由主会话读写 | 方案约定只有一个写入方 | 可行 | 不需要加锁 |
| 卡口向用户提问 | 主会话的 `ask_user_question` | 可行 | `qwen -p` 下不可用，见 §5 |
| 技能与模板相对路径 | `skill` 工具返回正文时带上技能目录 | 可行 | 按它拼出模板和角色文件的路径 |
| 技能互调 | 扩展技能注册成 `coding-flow:<技能名>` | 可行 | 和正文里的写法一致，模型按它调用待实测；`update-file` 带 `paths`，有条件，见 §3 |
| 跨会话靠 `state.yaml` 恢复 | 新会话里触发 `start-flow`，按当前分支找 `state.yaml` | 可行 | 新会话能否续旧会话的子代理未确认 |
| 清单与分发 | 读 `.claude-plugin/` 的两份清单，`qwen extensions install` 安装 | 可行，本地仓库已实测 | 见 §2 |
| 编排引擎 | 未确认 | 不涉及 | 核心编排本来就在主会话的技能里 |

## 2. 清单、安装与更新

- **认哪份清单有先后**：依次是带 Agent Plugins 标识的根 `plugin.json`、`qwen-extension.json`、`gemini-extension.json`，安装命令指定了插件名时读 `.claude-plugin/marketplace.json`，再往后是 `.qoder-plugin/plugin.json` 和 `.claude-plugin/plugin.json`。其他平台的清单目录它不看。
- **仓库里不放 `qwen-extension.json` 和 `gemini-extension.json`**：这两个文件排在 Claude 清单前面，放了就按它们加载，不再转换 Claude 清单。按它自己的清单加载时角色只从扩展目录下的 `agents/` 找，`roles/` 里的角色加载不出来。
- **安装**：`qwen extensions install <仓库>:coding-flow`。市场里只有一个插件也要带上 `:<插件名>`。命令见 [README](../README.md#安装)。
- **安装是复制加转换**：复制整仓，不按 `files` 过滤。清单 `agents` 列的角色文件逐个复制到副本的 `agents/` 下，`skills/` 原样保留，副本里生成一份它自己的扩展清单。清单里的图标和显示名不带过去。
- **从 GitHub 安装先找发行版**：仓库有 GitHub Release 时装的是最新发行版，没有才克隆默认分支。
- **更新和卸载按扩展名**：`qwen extensions update coding-flow`、`qwen extensions uninstall coding-flow`。本地目录来源改了源码后，卸载重装才生效。
- **直读源码的方式用不了**：`qwen extensions link` 只认它自己的扩展清单，只有 Claude 清单时失败。
- **本地验证用临时 `QWEN_HOME`**：安装落在临时目录里，不动 `~/.qwen`。没有校验清单的命令，装上之后用 `qwen extensions list` 看来源、技能和角色。

## 3. 技能

- **名字**：扩展里的技能注册成 `coding-flow:<技能名>`，用户输入 `/coding-flow:start-flow`。
- **模型怎么读正文**：专门的 `skill` 工具，按名字加载，返回的正文前面带着技能目录。
- **相对路径**：`./templates/<名>.md`、`../../roles/tech-leader.md` 按技能目录拼出来。安装是整仓复制，`roles/` 在副本里。
- **技能互调命名**：正文里写的 `coding-flow:deep-discuss` 和注册的名字一致。
- **frontmatter**：认 `name`、`description`、`argument-hint`、`paths` 等，其他平台的兼容字段忽略。带 `paths` 的技能要等会话碰到匹配的文件后模型才调得了。本仓库只有 `update-file` 写了这个字段，匹配所有 `.md` 文件，按这个机制，会话里还没碰过 `.md` 文件时模型可能调不到它。新开的后台子代理会不会因此调不到，没有实测。
- **压缩**：没有查到压缩后是否保留技能正文。流程状态和结论要落在流程文件里，不能只留在对话中。

## 4. 角色与多 Agent

- **注册和引用名**：角色名没有命名空间，用 `roles/*.md` 里的 `name`，派发时 `subagent_type` 填 `engineer`。
- **同名时扩展的排最后**：优先级是项目、用户、内置、扩展。用户在自己目录里定义了同名角色时，用的是用户那份。
- **角色文件的字段**：只有 `name` 和 `description` 就合法。转换时会重写 frontmatter，本仓库的角色只有这两个字段。
- **派发工具**：`agent`，参数有 `description`、`prompt`、`subagent_type`、`run_in_background`、`isolation`、`working_dir`。
- **前台和后台**：主会话派出的默认在后台，完成后通知主会话；`run_in_background` 传假时阻塞到拿到结果。派发时写明用后台。
- **续发**：`send_message` 带任务 ID 接着发给原实例，`list_agents` 能查到任务 ID。同一个任务后面的轮次、中途交回的答复都这样发。能不能发给还在跑的实例未确认，发不出去时按方案追加一轮。
- **子代理能调技能，不能向用户提问**：要问的事带回主会话问，和卡口只在主会话的口径一致。
- **工作区**：`isolation` 可以让子代理在隔离的目录里跑，方案不用。

## 5. 卡口与权限

- **卡口**：`ask_user_question` 一次一到四题，每题二到四个选项，支持多选和标出推荐项。
- **`qwen -p` 下不可用**：非交互运行没有提问工具，流程的真实使用在交互界面里。
- **读扩展里的文件**：用户级安装目录在免审批的名单里，读角色文件和模板不会问。装到项目级时不在名单里，会不会问未确认。
- **写文件和 Git 命令**：按 Qwen Code 自己的审批模式走，各模式下的表现列入待实测。

## 6. Hooks 与指令文件

- **方案不依赖 hook**。转换 Claude 插件时，清单写了 `hooks` 才带过去，没写只自动读 `hooks/hooks.json`。本仓库清单不写 `hooks`，约定也不放 `hooks/hooks.json`。
- **指令文件**：从 Claude 清单转换来的扩展只读扩展根的 `QWEN.md`，本仓库没有这个文件，仓库根的 `AGENTS.md` 不会被注入到业务项目里。

## 7. 相对 Claude Code 的差异

1. 安装时转换成它自己的扩展，装的是一份副本。
2. 角色没有插件前缀，同名时用户自己的那份优先。
3. 图标和显示名不带过去。

## 8. 已实测与待实测

已实测（本机命令行，临时 `QWEN_HOME`，不调模型）：

- 从本地仓库目录执行 `qwen extensions install <目录>:coding-flow` 安装成功。
- `qwen extensions list` 显示来源是 Claude，列出全部共享技能和六个角色。
- 安装副本里生成了它自己的扩展清单和 `agents/` 目录。
- 更新、卸载的命令都能执行。

待实测：

- 从 GitHub 安装。
- 技能在会话里的名字。列表里显示的是不带前缀的名字，带前缀是读源码得的。
- 模型按 `coding-flow:<技能名>` 加载技能，以及 `start-flow` 读到 `roles/tech-leader.md`。
- 派出角色、完工通知主会话、`send_message` 续发的全链路。
- 新开的后台子代理没读过 `.md` 文件时，能不能调到带 `paths` 的 `update-file`。
- `ask_user_question` 承载卡口的实际表现，以及 `deep-discuss` 连续多轮提问时模型会不会每轮都用它。
- 写文件和 Git 命令在各审批模式下的表现。
- 换新会话后能否续旧会话派出的子代理。
- 桌面端和 IDE 插件里的表现。

## 附录

- 官方仓库：<https://github.com/QwenLM/qwen-code>
- 同类报告：[feasibility-claude-code.md](feasibility-claude-code.md)、[feasibility-codex.md](feasibility-codex.md)、[feasibility-antigravity.md](feasibility-antigravity.md)、[feasibility-copilot.md](feasibility-copilot.md)、[feasibility-deepseek-harness.md](feasibility-deepseek-harness.md)、[feasibility-cursor.md](feasibility-cursor.md)、[feasibility-grok.md](feasibility-grok.md)、[feasibility-opencode.md](feasibility-opencode.md)、[feasibility-pi.md](feasibility-pi.md)、[feasibility-qoder.md](feasibility-qoder.md)、[feasibility-workbuddy.md](feasibility-workbuddy.md)
- 方案文档：[plugin-plan.md](plugin-plan.md)；流程文件：[flow-schema.md](flow-schema.md)
