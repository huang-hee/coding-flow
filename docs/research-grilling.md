# mattpocock 的 grilling：理念、机制和对 deep-discuss 的对照

调研对象是 GitHub 仓库 `mattpocock/skills`。看的是仓库源码、他给每个技能写的 docs 页、`.out-of-scope/` 里的拒绝记录、changelog 和 issues 里的用户反馈。本仓库 `.agents/skills/grilling` 装的就是当前版本，正文一字不差。

## 1. 他要解决的问题

README 把 agent 编码最常见的失败排在第一位：**对不上**。你以为它懂了你要什么，看到做出来的东西才发现它根本没理解。修法是「grilling session」：让 agent 反过来向你发问，问细、问透，开工前先对齐。他的建议是每次要改东西都先 grill 一遍。

整套技能的取舍写在开头：小、可改、可组合。GSD、BMAD、Spec-Kit 那类方法把流程整个接管，接管了就夺走控制权，流程出问题也难修。他只给做法，流程留给人拼。

## 2. 技能家族

grilling 是一个**原语**：访谈的机制只写这一处，其他技能要访谈就调它，不自己再写一套。

![grilling 技能家族](assets/research-grilling-family.png)

> 实线是技能调用（`Call the Skill tool`），只从人触发的技能指向模型可调的技能，或模型可调的技能之间；虚线是人在同一会话里接着触发的下一步，不是调用。 图的源码在 `assets/research-grilling-family.mmd`，改完用 mmdc 重新导出。

| 技能                          | 谁能触发 | 做什么                                                                               | 和 grilling 的关系                                 |
| ----------------------------- | -------- | ------------------------------------------------------------------------------------ | -------------------------------------------------- |
| grilling                      | 模型或人 | 访谈原语：设计树、前沿、轮次                                                         | 本体                                               |
| grill-me                      | 只有人   | 正文一行：`Call the Skill tool with "grilling"`                                      | 无状态前门，不写文件，题目不限于软件               |
| grill-with-docs               | 只有人   | 正文一行：调 grilling 和 domain-modeling 各一次                                      | 有状态前门，术语写进 `GLOSSARY.md`，硬决策写成 ADR |
| domain-modeling               | 模型或人 | 挑战术语、编边界场景、对照代码；ADR 要过三道门                                       | grilling 的副作用层                                |
| to-spec                       | 只有人   | 把当前对话综合成 spec，**不再访谈**；写之前先把测试 seam 和用户对一遍                | 下游，要在同一会话跑                               |
| to-tickets                    | 只有人   | 切成 tracer-bullet 竖切片；发布前把拆法列出来问一轮粒度和依赖                        | 下游                                               |
| implement / implement-spec    | 只有人   | 按 spec 或票实现，驱动 tdd，收尾调 code-review，不回头问                             | 下游                                               |
| tdd                           | 模型或人 | 红绿循环；**只在事先和用户确认过的 seam 上写测试**                                   | 测试这一层的「确认」落在这里                       |
| code-review                   | 模型或人 | 两轴评审：Standards（守不守规范）和 Spec（做没做对），两个子代理各审各的，不合并排名 | reviewer 这一层的参考                              |
| research                      | 模型或人 | 后台子代理对着一手资料查，落一份带引用的 md                                          | grilling 查事实的方式                              |
| prototype                     | 模型或人 | 丢弃式代码回答一个设计问题：状态机做成单页 HTML，UI 做成几个差异大的变体             | 「聊不出来」的问题的出口                           |
| to-questionnaire              | 只有人   | 答案在别人脑子里时生成问卷；只问「发给谁、要什么」，不问主题                         | grilling 的反面                                    |
| wayfinder                     | 只有人   | 一个会话装不下的大事拆成 decision tickets，每张票是「人在环里」用 grilling 解        | 内嵌                                               |
| triage                        | 只有人   | issue 状态机，需要补充时「grill it into shape」                                      | 内嵌                                               |
| improve-codebase-architecture | 只有人   | 扫深化候选出 HTML 报告，选中一个后进 grilling 循环                                   | 内嵌                                               |

user-invoked 和 model-invoked 的分法：只有人能触发的技能，职责是编排；模型能触发的，承载可复用的纪律。前者可以调后者，后者永远调不到前者。

