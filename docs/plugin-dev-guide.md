# Claude Code 插件与市场开发指南

面向本仓库（`agents-workflow` 市场）的开发手册。前两节是从零跑通的最短路径，第 3 节起按「我要做什么」查对应组件。

一句话认识这套系统：**插件是一个目录**，Claude Code 从固定的几个子目录里认领组件（技能、子代理、钩子、MCP 服务、可执行文件……），**市场是一个 JSON 索引**，把这些目录登记成可安装的条目。清单文件都是可选的，约定优先。

---

## 1. 快速入门

### 1.1 起一个插件

插件最小形态就是一个带 `SKILL.md` 的目录。两条路，按用途选：

**A. 个人试验 / 只给自己用** — 让 CLI 生成脚手架：

```bash
claude plugin init my-tool                       # 最小骨架
claude plugin init my-tool --with skills hooks   # 顺带生成组件目录
```

它落在 `~/.claude/skills/my-tool/`，下次会话自动以 `my-tool@skills-dir` 加载，不用安装，也不用市场。`--with` 可选：`skills`、`agents`、`hooks`、`mcp`、`lsp`、`output-style`、`channel`。

**B. 要进本仓库、发给别人用** — 复制示例插件：

```bash
cp -r plugins/example-plugin plugins/my-tool
```

然后改三处：`plugins/my-tool/.claude-plugin/plugin.json` 的 `name` 与 `description`、技能目录与其 frontmatter `name`、仓库根 `.claude-plugin/marketplace.json` 里加一条 `{ "name": "my-tool", "source": "./plugins/my-tool" }`。细节见第 15 节。

### 1.2 目录长什么样

只有 `plugin.json` 在 `.claude-plugin/` 里面，**其他所有目录都在插件根**。这是最常见的翻车点。

```text
my-tool/
├── .claude-plugin/plugin.json   # 清单，可选；唯一放在这里的文件
├── skills/<name>/SKILL.md       # 技能，主要内容源
├── agents/<name>.md             # 子代理
├── hooks/hooks.json             # 钩子
├── workflows/<name>.js          # 工作流脚本
├── output-styles/<name>.md      # 输出风格
├── themes/<name>.json           # 配色主题
├── monitors/monitors.json       # 后台监视器
├── .mcp.json                    # MCP 服务
├── .lsp.json                    # LSP 服务
├── settings.json                # 默认设置，只认 agent 与 subagentStatusLine
├── bin/                         # 可执行文件，会进 Bash 工具的 PATH
└── scripts/                     # 钩子和技能调用的脚本，位置自由
```

单技能插件可以把 `SKILL.md` 直接放插件根，不建 `skills/`，Claude Code 会当成一个技能加载。这时务必写 frontmatter 的 `name`，否则调用名会退化成安装目录名，而缓存目录名是随版本变的字符串。

### 1.3 装上、试、改完生效

开发期不要反复安装，直接从目录加载：

```bash
claude --plugin-dir ./plugins/my-tool   # 单个插件
claude --plugin-dir ./plugins           # 整个文件夹，每个带清单的子目录算一个插件（需 v2.1.265+）
```

只对当前会话有效，标识是 `<name>@inline`。同名时本地副本盖掉已安装的版本，方便在不卸载的前提下试改动。

改完怎么生效，先看插件是怎么加载的：

| 加载方式                                                             | 改了什么                                                        | 怎么生效                               |
| :------------------------------------------------------------------- | :-------------------------------------------------------------- | :------------------------------------- |
| `--plugin-dir`                                                       | 任何文件，包括 `SKILL.md` 正文                                  | `/reload-plugins`                      |
| 本地目录市场里的相对路径插件（就地加载，不拷进缓存）                 | 任何文件                                                        | 新会话或 `/reload-plugins`，不用抬版本 |
| `~/.claude/skills/`、项目 `.claude/skills/` 下（含 skills-dir 插件） | `SKILL.md` 正文                                                 | 实时检测，立即生效                     |
| 同上                                                                 | `agents/`、`hooks/`、`.mcp.json`、`.lsp.json`、`output-styles/` | `/reload-plugins`                      |
| 任何方式                                                             | `monitors/`                                                     | 重启会话                               |

只有 `~/.claude/skills/` 和项目 `.claude/skills/` 下的 `SKILL.md` 有实时检测，`--plugin-dir` 加载的插件改了 `SKILL.md` 也要 `/reload-plugins`。

验证清单：技能用 `/my-tool:skill-name` 调；子代理看 `/context` 的 Custom Agents 一节，或 @ 提及它的带前缀名；钩子就触发对应事件，然后翻钩子调试日志。

走一遍真实安装链路（把本仓库当本地市场）：

```bash
claude plugin marketplace add ./ --scope local
claude plugin install my-tool@agents-workflow --scope local
```

---

## 2. 按场景选组件

这张表是全文索引。先在左列找到你要干的事，再去对应小节。

| 我要…                                      | 用什么                                         | 关键点                                                      | 小节 |
| :----------------------------------------- | :--------------------------------------------- | :---------------------------------------------------------- | :--- |
| 给 Claude 加一套「遇到 X 就按 Y 做」的流程 | **skill**                                      | 唯一能把成段指令送进上下文的组件；模型自动触发或用户 `/` 调 | 3    |
| 提供一个用户手动触发的命令                 | **skill** + `disable-model-invocation: true`   | 不占自动触发的判断成本                                      | 3    |
| 把一类活儿交给独立上下文的角色去干         | **agent**                                      | 独立上下文窗口、可限工具、可换模型                          | 4    |
| 在某个事件发生时自动跑点什么               | **hooks**                                      | 33 个生命周期事件；能阻断工具调用、能往上下文注入内容       | 5    |
| 每次会话开始时注入固定背景信息             | **hooks** `SessionStart` + `additionalContext` | 这是「插件版 CLAUDE.md」的正解                              | 7    |
| 让 Claude 能直接敲我的命令行工具           | **`bin/`**                                     | 目录进 PATH，裸命令可调                                     | 6    |
| 接外部系统 / 数据库 / SaaS API             | **MCP 服务**                                   | `.mcp.json`，随插件启停                                     | 8    |
| 给某语言加跳转定义、查引用                 | **LSP 服务**                                   | `.lsp.json`                                                 | 8    |
| 盯着日志或轮询状态，有变化就告诉 Claude    | **monitors**                                   | 每行 stdout 变成一条通知；仅交互式会话                      | 8    |
| 让插件装上就改变 Claude 的默认人格         | **`settings.json`** 的 `agent` 键              | 把插件自带 agent 提为主线程                                 | 8    |
| 向用户索要 token / 路径等配置              | **`userConfig`**                               | 启用时弹窗询问，敏感值进钥匙串                              | 12   |
| 把别人写的插件纳进我的市场                 | 市场条目 `source: github`                      | 别人的仓库，自己的索引                                      | 11   |
| 一条命令装一整套插件                       | **bundle 插件**                                | 只有 `name` + `dependencies` 的清单                         | 11   |

## 3. Skill：内容的主载体

技能是插件里唯一能把成段指令送进上下文的组件。位置 `skills/<name>/SKILL.md`，目录名与 frontmatter `name` 保持一致（本仓库的硬约定）。

### 3.1 最小可用形态

```markdown
---
name: release-check
description: 发布前的自检流程。用户说「要发版」「发布前检查」「能不能发」，或准备打 tag、推 release 分支时使用。
---

# 发布前自检

按顺序执行，任一步失败就停下报告，不要自己修：

1. 跑 `node scripts/check.mjs`，不通过直接终止。
2. 确认 `plugin.json` 的 `version` 比上一个 tag 高。
3. 列出本次改动涉及的插件，逐个确认版本已抬。
```

`description` 是唯一真正重要的字段，它决定 Claude 什么时候想起这个技能。写法要点：

- 用用户会说的原话当关键词，而不是内部术语。
- 把最关键的触发场景放最前面。`description` 和 `when_to_use` 合并后，在技能清单里每条截到 1536 字符，上限由设置 `skillListingMaxDescChars` 控制。
- 不想被自动触发就写 `disable-model-invocation: true`，这时 `description` 不进上下文，不占常驻成本。`claude plugin details` 的估算仍会把它算进 always-on，真实情况看 `/context`，见 §13.2。

技能清单（名字 + description + when_to_use）常驻上下文，总预算默认是模型上下文窗口的 1%，可以用设置 `skillListingBudgetFraction` 调比例，或用环境变量 `SLASH_COMMAND_TOOL_CHAR_BUDGET` 设成固定字符数。超预算时 Claude Code 从最少用的技能开始砍掉 description，名字保留；被砍掉 description 的技能仍能调用，但 Claude 很难再主动想起它。正文只在被调用时才载入。

### 3.2 frontmatter 全字段

所有字段都可选，`description` 强烈建议写。插件里的布尔字段接受 `yes`/`no`/`on`/`off`/`1`/`0` 和 `true`/`false`，大小写不敏感。

