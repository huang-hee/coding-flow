# ROADMAP

从零搭一个面向 Claude Code、Codex、Copilot CLI、Cursor 的 agent 插件市场，边做边学。先把 Claude Code 做透：Codex 和 Copilot CLI 都能直接读 `.claude-plugin/marketplace.json`，所以这一层就是各平台共用的底座。首个插件是面向开发工程师的工作流插件。

## 怎么推进

- **开场**：会话里说「开始今天的任务」。Claude 读这份清单，说明当前阶段，布置本次的目标、必读文档、要写的文件和验收命令。
- **分工**：你手写，Claude 只做 review。review 时 Claude 跑只读的验收命令，按「错误 / 隐患 / 建议」列问题并附文档依据，不改你的文件。卡住时 Claude 逐级给提示：先给方向，再指文档位置，最后点关键字段。
- **勾选**：一项验收通过才勾。凡是会改本机配置的命令（添加市场、安装、卸载），由你执行，或者你明确授权 Claude 执行。
- **提醒**：工作日 09:00 本机会弹通知，内容是第一个未勾选项。要保证提醒能解析，格式别动：阶段标题写成 `## 阶段 N · 名称`，任务写成顶格的 `- [ ]`。
- **文档**：只写知识和结论，不写日期、版本号和改动记录。指南 `docs/plugin-dev-guide.md` 是参考手册，每个阶段做完，都回头修正跟实际对不上的地方。

## 阶段 0 · 地基

- [x] 审阅这份 ROADMAP，按你的想法改
- [x] `.gitignore` 补上 `.history/`
- [x] 做首次提交（push 留到阶段 8）

验收：`git status` 干净，`git log --oneline` 能看到首个提交。

## 阶段 1 · 市场的定义

读：指南 §10；<https://code.claude.com/docs/en/plugin-marketplaces>

- [x] 定市场名和 owner（市场名会写进安装命令 `插件名@市场名`，以后改名得写 `renames`）
- [x] 写仓库根的 `.claude-plugin/marketplace.json`，`plugins` 先留空数组
- [x] 在本地添加一遍市场，再移除

验收：

```bash
claude plugin validate .
claude plugin marketplace add ./ --scope local
claude plugin marketplace list
claude plugin marketplace remove <市场名> --scope local
```

## 阶段 2 · 插件的定义

读：指南 §1.2、§3.1、§9；<https://code.claude.com/docs/en/plugins>、<https://code.claude.com/docs/en/plugins-reference>

- [x] 给开发工作流插件定名（kebab-case）
- [x] 写 `plugins/<插件名>/.claude-plugin/plugin.json`
- [x] 写一个最小 skill `plugins/<插件名>/skills/<技能名>/SKILL.md`，内容用占位，先不放流程设计

验收：

```bash
claude plugin validate plugins/<插件名>
claude --plugin-dir ./plugins/<插件名>   # 在这个会话里调 /<插件名>:<技能名>
```

## 阶段 3 · 登记与安装链路

读：指南 §1.3、§10.2、§14；<https://code.claude.com/docs/en/discover-plugins>

- [x] 在市场里加条目，`source` 写相对路径
- [x] 走一遍安装，然后改 SKILL.md 正文，看新会话里有没有变化
- [x] 卸载插件、移除市场，清场

验收：

```bash
claude plugin marketplace add ./ --scope local
claude plugin install <插件名>@<市场名> --scope local
claude plugin list
# 新开会话调 /<插件名>:<技能名>
claude plugin uninstall <插件名>@<市场名> --scope local
claude plugin marketplace remove <市场名> --scope local
```

## 阶段 4 · Skill 深入

读：指南 §3 全节、§15.2；<https://code.claude.com/docs/en/skills>

- [x] 把触发条件写进 description，验证能自动触发
- [x] 写一个带参数的 skill（`$ARGUMENTS`）
- [x] 写一个只能手动触发的 skill（`disable-model-invocation: true`）
- [x] 写一个用 `${CLAUDE_SKILL_DIR}` 调捆绑脚本的 skill

验收：`claude plugin validate --strict plugins/<插件名>` 通过；自动触发、手动触发各验证一次；`claude plugin details <插件名>` 看 token 成本。

## 阶段 5 · Agent 与 Hooks

读：指南 §4、§5、§7；<https://code.claude.com/docs/en/sub-agents>、<https://code.claude.com/docs/en/hooks>

- [x] 写一个子代理 `agents/<名>.md`
- [ ] 写 `hooks/hooks.json`，脚本放 `scripts/`：SessionStart 注入上下文，或者 PreToolUse 拦截，二选一
- [ ] 验证 exit 2 能阻断

验收：执行 `/reload-plugins` 后，`/context` 里能看到这个 agent；hook 能按预期触发。排错看指南 §13.3。

## 阶段 6 · MCP、bin、userConfig（选学）

读：指南 §6、§8、§12

- [ ] 在 `bin/` 放一个命令
- [ ] 用 `.mcp.json` 接一个现成的 MCP server
- [ ] 声明一项 userConfig

验收：在 Bash 里能直接调这个命令；`/mcp` 里能看到 server。

## 阶段 7 · 仓库工程化

