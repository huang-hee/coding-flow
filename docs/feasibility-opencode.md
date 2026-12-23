# 方案在 opencode 上的可行性

结论：技能、角色、多 agent 派发和结构化提问在 opencode 里都有对应机制，子代理始终在后台跑，完工后主会话收到结果，能接着发给原实例，没有需要降级的地方。和其他端的差别在分发。它没有声明式的清单和市场，不读 `.claude-plugin/` 等其他平台的清单，插件是一个带 JS 入口的包：入口声明写在仓库根 `package.json` 的 `exports["./server"]`，技能和角色由 `adapters/opencode/` 的入口在加载时注册。只接 2.x，1.x 的插件接口不一样。依据来自源码、官方文档和不调模型的命令实测，要起一次模型会话才能确认的点单列在最后。

「opencode」指 Anomaly 维护的那一个。终端界面、`opencode run`、桌面端和 Web 连的是同一个本地后台服务，会话、配置、权限、工具都在服务里，装一次各端都有。

## 1. 逐项对照

<!-- prettier-ignore -->
| 方案要点 | opencode 机制 | 可行性 | 说明 |
| --- | --- | --- | --- |
| tech-leader 是主会话身份 | 调用 `start-flow` 时读取 `roles/tech-leader.md` 正文 | 可行 | 默认权限下读文件不审批，见 §5 |
| 六种岗位角色定义 | 入口把 `roles/*.md` 注册成子代理 `coding-flow:<角色名>` | 可行，已实测 | 见 §4 |
| 后台任务派出不等、完工唤醒 | `subagent` 工具派出后立即返回会话 ID，子代理空闲时主会话收到结果消息 | 可行 | 子代理始终在后台 |
| 前台任务做完才往后 | 主会话自己做，不派子代理 | 可行 | 宿主没有阻塞式的派发，方案也用不到 |
| `wait` 等待：等的任务完成后接着派给原实例 | `subagent` 传 `sessionID` | 可行 | 已结束和还在跑的实例都能发 |
| 多实例并发 | 一次可以派出多个，嵌套默认两层 | 可行 | 方案只由主会话派发，并发上限未确认 |
| 流程文件只由主会话读写 | 方案约定只有一个写入方 | 可行 | 不需要加锁 |
| 卡口向用户提问 | 主会话的 `question` 工具 | 可行 | `opencode run` 下不可用，见 §5 |
| 技能与模板相对路径 | `skill` 工具返回正文、技能目录和文件名 | 可行 | 按技能目录拼出模板和角色文件的路径 |
| 技能互调 | 技能 ID 注册成 `coding-flow:<技能名>`，`skill` 工具按 ID 查 | 可行，注册已实测 | 和正文里的写法一致，模型按它调用待实测 |
| 跨会话靠 `state.yaml` 恢复 | 新会话里触发 `start-flow`，按当前分支找 `state.yaml` | 可行 | 新会话续不了旧会话的子代理 |
| 入口与分发 | `package.json` 的 `exports["./server"]`，`opencode plugin add` 从 Git 安装 | 可行，已实测 | 见 §2 |
| 编排引擎 | 没有对应机制 | 不涉及 | 核心编排本来就在主会话的技能里 |

## 2. 入口、安装与更新