| 字段                        | 作用                                                                                                                                                                                                 |
| :-------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                      | 命令名。**插件技能**的 `name` 替换斜杠命令最后一段，没写就用目录名；设了 `name` 且没被别的命令占用时，裸 `/name` 也能调起。个人和项目级技能写了 `name` 也会变成 `/` 菜单里的命令名，目录名同样能调起 |
| `description`               | Claude 判断何时启用的依据                                                                                                                                                                            |
| `when_to_use`               | 追加的触发条件、触发短语、示例请求，接在 `description` 后面，同样计入 1536 字符上限                                                                                                                  |
| `argument-hint`             | 自动补全时的参数提示，如 `[issue-number]`                                                                                                                                                            |
| `arguments`                 | 声明具名位置参数，正文里用 `$name` 取值。写成空格分隔的字符串或 YAML 列表；没有默认值语法；`${name}` 写法不会被替换，见 §3.7                                                                         |
| `disable-model-invocation`  | `true` = 禁止自动触发，只能 `/name` 手动调                                                                                                                                                           |
| `user-invocable`            | `false` = 只有 Claude 能调，从 `/` 菜单隐藏                                                                                                                                                          |
| `allowed-tools`             | 本轮免授权的工具。只是预批准，不限制工具范围，下一条用户消息即失效                                                                                                                                   |
| `disallowed-tools`          | 技能激活期间把这些工具从可用池里移除                                                                                                                                                                 |
| `model` / `effort`          | 本轮覆盖模型与思考强度，不写进设置                                                                                                                                                                   |
| `context`                   | 目前只有 `fork` 一个值，让技能在 forked subagent 里跑                                                                                                                                                |
| `agent`                     | 配合 `context: fork`，指定用哪个 subagent 类型，默认 `general-purpose`                                                                                                                               |
| `background`                | 仅 `context: fork` 时有效，`false` = 在触发那一轮里等结果                                                                                                                                            |
| `hooks`                     | 技能被调用时注册钩子，之后整个会话一直生效                                                                                                                                                           |
| `paths`                     | glob 列表，只在处理匹配的文件时才自动加载。headless 实测没碰到匹配文件时技能也进了清单、也能被自动调用，与文档不符，交互会话未确认                                                                   |
| `shell`                     | 正文里内联命令用哪个 shell，默认 `bash`                                                                                                                                                              |
| `metadata`                  | 自由 map，给你自己的工具链读，Claude Code 不解释                                                                                                                                                     |
| `license` / `compatibility` | Agent Skills 规范字段，Claude Code 接受但不做任何事                                                                                                                                                  |

没有 `version` 字段。版本只写在 `plugin.json`。

不认识的字段会被静默忽略，`claude plugin validate --strict` 也不报。字段名拼错时（比如把 `disable-model-invocation` 写成 `disable_model_invocation`），对应功能悄悄失效，只能靠实际调用发现。

跨平台注意：claude.ai 上传、Skills API、`package_skill.py` 打包只接受 `name`、`description`、`license`、`compatibility`、`metadata`、`allowed-tools` 六个字段，多写一个是硬报错。Claude Code 只从 claude.ai 下载同步技能，从不上传；要在 claude.ai 上用某个技能得手动上传，这时就把字段控制在这六个以内。

### 3.3 拆分大技能

正文压在 500 行以内。技能一旦加载，内容会跨轮次留在上下文里，每一行都是重复的 token 成本。写「做什么」，不要叙述「怎么做」和「为什么」。

大块参考资料拆成同目录的独立文件，在 SKILL.md 里用相对链接指过去并说明什么时候该读：

```markdown
- 完整的字段清单见 [reference.md](reference.md)
- 改动示例见 [examples.md](examples.md)
- 校验脚本是 `scripts/validate.py`，不要读它的源码，直接跑
```

Claude 需要时自己去 Read，平时不占上下文。Claude Code 文档的示例用的是平铺的 `reference.md`、`examples.md` 加一个 `scripts/` 目录；Agent Skills 规范把 `scripts/`、`references/`、`assets/` 列为可选目录。两种组织方式都行，同一个插件里统一一种。

### 3.4 跑脚本与引用同目录文件

技能可以调任何语言的脚本。引用自己目录里的文件用 `${CLAUDE_SKILL_DIR}`，它指向 `SKILL.md` 所在目录（插件技能里指技能自己的子目录，不是插件根）。

这个变量在正文和 `allowed-tools` 的 Bash 规则里**都会被替换**，两处写同一个变量就能让捆绑脚本零提示运行：

```markdown
---
name: render-chart
description: 从 CSV 渲染图表
allowed-tools: Bash(${CLAUDE_SKILL_DIR}/scripts/render.sh *)
---

执行 `${CLAUDE_SKILL_DIR}/scripts/render.sh <csv-file>` 渲染图表。
```

技能里可用的替换：`${CLAUDE_SKILL_DIR}`、`${CLAUDE_PROJECT_DIR}`、`${CLAUDE_PLUGIN_ROOT}`、`${CLAUDE_PLUGIN_DATA}`、`${CLAUDE_SESSION_ID}`、`${CLAUDE_EFFORT}`，以及参数占位符 `$ARGUMENTS`、`$ARGUMENTS[N]`、`$N`、`$name`。其中路径类的四个在 `allowed-tools` 的 Bash 规则里也会替换（`${CLAUDE_PLUGIN_ROOT}`、`${CLAUDE_PLUGIN_DATA}` 只在插件技能里有）。

几个容易踩的点：

- **这些只是渲染技能文本时的字符串替换，不是环境变量。** 脚本进程里读不到 `CLAUDE_SKILL_DIR`、`CLAUDE_PLUGIN_ROOT`，工作目录是会话目录，不是技能目录。脚本要定位同目录的文件，用 `$(dirname "$0")`，或者由正文把 `${CLAUDE_SKILL_DIR}` 当参数传进去。
- 只认带花括号的精确写法。`$CLAUDE_SKILL_DIR`、`${CLAUDE_SKILL_DIR:-x}` 都原样保留。正文里的 `$0` 是第一个参数的占位符，脚本里的 `$0` 才是脚本路径。
- 上面的示例是按路径直接执行 `render.sh`，脚本要有可执行位（`chmod +x`），否则退出码 126，validate 不会提示。改用 `bash ${CLAUDE_SKILL_DIR}/scripts/render.sh` 调就不需要可执行位，但规则要同步写成 `Bash(bash ${CLAUDE_SKILL_DIR}/scripts/render.sh *)`：规则展开后，`*` 之前的字面部分必须和实际执行的命令对上。规则末尾的 `*` 也能匹配不带参数的调用。
- 开了沙箱自动放行（`autoAllowBashIfSandboxed`）时，沙箱内的 Bash 不写规则也不弹提示。要验证 `allowed-tools` 本身有没有生效，先排除这一项。

### 3.5 动态注入命令输出