## 3. grilling 原语逐段拆

原文正文七段。每段：他怎么写、为什么这么写、用户用下来踩到的坑。

### 3.1 目标和模型

> Interview the user relentlessly until you reach a shared understanding. Map this as a **design tree**: every decision branches into the decisions that hang off it.

`grill` 和 `relentless` 是他挑的词，用来调出模型里「逼问」的先验，不是客气地问两句就走。设计树是组织问题的模型：每个决策下面挂着由它引出的决策。

坑：树只在模型心里，不落盘。跨会话用（wayfinder）时下一个会话看不到树，会重问已经答过的（#1106），会把自己上一轮的推荐当成已定的结论（#1145）。

### 3.2 轮次和前沿

> The **frontier** is every decision whose prerequisites are already settled: the questions you can ask _now_ without guessing at answers you haven't heard yet. Ask the whole frontier in one round: number each question and give your recommended answer. Then wait for the user's answers before the next round.

前沿是前置都已定的决策。一轮把整个前沿问完，编号，每题给推荐答案，等用户答完再算下一轮。

早期版本是一问一答，正文里明写「ask questions one at a time」。改成轮次的理由：13 个问题一问一答要 13 个来回，按轮次通常 3 轮。

坑有两类。一类是前沿靠模型判断、不是算出来的：会把互相依赖的题放进同一轮，答了 Q1 后面四题作废（#895）；探索子代理没跑完就先把题问出去，结果回来又改题（#948）。docs 页承认这是前沿的限制，「唯一的守卫是你告诉它」。另一类是用户不买账：10 多题一次砸过来「unbearable」（#831，14 条评论）。他不加开关，出口是在 CLAUDE.md 写一行 `When grilling, ask one question at a time.`；有用户反馈这一行不总是生效，自己加了更细的三条。

### 3.3 问题格式

```
❓ **Q1** - **<question title>**: <question body, might be multiple paragraphs, including multiple choices>

➡️ <your recommended answer>

---
```

固定格式是为了让用户按号回答：「1 yes，2 第二个，3 no 因为……」，不用引用原题。

坑：格式和考卷太像。用户回「Q1 B Q2 A」时模型切换成判卷角色，反过来要用户把题目发给它，一个会话里发生五次（#1018）。编号跨轮重置、乱跳（#789、#1154）。题目依赖会话里自造的名字，一个用户七周里 40 次回「huh?」（#1280，已排进修改）。

### 3.4 问法

> Word each question so "yes" accepts your recommended answer.

之前推荐常和问句反着来，同意推荐得答「no」（#706）。

### 3.5 树的重算

> Each round the user answers reshapes the tree: settled decisions push the frontier outward and unblock questions that depended on them. Recompute the frontier and ask the next round. A question whose answer depends on another question still open in this round belongs to a _later_ round, not this one.

坑：只写了树往外长，没写往回缩。用户纠正目标后 agent 接受了纠正，下一轮还在按旧目标问（#1002）。提议是把纠正当成特殊输入：停下、复述纠正后的目标、等确认、砍掉依赖旧前提的分支再算前沿。还开着。

### 3.6 事实和决策分开

> Finding _facts_ is your job, never the user's. When a frontier question needs a fact from the environment (filesystem, tools, etc.), dispatch a sub-agent with a fresh context window to find it; don't ask the user for anything you could look up yourself. Don't block on it: a running exploration is an unsettled prerequisite, so only the questions downstream of it wait for the sub-agent to report; ask the rest of the frontier now. The _decisions_ are the user's: put each to them and wait.

这段是被坑出来的。早期只有一句「能在代码库里找到答案的就去找」，wayfinder 把 grilling 嵌进「解一张票」的框架后，模型把这句读成「决策也可以自己定」，开始自问自答。拆成两类是为了堵这个。「fresh context window」是后加的，因为 Codex 的子代理默认 fork 父会话，带着父上下文去查，查到的东西被父会话的假设污染。

