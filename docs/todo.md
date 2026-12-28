# 待办

插件还没做完、没验证、没定的事都记在这里，做完一项删一项。安装和使用见 [README](../README.md)，方案见 [plugin-plan.md](plugin-plan.md)。

## 人工 CR

其余 9 个技能、六个角色和五份文档模板已经人工 CR 完，剩下的是 `start-flow` 和技能以外的文档。

技能：

- [ ] `start-flow` 的[技能正文](../skills/start-flow/SKILL.md)和[引用文件](../skills/start-flow/references/)：agent 参考代码生成，人工 CR 未完成

文档都是 agent 生成的，一份都没做人工 CR：

- [ ] [README.md](../README.md)
- [ ] [plugin-plan.md](plugin-plan.md)
- [ ] [flow-schema.md](flow-schema.md)
- [ ] [development.md](development.md)
- [ ] [todo.md](todo.md)
- [ ] 可行性报告，十二份：
  - [ ] [Claude Code](feasibility-claude-code.md)
  - [ ] [Codex](feasibility-codex.md)
  - [ ] [Antigravity](feasibility-antigravity.md)
  - [ ] [GitHub Copilot](feasibility-copilot.md)
  - [ ] [DeepSeek Harness](feasibility-deepseek-harness.md)
  - [ ] [Cursor](feasibility-cursor.md)
  - [ ] [Grok](feasibility-grok.md)
  - [ ] [opencode](feasibility-opencode.md)
  - [ ] [Pi](feasibility-pi.md)
  - [ ] [Qwen Code](feasibility-qwen-code.md)
  - [ ] [Qoder](feasibility-qoder.md)
  - [ ] [WorkBuddy](feasibility-workbuddy.md)
- [ ] 技能说明，十份：
  - [ ] [start-flow](skills/start-flow.md)
  - [ ] [deep-discuss](skills/deep-discuss.md)
  - [ ] [design-ui](skills/design-ui.md)
  - [ ] [write-file](skills/write-file.md)
  - [ ] [update-file](skills/update-file.md)
  - [ ] [implement](skills/implement.md)
  - [ ] [run-test](skills/run-test.md)
  - [ ] [code-review](skills/code-review.md)
  - [ ] [flow-switch-branch](skills/flow-switch-branch.md)
  - [ ] [flow-commit](skills/flow-commit.md)

## 文档和配图

- [ ] [docs/skills/design-ui.md](skills/design-ui.md) 有两处做法技能正文里没写、逻辑代码里有：对还没出稿的页面提的调整先记下、轮到这一页时一起用上；问调用者时回复是空的继续等。定补进正文还是从说明里去掉
- [ ] [docs/skills/run-test.md](skills/run-test.md) 里「不能仅凭这项预期新增验收标准」一句，技能正文里没有对应，定删掉这句还是补进正文

## 多宿主验证

