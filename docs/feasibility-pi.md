# 方案在 Pi 上的可行性

结论：技能 Pi 能直接加载。多 agent 派发和结构化提问 Pi 自己没有，要靠两个社区包补：子代理包 `@tintinweb/pi-subagents` 必须装，角色由它注册和派发，后台、完工通知、续发都在它里面；提问包 `@juicesharp/rpiv-ask-user-question` 建议装，不装时卡口以普通对话提问。两个包都装上后，方案用到的机制都有对应。分发上 Pi 不读 `.claude-plugin/` 等其他平台的清单，包声明写在仓库根 `package.json` 的 `pi` 字段，不需要入口代码。依据来自源码、随包文档、子代理包的自述和不调模型的命令实测，要起一次模型会话才能确认的点单列在最后。

「Pi」指命令行 `pi`。官方桌面端 Pi Roam 是另一套运行时，不读 `pi install` 装的包，用不了。

## 1. 逐项对照

<!-- prettier-ignore -->
| 方案要点 | Pi 机制 | 可行性 | 说明 |
| --- | --- | --- | --- |
| tech-leader 是主会话身份 | 调用 `start-flow` 时读取 `roles/tech-leader.md` 正文 | 可行 | Pi 没有审批，读文件不会被拦 |
| 六种岗位角色定义 | 子代理包按 `pi.subagents.agents` 把 `roles/` 注册成角色 | 可行，已实测 | 名字不带前缀，见 §4 |
| 后台任务派出不等、完工唤醒 | 子代理包的 `Agent` 工具，默认后台，完成后通知主会话 | 可行 | 依据是子代理包的自述 |
| 前台任务做完才往后 | 主会话自己做，不派子代理 | 可行 | 与 Claude Code 口径一致 |
| `wait` 等待：等的任务完成后接着派给原实例 | `Agent` 工具的 `resume` | 可行 | 保留原来的对话 |
| 多实例并发 | 并发上限默认 10，超出的排队 | 可行 | 方案只由主会话派发 |
| 流程文件只由主会话读写 | 子代理默认和主会话共用工作目录 | 可行 | 只有一个写入方，不需要加锁 |
| 卡口向用户提问 | 提问包的 `ask_user_question` | 可行，要装提问包 | 不装时以普通对话提问，见 §5 |
| 技能与模板相对路径 | 技能清单给出 `SKILL.md` 的绝对路径 | 可行 | 模型按它拼出模板和角色文件的路径 |
| 技能互调 | 技能是不带前缀的名字，正文里写的是 `coding-flow:<技能名>` | 待实测 | 模型要自己对上去掉前缀的名字，见 §3 |
| 跨会话靠 `state.yaml` 恢复 | 新会话里触发 `start-flow`，按当前分支找 `state.yaml` | 可行 | 新会话能否续旧会话的子代理未确认 |
| 包声明与分发 | `package.json` 的 `pi` 字段，`pi install` 从 Git 安装 | 可行，本地目录已实测 | 见 §2 |
| 编排引擎 | 子代理包带一个工作流脚本工具 | 不适合核心，适合增强 | 见 §6 |

## 2. 包声明、安装与更新