坑：没有第三类。「有常规默认值的决策」也逐题问用户。#1112 的案例：22 题 4 轮，用户追问后模型自己分类，只有 5 题改架构、1 题是只有用户能定的领域判断，其余是常规默认（长表还是宽表）、实现细节（列类型、唯一约束）、用户早说过的。另一个用户七周里往大约 50 条 grill 提示里手打「只问不明显的，明显的记下来我可以否决」，最后写进了全局 AGENTS.md。这条 issue 开着，维护者没拒绝也没采纳。

### 3.7 结束和门

> The session is done when the frontier is empty: every branch of the design tree visited, nothing left silently assumed. Do not act on it until the user confirms you have reached a shared understanding.

早期没有门，弱一点或效率低的模型问两轮就开始写代码，GPT 5.5 尤其（#240）。加了「do not act until the user confirms」。

坑：门的措辞不够。用户对总结回一句「lgtm」「yes」，模型当成「可以开干」。#1303 的作者做了脚本化复现：现措辞下 `yes` / `ok` / `lgtm` / `sounds good` / `perfect` 15 轮 15 次动了代码；换成「同意只是批准总结，除非明确说 implement it、go ahead，否则问下一步」后 0/15；`go ahead` / `do it` 两种措辞下都是 9/9 动代码。维护者已出 agent brief 采纳。

## 4. 这套写法是怎么长出来的

| 先后 | 变化                                                                   | 触发                                              |
| ---- | ---------------------------------------------------------------------- | ------------------------------------------------- |
| 1    | grill-me 单技能，一问一答，每题带推荐                                  | 初版                                              |
| 2    | 抽出 grilling 原语（模型可调），grill-me、grill-with-docs 变成一行委托 | 同一套访谈被 triage、wayfinder 等多处用，只写一处 |
| 3    | 加确认门；description 改成「Grill the user relentlessly」              | 模型跑完问题直接实现                              |
| 4    | 事实和决策分开                                                         | wayfinder 内嵌后 agent 自问自答                   |
| 5    | 措辞去软件化：「this plan」改「this」，「codebase」改「environment」   | 用户拿它聊业务、写作                              |
| 6    | 一问一答改轮次加前沿；独立的 batch-grill-me 并回原语                   | 来回太多；一问一答改成 CLAUDE.md 的 opt-out       |
| 7    | 格式钉死：❓、加粗标题、➡️、`---`，全仓库去 em-dash                    | 推荐和问题混在一起看不清                          |
| 8    | 问法让「yes」等于接受推荐                                              | #706                                              |
| 9    | 子代理「fresh context window」                                         | Codex 子代理默认 fork 父会话                      |
| 10   | 已排期：lgtm 只批准总结；每题自包含、只用用户和项目的名字              | #1303、#1280                                      |

每一步都是被真实会话里的失败推着走的。他的 SCOPE.md 把这定成规矩：issue 要留着，得描述一次真实会话里出了什么错；「要是能……就更好了」这种不算。

## 5. 他拒绝做的

| 要求                                                        | 答复                                 | 理由                                                                                                                                    | 给的出口                                                 |
| ----------------------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 问题数上限（#44，Codex 一次问了 200 题，有人一场 4.5 小时） | 不做                                 | 有的计划 3 题够、有的 50 题；上限要么截断难题、要么在简单题上显得武断。「问太多」和「问得没价值」是两种病，后者该修提示词，不是加计数器 | 你随时叫停：「wrap up」「只聊重点」                      |
| 走宿主的提问工具（#19、#643、#840、#1107、#1152、#1312）    | 不做，连「有就用、没有就降级」也不做 | 技能是跨宿主纯文本；选项式 UI 把开放问题推成选择题，「the opposite of what grilling is for」；他试过 AskUserQuestion，不想要            | CLAUDE.md 一行「when grilling, ask via AskUserQuestion」 |
| 子代理递归守卫                                              | 不做                                 | 该宿主管；写进一个技能只护那一个，每次运行都花 token，还得指望模型听话                                                                  | 报给宿主                                                 |
| 轮次和一问一答的模式开关（#831、#663）                      | 不做                                 | 轮次是默认，不加开关                                                                                                                    | CLAUDE.md 一行                                           |
| 新技能提案（red-team、skill-router 等）                     | 不收，带 PR 也不收                   | 能用现有技能组合出来的就不单独成技能；每个技能都是永久维护面，要和 docs 页、路由表、插件清单保持一致                                    | 自己发布                                                 |