读：指南 §13、§15

- [ ] 写仓库 `CLAUDE.md`：命名、目录、版本约定
- [ ] 写 `README.md`：安装方法
- [ ] 写 `scripts/check.mjs`（零依赖 Node）：检查市场条目与目录一一对应、三处 name 一致、kebab-case，最后调 `claude plugin validate --strict`
- [ ] 定要不要上 Prettier

验收：`node scripts/check.mjs` 通过；故意造出名字不一致、目录缺失、JSON 损坏三种错，每一种都能被抓到。

## 阶段 8 · 版本与发布

读：指南 §14、§11.4

- [ ] 定版本策略
- [ ] push 到 GitHub
- [ ] 打 tag
- [ ] 从 GitHub 源装一遍，再抬版本，验证能收到更新

验收：

```bash
claude plugin tag --dry-run plugins/<插件名>
claude plugin marketplace add huang-hee/agents-workflow
claude plugin install <插件名>@<市场名>
# 抬 version 并 push 之后
claude plugin marketplace update <市场名>
claude plugin update <插件名>@<市场名>
```

## 阶段 9 · 开发工作流插件成型

- [ ] 你用代码描述流程：节点、变量、判断逻辑
- [ ] Claude 从代码梳理出方案文档和流程图，你确认
- [ ] 落进插件：draw-flow 生成 flow.yaml，技能返回 passed 做判定，卡口走 AskUserQuestion，先跑默认流程
- [ ] 在一个真实业务仓库里跑通一次跨会话的流程

已定的方向：

- 内置一套完整流程，由 agent 驱动。
- 流程文件 agent 可读，字段定稿见 `docs/flow-schema.md`；条件不用自然语言，检查类技能返回带 passed。
- 流程状态放在业务仓库里，跟文档一起提交。
- 核心只用可移植机制。
- 方案定稿见 `docs/plugin-plan.md`，Claude Code 上的可行性与实测见 `docs/feasibility-claude-code.md`。
- 卡口确认必须是用户的明确选择，不把「继续」「嗯」或没回答当确认。

延后讨论：流程点可配置归二期。待拍板三处：前台任务口径改为「派出后等完工通知」、flow.yaml 状态写入走加锁脚本、模板放进各技能目录。

验收：阶段 3、7、8 的命令全部通过。

## 阶段 10 · Dynamic workflows 增强

读：<https://code.claude.com/docs/en/workflows>、<https://code.claude.com/docs/en/plugins-reference>；本机官方插件 `claude-security`、`code-modernization` 里的 `workflows/` 和入口 skill / 命令

- [ ] 先跑 `/workflow-authoring` 看编写参考，在 `.claude/workflows/` 手写一个最小 workflow，`/reload-skills` 后用 `/<名>` 跑通
- [ ] 从阶段 9 的流程里挑一个适合扇出的节点，写成插件 `workflows/<名>.js`
- [ ] 写一个入口 skill：用户调用它时调 Workflow，结果交给现有 skill 或脚本写回业务仓库
- [ ] 回头修正指南里 workflow 的说明（触发条件写成了「需要用户显式选择多 agent 编排」）

已定的方向：

- workflow 只做增强。其他平台没有这个能力，核心流程不能依赖它。
- workflow 自己不写文件、不向用户提问：结果落盘交给入口 skill，人工签核放在两次 workflow 运行之间。

延后讨论（做到时再议）：Workflow 不可用时拒绝运行还是降级成派 subagent；参数非法时返回提示还是直接抛错。

验收：

```bash
claude --plugin-dir ./plugins/<插件名> --debug   # 日志里有 "Total plugin workflows loaded"
# 会话里：/ 补全能看到 /<插件名>:<workflow 名>
# 分别用 /<插件名>:<workflow 名> <文本> 和入口 skill 各跑通一次，在 /workflows 里看每个 agent 的 token
```

## 阶段 11 · Codex

读：<https://developers.openai.com/plugins/build/plugins>

- [ ] 验证 Codex 能不能直接读本市场
- [ ] 决定要不要加 Agent Plugins 的根 `plugin.json` 和 `.agents/plugins/marketplace.json`
- [ ] 让 `check.mjs` 支持多份清单

验收（开场先跑 `codex plugin --help` 核对命令）：

```bash
codex plugin marketplace add <仓库路径>
codex plugin add <插件名>@<市场名>
```

## 阶段 12 · Copilot CLI

- [ ] 验证 Copilot CLI 能不能直接读本市场

验收（开场先跑 `copilot plugin --help` 核对命令）：用 `copilot plugin marketplace add` 添加本市场，再安装插件并调用。

## 阶段 13 · Cursor

- [ ] 做决定：装上 Cursor 实测，还是只按文档加 `.cursor-plugin/` 清单
- [ ] 按决定落地

## 阶段 14 · 收尾

- [ ] 指南和仓库实际保持一致
- [ ] README 补上各平台的安装说明

## 附录 · 撤掉提醒

```bash
launchctl bootout gui/$(id -u)/com.huanghe.agents-workflow-remind
rm ~/Library/LaunchAgents/com.huanghe.agents-workflow-remind.plist
rm -r ~/.config/agents-workflow
```