- **包声明**：`pi.skills` 指向 `skills/`。`pi` 下写了资源键之后，Pi 不再自动发现包根的其他目录，只加载声明的这一处。
- **角色声明**：`pi.subagents.agents` 指向 `roles/`。Pi 自己不认这个键，读它的是子代理包。
- **没有入口代码**：Pi 的扩展是一段代码，本仓库没有写，技能和角色都靠声明。
- **安装**：`pi install git:github.com/<仓库>`。命令见 [README](../README.md#安装)。
- **从 Git 安装是整仓克隆**：不按 `files` 过滤，仓库里有什么就带下来什么。克隆后有 `package.json` 就执行一次 `npm install`，不装开发依赖。本仓库没有运行时依赖，也没有安装时执行的脚本。
- **本地目录**：`pi install <目录>` 是引用，不复制。`pi -e <目录>` 只对这一次会话加载，但子代理包不读这样加载的包里的角色。
- **更新**：`pi update <来源>`，按 Git 提交判断，不看版本号。更新时克隆目录里的本地改动会被丢弃。
- **伴随包各装一次**：`pi install npm:@tintinweb/pi-subagents`、`pi install npm:@juicesharp/rpiv-ask-user-question`。
- **提交检查**：`.scripts/check.mjs` 检查 `pi.skills`、`pi.subagents.agents` 指向的是仓库内的目录。
- **本地验证用临时 `PI_CODING_AGENT_DIR`**：安装落在临时目录里，不动 `~/.pi`。Pi 没有校验包声明的命令，技能有没有加载用 RPC 模式查，做法见 [development.md](development.md#pi)。

## 3. 技能

- **名字**：技能是不带前缀的名字，Pi 没有命名空间。用户输入 `/skill:start-flow`。
- **同名时用户自己的优先**：包里的资源优先级最低，用户目录或项目目录里有同名技能时，用的是那一份。
- **模型怎么读正文**：没有专门的技能工具。系统提示列出每个技能的名字、描述和 `SKILL.md` 的绝对路径，模型用读文件工具取正文。
- **相对路径**：`./templates/<名>.md`、`../../roles/tech-leader.md` 按 `SKILL.md` 的绝对路径拼出来。模板和角色文件都在克隆下来的仓库里。
- **技能互调命名**：正文里写的 `coding-flow:deep-discuss`，在 Pi 里登记的名字是 `deep-discuss`。模型能否对上，列入待实测。
- **frontmatter**：只取 `name`、`description`、`disable-model-invocation`，其他平台的兼容字段忽略。
- **压缩**：Pi 有压缩，没有查到压缩后保留技能正文的说法。流程状态和结论要落在流程文件里，不能只留在对话中。

## 4. 角色与多 Agent

- **Pi 自己没有子代理**：派发、后台、续发全部来自子代理包。不装这个包，后台任务派不出去，连默认子任务也没有，所以它是必装的。
- **注册和引用名**：角色用 `roles/*.md` 里的 `name`，不带前缀，派发时填 `engineer`。角色和描述列在 `Agent` 工具的说明里，模型照着选。
- **同名时用户自己的优先**：包里声明的角色排在最后，用户在自己目录里定义了同名角色时用的是用户那份。`reviewer`、`engineer` 这类名字容易撞上。
- **派发工具**：`Agent`。默认在后台跑，派出就返回 ID，完成时通知主会话；`run_in_background` 传假时阻塞到拿到结果。
- **续发**：`resume` 接着原来的会话往下做，保留对话上下文。方案里同一个任务一轮返回后才派下一轮，中途交回的也是停下来等答复，正好满足。能不能给还在跑的实例发消息未确认，发不出去时按方案追加一轮。
- **并发**：上限默认 10，超出的排队。
- **嵌套**：自定义角色默认不能再派子代理，要在角色文件里另外打开。方案里派发只由主会话的 `start-flow` 发起，不受影响。
- **角色默认带着主会话的技能**：角色文件不写 `skills` 时继承主会话的技能，子代理里能读到插件技能。
- **角色文件的字段**：子代理包认 `model`、`skills`、`isolation` 等一批字段。本仓库的角色只写 `name` 和 `description`，其余走默认值。
- **工作区**：子代理默认和主会话共用工作目录。可以让它在单独的工作树里跑，方案不用。

## 5. 卡口与权限

- **Pi 自己没有提问工具**：提问包注册 `ask_user_question`，一次最多四问，每问二到四个选项，问题的标题有长度上限。
- **不装提问包**：卡口以普通对话的形式提问，用户打字回答，流程能走，只是没有选项卡片。
- **Pi 没有审批**：工具调用直接以当前系统用户的权限执行，读包内文件、写文档、执行 Git 命令都不会被拦，包括 `git push`。安全靠限制 Pi 能碰到的文件和凭据，比如放进容器里跑。卡口全靠技能里的提问。
- **项目信任**：只管要不要加载项目目录里带的设置和资源，不限制工具能做什么。

## 6. 工作流引擎

子代理包带一个工作流工具：一段 JavaScript 脚本把工作扇出给多个子代理。定位和 Claude Code Dynamic Workflows 相同，不承担交互卡口和主流程状态，核心编排留在主会话的技能里。

## 7. Hooks 与指令文件

- **方案不依赖 hook**。Pi 没有 hooks 配置文件，扩展点在扩展代码里，本仓库没有写扩展。仓库里其他平台的 hook 文件它不读。
- **指令文件**：每个目录取一份，依次找 `AGENTS.override.md`、`AGENTS.md`、`CLAUDE.md`，从全局目录和工作目录逐级向上读。这是业务项目自己的规则，包根的 `AGENTS.md` 不在读取路径上，不会被注入。

## 8. 相对 Claude Code 的差异

1. 子代理和提问靠两个社区包，要另外装。
2. 技能和角色都没有插件前缀，同名时用户自己的那份优先。
3. 没有专门的技能工具，模型按路径读 `SKILL.md`。
4. 没有审批这一层。
5. 桌面端 Pi Roam 用不了。

## 9. 已实测与待实测

已实测（本机命令行，临时 `PI_CODING_AGENT_DIR`，不调模型）：

- `pi install <本地目录>` 后，RPC 模式返回全部共享技能，来源标的是包。
- 装上子代理包后，六个角色出现在 `Agent` 工具的说明里。
- 装上提问包后，`ask_user_question` 工具注册成功。
- 按 Git 安装的步骤手动克隆，再执行同一条 `npm install`，没有报错。

待实测：

- 真正从 GitHub 执行 `pi install`、`pi update`、`pi remove`。
- 派出角色、完工通知主会话、`resume` 续发的全链路。
- 模型按路径读技能正文，以及 `start-flow` 读到 `roles/tech-leader.md`。
- 正文里 `coding-flow:<技能名>` 的写法能否对上不带前缀的技能。
- `ask_user_question` 承载卡口的实际表现，以及不装提问包时的表现。
- 子代理里读插件技能，以及子代理能不能向用户提问。
- 换新会话后能否续旧会话派出的子代理。

## 附录

- 官方文档：<https://pi.dev/docs/latest>
- 子代理包：<https://www.npmjs.com/package/@tintinweb/pi-subagents>；提问包：<https://www.npmjs.com/package/@juicesharp/rpiv-ask-user-question>
- 同类报告：[feasibility-claude-code.md](feasibility-claude-code.md)、[feasibility-codex.md](feasibility-codex.md)、[feasibility-antigravity.md](feasibility-antigravity.md)、[feasibility-copilot.md](feasibility-copilot.md)、[feasibility-deepseek-harness.md](feasibility-deepseek-harness.md)、[feasibility-cursor.md](feasibility-cursor.md)、[feasibility-grok.md](feasibility-grok.md)、[feasibility-opencode.md](feasibility-opencode.md)、[feasibility-qwen-code.md](feasibility-qwen-code.md)、[feasibility-qoder.md](feasibility-qoder.md)、[feasibility-workbuddy.md](feasibility-workbuddy.md)
- 方案文档：[plugin-plan.md](plugin-plan.md)；流程文件：[flow-schema.md](flow-schema.md)