#1312 下面的争论值得看一眼。Cursor、VS Code 用户说纯文本题目「barely readable」，小灰字、答第二题时看不到题干；反方（Cursor 用户）说提问工具一次只看一题，看不到整个前沿，也没法回「Q1 这样、Q3 那样、rest rec」把其余都按推荐接受。维护者关了：想要就自己在 CLAUDE.md 写一行。

## 6. 他写技能的原则

`writing-for-agents` 这份技能是他写技能的尺子，grilling 的每一句都对得上：

- **leading word**：模型预训练里已有的紧凑概念（grill、relentless、frontier、tracer bullet），重复用词、不重复解释，用最少的 token 锚住一片行为。自造词要花定义 token，能用现成的就不自造。
- **别用否定句钉行为**：「别想大象」，禁止什么反而把那个行为拉进上下文。写正向目标；禁令只留做硬护栏，而且配上正向目标。
- **完成判据要能判、要有量**：「understanding reached」模糊，引来提前收工；「frontier 为空，每个分支都访问过」能判。后面还有的步骤会把注意力往「做完」拉，先把判据磨尖，实在模糊再把后续步骤切到另一个上下文里。
- **一个意思只写一处**：原语单独成技能，前门一行委托。
- **跨技能调用写成 `Call the Skill tool with "x"`**，一次一个。散文里写 `/x` 模型不一定当成命令，grill-with-docs 最常被报的问题就是没把 grilling 和 domain-modeling 加载进来，于是模型自己即兴访谈，一次把所有题砸出来、不给推荐。
- **子代理起新上下文**。

deep-discuss 的 SKILL.md 要从 `code/skills/deep-discuss.ts` 梳理出来，这几条正好是梳理时的尺子。

## 7. 真实使用里的痛点

| 痛点                                                                                                                        | 证据                                                                                                                    | 他的回应                                                                                                  | 对 deep-discuss                                                                                |
| --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 决策丢了或被弱化：访谈聊出的精确结论（顺序保证、负面要求、数值默认）到 spec 和票里变成「persist sessions」「support retry」 | #341（18 条评论，开着）、#311；docs 页承认这是「the most serious open complaint」                                       | grill-me 本来就不持久化，用 to-spec；#341 提议的决策台账（每条有稳定 ID、原问题、原答案、约束、状态）没做 | 我们的结论被 `$ref` 引用，要喂给 write-file 和 draw-flow，天然要有结构。这个坑我们必须自己填   |
| 问太多太细                                                                                                                  | #44；#1112 的 22 题分类；一个用户七周 50 次手打限定                                                                     | 「你是掌控者」；#1112 开着                                                                                | tech-leader 是精通产品设计和架构的角色，常规项该它自己定                                       |
| 问完直接实现                                                                                                                | #240、#1303                                                                                                             | 加门、改措辞                                                                                              | 我们的确认在技能外：任务 done 后由卡口用 AskUserQuestion 问，技能本身不碰代码。这类坑我们没有  |
| 忽略用户答案，记成自己的推荐                                                                                                | #1145：wayfinder 多会话，用户说了三次「bind on email」，票里记的还是 agent 推荐的 xero_userid，下个会话又拿错的记录来问 | 要一个可复现的案例                                                                                        | 结论里要分清「用户定的」和「接受了推荐的」，用户给了设计就记设计，不把它摆成推荐旁边的一个选项 |
| 探索还没回来就问，回来改题                                                                                                  | #948                                                                                                                    | 待定                                                                                                      | 前沿里依赖事实的题等事实回来                                                                   |
| 产物闸门守不住：70 个 ADR，什么都写成 ADR                                                                                   | #1089；`GLOSSARY.md` 被当成 spec 写胖到 3000 行                                                                         | 三道门的措辞再磨                                                                                          | 我们没 ADR，但「什么该进结论文档」有同样的闸门问题                                             |
| 模型差异                                                                                                                    | #44 评论：GPT 5.5 把「relentlessly」读得太字面，问一堆废题；Claude 会反问「为什么不用 SPACE」。#240：GPT 5.5 爱跳实现   | 不做模型特化                                                                                              | 按仓库规则验证时跑多模型                                                                       |