- **插件就是一个包**：npm 包、Git 仓库或本地目录都行，带一个 JS 入口，默认导出 `{ id, setup(ctx) }`。没有清单文件，也没有市场。
- **入口怎么找**：宿主先找包的 `./server` 导出，再找包根。仓库根 `package.json` 的 `exports["."]` 已经给了 DeepSeek Harness，opencode 的入口挂在 `exports["./server"]`，两家各读各的。
- **入口做什么**：读 `skills/*/SKILL.md` 和 `roles/*.md`，自己解析 frontmatter，把技能和角色注册进宿主。不依赖任何 npm 包，从 Git 安装时不需要装依赖。
- **出错只跳过出错的那一项**：`setup` 或注册回调里抛错时，宿主会禁用整个插件。入口对读取和注册都按条目兜住，某个技能或角色文件有问题只少它自己。
- **安装**：`opencode plugin add github:<仓库>`，写进全局配置的 `plugins`。命令见 [README](../README.md#安装)。
- **从 Git 安装只带 `files` 列出的路径**：不跑安装脚本。`package.json` 的 `files` 要包含入口、`skills` 和 `roles`，漏了哪个，装下来的包里就没有它。本地目录不过滤，漏列在本地发现不了。
- **本地目录**：`plugin add` 不接受本地目录，在配置的 `plugins` 里写目录的绝对路径，`~` 不展开，直读源码。
- **更新**：不带分支的安装停在安装时的提交，`opencode plugin update` 手动更新，按提交判断，不看版本号。安装时写了分支的，启动时和每隔一天自动检查。
- **插件是懒加载的**：服务收到第一个请求之后才开始加载插件，一次性的查询命令拿到的技能列表是空的。验证做法见 [development.md](development.md#opencode)。
- **提交检查**：`.scripts/check.mjs` 检查入口文件存在，入口、`skills`、`roles` 都被 `files` 覆盖。`npm run test:opencode` 用假的宿主接口跑一遍入口，核对注册出来的技能和角色。

## 3. 技能

- **名字**：技能 ID 是 `coding-flow:<技能名>`。宿主对 ID 不做格式限制，它自己的 MCP 技能也用带冒号的 ID。带前缀是为了和正文里技能互调的写法一致，也避免和用户目录里的技能撞名。
- **不覆盖已有的同 ID 技能**：入口注册前先查，已经有同一个 ID 的就不动。
- **模型怎么读正文**：提示里列出每个技能的 ID、名字和描述，模型用 `skill` 工具按 ID 加载，返回正文、技能目录和最多十个文件名。
- **用户怎么调起**：终端界面输入 `/skills` 从列表里选，或者在对话里点名 `coding-flow:start-flow`。宿主不为每个技能生成斜杠命令。
- **相对路径**：`skill` 工具返回技能目录，`./templates/<名>.md`、`../../roles/tech-leader.md` 按它拼出来。`roles/` 在 `files` 里，从 Git 安装的包里也有。
- **frontmatter**：入口只取 `name` 和 `description`，`disable-model-invocation` 为真时不放进给模型的技能列表。其他平台的兼容字段不处理。
- **压缩**：没有查到压缩后是否保留技能正文。流程状态和结论要落在流程文件里，不能只留在对话中。

## 4. 角色与多 Agent

- **注册**：宿主的角色接口没有新增，只有按 ID 修改；ID 不存在时按默认值新建一个再交给回调改。默认是主代理，要把 `mode` 改成 `subagent` 才派得出去。
- **引用名**：`coding-flow:<角色名>`。`subagent` 工具按 ID 精确查角色，并把每个可用角色的 ID 和描述列在工具说明里，模型派发时照着填。
- **为什么带前缀**：用户自己定义的角色走的是同一个接口，ID 取角色文件里的 `name`，没写就取文件名。裸名 `reviewer`、`engineer` 会和用户的同名角色落到同一份上，两边的设置混在一起。显示名和 ID 写成一样。
- **正文放 `instructions`**：`system` 会整段替换宿主的基础提示词，里面写文件、改文件、执行命令的用法说明也跟着没了。`roles/*.md` 只写岗位职责，不含工具用法，所以放 `instructions`，追加在基础提示词后面。宿主读用户自己写的角色文件时，正文放的是 `system`；两种放法对角色的实际效果差多少，列入待实测。`instructions` 是 2.x 里后加的字段，较早的 2.x 是否可用未确认。
- **派发工具**：`subagent`，参数有 `agent`、`description`、`prompt`，可选 `model`、`sessionID`。始终在后台跑，派出就返回会话 ID，子代理空闲时主会话收到一条结果消息。
- **续发**：`sessionID` 传之前返回的会话 ID，已结束的和还在跑的都能接着发。同一个任务后面的轮次、中途交回的答复用前一种；内容有变动、写着它的那一轮正在跑时用后一种，发不出去就追加一轮。
- **换新会话后续不了**：续发要求子代理是当前会话派出的，新会话要重新派发，上下文靠流程文件交代。
- **嵌套**：默认两层。方案里派发只由主会话的 `start-flow` 发起，不受影响。
- **子代理能调技能**。
- **子代理能不能向用户提问看权限**：宿主内置的通用子代理把提问权限关了，插件新建的角色默认是开的。入口现在没有动这一项，后台角色调得到提问工具，和「只有主会话和用户对话」的口径不一致。要不要关掉，等用真实模型跑过、看到后台角色提问的实际表现后再定。

## 5. 卡口与权限

- **卡口**：`question` 工具一次可以问多题，每题有标题、选项、是否多选，自动带一个自由输入。
- **`opencode run` 下不可用**：非交互运行没有提问工具，流程的真实使用在交互界面里。
- **默认权限全部放行**：用户没配权限时，主代理和新建的角色什么操作都不审批，只有读 `.env` 一类的文件会问。读包内的角色文件、写文档、执行 Git 命令都不会被拦，卡口全靠技能里的提问。
- **用户配的权限对插件角色同样生效**：配置里写的全局权限规则会加到每个角色上，包括插件注册的这六个。

## 6. Hooks 与指令文件

- **方案不依赖 hook**。opencode 没有 hooks 配置文件，扩展点在插件代码里，入口没有注册任何 hook。仓库里其他平台的 hook 文件它不读。
- **指令文件**：读全局的和工作目录逐级向上的 `AGENTS.md`，没有才读 `CLAUDE.md`。这是业务项目自己的规则，插件包里的 `AGENTS.md` 不在读取路径上，不会被注入。

## 7. 相对 Claude Code 的差异

1. 没有清单和市场，技能和角色由一段入口代码注册。
2. 子代理始终在后台，没有阻塞式的前台调用。
3. 没有逐个技能的斜杠命令。
4. 默认权限全部放行，没有审批这一层。
5. 从 Git 安装只带 `files` 列出的路径。

## 8. 已实测与待实测

已实测（本机命令行，临时的配置和数据目录，不调模型）：

- 本地目录写进 `plugins` 能加载，入口按 `exports["./server"]` 解析。
- 十个技能注册成 `coding-flow:<技能名>`，六个角色注册成 `coding-flow:<角色名>`，角色是子代理、正文在 `instructions`。
- 从本地 Git 仓库用 `opencode plugin add` 安装成功，装下来的包里只有 `files` 列出的路径，十个技能能加载。
- 插件在第一个请求之后才加载。
- 新建角色的默认权限是全部放行，内置通用子代理比它多一条关掉提问的规则。
- 配置里写一条全局权限规则，六个插件角色的权限里都多出这一条。
- 用户自己另有一个同名的 `reviewer` 角色时，带前缀的写法下两个角色并存、互不影响；换成裸名则两份设置落在同一个角色上。

待实测，除标明的以外都要起一次模型会话：

- 派出插件角色、完工后主会话收到结果、传 `sessionID` 续发的全链路。
- 后台角色会不会自己调提问工具，以及提问在界面上怎么呈现。
- 模型按 `coding-flow:<技能名>` 加载技能，以及 `start-flow` 按技能目录读到 `roles/tech-leader.md`。
- `question` 承载卡口的实际表现，以及 `deep-discuss` 连续多轮提问时模型会不会每轮都用它。
- 角色正文经 `instructions` 进入子代理会话后的效果，以及和放 `system` 相比差多少。
- 子代理自己调起插件技能。
- 从 GitHub 安装、更新、卸载的命令（不用模型会话）。
- 桌面端里的表现。

待定：

- 后台角色的提问权限要不要关掉，等上面的实测结果。

## 附录

- 官方文档：<https://opencode.ai/docs/>
- 同类报告：[feasibility-claude-code.md](feasibility-claude-code.md)、[feasibility-codex.md](feasibility-codex.md)、[feasibility-antigravity.md](feasibility-antigravity.md)、[feasibility-copilot.md](feasibility-copilot.md)、[feasibility-deepseek-harness.md](feasibility-deepseek-harness.md)、[feasibility-cursor.md](feasibility-cursor.md)、[feasibility-grok.md](feasibility-grok.md)、[feasibility-pi.md](feasibility-pi.md)、[feasibility-qwen-code.md](feasibility-qwen-code.md)、[feasibility-qoder.md](feasibility-qoder.md)、[feasibility-workbuddy.md](feasibility-workbuddy.md)
- 方案文档：[plugin-plan.md](plugin-plan.md)；流程文件：[flow-schema.md](flow-schema.md)
