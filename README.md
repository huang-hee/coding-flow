# coding-flow

把一次需求从诉求、需求、开发、自测、测试、review 到提交、推送的全过程，做成一个开发流程插件，装进你自己在用的 Agent 工具里。

团队里每个人用的工具不一样，提示词和流程经验都留在各自手里，换一个人、换一个工具就得重来一遍。能统一的不是工具，是流程。流程做成插件，谁用什么工具都能装：零后端、零账号、零审批，纯流程，不含企业规范。

## 建议

### 什么时候用

**需求或方案还没定，或者改动涉及多个模块、需要多人配合、要反复联调、回归，这类复杂需求时，建议走[开发流程](#怎么调用流程)。**

比如把「整单发货」改成「多仓拆单发货」。同一笔订单，上海仓已经发货，广州仓还没出库。用户只取消广州仓的商品，订单页该显示什么状态？库存什么时候释放？整单用过的满减优惠怎么分摊，最后该退多少钱？

用 `start-flow` 启动流程，先把这些问题聊清楚，再按确认的方案安排实现、测试和代码审查。流程按分支记录进度，换个会话也能[接着做](#换会话接着做)。

### 什么时候不用

**改法明确、影响范围小、改完容易验证，直接让 agent 改就好。** 比如调整订单页的按钮文案，或者修一个已经定位到原因的样式问题。

如果只需要其中一个环节，可以[单独调用技能](#技能)。比如用 `deep-discuss` 讨论部分退款时怎么算优惠，或用 `code-review` 检查代码有没有漏掉仓库已出库、订单状态还没更新的情况。

小改动走流程也要多次调用模型。在 [Claude Code 的一组对照测试](docs/todo.md#下一阶段)里，修同一个只需改一行代码的 bug，走流程的费用约为直接修改的 10～30 倍，具体取决于模型。即使一开始就要求跳过讨论、测试和审查，到请求确认提交时，费用也已达到直接修改的 4～7 倍。只测过这一个场景，不能据此估算更大改动的费用。

## 安装

按你用的工具选一个，命令都是从 GitHub 直接装。

<details>
<summary><strong>Claude Code</strong></summary>

```bash
claude plugin marketplace add huang-hee/coding-flow
claude plugin install coding-flow@coding-flow
```

命令行装好后，桌面端的本地会话和 VS Code 扩展读的是同一份设置，直接可用，不用再装一次。

更新：

```bash
claude plugin marketplace update coding-flow && claude plugin update coding-flow@coding-flow
```

卸载：

```bash
claude plugin uninstall coding-flow@coding-flow
```

连市场一起移除，从这个市场装的插件会一并卸载：

```bash
claude plugin marketplace remove coding-flow
```

桌面端也可以在界面里装：从侧边栏进「插件」，点右侧的「添加」，选「添加市场」，再选「从仓库添加」，输入 `huang-hee/coding-flow`，点「同步」，然后添加并启用 coding-flow。桌面端装好后，命令行里也直接可用。

桌面端卸载：在侧边栏的「插件」里点插件右侧的三个点，选「移除」。

桌面端移除市场：在侧边栏的「插件」里点右侧的「添加」，选「管理市场」，再点市场右侧的三个点，选「移除」，从这个市场装的插件会一并移除。

技能用 `/coding-flow:<技能名>` 调起，角色注册为 `coding-flow:<角色名>`。后台角色写文件、执行命令需要授权，在自己的 settings 里放行，或者用 auto 权限模式。

要让整场会话都按 tech-leader 跑，启动时指定 `claude --agent coding-flow:tech-leader`，或者在自己的 settings 里把 `agent` 设成这个名字。

</details>

<details>
<summary><strong>Codex</strong></summary>

```bash
codex plugin marketplace add huang-hee/coding-flow
codex plugin add coding-flow@coding-flow
```

命令行和桌面端读的是同一份配置，在一端装好，另一端直接可用，不用再装一次；卸载、移除市场也是两端一起生效。

更新：先刷新市场，再装一次。

```bash
codex plugin marketplace upgrade coding-flow
codex plugin add coding-flow@coding-flow
```

卸载插件，再移除市场：

```bash
codex plugin remove coding-flow@coding-flow
codex plugin marketplace remove coding-flow
```

桌面端也可以在界面里装：从侧边栏进「插件」，点「管理」，选「添加插件市场」，输入 `huang-hee/coding-flow`，添加完回到「插件」里安装 coding-flow。

桌面端卸载：在「管理」里点进 coding-flow，选「卸载」。

桌面端移除市场：在「插件」页切到市场页面，把 coding-flow 这个市场删除。

安装并启用后，新开会话才能用上技能。

配置子代理并发数量：流程会同时派出多个子代理，Codex 默认最多同时跑 3 个，任务多的需求不够用，派不出去时流程会停下。跑流程前在 `~/.codex/config.toml` 里调大，没有这个文件就新建：

```toml
[agents]
max_concurrent_threads_per_session = 8
```

- 文件里已经有 `[agents]` 时，把这一行加在它下面，不要再写一个 `[agents]`
- 改完后新开会话生效
- 数字越大，同时跑的子代理越多，用量涨得越快

</details>

<details>
<summary><strong>Antigravity</strong>（命令行 <code>agy</code>、桌面端、IDE）</summary>

```bash
agy plugin install https://github.com/huang-hee/coding-flow
```

也可以在命令行的交互模式里输入 `/plugin install https://github.com/huang-hee/coding-flow`。

桌面端和 IDE 里没有安装入口。在命令行装一次，命令行、桌面端和 IDE 都能用；用命令卸载也是三端一起生效。

更新：重新执行一次安装命令。

卸载：

```bash
agy plugin uninstall coding-flow
```

技能在命令行里输入 `/coding-flow:start-flow`；在桌面端和 IDE 里输入 `/`，再选 `start-flow`。

</details>

<details>
<summary><strong>GitHub Copilot</strong>（命令行、桌面端、VS Code）</summary>

```bash
copilot plugin marketplace add huang-hee/coding-flow
copilot plugin install coding-flow@coding-flow
```

命令行、桌面端和 VS Code 是同步的：在任一端添加市场、安装插件，另外两端都看得到。

更新：

```bash
copilot plugin marketplace update coding-flow && copilot plugin update coding-flow@coding-flow
```

自己加的市场默认不自动更新。要随会话启动自动更新，在 `~/.copilot/settings.json` 的 `extraKnownMarketplaces.coding-flow` 里加上 `"autoUpdate": true`。

卸载插件，再移除市场：

```bash
copilot plugin uninstall coding-flow@coding-flow
copilot plugin marketplace remove coding-flow
```

桌面端在 Customize 页添加市场，填 GitHub 仓库或 Git 地址，再到 Browse 里安装。VS Code 在设置 `chat.plugins.marketplaces` 里加上 `huang-hee/coding-flow` 后安装。

技能在命令行里输入 `/coding-flow:<技能名>`，在桌面端里输入 `/start-flow` 这样不带前缀的名字。角色注册为 `coding-flow:<角色名>`，用 `/agent` 选，或者启动时指定 `copilot --agent coding-flow:tech-leader`。

</details>

<details>
<summary><strong>DeepSeek Harness</strong>（桌面端、命令行 <code>dsh</code>）</summary>

桌面端在「插件」页的「添加插件」里选「安装第三方插件」，填 `git+https://github.com/huang-hee/coding-flow.git`。

命令行装到指定 profile，桌面端的 profile 名是 `desktop`。装之前桌面端要启动过一次，并且已经完全退出：

```bash
dsh plugin --profile desktop add git+https://github.com/huang-hee/coding-flow.git
```

更新：从 Git 装的副本不跟着仓库走，先卸载再装一次。

卸载：

```bash
dsh plugin --profile desktop remove coding-flow
```

技能名没有插件前缀，输入 `/start-flow`。带技能工具的模式（`standard`、`ptc`、`cordis`）里可用。

</details>

<details>
<summary><strong>Cursor</strong>（桌面端，应用现在叫 Grok Build）</summary>

在侧栏的 Customize 里点 `Add Marketplace`，选 `Import from GitHub`，填 `https://github.com/huang-hee/coding-flow`，再对插件点 Install，范围选用户或项目。

和 Grok 命令行的插件不共享，两边都要用就各装一次，卸载也要各自卸载。

更新：怎么更新还没确认。

卸载：在 Customize 里已安装插件的菜单里选 Uninstall，确认后移除。

技能和角色都没有插件前缀：技能输入 `/start-flow`，角色是 `engineer` 而不是 `coding-flow:engineer`。

</details>

<details>
<summary><strong>Grok</strong>（命令行 <code>grok</code>）</summary>

```bash
grok plugin marketplace add huang-hee/coding-flow
grok plugin install coding-flow --trust
```

不加 `--trust` 不会安装。和 Cursor 桌面端的插件不共享，两边都要用就各装一次，卸载也要各自卸载。

装完技能没出来时，看 `~/.grok/config.toml` 的 `[plugins]` 里 `disabled` 有没有 `coding-flow`，有就启用它：

```bash
grok plugin enable coding-flow
```

更新：

```bash
grok plugin marketplace update coding-flow && grok plugin update coding-flow
```

卸载：

```bash
grok plugin uninstall coding-flow
```

连市场一起移除，从这个市场装的插件会一并卸载。加市场时提示 `already configured` 的，用的是 Claude Code 里登记的那一份，移除会把 Claude Code 里的登记一起删掉；加市场时提示 `Added marketplace` 的，只删 Grok 自己的登记：

```bash
grok plugin marketplace remove coding-flow
```

技能直接用名字调起，输入 `/start-flow`。`code-review` 和 Grok 自带的技能重名，要输入 `/coding-flow:code-review`。角色注册为 `coding-flow:<角色名>`。

</details>

<details>
<summary><strong>opencode</strong>（命令行、桌面端）</summary>

只支持 2.x，1.x 的插件接口不一样。

```bash
opencode plugin add github:huang-hee/coding-flow
```

这样装的插件停在安装时的提交，更新要手动执行：

```bash
opencode plugin update github:huang-hee/coding-flow
```

卸载：

```bash
opencode plugin remove github:huang-hee/coding-flow
```

技能的 ID 是 `coding-flow:<技能名>`。没有逐个技能的斜杠命令，输入 `/skills` 从列表里选，或者在对话里点名 `coding-flow:start-flow`。角色注册为 `coding-flow:<角色名>`。

桌面端和命令行连的是同一个后台服务，装一次两边都有。

</details>

<details>
<summary><strong>Pi</strong>（命令行 <code>pi</code>）</summary>

```bash
pi install git:github.com/huang-hee/coding-flow
```

Pi 自己没有子代理和提问工具，要再装两个包。子代理包必须装，角色靠它注册和派发；提问包建议装，不装时提问以普通对话的形式出现。

```bash
pi install npm:@tintinweb/pi-subagents
pi install npm:@juicesharp/rpiv-ask-user-question
```

更新：

```bash
pi update git:github.com/huang-hee/coding-flow
```

卸载：

```bash
pi remove git:github.com/huang-hee/coding-flow
```

技能和角色都没有插件前缀：技能输入 `/skill:start-flow`，角色是 `engineer` 而不是 `coding-flow:engineer`。自己的技能目录里有同名技能时，用的是自己的那份。

桌面端 Pi Roam 不读 `pi install` 装的包，用不了。

</details>

<details>
<summary><strong>Qwen Code</strong>（命令行 <code>qwen</code>、桌面端、IDE 插件）</summary>

```bash
qwen extensions install huang-hee/coding-flow:coding-flow
```

冒号后面是插件名，省掉会弹出选择。更新：

```bash
qwen extensions update coding-flow
```

卸载：

```bash
qwen extensions uninstall coding-flow
```

技能用 `/coding-flow:<技能名>` 调起，会话里带不带前缀还没确认。角色名不带前缀，是 `engineer` 而不是 `coding-flow:engineer`。

</details>

<details>
<summary><strong>TRAE CLI</strong>（命令行 <code>traecli</code>）</summary>

```bash
traecli plugin install https://github.com/huang-hee/coding-flow
```

更新：怎么更新还没确认。

卸载：

```bash
traecli plugin uninstall coding-flow
```

技能注册为 `coding-flow:<技能名>`，手动输入的形式未确认。角色不注册，流程需要时读 `roles/` 里的正文。

TRAE 桌面端没有安装自定义插件的入口，用不了。

</details>

<details>
<summary><strong>Qoder</strong>（命令行 <code>qodercli</code>）</summary>

```bash
qodercli plugins marketplace add huang-hee/coding-flow
qodercli plugins install coding-flow@coding-flow
```

更新：

```bash
qodercli plugins marketplace update coding-flow && qodercli plugins update coding-flow@coding-flow
```

卸载插件，再移除市场：

```bash
qodercli plugins uninstall coding-flow@coding-flow
qodercli plugins marketplace remove coding-flow
```

技能注册为 `coding-flow:<技能名>`，角色注册为 `coding-flow:<角色名>`。

Qoder 的桌面 App、IDE 和 JetBrains 插件只能导入 ZIP 包，暂不支持。

</details>

<details>
<summary><strong>WorkBuddy</strong>（桌面端、命令行 <code>codebuddy</code>）</summary>

桌面端在插件页面点 `+`，输入 `https://github.com/huang-hee/coding-flow` 添加插件市场，再安装里面的 coding-flow。

命令行：

```bash
codebuddy plugin marketplace add huang-hee/coding-flow
codebuddy plugin install coding-flow@coding-flow
```

更新：

```bash
codebuddy plugin marketplace update coding-flow && codebuddy plugin update coding-flow@coding-flow
```

插件版本号没变时，上面的命令和卸载重装都拿不到新内容，要删掉缓存再装：

```bash
codebuddy plugin uninstall coding-flow@coding-flow
rm -rf ~/.codebuddy/plugins/cache/coding-flow
codebuddy plugin install coding-flow@coding-flow
```

卸载插件，再移除市场：

```bash
codebuddy plugin uninstall coding-flow@coding-flow
codebuddy plugin marketplace remove coding-flow
```

技能和角色都没有插件前缀：技能是 `start-flow`，角色是 `engineer` 而不是 `coding-flow:engineer`。

</details>

## 怎么调用流程

在业务仓库里开一个会话，直接调起入口技能 `start-flow`，后面跟上要做的事；或者在对话里说明要按开发流程做。只说「帮我修一下」不会自动进流程。

技能名带不带前缀看[支持的 agent](#支持的-agent)的「技能名」一列：带前缀的是 `coding-flow:start-flow`，不带的是 `start-flow`。各 agent 里具体怎么输入，[安装](#安装)那一块写了的照它输入，没写的在对话里点名 `start-flow`。

调起后由 tech-leader 主导这场会话：把诉求聊清楚，按档位排任务，要你拿主意的地方停下来问。简单的改动它在当前会话里直接实现，要测的也在当前会话里测，只把代码审查派到后台；其余的派给各个角色在后台做。

![一次需求怎么走](docs/assets/readme-flow.png)

### 说什么会走哪条

<!-- prettier-ignore -->
| 想做什么 | 可以这么说 | 会怎么走 |
| --- | --- | --- |
| 新需求 | 「按开发流程做：订单列表加一个导出按钮」 | 先聊清楚，方案、分支和档位经你确认后，切到工作分支（当前分支合适就沿用）、建流程文件。当前流程还有任务在跑时不开新的，会告诉你原因 |
| 继续 | 「接着做」 | 从停下的地方往下走，已终止的流程也能恢复；已完成的会告诉你做完了，问这次要做什么。当前分支没有流程时，问你切到哪个分支还是开新流程 |
| 变更 | 「导出改成 Excel，不要 CSV 了」 | 说清楚的直接改到受影响的任务里，没定的先聊。流程走完之后也能提，和原需求无关的按新需求走 |
| 暂停 | 「先停一下，晚点接着做」 | 不再派新任务，在跑的等它做完并处理好。流程保持进行中，下次说继续就接上 |
| 终止 | 「这个需求不做了」 | 在跑的任务马上停掉，流程记为已终止，做到一半的改动不还原 |

### 三个档位

第一次讨论聊完后定档，看动没动业务逻辑、改法有几种、涉及几个模块。聊定的方案条数多的再往上调：技术方案超过 10 条至少定一般，超过 30 条定复杂，没聊技术的看需求方案。会附一句判断依据，你确认时可以改。

<!-- prettier-ignore -->
| 档位 | 走哪些任务 | 文档 | 测试、审查自动返修的上限 |
| --- | --- | --- | --- |
| 简单 | 讨论 → 实现 → 代码审查 → 提交推送。执行测试默认不做，你要求测或者聊了测试方案才做，排在实现后面。只聊了测试或 CR 方案的，只做对应的那一项 | 不写 | 连着 2 次没通过 |
| 一般 | 需求、技术、UI、测试、CR 方案分场聊，技术聊完就开始实现；都聊完后把聊定的内容写成一份文档；之后执行测试 → 代码审查 → 写总结 → 提交推送。设计稿默认不出，你提到要出才出 | 一份 `spec.md`，都聊完后写一次 | 连着 3 次 |
| 复杂 | 分场聊和一般档一样，聊完一场写一份文档（CR 方案并进技术文档）；技术聊完就开始实现，UI 聊完出设计稿；之后执行测试 → 代码审查 → 写总结 → 提交推送 | 需求、技术、UI、测试和总结各写一份 | 连着 5 次 |

没有页面的需求不聊 UI、不出设计稿。定档标准见 [plugin-plan.md](docs/plugin-plan.md) 的「档位」。

### 哪里会停下来等你

- 第一次讨论聊完：方案、需求名、分支、档位一起确认，确认之前不切分支、不建文件。
- 一般、复杂档第一次没聊技术的：技术聊完后，技术方案、档位和涉及的项目再确认一次。
- 出设计稿：定方向时，出稿工具用不了时，稿子对方案有调整时。
- 测试或审查连着没通过、超过档位的上限：继续修，还是跳过往下走。
- 实现有没做完的部分，或者遇到 tech-leader 解决不了、定不了的问题。
- 提交之前：先给你看总结、文件清单和提交信息，确认一次就提交并推送。

讨论时会分批提问。其余的步骤不停，做完接着往下走。

### 换会话接着做

进度记在业务仓库的 `.coding-flow/<分支名>/state.yaml`，过程中的决定、跳过没修的问题这些过程记录也在这个文件里；流程写的文档也在这个目录，和代码一起提交。换一个会话时，切到那个分支再调起一次，说「接着做」就行。

建议给项目定一个统一的位置存放需求开发的记忆，比如项目背景、约定和已经定下的结论，让各个子代理直接读，少重复翻项目。这一条插件里还没做，能省多少也没验证，列在 [todo.md](docs/todo.md) 的下一阶段。

### 结束时返回什么

流程走完、暂停、终止或中断时，都会返回：

- 流程进度：现在的状态，做过的任务和结果，还没做的任务。
- 异常：停下来的原因，没有就不返回。
- 总结：过程中自行做的决定、没按方案做的内容、误报和跳过没修的问题、没写成的文档、提交信息，有哪样返回哪样。提交信息之外的几样是过程记录，每次调起到返回算一次流程：流程没走完就停下的，只返回本次流程的过程记录；流程走完时，之前中途停下的那几次流程的也一起返回，内容相同的只留一条。

返回之后 tech-leader 不再主导会话。

## 支持的 agent

十三个 agent 共用同一份 `skills/` 和 `roles/`，各自只多自己的清单或入口，有的一份都不用加。

<!-- prettier-ignore -->
| Agent | 安装和加载 | 真实模型跑流程 | 线上安装 | 清单 | 技能名 | 角色 | 可行性报告 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Claude Code | 已验证 | 已验证 | 已验证 | `.claude-plugin/` | 带前缀，`coding-flow:<技能名>` | 注册成插件角色 | [报告](docs/feasibility-claude-code.md) |
| Codex | 已验证 | 已验证 | 已验证 | `.codex-plugin/plugin.json`，市场清单和 Claude Code 共用 | 带前缀，`coding-flow:<技能名>` | 不注册，流程需要时读 `roles/` 里的正文 | [报告](docs/feasibility-codex.md) |
| Antigravity | 已验证 | 已验证 | 已验证 | `.antigravity-plugin/plugin.json` | 命令行带前缀，`/coding-flow:<技能名>`，桌面端和 IDE 不带 | 不注册，流程需要时读 `roles/` 里的正文 | [报告](docs/feasibility-antigravity.md) |
| GitHub Copilot | 已验证 | 已验证 | 已验证 | `.github/plugin/`，VS Code 的插件清单读 `.claude-plugin/plugin.json` | 命令行带前缀，`/coding-flow:<技能名>`，桌面端不带 | 注册成插件角色 | [报告](docs/feasibility-copilot.md) |
| DeepSeek Harness | 已验证 | 已验证 | 已验证 | 仓库根 `package.json` 和 `adapters/dsh/` | 不带前缀 | 不注册，流程需要时读 `roles/` 里的正文 | [报告](docs/feasibility-deepseek-harness.md) |
| Cursor | 已验证 | 已验证 | 已验证 | `.cursor-plugin/` | 不带前缀 | 注册成插件角色，名字不带前缀 | [报告](docs/feasibility-cursor.md) |
| Grok | 已验证 | 已验证 | 已验证 | `.grok-plugin/` | 不带前缀，`code-review` 要带 | 注册成插件角色 | [报告](docs/feasibility-grok.md) |
| opencode | 命令行已验证 | 未验证 | 未验证 | 仓库根 `package.json` 和 `adapters/opencode/` | 带前缀，`coding-flow:<技能名>` | 注册成子代理 | [报告](docs/feasibility-opencode.md) |
| Pi | 已验证 | 未验证 | 未验证 | 仓库根 `package.json` 的 `pi` 字段 | 不带前缀 | 由子代理包注册，名字不带前缀 | [报告](docs/feasibility-pi.md) |
| Qwen Code | 命令行已验证 | 未验证 | 未验证 | 不加文件，读 `.claude-plugin/` | 带前缀，`/coding-flow:<技能名>`，会话里未确认 | 注册成子代理，名字不带前缀 | [报告](docs/feasibility-qwen-code.md) |
| TRAE CLI | 未验证 | 未验证 | 未验证 | 不加文件，读 `.codex-plugin/plugin.json` | 带前缀，`coding-flow:<技能名>` | 不注册，流程需要时读 `roles/` 里的正文 | 还没写 |
| Qoder | 已验证 | 未验证 | 未验证 | 不加文件，读 `.claude-plugin/` | 带前缀，`coding-flow:<技能名>` | 注册成插件角色 | [报告](docs/feasibility-qoder.md) |
| WorkBuddy | 命令行已验证 | 未验证 | 未验证 | 不加文件，读 `.claude-plugin/` | 不带前缀 | 注册成插件角色，名字不带前缀 | [报告](docs/feasibility-workbuddy.md) |

「命令行已验证」表示桌面端、IDE 插件这些形态还没验证。「线上安装」指把当前这一版推上去之后，从 GitHub 安装并确认能用。各 agent 的限制见对应的可行性报告，还差哪些验证见 [todo.md](docs/todo.md)。

## 技能

`start-flow` 是入口，其余技能由流程在对应环节调起，也可以单独用。方括号里是参数，哪些必传见各技能的 `SKILL.md`。

<!-- prettier-ignore -->
| 技能 | 参数 | 做什么 | 生成方式 | 人工 CR | 验证记录 |
| --- | --- | --- | --- | --- | --- |
| [`start-flow`](skills/start-flow/SKILL.md) | `[内容]` | 流程入口。让 tech-leader 主导会话，把控进度、派发任务，处理各技能的返回和卡点；流程走完、暂停、终止或中断时返回，tech-leader 不再主导 | agent 参考代码生成 | 未完成 | [记录](tests/skills/start-flow.md) |
| [`deep-discuss`](skills/deep-discuss/SKILL.md) | `[场景]` `[讨论内容]` `[要求]` | 按需求、技术、UI、测试、CR 方案的场景分批提问，聊到要的结论都定下，返回结论清单 | 人工手写 | 已完成 | [记录](tests/skills/deep-discuss.md) |
| [`design-ui`](skills/design-ui/SKILL.md) | `[内容]` `[要求]` | 按内容和项目现有页面的风格出设计稿，先出代表页定方向，按反馈调到都确认可用，返回设计稿清单 | agent 参考代码生成 | 已完成，改过 | [记录](tests/skills/design-ui.md) |
| [`write-file`](skills/write-file/SKILL.md) | `[写入内容]` `[产物落点]` `[参考模板]` `[要求]` | 按内容、模板和要求编排成文档，新建或者整份覆盖 | 人工手写 | 已完成 | [记录](tests/skills/write-file.md) |
| [`update-file`](skills/update-file/SKILL.md) | `[目标文件]` `[改动内容]` `[要求]` | 按给定的改动修改已有文档，不补全、不修正参数本身的问题 | 人工手写 | 已完成 | [记录](tests/skills/update-file.md) |
| [`implement`](skills/implement/SKILL.md) | `[场景类型]` `[内容]` `[工作分支]` `[要求]` `[最大自测轮次]` | 做需求实现、联调、问题修复或 CR 项处理并自测，不通过的修完再测，返回任务列表和自测总结 | 人工手写 | 已完成 | [记录](tests/skills/implement.md) |
| [`run-test`](skills/run-test/SKILL.md) | `[测试内容]` `[要求]` | 按验收标准补全用例并执行，也做修复后的回归，返回用例结果、缺陷和验收覆盖，只测不修 | 人工手写 | 已完成 | [记录](tests/skills/run-test.md) |
| [`code-review`](skills/code-review/SKILL.md) | `[审查内容]` `[要求]` | 按 CR 方案、技术方案和项目规范审查代码改动，返回意见清单，只审不改 | 人工手写 | 已完成 | [记录](tests/skills/code-review.md) |
| [`flow-switch-branch`](skills/flow-switch-branch/SKILL.md) | `[目标分支]` `[源分支]` `[要求]` | 切到工作分支，本地或远端已有就切过去，都没有就从源分支新建，列出带过去的未提交文件 | 人工手写 | 已完成 | [记录](tests/skills/flow-switch-branch.md) |
| [`flow-commit`](skills/flow-commit/SKILL.md) | `[文件范围]` `[目标分支]` `[提交信息]` `[要求]` | 只提交给定范围的改动，没给提交信息时按改动汇总，提交后问要不要推送 | 人工手写 | 已完成 | [记录](tests/skills/flow-commit.md) |

技能的生成方式和人工 CR 包含它的引用文件。角色和文档模板：

<!-- prettier-ignore -->
| 资产 | 有哪些 | 生成方式 | 人工 CR |
| --- | --- | --- | --- |
| 六个角色，[`roles/`](roles/) | tech-leader 主导会话、和你对话；pd-assistant 写需求文档，ui 写 UI 方案和出稿，engineer 写技术方案和实现，tester 写测试方案和测试，reviewer 审查代码，都在后台；一般档只写一份文档，由 engineer 写；简单档的实现和测试由 tech-leader 自己做 | 人工手写 | 已完成 |
| 五份文档模板，[`skills/start-flow/templates/`](skills/start-flow/templates/) | 需求、技术方案、UI 方案、测试方案、交付总结 | 骨架人定，内容 agent 生成 | 已完成，改过 |

## 文档

这份 README 和下面的文档都是 agent 生成的，还没经过人工 CR，待办见 [todo.md](docs/todo.md)。

<!-- prettier-ignore -->
| 文档 | 读什么 | 生成方式 | 人工 CR |
| --- | --- | --- | --- |
| [plugin-plan.md](docs/plugin-plan.md) | 方案全文：背景、目标、五个模块、默认流程、编排规则、卡口、多平台、路线 | agent 生成 | 未做 |
| [flow-schema.md](docs/flow-schema.md) | 流程文件 `state.yaml` 的逐层字段、两层状态、参数写法和任务清单 | agent 生成 | 未做 |
| [development.md](docs/development.md) | 本地开发：仓库结构、各 agent 的本地安装和验证、提交前检查、版本约定 | agent 生成 | 未做 |
| [docs/skills/](docs/skills/) | 每个技能一份说明：执行逻辑、逻辑图和维护时要注意的 | agent 生成 | 未做 |
| [todo.md](docs/todo.md) | 待办：人工 CR、多宿主验证、流程验证的缺口、下一阶段和首次发布 | agent 生成 | 未做 |
| [feasibility-claude-code.md](docs/feasibility-claude-code.md) | 方案在 Claude Code 插件上的可行性，角色、后台任务和卡口怎么对应 | agent 生成 | 未做 |
| [feasibility-codex.md](docs/feasibility-codex.md) | 方案在 Codex 上的可行性，哪些要降级 | agent 生成 | 未做 |
| [feasibility-antigravity.md](docs/feasibility-antigravity.md) | 方案在 Antigravity 上的可行性、清单怎么放才不和 Claude Code、Codex 冲突 | agent 生成 | 未做 |
| [feasibility-copilot.md](docs/feasibility-copilot.md) | 方案在 GitHub Copilot 上的可行性，命令行、桌面端和 VS Code 各读哪份清单 | agent 生成 | 未做 |
| [feasibility-deepseek-harness.md](docs/feasibility-deepseek-harness.md) | 方案在 DeepSeek Harness 上的可行性，插件怎么声明、角色怎么承载 | agent 生成 | 未做 |
| [feasibility-cursor.md](docs/feasibility-cursor.md) | 方案在 Cursor 桌面端上的可行性，清单怎么放、技能和角色怎么命名 | agent 生成 | 未做 |
| [feasibility-grok.md](docs/feasibility-grok.md) | 方案在 Grok 命令行上的可行性，清单为什么单独放一份 | agent 生成 | 未做 |
| [feasibility-opencode.md](docs/feasibility-opencode.md) | 方案在 opencode 上的可行性，技能和角色怎么由入口注册 | agent 生成 | 未做 |
| [feasibility-pi.md](docs/feasibility-pi.md) | 方案在 Pi 上的可行性，子代理和提问靠哪两个包 | agent 生成 | 未做 |
| [feasibility-qwen-code.md](docs/feasibility-qwen-code.md) | 方案在 Qwen Code 上的可行性，Claude 清单怎么被转换 | agent 生成 | 未做 |
| [feasibility-qoder.md](docs/feasibility-qoder.md) | 方案在 Qoder 命令行上的可行性，哪一处要降级 | agent 生成 | 未做 |
| [feasibility-workbuddy.md](docs/feasibility-workbuddy.md) | 方案在 WorkBuddy 上的可行性，技能和角色怎么命名、更新为什么要删缓存 | agent 生成 | 未做 |

## 参与开发

仓库结构、各 agent 的本地安装和验证、提交前检查、版本约定都在 [development.md](docs/development.md)。