分三件事：安装和加载、用真实模型跑流程、从 GitHub 线上安装。状态和 README 的[支持的 agent](../README.md#支持的-agent) 一致，验完一项两边一起改。

<!-- prettier-ignore -->
| 宿主 | 安装和加载 | 真实模型跑流程 | 线上安装 | 还差什么 |
| --- | --- | --- | --- | --- |
| Claude Code | 已验证 | 已验证 | 已验证 | 流程里没覆盖到的见下一节 |
| Codex | 已验证 | 已验证 | 已验证 | 复杂档占满并发时的表现；版本号不变时更新能不能拿到新提交 |
| Antigravity | 已验证 | 已验证 | 已验证 | |
| GitHub Copilot | 已验证 | 已验证 | 已验证 | 版本号不变时更新能不能拿到新提交 |
| DeepSeek Harness | 已验证 | 已验证 | 已验证 | |
| Cursor | 已验证 | 已验证 | 已验证 | 怎么更新 |
| Grok | 已验证 | 已验证 | 已验证 | |
| opencode | 命令行已验证 | 未验证 | 未验证 | 桌面端；跑流程、线上安装；后台角色的提问权限要不要关，看跑出来的表现再定 |
| Pi | 已验证 | 未验证 | 未验证 | 跑流程、线上安装 |
| Qwen Code | 命令行已验证 | 未验证 | 未验证 | 桌面端和 IDE 插件；技能名在会话里带不带前缀；跑流程、线上安装 |
| TRAE CLI | 未验证 | 未验证 | 未验证 | 全部，要先有订阅账号 |
| Qoder | 已验证 | 未验证 | 未验证 | 跑流程、线上安装；续派子代理的开关打开后能不能用 |
| WorkBuddy | 命令行已验证 | 未验证 | 未验证 | 桌面端，以及它和命令行装的插件通不通；跑流程、线上安装 |

- [ ] 各宿主用真实模型跑一遍流程：派出角色、收完成通知、续派原实例、提问确认，逐条的待实测项在各自的可行性报告里
- [ ] TRAE CLI 装机验证，再写它的可行性报告
- [ ] 其余六个宿主从 GitHub 安装、更新、卸载各走一遍，Claude Code、Codex、Antigravity、GitHub Copilot、DeepSeek Harness 和 Grok 已经走过，Cursor 只差更新
- [ ] Codex 默认最多同时跑 3 个子代理，两个项目、有页面的需求会超出（按任务清单推算，没有实测），派不成的轮次会让流程中断。在 Codex 上跑流程时实测占满时的表现，以及 README 里调大并发的配置够不够用
- [ ] 没注册角色的宿主派后台任务时，任务说明开头让子任务自己读角色正文，主会话不读。Codex、Antigravity 和 DeepSeek Harness 上已实测；TRAE CLI 没有实测，跑流程时顺带看主会话还读不读角色文件，以及它能不能按「插件根目录」写出角色文件的正确路径
- [ ] `update-file` 技能的 frontmatter 写了 `paths`，Qwen Code 和 Cursor 认这个字段，会话碰到 `.md` 文件之前可能调不到它。实测 Cursor 给模型的技能清单里有 `update-file`，能不能调起没有实测；Qwen Code 没有实测。实测 Grok 给模型的技能清单里没有 `update-file`，其余九个都有，原因未确认。字段先留着，在 Qwen Code 和 Cursor 上跑流程时验证
- [ ] `design-ui`、`flow-commit`、`start-flow` 的提问规则写在 `deep-discuss` 的引用文件里，要跨技能目录读。Claude Code 上单独调起时读得到，Codex、Antigravity、GitHub Copilot、DeepSeek Harness、Cursor 和 Grok 上 `start-flow` 读得到；其余宿主没有实测，在各自跑流程时顺带看

## 流程验证没覆盖到的

`start-flow` 在 Claude Code 上跑过的场景见[验证记录](../tests/skills/start-flow.md)，下面这些没走到：

- [ ] 入口判断里「不做任何处理」的情形：没有流程、已完成、已终止时说暂停，已完成、已终止时说终止
- [ ] 有子任务在跑时插话：提新需求、暂停、终止、提变更
- [ ] 终止时子任务做到一半，已经写下的改动保持不还原
- [ ] 流程文件只提交在另一个分支上，切过去接着做
- [ ] 测试或审查连着没通过、超过上限
- [ ] 文档写不成、停派之后接着往下走
- [ ] 带远端的推送，以及没提交上时的回退
- [ ] 流程重新打开后又说不改
- [ ] 同一句话里终止和继续、或终止和变更同时出现
- [ ] 复杂档走完整条流程，现在只验证到排出清单
- [ ] Claude Code、Codex、Antigravity、GitHub Copilot、DeepSeek Harness、Cursor、Grok 以外的宿主用真实模型跑流程，见上一节
- [ ] 在一个真实业务仓库里试点

## 下一阶段

- [ ] 验证独立的项目记忆插件能否减少主会话和子代理重复读代码的开销
  - 知识库和项目记忆由同一个独立插件管理，通过宿主的全局或项目指令按需启用。目录、维护方式和更新时机由记忆插件决定，`start-flow` 和子任务不绑定具体实现
  - 分支的进度、需求决策和待验事项仍由 coding-flow 记录。未启用记忆插件时，验证流程能独立运行。启用时，核对主会话和子代理能否按需查阅并用源码核实结论
  - 用同一个复杂需求对比直接开发、走流程不读项目记忆、走流程按需读项目记忆三种做法。比较重复读取的文件、总 token、费用和交付质量，单独记录建立和更新记忆的开销
- [ ] 验证宿主的全局或项目 Rules 在实现、测试和代码审查中是否生效
  - 代码规范优先写成 Rules，由团队或个人维护。流程遵循宿主加载的规范，不在技能和角色里复制规则正文
  - 用同一条可检查的项目规则，对比直接开发、流程主会话和子代理的执行结果，记录不同宿主下规则的适用范围和继承差异
- [ ] 降低走流程的 token 消耗。只有一个场景的对照数据：Claude Code 上修一个只改一行的缺陷，走流程的费用是直接改的十倍到三十倍，看用哪个模型；发起时说明跳过讨论、测试和审查，跑到请求确认提交为止也有四到七倍。差距主要来自模型调用次数，不是子任务的说明太长。简单档的执行测试默认不排、一般档的文档写一次、出稿默认不排是为这件事定的，技能正文改完后用同一组场景重测，看费用降了多少
- [ ] 补一组改动更大的对照，看差距怎么变
- [ ] 提交确认后，删掉流程中在项目外新增的文件。现在只写了派代码审查前删项目外的自测脚本，自测环境、下载的包、日志没有哪一步清理
- [ ] 派给代码审查时，去掉项目外文件相关的内容

## 还没定的设计问题

照抄自 [plugin-plan.md](plugin-plan.md) 的「还没定的」一节，定下一条两边一起改：

- [ ] 对接来回有没有轮数上限。现在发现是对方的问题就给对方的实现追加一轮，不问用户。
- [ ] 任务说明里参数只按顺序给、不写参数名时，Codex、Antigravity 上的实例能不能对上，未确认。
- [ ] 其他工具里提问时，用户能不能同时看到前面输出的结论方案，未确认；Claude Code、Antigravity 桌面端和 DeepSeek Harness 桌面端上看得到。
- [ ] 前端分三段和它的自测安排，先按 6.2 的做法试，看结果再定。

## 首次发布

第一版已经推到线上，版本 0.0.1。之后的发版规则见 [AGENTS.md](../AGENTS.md) 的「版本」「发版」两节。

- [ ] 定要不要提交到各家的官方插件目录