## 8. 对照 deep-discuss

deep-discuss 在默认流程里的位置：

| 任务                     | 参数                                                            | 卡口 | 结论去哪                                                                                                         |
| ------------------------ | --------------------------------------------------------------- | ---- | ---------------------------------------------------------------------------------------------------------------- |
| `clarify.discuss`        | `scene: requirement`                                            | 1    | pd-assistant 用 write-file 写需求文档（`pre_prompt` 让它按专业补全）；`specs.discuss` 的输入；summary 的内容之一 |
| `specs.discuss`          | `scene: [tech, ui, test]`，`requirement: $ref[clarify.discuss]` | 2    | draw-flow 的 `specs`；三份方案文档的 `content`；design-ui 的 `spec`；implement 的 `design`                       |
| `prepare-review.discuss` | `scene: review-criteria`，`spec: $ref[docs.spec-tech]`          | 4    | review-code-test-loop 的 `criteria`；update-file 写进 spec-tech 的「规范质量」节                                 |
| 变更场景                 | 卡口不通过时触发                                                |      | 回 draw-flow 重排没 `done` 的节点                                                                                |

逐项对照：

| 维度             | grilling                                                     | deep-discuss 已定的约束                                            | 怎么看                                                                         |
| ---------------- | ------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| 定位             | 原语，场景无关，模型可调                                     | 技能，参数限定场景，tech-leader 在主会话调                         | 原语思路可借：一套访谈机制，场景只换树根和事实来源                             |
| 提问载体         | 纯文本轮次，拒绝提问工具                                     | 卡口已定用 AskUserQuestion；讨论过程未定；技能正文不出现宿主工具名 | 待拍板                                                                         |
| 事实和决策       | 子代理查事实，不阻塞轮次                                     | tech-leader 本就能派子代理；角色有预检                             | 直接借                                                                         |
| 轮次、前沿、推荐 | 有                                                           | 未定                                                               | 借；加不加「默认即定、列出让你否决」的第三类待拍板                             |
| 结束             | 前沿空，加用户确认，都在技能内                               | 任务 `done` 后由卡口确认，选项穷举，一次一个卡口，在技能外         | 分工比他清楚：技能只管「前沿空了就给结论」，确认交给卡口。#1303 那类坑我们没有 |
| 产出             | 无，靠同一会话接着跑 to-spec；grill-with-docs 写术语表和 ADR | 必须有结果数据，被 `$ref` 引用                                     | 根本差异。结构待拍板                                                           |
| 不通过           | 没这个概念，接着聊                                           | 带反馈重做本任务，或走变更                                         | 要能接着上一次的结论和反馈续聊                                                 |
| 需求变更         | #1002 开着                                                   | 变更是一个 scene                                                   | 要定：纠正前提后哪些结论作废、哪些保留                                         |
| 一次聊多个场景   | 无                                                           | `[tech, ui, test]` 一个任务                                        | 待定：一棵树三根枝，还是三棵树串着聊                                           |
| 术语             | `GLOSSARY.md`                                                | 无                                                                 | 可推迟；「题目只用用户的词和项目的名字」可直接借                               |
| 聊不出来的问题   | 转 prototype                                                 | design-ui 出稿走 `accepting`，不走卡口                             | UI 场景里「要看到才能答」的题，先出稿再聊，机制已有                            |

## 9. 待拍板

按技能这一层列，只列不定：

1. **讨论过程的提问载体**：纯文本轮次，还是宿主的结构化提问，还是「结构化优先、没有就纯文本」。
2. **结论的结构**：场景无关的决策清单（每条：问题、定下的答案、谁定的、约束），还是按场景直接对齐文档模板的节，还是两者叠加。
3. **六个场景各自的树根和边界**：需求、技术、UI、测试、CR 方案、变更，每个场景从哪里起问、问到哪里算前沿空了。
4. **要不要第三类**：常规项由 tech-leader 按专业默认定掉，列出来让用户否决。
5. **`[tech, ui, test]` 的聊法**。

技能的参数、返回字段、异常口径这些等代码写出来再对照。