正文里的 `` !`command` `` 会在内容送给 Claude **之前**执行，输出替换占位符。多行用 ` ```! ` 代码块。三个坑：

- **执行目录是会话的当前工作目录，不是技能目录。** 要稳定就用 `${CLAUDE_SKILL_DIR}` 或 `${CLAUDE_PROJECT_DIR}` 写全路径。
- **bash 下任何非零退出码会整体中止这次技能调用**，Claude 收不到这次的技能内容，报错是 `Shell command failed for pattern "..."`。`grep`、`rg`、`egrep`、`fgrep`、`find`、`diff`、`test`、`[`、`git diff`、`git grep` 的 exit 1 算正常结果，其他命令预期可能非零的都该加 `|| true`。
- **注入命令不弹权限提示，渲染前先按权限规则检查。** 命中 deny 规则一律中止，报错是 `Shell command permission check failed for pattern "..."`。
  - auto 模式之外：检查结果不是 allow 就中止，包括本该询问的 ask 规则。没命中任何规则的命令可以用 `allowed-tools` 预批准，但 deny、ask 规则优先于它。
  - auto 模式下：需要审批的命令不中止。技能照常加载，原位置换成一条「先运行这条命令」的指令，由 Claude 自己执行，再走 auto 模式的常规检查。设了 `agent` 的 forked 技能、会话里没有 shell 工具这两种情况仍会中止。
  - 所以同一个技能在不同权限模式下表现不同。想让注入在渲染时稳定执行，就用 `allowed-tools` 预批准这条命令。

只在行首或紧跟空白时才识别，`` KEY=!`cmd` `` 不会执行。

### 3.6 手动调用与自动触发

手动调用是用户输入 `/plugin-name:skill-name`，可带参数。插件技能设了 `name` 且没被别的命令占用时，裸 `/name` 也能调起。

技能名写在消息里的位置决定行为：

| 位置                                   | 例子                | 结果                                                                                |
| :------------------------------------- | :------------------ | :---------------------------------------------------------------------------------- |
| 消息开头                               | `/deploy staging`   | 直接运行                                                                            |
| 普通文字之后，作为前后不粘标点的独立词 | `帮我 /deploy 一下` | 不直接运行，只算这条消息的授权：Claude 回复时可以调起它，并按措辞判断你是否真要它跑 |
| 前后粘着文字或标点                     | `帮我/deploy。`     | 只是普通文字，不算授权                                                              |

这份授权对 `disable-model-invocation: true` 的技能同样有效。验证「只能手动触发」时，负例里不要出现第二种写法，否则会误判成限制失效。只想提到技能名、不想授权，就去掉斜杠。

文档说一条消息开头能叠加多个技能（首个加最多 5 个），尾部文本作为 `$ARGUMENTS` 传给每一个。`claude -p` 下实测没有叠加，第二个技能名被当成了第一个技能的参数，交互会话未确认。

自动触发走 Skill 工具，因此受权限规则管：`Skill` 整体 deny 能禁掉全部，`Skill(commit)` 精确匹配，`Skill(review-pr *)` 前缀匹配。`disable-model-invocation: true` 的技能被 Claude 硬调时会被拦下，Claude Code 会让它提示用户自己运行 `/name`。

`/name` 能跑但 Claude 从不自动调用时，按这个顺序查：

1. 是否设了 `disable-model-invocation: true`。
2. 问 Claude「有哪些技能可用」，或看 `/context` 的 Skills 部分，确认它在清单里、description 没被预算砍掉（§3.1）。
3. 换成贴近 `description` 的措辞，或回头给 description 补上用户会说的原话。
4. 用 `claude plugin validate` 看 frontmatter 有没有解析失败。YAML 坏掉时技能仍能 `/name` 跑，但匹配不到 description，这个症状很容易误判成「Claude 不听话」。

验证自动触发时只看有没有发生 Skill 调用，不看回答内容：Claude 不调技能，也可能直接读源文件把问题答出来。命令行判定：

```bash
claude -p --output-format stream-json --verbose '<自然语言请求>' < /dev/null | grep -c '"name":"Skill"'
```

输出是紧凑 JSON，冒号后面没有空格。要量化触发率，用 `claude plugin eval` 加 `tool_used: Skill` 评分器，见 §13.4。

### 3.7 参数

- `$ARGUMENTS` 是调用时的整串参数，引号原样保留。`$ARGUMENTS[N]` 和 `$N` 从 0 编号，按 shell 规则分词，带引号的多个词算一个参数。
- 没传值的位置占位符原样留在正文里：只传一个参数时，`$1` 还是 `$1`。`arguments` 声明的具名参数没传值时展开为空串。
- 默认值没有声明式写法，要在正文里写成「为空时用 X」这样的指令。`argument-hint` 只是补全提示，不参与替换。
- 没有任何占位符接收到参数时，Claude Code 会在正文末尾追加一行 `ARGUMENTS: <原样输入>`。
- 正文里要写字面量 `$0`、`$ARGUMENTS` 或已声明的 `$name`，用反斜杠转义，比如 `\$0`。反斜杠挡不住 `${CLAUDE_*}` 的替换。
- 参数值里带的 `$1`、`$ARGUMENTS` 这类文本按字面插入，不会二次展开。
- Claude 自动调用时，参数串由模型自己拼，文档没写分词规则，实测可能整句落进 `$0`。位置参数只适合用户手动 `/name args` 的场景；要从自动调用里拿结构化入参，就在正文里写成指令，让 Claude 自己解析。

## 4. Agent：独立上下文的角色

位置 `agents/<name>.md`。正文就是这个 agent 的 system prompt，它**不会**拿到 Claude Code 自己的 system prompt，也不会拿到当前会话的历史，只有这段 prompt 加上工作目录等基本环境信息。

```markdown
---
name: skill-reviewer
description: 审查 SKILL.md 的触发条件与体量是否合规。写完或改完技能后主动使用。
tools: Read, Grep, Glob
model: sonnet
color: cyan
---

你是本仓库的技能审查者。逐条检查并给出可执行的修改建议：

1. `description` 是否包含用户会用的原话关键词，而不是内部术语。
2. 正文是否超过 500 行，能不能拆成同目录的参考文件。
3. frontmatter 是否只用了 Claude Code 支持的字段。
4. 目录名与 `name` 是否一致。

只报告问题和建议，不要动文件。
```

### 4.1 插件 agent 支持的字段

只有 `name` 和 `description` 必填。**插件提供的 agent 出于安全原因不支持 `hooks`、`mcpServers`、`permissionMode`** — 这三个字段只能由用户自己的 agent 文件提供。

插件 agent 可用：`name`、`description`、`model`、`effort`、`maxTurns`、`tools`、`disallowedTools`、`skills`、`memory`、`background`、`omitClaudeMd`、`isolation`（唯一合法值 `worktree`）。文档没有明确排除 `color`，但它只影响显示。

| 字段              | 作用                                                                                   |
| :---------------- | :------------------------------------------------------------------------------------- |
| `description`     | Claude 何时委派给它。想让它主动被使用就在描述里写明「主动使用」的时机                  |
| `tools`           | 白名单，省略则继承所有对 subagent 可用的工具                                           |
| `disallowedTools` | 黑名单。写限定符（`Bash(git push *)`）也是**移除整个工具**，要只禁部分命令得用权限设置 |
| `model`           | `sonnet`/`opus`/`haiku`/`fable`/完整 ID/`inherit`                                      |
| `effort`          | `low`/`medium`/`high`/`xhigh`/`max`，默认继承会话                                      |
| `maxTurns`        | 超过后输出标记为 partial，可以续跑                                                     |
| `skills`          | 启动时把指定技能的**全文**注入它的上下文                                               |
| `memory`          | `user`/`project`/`local`，跨会话的持久记忆目录                                         |
| `background`      | `true` = 即使 Claude 要求前台也强制后台                                                |
| `omitClaudeMd`    | `true` = 启动时不加载用户和项目的 CLAUDE.md（组织的 managed 策略仍加载）               |
| `isolation`       | `worktree`，在临时 git worktree 里干活，无改动自动清理                                 |

`tools` 和 `disallowedTools` 同时写时，先应用黑名单，再在剩下的池子里解析白名单。`tools` 里所有条目都解析不到工具时 agent 拒绝启动。MCP 整个服务写 `mcp__<server>` 或 `mcp__<server>__*`。

### 4.2 命名与优先级

插件 agent 以 `<plugin-name>:<agent-name>` 出现在 @ 提及列表里。子目录会进名字：`agents/review/security.md` 在插件 `my-plugin` 里是 `my-plugin:review:security`。

**插件 agent 的优先级最低。** 完整顺序（高到低）：组织 managed 设置 → `--agents` 命令行 → 项目 `.claude/agents/` → 用户 `~/.claude/agents/` → 插件 `agents/`。同名时插件的会被盖掉，所以给 agent 起名要带上你的领域词，别叫 `reviewer` 这种大路名字。

插件 agent 的容错比普通 agent 宽：frontmatter 没有 `name` 时按文件名加载（`agents/reviewer.md` → `my-plugin:reviewer`），frontmatter 解析失败时仍会加载，但描述被替换成占位文本且文件里所有字段都被忽略。这个「宽容」很坑：写坏了不报错，只是静默失效。用 `claude plugin validate` 找出来。

### 4.3 什么时候用 agent，什么时候用 skill

官方给的判断标准很直接：**想要在主对话上下文里跑的可复用流程用 skill，需要隔离上下文才用 agent。**

选 agent：任务输出冗长、不想污染主上下文；需要强制的工具或权限限制；活儿自包含，只需要回一个摘要。

选 skill：需要频繁来回迭代；多阶段共享大量上下文；改动很小；在意延迟（非 fork 的 subagent 要从零开始收集上下文）。

两者可以互相组合，方向相反：

- **skill 加 `context: fork`**：system prompt 来自指定的 agent 类型，任务内容是 SKILL.md 正文。
- **agent 加 `skills` 字段**：system prompt 是 agent 正文，技能全文被预载进去。

`context: fork` 只适合有明确任务的技能。只写「遵守这些 API 约定」这种准则性内容会让 subagent 拿到准则但没活干，空手返回。另外 `disable-model-invocation: true` 的技能不能被 `skills` 预载。

## 5. Hooks：在事件上挂行为

位置 `hooks/hooks.json`。插件的钩子与用户级、项目级钩子**合并**而不是覆盖。插件文件可以带一个可选的顶层 `description`，这是它和 `settings.json` 里 `hooks` 块的唯一格式差异。

```json
{
  "description": "提交前跑仓库校验",
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "if": "Bash(git commit *)",
        "hooks": [
          {
            "type": "command",
            "command": "node",
            "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/pre-commit-gate.js"],
            "timeout": 60
          }
        ]
      }
    ]
  }
}
```

三层嵌套记牢：**事件名 → matcher 分组数组 → 内层 handler 数组**。少一层是最常见的配置错误。

### 5.1 事件清单

共 33 个事件，按用途分组。加粗的是插件里最常用的几个。

| 用途         | 事件                                                                                                                          |
| :----------- | :---------------------------------------------------------------------------------------------------------------------------- |
| 会话生命周期 | **`SessionStart`**、`SessionEnd`、`Setup`（仅 `--init-only` 等场景）                                                          |
| 用户输入     | **`UserPromptSubmit`**、`UserPromptExpansion`（命令展开成 prompt 前，可阻断）                                                 |
| 工具调用     | **`PreToolUse`**（可阻断）、**`PostToolUse`**、`PostToolUseFailure`、`PostToolBatch`、`PermissionRequest`、`PermissionDenied` |
| 回合结束     | `Stop`（可阻断）、`StopFailure`（API 报错导致的结束）、`TeammateIdle`                                                         |
| 子代理       | `SubagentStart`、`SubagentStop`                                                                                               |
| 任务         | `TaskCreated`、`TaskCompleted`                                                                                                |
| 上下文与配置 | `InstructionsLoaded`（CLAUDE.md 进上下文时）、`ConfigChange`、`PreCompact`、`PostCompact`                                     |
| 文件与目录   | `FileChanged`、`CwdChanged`、`DirectoryAdded`、`WorktreeCreate`、`WorktreeRemove`                                             |
| 模型切换     | `PreModelSwitch`（可阻断）、`PostModelSwitch`                                                                                 |
| 其他         | `Notification`、`MessageDisplay`、`Elicitation`、`ElicitationResult`                                                          |

`matcher` 的求值规则值得单独记：

- `"*"`、`""` 或省略都是匹配全部。
- 只含字母、数字、下划线、连字符、空格、逗号、竖线时按**精确字符串**比较（竖线和逗号可分隔多个）。
- 含任何其他字符时当作**未锚定的正则**。所以 `Edit.*` 会连 `NotebookEdit` 一起命中，要全串匹配得写 `^Edit$`。
- MCP 工具名形如 `mcp__<server>__<tool>`，匹配整个服务必须写 `mcp__memory__.*`，裸 `mcp__memory` 是精确串、匹配不到任何工具。插件自带的 MCP 服务作用域名是 `mcp__plugin_<plugin-name>_<server-name>__<tool>`，**用裸服务名写的 matcher 永远不会触发**。
- 插件 agent 的类型名带冒号（`my-plugin:reviewer`），冒号让它走正则路径，精确匹配要写 `^my-plugin:reviewer$`。
- 给不支持 matcher 的事件写 `matcher` 会被静默忽略。不支持的有 `UserPromptSubmit`、`PostToolBatch`、`Stop`、`MessageDisplay`、`TaskCreated`、`TaskCompleted`、`TeammateIdle`、`CwdChanged`、`WorktreeCreate`、`WorktreeRemove`。

### 5.2 handler 字段

`type` 五个值：`command`（跑命令）、`http`（POST 事件 JSON 到 URL）、`mcp_tool`（调 MCP 工具）、`prompt`（用小模型评估一段 prompt）、`agent`（跑带工具的 agentic 验证，实验性）。所有匹配上的钩子**并行**运行。

通用字段：

| 字段            | 说明                                                                                                                                               |
| :-------------- | :------------------------------------------------------------------------------------------------------------------------------------------------- |
| `if`            | 用权限规则语法过滤，如 `"Bash(git *)"`、`"Edit(*.ts)"`。**只在工具类事件上求值**，其他事件上带 `if` 的钩子永远不运行。只能写一条规则，没有与或语法 |
| `timeout`       | 秒。`command`/`http`/`mcp_tool` 默认 600，`prompt` 30，`agent` 60。`UserPromptSubmit` 和模型切换事件上降到 30，`MessageDisplay` 降到 10            |
| `statusMessage` | 运行时显示的自定义提示文案                                                                                                                         |
| `once`          | 首次成功后移除该钩子。**只在技能的 frontmatter 里生效**，`hooks.json` 和设置文件里会被忽略                                                         |

`command` 类型额外字段：`command`（必填）、`args`、`async`（后台跑不阻塞）、`asyncRewake`（后台跑且 exit 2 时唤醒 Claude）、`shell`（`bash` 或 `powershell`）。

注意 `async: true` 的钩子里 `decision`、`permissionDecision`、`continue` 全部无效，只有 `additionalContext` 和 `systemMessage` 会在进程退出后于下一轮送达。

### 5.3 exec form 与 shell form

给了 `args` 就是 **exec form**：`command` 按 PATH 解析成可执行文件直接启动，没有 shell 参与，每个 `args` 元素原样作为一个参数，路径占位符按纯字符串替换。引号、`$`、反引号都原样传递。

省略 `args` 是 **shell form**：整个 `command` 字符串交给 shell，能用管道和 `&&`，但占位符必须用双引号包住。

**引用路径占位符时优先用 exec form**，这样路径里有空格也不会出问题：

```json
{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/format.js", "--fix"] }
```

等价的 shell form 需要自己处理引号：

```json
{ "type": "command", "command": "node \"${CLAUDE_PLUGIN_ROOT}\"/scripts/format.js --fix" }
```

三个路径占位符在两种形式下都可用，并且都会以同名环境变量导出给子进程，脚本里可以直接读 `process.env.CLAUDE_PLUGIN_ROOT`：

| 占位符                  | 指向                                                                       |
| :---------------------- | :------------------------------------------------------------------------- |
| `${CLAUDE_PLUGIN_ROOT}` | 插件安装目录，用来引用插件自带的脚本和配置                                 |
| `${CLAUDE_PLUGIN_DATA}` | 插件的持久数据目录，跨插件更新存活，放依赖和缓存                           |
| `${CLAUDE_PROJECT_DIR}` | 项目根。进 worktree 后**不跟着变**，worktree 路径要从输入 JSON 的 `cwd` 取 |

`${CLAUDE_PLUGIN_ROOT}` 在插件更新后会变。上一版目录会保留一段宽限期然后被清理，别往那里写状态，状态写 `${CLAUDE_PLUGIN_DATA}`。

### 5.4 输出协议

钩子从 stdin 读事件 JSON，往 stdout 打结果。通用输入字段有 `session_id`、`cwd`、`hook_event_name`、`transcript_path`、`permission_mode` 等，各事件另有自己的字段（工具类事件有 `tool_name`、`tool_input`、`tool_response`）。

退出码语义，这里有个大坑：

| 退出码         | 效果                                                                                                      |
| :------------- | :-------------------------------------------------------------------------------------------------------- |
| `0`            | 成功。打 JSON 做结构化控制时用这个                                                                        |
| `2`            | **阻断**。在可阻断的事件上无条件阻断，连 JSON 里的 `allow` 都压不过。理由取 JSON 的 reason，否则取 stderr |
| 其他（含 `1`） | **不阻断**。动作照常进行，只在对话里留一条钩子报错提示                                                    |

**exit 1 不阻断。** 要做策略门禁必须 `exit 2`。脚本路径写错时 shell 返回 127，落在同一个「不阻断」桶里，结果是门禁静默失效，配好之后一定要触发一次确认它真的拦住了。

exit 0 时 stderr 只进调试日志，Claude 完全看不到。想让 Claude 看到 `PostToolUse` 的警告，要么用 exit 2，要么走 `additionalContext`。

JSON 输出三类字段：通用字段（`continue`、`stopReason`、`systemMessage`、`terminalSequence`）、顶层 `decision` 加 `reason`（唯一合法值是 `"block"`，放行就省略）、嵌套 `hookSpecificOutput`（必须带 `hookEventName`）。

阻断一次工具调用：

```json
{
  "hookSpecificOutput": {
    "hookEventName": "PreToolUse",
    "permissionDecision": "deny",
    "permissionDecisionReason": "本仓库禁止直接改 plugin.json 的 version，用 scripts/bump.mjs"
  }
}
```

`permissionDecision` 取 `allow`/`deny`/`ask`/`defer`，多个钩子冲突时优先级是 `deny` > `defer` > `ask` > `allow`。

注入上下文用 `additionalContext`，写法和可用事件见第 7 节。

stdout 必须只有那个 JSON 对象。shell 配置文件启动时打印的任何文本都会破坏解析。解析 JSON 的 bash 脚本普遍依赖 `jq`，用之前确认它在 PATH 上。

### 5.5 插件钩子的特殊规则

- **`${user_config.*}` 只能在 exec form 里用。** shell form 的 `command` 里引用它会直接报错不运行，因为把用户配置的值塞进 shell 命令等于让 shell 执行那个值的内容。shell form 里要用配置值就读环境变量 `$CLAUDE_PLUGIN_OPTION_<KEY>`（键名大写）。
- `PreToolUse` 返回 `ask` 时，权限提示上的来源标签是 `[plugin:<name>]`，用户能看出是哪个插件在拦。
- 组织设置了 `allowManagedHooksOnly` 时插件钩子会被拦掉，除非该插件被 managed 设置强制启用。
- `mcp_tool` 钩子指向插件自带服务时，`server` 要写 `plugin:<plugin-name>:<server-name>`。
- `SessionEnd` 有 1.5 秒的共享预算，**插件钩子设的 `timeout` 不会抬高这个预算**。别在会话结束时做慢活。
- `SessionStart`（启动时）和 `Setup`（总是）会跳过 `mcp_tool` 类型的钩子。

调试：`claude --debug-file <path>`，或 `claude --debug` 之后读 `~/.claude/debug/<session-id>.txt`。`CLAUDE_CODE_DEBUG_LOG_LEVEL=verbose` 能看到 matcher 的命中计数。`/hooks` 是只读浏览器，插件钩子在里面标为 `Plugin Hooks`。

## 6. 脚本与可执行文件

插件里放脚本有三种角色，别混。

### 6.1 `scripts/`：被钩子和技能调用

目录名随意，`scripts/` 只是惯例。调用方用 `${CLAUDE_PLUGIN_ROOT}` 或 `${CLAUDE_SKILL_DIR}` 拼路径。这类脚本不进 PATH，只有明确调它的地方才会跑。

技能里让 Claude 跑脚本时，配一条 `allowed-tools` 规则免掉授权提示：

```markdown
---
allowed-tools: Bash(${CLAUDE_SKILL_DIR}/scripts/validate.sh *)
---
```

按路径直接执行的脚本要有可执行位（`chmod +x`）。技能调起的脚本进程里读不到 `CLAUDE_SKILL_DIR`、`CLAUDE_PLUGIN_ROOT` 环境变量，见 §3.4。

### 6.2 `bin/`：给 Claude 当命令用

`bin/` 下的可执行文件会加入 Bash 工具的 PATH，插件启用期间 Claude 可以像敲系统命令一样直接调，不用写路径。适合把插件的能力暴露成一个命令行工具。

两个限制：文件必须有执行权限；通过 claude.ai 组织设置分发的插件不能带顶层 `bin/` 目录。

### 6.3 `node_modules`：依赖怎么装

从市场安装的插件被拷进缓存时，Claude Code 会顺带把它 `package.json` 里的 Node 依赖装到缓存目录里，通常不用你操心。

需要自己管依赖的两种情况：从本地目录市场**就地加载**的插件（Claude Code 不往源目录装依赖），以及 Python 虚拟环境这类非 npm 依赖。做法是用 `SessionStart` 钩子装到 `${CLAUDE_PLUGIN_DATA}`，并且通过比对清单来判断要不要重装：

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "diff -q \"${CLAUDE_PLUGIN_ROOT}/package.json\" \"${CLAUDE_PLUGIN_DATA}/package.json\" >/dev/null 2>&1 || (cd \"${CLAUDE_PLUGIN_DATA}\" && cp \"${CLAUDE_PLUGIN_ROOT}/package.json\" . && npm install) || rm -f \"${CLAUDE_PLUGIN_DATA}/package.json\""
          }
        ]
      }
    ]
  }
}
```

`diff` 在「存过的副本不存在」和「和当前版本不一致」两种情况下都返回非零，一条命令覆盖首次安装和依赖变更两个场景。末尾的 `rm` 保证 `npm install` 失败时下次会话会重试。

数据目录的实际位置是 `~/.claude/plugins/data/<插件 id>/`，id 里非字母数字下划线连字符的字符会被替换成连字符。卸载插件时这个目录默认被删除，`--keep-data` 可以保留。

## 7. 插件能不能写 CLAUDE.md

**不能，放在插件根的 `CLAUDE.md` 不会被当作项目上下文加载。** 官方的原话是：插件通过技能、子代理、钩子贡献上下文，而不是 CLAUDE.md；要让指令进上下文，就写成技能。

这条限制是合理的：CLAUDE.md 是用户和项目的地盘，插件装了十个，每个都往里塞一段，上下文就没了。按你实际想要的效果选替代方案：

| 你想要的效果                                          | 正确做法                                                      | 代价                                   |
| :---------------------------------------------------- | :------------------------------------------------------------ | :------------------------------------- |
| 「做这类任务时按我的规范来」                          | 写成 **skill**，`description` 写清触发条件                    | 只在触发时才进上下文，平时只占一行索引 |
| 「每次会话都要知道的固定背景」                        | **`SessionStart` 钩子**返回 `additionalContext`               | 每个会话都付这份 token                 |
| 「根据当前状态动态注入」（分支名、部署目标、CI 结果） | **`SessionStart`** 或 **`UserPromptSubmit`** 钩子             | 同上，但内容可以按需计算               |
| 「用户编辑某类文件时提醒他项目约定」                  | **`PostToolUse`** 钩子 + `additionalContext`                  | 只在碰到那类文件时付费                 |
| 「换掉 Claude 的默认行为方式」                        | 插件根 `settings.json` 的 `agent` 键，把自带 agent 提为主线程 | 影响整个会话，慎用                     |

会话启动时注入上下文的标准写法，`hooks/hooks.json`：

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node",
            "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/session-context.js"]
          }
        ]
      }
    ]
  }
}
```

脚本往 stdout 打一个 JSON 对象就行：

```javascript
// scripts/session-context.js
const branch = require('node:child_process').execSync('git rev-parse --abbrev-ref HEAD', { encoding: 'utf8' }).trim()

process.stdout.write(
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: `当前分支：${branch}。发布分支只走 main，其他分支禁止执行发布脚本。`,
    },
  }),
)
```

注入的内容被包进 system reminder，插在对话最前面，用户在界面上看不到它。要点：

- 每个字符串字段上限 10000 字符。超了 Claude Code 会把内容写进会话目录的文件、只给 Claude 一个路径加前 2000 字符的预览，而且不会主动让 Claude 去读那个文件。必须让 Claude 看到的内容要压在上限内。
- stdout 必须只有那一个 JSON 对象。shell 配置文件启动时打印的欢迎语会破坏解析。
- 同一事件上多个钩子都返回 `additionalContext` 时，Claude 会收到全部内容。

反过来，插件可以**观察** CLAUDE.md 的加载：`InstructionsLoaded` 事件在 CLAUDE.md 或 `.claude/rules/*.md` 进上下文时触发，会话启动和会话中途懒加载都会触发。Claude Code 自己就用这个机制实现内置的 `agents-md` 插件，让 `AGENTS.md` 也能被读取。

## 8. 其他组件

### 8.1 MCP 服务：`.mcp.json`

插件启用时自动启动，工具以 `mcp__plugin_<plugin-name>_<server-name>__<tool>` 的名字出现。

```json
{
  "mcpServers": {
    "workflow-db": {
      "command": "node",
      "args": ["${CLAUDE_PLUGIN_ROOT}/servers/db.js"],
      "env": { "NODE_PATH": "${CLAUDE_PLUGIN_DATA}/node_modules" }
    }
  }
}
```

占位符的替换范围按服务类型不同：stdio 服务替换 `command`、`args`、`env`；http/sse/ws 服务替换 `url`、`headers`、`headersHelper`。`/reload-plugins` 会保留配置没变的服务的现有连接。

### 8.2 LSP 服务：`.lsp.json`

给 Claude 提供跳转定义、查引用这类代码智能。官方市场已经覆盖了 Pyright、TypeScript、rust-analyzer 等常见语言，自己写只在语言没被覆盖时才需要。语言服务器本体要用户先装。

### 8.3 后台监视器：`monitors/monitors.json`

插件启用时自动起一个常驻进程，每一行 stdout 变成一条通知给 Claude。适合盯日志、轮询部署状态。

```json
[
  {
    "name": "error-log",
    "command": "tail -F ./logs/error.log",
    "description": "应用错误日志",
    "when": "on-skill-invoke:debug"
  }
]
```

`name`、`command`、`description` 必填。`when` 可选，默认 `"always"`（会话开始和插件重载时启动），`"on-skill-invoke:<skill-name>"` 则等到该技能第一次被调度时才启动。

四个限制：只在交互式 CLI 会话里跑；不带沙箱，信任级别和钩子相同；**不能引用 `${user_config.*}`**，引用了会直接报错，要读配置值就让脚本自己去读配置文件；监视器进程也收不到 `CLAUDE_PLUGIN_OPTION_*` 环境变量。会话中途禁用插件不会停掉已经在跑的监视器。改了监视器配置必须重启会话，`/reload-plugins` 不管用。

这是 `experimental` 组件，清单里要写在 `experimental.monitors` 下。

### 8.4 默认设置：`settings.json`

插件根的 `settings.json` 在插件启用时应用，**只支持 `agent` 和 `subagentStatusLine` 两个键**，其他键静默忽略。

```json
{ "agent": "security-reviewer" }
```

`agent` 把插件自带的某个 agent 提为主线程，它的 system prompt、工具限制、模型全部生效。这是插件唯一能改变 Claude 默认行为方式的手段，影响整个会话，用之前想清楚。

### 8.5 主题、输出风格、工作流

| 组件     | 位置                      | 说明                                                                                                                                                |
| :------- | :------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------- |
| 主题     | `themes/<name>.json`      | 一个 `base` 预设加一份稀疏的 `overrides` 色值表，出现在 `/theme` 里。插件主题只读，用户按 `Ctrl+E` 会复制一份到自己目录再改。属 `experimental` 组件 |
| 输出风格 | `output-styles/<name>.md` | 改变 Claude 的回答风格                                                                                                                              |
| 工作流   | `workflows/<name>.js`     | 工作流脚本，需要用户显式选择多 agent 编排时才会跑                                                                                                   |

## 9. 插件清单 `plugin.json`

位置 `.claude-plugin/plugin.json`。**整个清单都是可选的**：不写的话 Claude Code 按默认位置自动发现组件，插件名取市场条目的 `name`，用 `--plugin-dir` 加载时取目录名。需要写元数据或自定义路径时才建它。写了的话只有 `name` 必填。

```json
{
  "name": "release-tools",
  "displayName": "Release Tools",
  "version": "1.2.0",
  "description": "发布流程自动化",
  "author": { "name": "huanghe", "url": "https://github.com/huang-hee" },
  "repository": "https://github.com/huang-hee/agents-workflow",
  "license": "MIT",
  "keywords": ["release", "ci"],
  "defaultEnabled": true
}
```

### 9.1 元数据字段

`name`（必填，kebab-case）、`displayName`、`version`、`description`、`author`、`homepage`、`repository`、`license`、`keywords`、`metadata`（自由对象，Claude Code 不读）、`defaultEnabled`、`$schema`。

`defaultEnabled: false` 让插件装上后处于关闭状态，等用户显式打开。适合会产生额外开销或连外部服务的插件。它只是兜底默认值，用户在任何作用域的 `enabledPlugins` 里写过一次就永久盖掉它，之后改这个字段对老用户没有效果。

### 9.2 组件路径字段

关键区别在**替换还是追加**默认目录：

| 字段                                                                                              | 行为                                                                                                                 |
| :------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------- |
| `skills`                                                                                          | **追加**。默认 `skills/` 永远会扫，这里列的目录额外加载                                                              |
| `commands`、`agents`、`workflows`、`outputStyles`、`experimental.themes`、`experimental.monitors` | **替换**。写了之后对应的默认目录不再扫。想保留默认目录就把它显式列进数组。`agents` 只接受 `.md` 文件路径，不接受目录 |
| `hooks`、`mcpServers`、`lspServers`                                                               | 各有自己的合并规则，可以是路径、数组或内联配置                                                                       |

路径规则：必须相对插件根、以 `./` 开头（`skills` 字段额外接受 `"."`）；不能用 `../` 逃出插件目录，逃出的路径会被拒绝且该组件不加载，插件其余部分照常。

同时存在默认目录和对应清单字段时，Claude Code 会在 `claude plugin list` 和 `/plugin` 详情里警告那个被忽略的目录，插件仍按清单路径加载。

`experimental` 下目前有 `themes`、`monitors`、`evals` 三项。这些组件写在顶层仍然能用，但会有校验警告，未来版本会强制要求放进 `experimental`。

### 9.3 无法识别的字段

Claude Code 忽略顶层不认识的字段，所以一份 `plugin.json` 可以同时兼作 npm 的 `package.json`、VS Code 或 Cursor 的扩展清单。`claude plugin validate` 把它们报成警告而不是错误，拼错到只差一两个字符时还会提示可能的正确名字。

类型写错的处理不一样：认识的字段类型不对，`validate` 判失败，加载时报同样的错，插件不加载（比如 `keywords` 写成字符串）；`experimental` 和 `metadata` 写成非对象只是警告。一句话：**不认识的字段宽松，认识的字段严格。**

CI 里用 `--strict` 把警告当错误，能在发布前抓住拼错的字段名和从别的工具清单里带过来的残留字段。

## 10. 市场清单 `marketplace.json`

位置是仓库根的 `.claude-plugin/marketplace.json`。必填三项：`name`（只能用字母、数字、`.`、`_`、`-`，以字母或数字开头，推荐 kebab-case；公开可见，用户 `/plugin install x@<name>` 时要打）、`owner`（至少有 `name`）、`plugins` 数组。

```json
{
  "name": "agents-workflow",
  "description": "以 skills 为核心的可复用工作流资产",
  "owner": { "name": "huanghe", "url": "https://github.com/huang-hee" },
  "plugins": [{ "name": "example-plugin", "source": "./plugins/example-plugin", "description": "…" }]
}
```

可选字段：`$schema`、`description`、`version`、`metadata.pluginRoot`（让条目能写裸目录名）、`forceRemoveDeletedPlugins`、`allowCrossMarketplaceDependenciesOn`、`renames`。

`renames` 是把某个旧**插件名**映射到新名字（或映射到 `null` 表示已删除），让已经装了的用户自动迁移。改名或删条目时一定记得加，否则老用户那边只是静默失效。市场自己改名没有对应的迁移机制。

### 10.1 市场名不能乱起

官方保留了一批名字，第三方用不了，大类有：官方和社区市场名（`claude-plugins-official`、`healthcare` 等）、冒充官方的变体和保留名的其他拼法、Claude Code 自己用的来源名（`inline`、`skills-dir` 等）、包管理器名（`npm`、`github` 等，任何大小写）、`claudeai-` 前缀。完整清单见 `市场和插件配置文件文档.md` §2.2。

保留名是**每次加载市场时都重新检查**的，不是只在添加时查一次。已经注册的市场如果名字后来被判定为冒充官方或保留名的其他拼法，会连同它的插件一起停止加载。

每个用户**一个市场名只能对应一个已注册的市场**，不能同时有两个同名市场。再添加同名市场时是替换还是拒绝，官方没写，未确认。要在一个市场名下发多个插件，就都写进同一份 `marketplace.json`。

### 10.2 条目里能写什么

条目可以带 `plugin.json` 的任何字段，外加市场专属的 `source`、`category`、`tags`、`strict`、`relevance`、`headers`、`headersHelper`。但插件自带 `plugin.json` 时，条目里的 `mcpServers`、`lspServers`、`userConfig`、`channels` 不生效；六个组件字段（`commands`、`agents`、`skills`、`hooks`、`outputStyles`、`themes`）怎么跟 `plugin.json` 合并由 `strict` 决定，见 `市场和插件配置文件文档.md` §4.2。

展示类字段（`displayName`、`description`、`author`、`homepage`、`repository`、`license`、`keywords`）两边都能写，**条目的值优先**；条目没写的才回落到 `plugin.json`。

注意安装前的可见性：只有相对路径来源的条目，Claude Code 才能在安装前读到它的 `plugin.json`。指向外部仓库的条目，用户在装之前只看得到条目本身写的字段。

`source` 的全部类型和转载第三方插件的做法见第 11 节。

## 11. 把别人开发的插件纳进来

可以，有三条路，用途不同。三条都不需要对方配合，也不需要 fork 他的代码。

### 11.1 在自己的市场里登记别人的仓库

市场条目的 `source` 不必是本仓库的相对路径，可以直接指向别人的 GitHub 仓库。市场索引和插件源码是两回事，各自独立固定版本。

```json
{
  "name": "someone-plugin",
  "source": { "source": "github", "repo": "owner/their-plugin" },
  "description": "转载条目，上游见 repository 字段",
  "repository": "https://github.com/owner/their-plugin"
}
```

`source` 支持的全部类型：

| 类型         | 写法                                       | 说明                                                                   |
| :----------- | :----------------------------------------- | :--------------------------------------------------------------------- |
| 相对路径     | `"./plugins/my-tool"`                      | 本仓库内的目录，必须以 `./` 开头，相对市场根（不是 `.claude-plugin/`） |
| `github`     | `{ source, repo, ref?, sha? }`             | `repo` 用 `owner/repo`                                                 |
| `url`        | `{ source, url, ref?, sha? }`              | 任意 git URL                                                           |
| `git-subdir` | `{ source, url, path, ref?, sha? }`        | 单体仓库里的子目录，稀疏克隆省带宽                                     |
| `npm`        | `{ source, package, version?, registry? }` | 用本机 npm 客户端取包并解包，不跑安装脚本                              |
| `archive`    | `{ source, url, sha256? }`                 | HTTPS 上的 zip，用户机器不需要 git 和 npm（需 v2.1.224+）              |
| `command`    | `{ source, command, timeout?, mode? }`     | 跑一条本地命令产出插件目录，每会话重跑一次（需 v2.1.229+）             |

转载第三方插件时**务必写 `sha`**，把它钉到一个你审过的提交：

```json
{
  "name": "someone-plugin",
  "source": {
    "source": "github",
    "repo": "owner/their-plugin",
    "ref": "v2.0.0",
    "sha": "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0"
  }
}
```

`ref` 和 `sha` 同时写时 `sha` 生效。钉了 `sha`，即使上游删掉那个分支或 tag，只要提交还可达，安装就仍然成功，而且上游新推的提交不会自动流到你的用户那里。不钉的话，别人对那个仓库的任何改动会直接进入你市场的用户的机器。

两个细节：

- 装之前 Claude Code 只能读到相对路径条目的 `plugin.json`。指向外部仓库的条目，用户在装之前只看得到你在市场条目里写的字段，所以 `description`、`displayName` 这些要在条目里写全。
- `strict: false` 可以让市场条目完全接管组件定义，这时对方仓库只当原始文件用，由你决定把哪些文件暴露成技能、子代理、钩子。适合需要重新裁剪上游插件的场合。默认 `true`，即 `plugin.json` 为准、条目只做补充。

### 11.2 做一个只有依赖的 bundle 插件

`plugin.json` 除了必填的 `name`，可以只有一个 `dependencies` 数组。装这一个，依赖全部自动装上。这是把一套工具打包成单次安装的标准做法。

```json
{
  "name": "frontend-standard",
  "version": "1.0.0",
  "description": "前端开发标准插件集",
  "dependencies": ["our-review-flow", { "name": "some-formatter", "version": "^3.0" }]
}
```

依赖项默认在**声明它的插件所在的同一个市场**里解析。版本约束用 semver range（`~2.1.0`、`^2.0`、`>=1.4`、`=2.1.0`），取满足范围的最高 tag 版本。预发布版本（如 `2.0.0-beta.1`）默认排除，除非范围本身带预发布后缀（`^2.0.0-0`）。

不写版本约束时依赖跟着上游最新版走，上游一发新版就可能在你不知情的情况下改掉你插件脚下的东西。给关键依赖写约束。

往标准集里加工具，就发一个新版 bundle。用户要么给市场开自动更新，要么手动 `claude plugin update frontend-standard` 再 `/reload-plugins`。

### 11.3 跨市场依赖

默认情况下 Claude Code 拒绝自动安装位于另一个市场的依赖，防止一个市场悄悄拉进你没审过的来源。要放行，由**根市场**（用户正在安装的那个插件所在的市场）在 `marketplace.json` 里列出允许的目标市场：

```json
{
  "name": "agents-workflow",
  "owner": { "name": "huanghe" },
  "allowCrossMarketplaceDependenciesOn": ["claude-plugins-official"],
  "plugins": []
}
```

信任不会链式传递，只看根市场的这份名单。依赖条目里用 `marketplace` 字段指定去哪个市场找：

```json
{ "name": "playwright", "marketplace": "claude-plugins-official" }
```

### 11.4 给团队预置市场

在项目的 `.claude/settings.json` 里写 `extraKnownMarketplaces`，团队成员信任仓库目录后，市场会自动注册，不再单独询问：

```json
{
  "extraKnownMarketplaces": {
    "agents-workflow": {
      "source": { "source": "github", "repo": "huang-hee/agents-workflow" }
    }
  },
  "enabledPlugins": { "example-plugin@agents-workflow": true }
}
```

注意：注册市场不等于装插件。来自外部来源（GitHub 仓库、npm 包等）的插件，仅靠项目 `.claude/settings.json` 启用不会自动加载，Claude Code 会报告插件未安装并给出要跑的 `claude plugin install` 命令。

### 11.5 安全边界

装别人的插件等于在本机运行别人的代码：钩子、MCP 服务、LSP 服务、后台监视器都以你的身份不带沙箱执行。`bin/` 目录还会进 Bash 工具的 PATH。转载进自己市场时，`sha` 钉版本是最低成本的自保手段，审一遍再抬 `sha` 是正经做法。

## 12. 向用户索要配置：`userConfig`

比让用户手改 `settings.json` 好得多。声明之后，插件启用时 Claude Code 会弹窗询问。

```json
{
  "userConfig": {
    "api_endpoint": {
      "type": "string",
      "title": "API 地址",
      "description": "团队内部 API 的地址",
      "default": "https://api.internal"
    },
    "api_token": {
      "type": "string",
      "title": "API Token",
      "description": "调用凭证",
      "sensitive": true,
      "required": true
    }
  }
}
```

键名必须是合法标识符。每项支持：`type`（`string`/`number`/`boolean`/`directory`/`file`，必填）、`title`（必填）、`description`（必填）、`sensitive`、`required`、`default`、`options`（string 类型的可选值，在 `/config` 里显示成选择器）、`multiple`（string 类型允许数组）、`min`/`max`（number 的边界）。

取值方式分三种，用错会直接报错：

| 场合                                                  | 怎么取                                                                                                                              |
| :---------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------- |
| MCP 与 LSP 配置、钩子的 **exec form**                 | `${user_config.KEY}`                                                                                                                |
| 技能和 agent 正文                                     | `${user_config.KEY}`，**仅非敏感值**                                                                                                |
| 钩子的 shell form、监视器命令、MCP 的 `headersHelper` | 这三处拒绝 `${user_config.*}`。读环境变量 `CLAUDE_PLUGIN_OPTION_<KEY>`（键名大写），监视器和 `headersHelper` 则让脚本自己读配置文件 |

拒绝的原因是这些字段最终交给 shell 执行，把用户填的值直接拼进去等于让 shell 跑那段内容。

存储位置：非敏感值进用户 `~/.claude/settings.json` 的 `pluginConfigs[<plugin-id>].options`；敏感值在 macOS 上进钥匙串，写不进去时落到 `~/.claude/.credentials.json`。钥匙串和 OAuth token 共用大约 2KB 的额度，敏感值要短。

**项目级的 `.claude/settings.json` 和 `.claude/settings.local.json` 里的 `pluginConfigs` 会被忽略。** 因为这两个文件在仓库里，克隆下来的代码就能往你的钩子命令和 MCP 配置里塞值。Claude Code 只从用户设置、`--settings` 和组织 managed 设置读这些值。这条限制只针对 `pluginConfigs`，`enabledPlugins` 仍然认项目和本地设置。

## 13. 校验、调试、上下文预算

### 13.1 校验

```bash
claude plugin validate ./plugins/my-tool           # 校验插件
claude plugin validate ./plugins/my-tool --strict  # 警告当错误，CI 用这个
claude plugin validate ./.claude-plugin/marketplace.json
claude plugin validate .claude/skills              # 目录名是 skills/agents/commands 时只校验里面这一类；传 .claude 才校验三类
claude plugin validate ./plugins/my-tool --json    # 机器可读，退出码不变
```

没有清单的插件要把路径指到组件目录（`./my-plugin/agents`）。

校验范围要心里有数：

- 在市场根目录跑，只校验 `marketplace.json` 和各个本地条目的 `plugin.json`，不读放在别的目录里的插件的 `SKILL.md`。要查技能就对插件目录跑。
- 对 `SKILL.md` 只查这几类：缺 frontmatter、缺 `description` 键（warning，`--strict` 下算失败）；YAML 解析失败、`allowed-tools` / `shell` 等少数字段类型不对（error）。
- 查不出来的：未知或拼错的字段、`name` 与目录名不一致、非法布尔值、`arguments` 写法不对、脚本没有可执行位、`description` 写成空串。`plugin.json` 正好相反，`--strict` 会报未知字段。所以 validate 通过不等于技能写对了，调用控制和参数都要实际跑一遍。本仓库统一跑 `node scripts/check.mjs`，它先做结构一致性检查，再逐个调 `claude plugin validate --strict`。

### 13.2 看清单与上下文成本

```bash
claude plugin details example-plugin
claude --plugin-dir ./plugins/my-tool plugin details my-tool   # 没安装的插件；--plugin-dir 必须写在 plugin 前面
```

插件必须已经加载：已安装、在 skills 目录里，或者在同一条命令里用 `--plugin-dir` / `--plugin-url` 传入。local 作用域的插件只在对应的项目目录里找得到。

输出组件清单和 token 估算，分「always-on」（每个会话都付）和「on-invoke」（每次触发才付）。技能的 always-on 是 name、description、when_to_use 三部分；拆分参考文件只降 on-invoke，不降 always-on。要压常驻成本，就缩短 description，或者拆插件。

这是评估一个插件值不值得的主要依据，但它是静态估算，有两处和运行时对不上：

- 不扣除 `disable-model-invocation: true` 技能的 description，而这类技能运行时根本不进清单；
- 不套用 1536 字符的截断，description 很长时会被高估。

真实的常驻成本以 `/context` 的 Skills 部分为准，它和模型实际收到的清单一致。不开交互会话也能看：

```bash
claude -p --no-session-persistence --plugin-dir ./plugins/my-tool '/context'
```

### 13.3 排错

| 症状                            | 先查                                                                                                                                                 |
| :------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------- |
| 组件完全没加载                  | 目录是不是误放进了 `.claude-plugin/`。只有 `plugin.json` 在里面                                                                                      |
| 技能 `/name` 能跑但从不自动触发 | 依次查：设了 `disable-model-invocation`；description 和用户说法对不上；被清单预算砍掉；frontmatter YAML 解析失败。见 §3.6                            |
| 插件 agent 静默失效             | frontmatter YAML 解析失败。插件 agent 的 frontmatter 坏了不报错，只是所有字段被忽略，`claude plugin validate` 看报错                                 |
| 钩子该拦却没拦                  | 用的是不是 `exit 1`。只有 `exit 2` 阻断；脚本路径写错也表现为不拦                                                                                    |
| 钩子 JSON 不起作用              | stdout 里是不是混进了别的输出，比如 shell 配置文件的欢迎语                                                                                           |
| matcher 不匹配 MCP 工具         | 是不是写了裸服务名。要写 `mcp__plugin_<plugin>_<server>__.*`                                                                                         |
| 改了但没生效                    | 看加载方式，见 §1.3 的表。`--plugin-dir` 和本地目录市场的插件，改完用 `/reload-plugins`（`/reload-skills` 重扫的是技能和命令目录）；监视器要重启会话 |

调试日志：`claude --debug-file <path>`，或 `claude --debug` 后读 `~/.claude/debug/<session-id>.txt`。`CLAUDE_CODE_DEBUG_LOG_LEVEL=verbose` 能看到钩子 matcher 的命中计数。`/plugin` 的 Errors 标签页汇总加载错误。

### 13.4 用 eval 量化效果

`--plugin-dir` 只能告诉你插件「能跑」。想知道 Claude 实际有多大概率想起它、结果对不对，用 `claude plugin eval`：把一组测试 prompt 分别在装和不装插件两种条件下各跑几遍，对比插件带来的差异，也能在改动或换模型后抓回归。用例放 `evals/`，或用 `experimental.evals` 指到别处。

## 14. 版本与发布

Claude Code 用版本号当缓存键判断有没有更新。除 `command` 来源外，版本按这个顺序解析，取第一个存在的：

1. `plugin.json` 的 `version`
2. 市场条目的 `version`
3. 插件源码的 git commit SHA，取前 12 位（`github`、`url`、`git-subdir`、以及 git 托管市场里的相对路径来源）
4. archive 来源的 SHA-256 摘要，取前 12 位
5. `unknown`（npm 来源，或既不是 git 仓库的本地目录）

三种版本策略：

| 策略     | 做法                                     | 用户何时收到更新                                                                    | 适合                             |
| :------- | :--------------------------------------- | :---------------------------------------------------------------------------------- | :------------------------------- |
| 显式版本 | 在 `plugin.json` 写 `version`            | 只在你抬这个字段时。不抬版本光推提交没有任何效果，`/plugin update` 会回「已是最新」 | 正式发布、有发版节奏的插件       |
| 提交 SHA | `plugin.json` 和市场条目都不写 `version` | 源码提交一变就更新                                                                  | 内部或团队自用、正在频繁改的插件 |
| 摘要     | 用 `archive` 来源且两边都不写 `version`  | 钉了 `sha256` 就在你改钉的时候，没钉就在 zip 内容变化时                             | 发布成静态服务器上的 zip         |

本仓库用显式版本：**改了插件内容必须抬 `plugin.json` 的 `version`，否则用户收不到更新。** 版本只写在 `plugin.json`，市场条目不写，避免两处漂移。

一个例外要记住：从**本地目录市场就地加载**的插件直接读源文件，版本号写什么都不影响，改动在新会话或 `/reload-plugins` 后生效。所以本地开发时抬版本没有意义，走真实安装链路验证时才需要。

打 tag：

```bash
claude plugin tag              # 校验 plugin.json 与市场条目一致，打 <name>--v<version>
claude plugin tag --push
```

更新相关的用户侧事实，写文档时要跟用户讲清楚：

- **第三方市场默认不自动更新。** 用户要在 `/plugin` 的 Marketplaces 里给你的市场开 Enable auto-update，或者手动 `/plugin marketplace update <name>`。
- 更新在会话中途发生时，钩子、MCP、LSP 仍然用旧版本路径，要 `/reload-plugins` 才切过去，监视器要重启会话。
- 旧版本目录会被标记为孤立，大约 14 天后在后台清理，这段宽限期让已经加载了旧版本的会话不至于报错。

## 15. 在本仓库落地

仓库级约定写在 `CLAUDE.md`，安装和发版的操作步骤写在 `README.md`，这里只补开发时要记的几条。

### 15.1 一个插件的完整落地路径

1. `cp -r plugins/example-plugin plugins/<name>`，`<name>` 用 kebab-case。
2. 三个 `name` 必须一致：目录名、`plugin.json` 的 `name`、市场条目的 `name`。
3. 技能目录名与 `SKILL.md` 的 frontmatter `name` 一致。插件技能的斜杠命令名取自这个 `name`。
4. 市场条目的 `description` 与 `plugin.json` 保持一致，`version` 只写在 `plugin.json`。
5. `claude --plugin-dir ./plugins` 起会话试，改完执行 `/reload-plugins`。
6. `node scripts/check.mjs` 通过再提交。

`plugins/_` 开头的目录不登记进市场，校验脚本会跳过，适合放没想好要不要发的草稿。

### 15.2 跨平台的约束

技能是唯一的内容源，agents、hooks、`.mcp.json` 是 Claude 专属附加组件。因此**技能正文不要依赖 Claude 专属的 frontmatter 字段才成立**。

各平台认的字段不一样，处处通用的只有 `name` 和 `description`：

- Cursor 认 `paths`、`disable-model-invocation`；
- VS Code 认 `argument-hint`、`user-invocable`、`disable-model-invocation`，`context: fork` 是实验性的；
- Codex 只读 `name`、`description`、`metadata.short-description`，其余字段静默忽略。禁止隐式调用要写在技能目录的 `agents/openai.yaml` 里：`policy.allow_implicit_invocation: false`；
- `hooks` 在 Cursor 和 VS Code 的技能 frontmatter 里都没有。

所以一个技能如果必须靠 `disable-model-invocation: true` 才不会乱触发，在 Codex 这类忽略该字段的平台上就会乱触发。要么把触发条件写进 `description` 让它自己站得住，要么接受这个差异并在插件 README 里写明。

正文特性同样不可移植：`$ARGUMENTS`、`${CLAUDE_SKILL_DIR}`、`` !`cmd` `` 在 Codex、Cursor、Copilot 里都不生效，会原样交给模型。引用捆绑文件，可移植的写法是相对技能目录的路径。

claude.ai 上传、Skills API、`package_skill.py` 打包这三条路只接受 `name`、`description`、`license`、`compatibility`、`metadata`、`allowed-tools` 六个字段，多写一个是硬报错，不是忽略。

### 15.3 校验脚本管什么

`scripts/check.mjs` 做两件事：先检查结构一致性（市场条目与目录一一对应、名字 kebab-case、各平台清单的 name 与 version 一致、市场条目没有多写 `version`），再逐个调 `claude plugin validate --strict`。

加新平台清单时，把该平台 manifest 的相对路径加进脚本里的 `PLUGIN_MANIFESTS`，同一插件下所有存在的清单会被要求 name 与 version 一致。

CI 或没装 Claude Code 的环境用 `node scripts/check.mjs --no-cli` 跳过 CLI 部分。

---

## 附录：速查

### 命令

```bash
# 开发
claude plugin init <name> [--with skills agents hooks mcp lsp output-style channel]
claude --plugin-dir ./plugins            # 从目录加载，改完 /reload-plugins
claude --plugin-url <zip-url>            # 从远程 zip 加载，仅当前会话
claude plugin validate <path> [--strict] [--json]
claude plugin details <name>             # 组件清单 + token 估算，插件需已加载（§13.2）
claude plugin eval [target]              # 跑 eval 用例

# 市场
claude plugin marketplace add <source> [--scope user|project|local] [--sparse]
claude plugin marketplace list | update [name] | remove <name>

# 安装
claude plugin install <name>@<marketplace> [--scope ...]
claude plugin list | enable <p> | disable <p> | update <p>
claude plugin uninstall <p> [--keep-data]
claude plugin prune                      # 清理不再需要的自动装的依赖
claude plugin tag [--push]               # 打 <name>--v<version>

# 会话内
/plugin                                  # 图形界面：Discover / Installed / Marketplaces / Errors
/reload-plugins                          # 重载插件的技能、agent、钩子、MCP、LSP；插件改动用它，不用 /reload-skills
```

### 占位符

| 占位符                                       | 指向                 | 可用范围                                                                               |
| :------------------------------------------- | :------------------- | :------------------------------------------------------------------------------------- |
| `${CLAUDE_PLUGIN_ROOT}`                      | 插件安装目录         | 技能与 agent 正文、技能的 `allowed-tools` 规则、钩子与监视器命令、MCP/LSP 配置         |
| `${CLAUDE_PLUGIN_DATA}`                      | 跨更新存活的数据目录 | 同上                                                                                   |
| `${CLAUDE_PROJECT_DIR}`                      | 项目根               | 同上                                                                                   |
| `${CLAUDE_SKILL_DIR}`                        | `SKILL.md` 所在目录  | 技能正文，以及技能的 `allowed-tools` 规则                                              |
| `${CLAUDE_SESSION_ID}`                       | 当前会话 ID          | 技能正文                                                                               |
| `${CLAUDE_EFFORT}`                           | 当前 effort 档位     | 技能正文                                                                               |
| `${user_config.KEY}`                         | 用户配置值           | MCP/LSP 配置、钩子 exec form、技能与 agent 正文（非敏感值）。shell form 和监视器里禁用 |
| `$ARGUMENTS`、`$ARGUMENTS[N]`、`$N`、`$name` | 调用参数             | 技能正文，规则见 §3.7                                                                  |

三个路径占位符会作为同名环境变量导出给钩子进程和 MCP/LSP 子进程，但**不会**出现在 Bash 工具执行的命令和技能 `` !`cmd` `` 注入命令的环境里。`CLAUDE_SKILL_DIR` 也一样，技能捆绑的脚本读不到它（§3.4）。

### 组件默认位置

| 组件                 | 位置                         | 清单字段                | 路径行为                           |
| :------------------- | :--------------------------- | :---------------------- | :--------------------------------- |
| 清单                 | `.claude-plugin/plugin.json` | —                       | —                                  |
| 技能                 | `skills/<name>/SKILL.md`     | `skills`                | 追加                               |
| 命令（旧式扁平技能） | `commands/*.md`              | `commands`              | 替换                               |
| 子代理               | `agents/*.md`                | `agents`                | 替换                               |
| 钩子                 | `hooks/hooks.json`           | `hooks`                 | 自有合并规则                       |
| MCP                  | `.mcp.json`                  | `mcpServers`            | 自有合并规则                       |
| LSP                  | `.lsp.json`                  | `lspServers`            | 自有合并规则                       |
| 监视器               | `monitors/monitors.json`     | `experimental.monitors` | 替换                               |
| 主题                 | `themes/*.json`              | `experimental.themes`   | 替换                               |
| 输出风格             | `output-styles/*.md`         | `outputStyles`          | 替换                               |
| 工作流               | `workflows/*.js`             | `workflows`             | 替换                               |
| 默认设置             | `settings.json`              | —                       | 只认 `agent`、`subagentStatusLine` |
| 可执行文件           | `bin/`                       | —                       | 进 Bash 工具的 PATH                |

### 官方文档

| 主题                                 | 地址                                                            |
| :----------------------------------- | :-------------------------------------------------------------- |
| 插件开发教程                         | <https://code.claude.com/docs/en/plugins/create>                |
| 插件组件                             | <https://code.claude.com/docs/en/plugins/components>            |
| `plugin.json` 参考                   | <https://code.claude.com/docs/en/plugins/manifest-reference>    |
| `marketplace.json` 参考              | <https://code.claude.com/docs/en/plugins/marketplace-reference> |
| 插件命令参考（validate、details 等） | <https://code.claude.com/docs/en/plugins/cli-reference>         |
| 插件加载方式                         | <https://code.claude.com/docs/en/plugins/loading>               |
| 插件成本与用量                       | <https://code.claude.com/docs/en/plugins/measure>               |
| 插件排错                             | <https://code.claude.com/docs/en/plugins/troubleshooting>       |
| 创建市场                             | <https://code.claude.com/docs/en/plugins/create-marketplace>    |
| 托管与维护市场                       | <https://code.claude.com/docs/en/plugins/host-marketplace>      |
| 插件依赖与版本约束                   | <https://code.claude.com/docs/en/plugins/dependencies>          |
| 安装与管理插件                       | <https://code.claude.com/docs/en/plugins/install>               |
| 插件 eval                            | <https://code.claude.com/docs/en/plugin-evals>                  |
| 技能                                 | <https://code.claude.com/docs/en/skills>                        |
| 子代理                               | <https://code.claude.com/docs/en/sub-agents>                    |
| 钩子                                 | <https://code.claude.com/docs/en/hooks>                         |

每个页面在地址后加 `.md` 能拿到 markdown 原文，适合直接喂给 Claude 查证。完整页面索引在 <https://code.claude.com/docs/llms.txt>。旧地址（`plugins-reference`、`plugin-marketplaces`、`discover-plugins` 等）还能打开，但 `plugins-reference` 现在只剩 `plugin.json` 参考，其余内容拆到了上面这些页面。本机 `claude plugin --help` 的行为优先于线上文档，线上常滞后于版本。
