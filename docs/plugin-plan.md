# 开发流程插件方案

![溪流汇成河](assets/d1-cover.png)

把一次需求从诉求到推送的全过程做成一个 agent 插件，装进每个人自己的 AI 编码工具里。插件由六个模块组成：角色 + 专业、技能、编排 + 并行、卡口、模板，外面再裹一层数据边界。每个模块像一条溪流，汇在一起就是一条流程。

## 1. 背景

当前团队六个人，用着多种 Agent 工具：Claude Code、ChatGPT、Cursor、WorkBuddy、Gemini、DeepSeek 等，还有各自的网页端。公司没有统一的 AI 端口，没有企业账号，也没有地方收录个人用量。每个人的提示词、流程经验都留在自己手里，换一个人、换一个工具就得重来一遍。

能统一的不是工具，是流程。流程做成插件，谁用什么工具都能装；插件不需要后端、不需要账号、不需要审批。

## 2. 目标与非目标

**一句话**：流程资产装进你自己的工具里，零后端、零账号、零审批。

**第一期范围**：诉求 → 需求 → 开发 → 自测 → 测试 → review → 提交 → 推送。不含 MR 和之后的发布、部署。

**非目标**：

- 不解决统一 AI 端口、企业账户、网络环境等流程无关内容。
- 不解决个人用量与请求收录。这要靠服务端口转发或统一的 LLM 服务，插件和资产仓库都做不到。
- 本期不做 MCP server。

插件是纯流程化资产，不含任何公司规范和内部地址。规范留给各业务仓库自己的规则文件。

## 3. 方案总览

![六个模块，一层一层组成流程](assets/d2-modules-layers.png)

| 模块        | 回答的问题                               | 落在哪                                    |
| ----------- | ---------------------------------------- | ----------------------------------------- |
| 角色 + 专业 | 谁做、负责什么；具备的专业素养           | agent 定义                                |
| 技能        | 工具、函数、怎么做                       | `skills/<name>/SKILL.md`                  |
| 编排 + 并行 | 先做什么后做什么、哪些同时做、哪些要等待 | 业务仓库里的流程文件 `flow.yaml`          |
| 卡口        | 哪里要用户确认                           | 流程文件里任务的 `confirm` 字段           |
| 模板        | 文档长什么样                             | `skills/start-flow/templates/<name>.md`   |
| 数据边界    | 什么不能出本机                           | `scripts/data-redline-*.sh`，裹住上面五层 |

模块化带来三件事：换一种编排法只改节点编排和配置，不动角色能力；技能是各家工具都认的通用层，换平台不用重写；加一个角色或一份技能，不碰其他模块。

## 4. 角色与专业

角色是运行时的主体，专业是这个主体的专业能力和他的职责边界。一个角色可以聚合多个专业，也可以同时起多个实例【人员】去执行。

![六个角色：一个主 agent，五个后台手下](assets/d3-roles.png)

| 角色         | 专业                                       | 实例                                           | 产出                                            |
| ------------ | ------------------------------------------ | ---------------------------------------------- | ----------------------------------------------- |
| tech-leader  | pm + pd + tech                             | 一个，始终在前台和用户对话，编排流程和安排任务 | 需求结论、技术方向、CR 方案、交付总结、流程编排 |
| pd-assistant | pd                                         | 按需                                           | 需求文档                                        |
| ui           | ui                                         | 按需                                           | UI 方案文档、设计稿                             |
| engineer     | 全栈，按任务属性分为：前端 / 服务端 / 全栈 | 一个任务一个实例                               | 技术方案、代码、自测与联调                      |
| tester       | tester                                     | 按需                                           | 测试方案用例、测试执行结果                      |
| reviewer     | reviewer                                   | 按需                                           | 审查意见                                        |

每个专业都标了熟练度：精通的能做方案设计和把关，熟练的能独立完成，基础的能处理常见任务。表里只列主专业，完整的专业和熟练度在 `roles/<角色>.md`。

六条规则：

1. **只有 tech-leader 和用户对话**。后台角色需要用户表态时，只回传证据和问题，由 tech-leader 停下来问。
2. **助手不是角色**，就是这些 agent 自己在后台跑的实例，可以同时多个。
3. **谁写方案谁接着干**。engineer 写技术方案再实现，tester 写测试方案再执行，同一个 agent 能用自己的记忆。
4. **不过度切分**。大多数需求是单项目，engineer 只起一个实例；只有前后端都有时才起两个并加联调。前端 / 服务端 / 数据库 / 性能是 engineer 专业携带的能力，运维是它的基础技能，写在它的 agent 描述里，不是方案里的技能。
5. **先预检再动手**。除 reviewer 外的五个角色，操作前先查条件够不够，比如文件有没有读写权限、脚本环境齐不齐；不够就停下来向上反馈、等指令，不自己做决定。tech-leader 遇到要拍板的问题也这样，停下来问用户。
6. **写文档的角色会主动补全**。pd-assistant、ui、engineer、tester 拿到聊定的结论，会从自己的专业角度补上遗漏、改掉错误；流程里写文档的任务用 `pre_prompt` 提这个要求。

## 5. 技能

技能是给专业套上「怎么做」的工具。技能没有归属，只有场景，谁的任务需要就谁调。

| 技能                   | 名称             | 场景                                                                                                   |
| ---------------------- | ---------------- | ------------------------------------------------------------------------------------------------------ |
| deep-discuss           | 深度探讨         | 按需求、技术、UI、测试或 CR 方案场景讨论，可同时选多个。需求变更时带上已有结论，重聊变更及受影响的事项 |
| draw-flow              | 编排流程         | 按聊清楚的方案编排后续节点，写进流程文件                                                               |
| task-dispatch          | 任务分发         | 把任务派给角色，带参数                                                                                 |
| write-file/update-file | 写 / 更新文档    | 按模板把内容写成文档                                                                                   |
| design-ui              | UI 设计          | 出设计稿，用什么工具由使用者自己配置                                                                   |
| implement              | 实现             | 编码到自测通过，内部循环                                                                               |
| run-test               | 测试             | 按用例执行测试，返回结果                                                                               |
| code-review            | 代码 CR          | 按方案和规范审查代码，返回覆盖、上轮意见核对、新意见和快照                                             |
| test-fix-loop          | 测试返修 loop    | 测试 → 修复 → 回归，循环到通过                                                                         |
| review-code-test-loop  | CR 测试返修 loop | 审查 → 修改 → 回归，循环到通过                                                                         |
| skill-loop             | 递归 loop        | 通用循环：给条件就循环到满足，供其他技能递归自身                                                       |
| flow-switch-branch     | 切换分支         | 切到工作分支：本地或远端已有就直接切过去，都没有就从源分支新建                                         |
| flow-commit            | 流程提交         | 按文件范围和提交信息提交                                                                               |

一份技能的三条判据：对应一个流程动作的做法，与角色解耦；正文中不出现角色，任何角色拿到都能照做；正文不出现宿主工具（Claude Code、ChatGPT 等）的变量和工具名。不同的 Agent 各有自己的环境变量，这么做是为了让技能在各个工具里通用。

技能契约包含参数、执行逻辑、异常处理和返回。结果数据的结构由各技能定义。`deep-discuss`、`implement`、`run-test`、`flow-switch-branch`、`flow-commit` 和 `write-file` 每次返回「成功」和「结果数据」，按需附上「原因」和「补充」。循环按所调用技能的通过条件决定是否退出。对 `run-test`，`success` 表示本次测试执行是否完成，全部通过的条件是 `data.status === 'passed'`。[测试结果约定](skills/run-test.md#状态成功与返回)

### 5.1 组合：一条任务怎么变成一个实例

角色、技能、模板三个模块平时各放各的，到执行时才由 task-dispatch 拼在一起。

![一条任务怎么变成一个实例](assets/d9-compose.png)

拿 `docs.spec-tech` 这条任务举例：

| 来源     | 文件                                            | 提供什么                           |
| -------- | ----------------------------------------------- | ---------------------------------- |
| 任务信息 | `flow.yaml` 里的一条                            | 谁用什么技能做什么                 |
| 角色人员 | `roles/engineer.md`                             | 身份和专业：资深工程师             |
| 技能     | `skills/write-file/SKILL.md`                    | 调用工具：怎么按模板把内容写成文档 |
| 模板     | `skills/start-flow/templates/spec-tech.md`      | 产物骨架：技术方案章节和内容       |
| 参数     | `template` + `$ref[specs.discuss]` 解析后的结论 | 工具参数                           |

task-dispatch 做三件事：解析 `ref` 拿到输入；按 `template` 参数读模板文件；把角色人员描述、技能正文、模板、讨论好的技术方案拼成一个实例的任务说明，派到后台去执行。人员写完 `spec-tech.md`，通知工头完工。

同一份 write-file 技能，换成 tester 和 `spec-test` 模板，写出的就是测试方案；换成 pd-assistant 和 `requirement` 模板，就是需求文档。变的是角色和模板，不变的是做法。这就是技能没有归属的意思。

## 6. 编排

编排定义一件事分几步、每步有哪些任务、谁做、执行哪些技能、传什么参数、前台还是后台。编排的结果是一份流程文件，yaml 格式。

### 6.1 流程文件

![流程文件长什么样：五层嵌套](assets/d4-flow-file.png)

流程文件在业务仓库里：`coding-flow/<需求名>/flow.yaml`，一个需求产出一份流程文件和五份文档，最后和代码在同一个分支提交。新会话从当前分支反推到这份文件，流程就能接着跑。

五层嵌套：流程 → 节点 → 任务 → 技能调用 → 参数。字段的完整定义见 [流程文件结构](flow-schema.md)，对应的类型在 [common.ts](../code/types/common.ts)。

### 6.2 五条规则

1. **节点串行，任务并行**。节点数组的顺序就是执行顺序；节点内的任务各自满足条件就启动。
2. **`background: true` 的任务不阻塞流程**。不是 `true` 的就是前台任务，前台任务完成了流程才继续走；节点完成 = 前台任务全部完成。
3. **依赖只用 `ref`**。参数值写 `param_name: '$ref[节点.任务]'` 就是取那个任务的结果；目标没完成，任务就等。要等谁，就引用谁的结果。
4. **循环在技能内部**。流程文件里不出现循环体；`implement`、`test-fix-loop`、`review-code-test-loop` 自己调 `skill-loop` 递归。
5. **结构和运行时分开写**。节点和任务的增删改只由 draw-flow 做；任务的 `status` 由执行它的 agent 写，每个执行者只碰自己那条记录；写入统一调插件脚本 `scripts/flow-status.sh <任务> <状态>`，脚本加锁、原子替换、只改那一行，兜住跨进程写入。后台任务的完工通知只做触发，流程状态以 yaml 文件为准。

### 6.3 默认流程

`clarify`、`specs` 两个节点固定，其余由 `specs.draw-flow` 按项目属性、实现方案和是否涉及 UI 生成。单项目没有 `integrate`；不涉及 UI 就没有 `spec-ui` 和 `design-ui`。需求变更不是节点，而是编排后的任务分发：任何前台任务遇到变更时，带上已有结论调用 deep-discuss，在对应场景重聊变更，再回到 draw-flow 重排未完成的节点。编排规则见 6.5。

![默认流程：九个节点，两条泳道](assets/d5-default-flow.png)

| 节点           | 前台任务                             | 后台任务                                             |
| -------------- | ------------------------------------ | ---------------------------------------------------- |
| clarify        | 聊需求                               |                                                      |
| specs          | 聊技术 / UI / 测试方案；编排后续节点 | 写需求文档                                           |
| docs           |                                      | 写 UI 方案、技术方案、测试方案；出设计稿             |
| develop        |                                      | 按项目属性和技术方案实现，前端做到视觉部分再等设计稿 |
| integrate      |                                      | 联调，等两个项目都实现完                             |
| prepare-review | 聊 CR 方案，等技术方案写完           |                                                      |
| test           | 测试修复循环                         |                                                      |
| review         | 审查修改回归循环                     |                                                      |
| deliver        | 写交付总结；提交并推送               |                                                      |

### 6.4 前台、后台、依赖

![前台、后台、依赖：两个字段，四种走法](assets/d6-background-ref.png)

`background` 决定流程等不等这条任务，`ref` 决定这条任务等不等别人。两个字段独立，四种组合都有意义。联调任务是最有特点的一种：后台派出，自己在后台等两个项目的实现结果，tech-leader 不守着它，转头去和用户聊 CR 方案。「等」在 Claude Code 上的实现方式见 [feasibility-claude-code.md](feasibility-claude-code.md) 第 4 节。

### 6.5 draw-flow 怎么编排

draw-flow 在三份方案聊完之后执行，输入是 `specs.discuss` 的结论，输出是 `flow.yaml` 里 `docs` 起的全部节点。它不做判断题，只按下面四条规则展开：

| 看什么                        | 生成什么                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------ |
| `projects` 里涉及哪些项目属性 | develop 节点生成几条 engineer 任务，`project` 参数各不相同                                       |
| `projects` 多于一个           | 生成 integrate 节点和 `joint` 任务，`ref` 引全部 develop 任务                                    |
| 方案里涉及 UI                 | docs 节点生成 `spec-ui` 和 `design-ui`，前端任务加 `mockup` 引用                                 |
| 总是                          | docs 的 `spec-tech`、`spec-test`；`prepare-review`、`test`、`review`、`deliver` 四个节点原样生成 |

两个例子的差别：

|                            | 前后端 + 涉及 UI                                             | 单前端 + 不涉及 UI   |
| -------------------------- | ------------------------------------------------------------ | -------------------- |
| 节点                       | 9 个                                                         | 8 个，没有 integrate |
| 任务                       | 16 条                                                        | 12 条                |
| docs                       | spec-ui、spec-tech、spec-test、design-ui                     | spec-tech、spec-test |
| develop                    | frontend、backend                                            | frontend             |
| integrate                  | joint                                                        | 无                   |
| `test-fix` 的 `build` 引用 | `integrate.joint`                                            | `develop.frontend`   |
| `commit` 的 `files`        | 多 `develop.backend`、`integrate.joint`、`docs.spec-ui` 三项 |                      |

单前端 + 不涉及 UI 时，生成部分长这样：

```yaml
- node: docs
  tasks:
    - task: spec-tech
      agent: engineer
      background: true
      status: todo
      pre_prompt: 审查聊定的技术方案内容，从技术方案和架构设计专业角度补全优化内容
      skills:
        - { skill: write-file, params: { template: spec-tech, content: '$ref[specs.discuss]' } }
    - task: spec-test
      agent: tester
      background: true
      status: todo
      pre_prompt: 审查聊定的测试方案内容，从测试专业角度补全优化内容
      skills:
        - { skill: write-file, params: { template: spec-test, content: '$ref[specs.discuss]' } }

- node: develop
  tasks:
    - {
        task: frontend,
        agent: engineer,
        background: true,
        status: todo,
        skills: [{ skill: implement, params: { project: frontend, design: '$ref[specs.discuss]' } }],
      }

- node: prepare-review
  tasks:
    - task: discuss
      agent: tech-leader
      status: todo
      confirm: true
      skills:
        - { skill: deep-discuss, params: { scene: review, spec: '$ref[docs.spec-tech]' } }

- node: test
  tasks:
    - task: test-fix
      agent: tech-leader
      status: todo
      skills:
        - { skill: test-fix-loop, params: { cases: '$ref[docs.spec-test]', build: '$ref[develop.frontend]', max_rounds: 5 } }

- node: review
  tasks:
    - task: review-code-test
      agent: tech-leader
      status: todo
      skills:
        - {
            skill: review-code-test-loop,
            params:
              {
                criteria: '$ref[prepare-review.discuss]',
                spec: '$ref[docs.spec-tech]',
                cases: '$ref[docs.spec-test]',
                build: '$ref[test.test-fix]',
                max_rounds: 5,
              },
          }

- node: deliver
  tasks:
    - task: summary
      agent: tech-leader
      status: todo
      confirm: true
      skills:
        - {
            skill: write-file,
            params: { template: summary, content: ['$ref[clarify.discuss]', '$ref[specs.discuss]', '$ref[test.test-fix]', '$ref[review.review-code-test]'] },
          }
    - task: commit
      agent: tech-leader
      status: todo
      skills:
        - skill: flow-commit
          params:
            files:
              [
                '$ref[develop.frontend]',
                '$ref[test.test-fix]',
                '$ref[review.review-code-test]',
                '$ref[specs.write-prd]',
                '$ref[docs.spec-tech]',
                '$ref[docs.spec-test]',
                '$ref[deliver.summary]',
              ]
            message: '$ref[deliver.summary]'
```

前后端 + 涉及 UI 的完整版见 [流程文件结构](flow-schema.md) 的「默认流程」。需求变更时 draw-flow 再跑一次，只重写还没 `done` 的任务。

## 7. 卡口

卡口是任务完成后要用户确认才能往后走的点。

| 类       | 触发                               | 问什么                         |
| -------- | ---------------------------------- | ------------------------------ |
| 固定卡口 | 任务标了 `confirm: true`，完成之后 | 结论对不对、要不要往下走       |
| 轮次卡口 | 内部循环的技能到轮次上限仍没通过   | 继续再跑几轮、停下、还是走变更 |

默认流程五个固定卡口：

| 卡口 | 任务                   | 确认什么                               |
| ---- | ---------------------- | -------------------------------------- |
| 1    | clarify.discuss        | 需求结论                               |
| 2    | specs.discuss          | 技术 / UI / 测试方案结论               |
| 3    | specs.draw-flow        | 编排结果，是否开始执行                 |
| 4    | prepare-review.discuss | CR 方案                                |
| 5    | deliver.summary        | 改动总结，是否提交；一次覆盖提交和推送 |

四条规则：

1. **确认必须是用户的明确选择**。通过向用户提问发起，选项穷举，一次只问一个卡口。用户没选就不算确认，「继续」「嗯」或者没回答都不是确认。Claude Code 上用 AskUserQuestion 提问，其他 Agent 用类似功能，或降级成对话里直接问。
2. **不通过走两条路，用户当场选**：带上反馈重新做本任务；或触发变更流程，回到 draw-flow 重排。
3. **轮次卡口是 `skill-loop` 的规则**，到上限就停下问，不自己决定。
4. **`confirm` 只能标在前台任务上**，draw-flow 校验；提问都由 tech-leader 在主会话发起；默认流程里五个卡口所在的任务都是 tech-leader 自己做的。

### 7.1 设计稿怎么验收

设计稿不走卡口。ui 在后台出稿后把任务标成 `accepting`，不标 `done`；tech-leader 收到完工通知就告诉用户稿子在哪，流程照常往下走。用户有意见随时说，tech-leader 用自然语言把意见转给同一个 ui 实例续跑，改完再标 `accepting`、再告诉用户；用户说可以了，tech-leader 转告 ui，它标 `done`。流程走到 deliver 节点时，仍在 `accepting` 的设计稿由 tech-leader 直接标 `done`，不再问。

前端引用 `docs.design-ui` 时，目标是 `accepting` 就拿当前稿继续做，不等 `done`；稿子后来又改，前端实例还在跑就由 tech-leader 转告，已经做完的交给测试和 CR 兜。这条小流程写在 `design-ui` 技能正文里，主流程的字段和规则不变。自然语言转达效果不好，再把转达做成技能。

## 8. 模板

模板是写文档时传给 write-file 的参数，只写骨架和每节的说明，不写流程纪律。默认流程和五份文档模板都放在 `skills/start-flow/templates/`。相对于 `start-flow/SKILL.md`，默认流程文件为 `./templates/flow.yaml`，文档模板为 `./templates/<名>.md`。

| 模板        | 写它的角色   | 什么时候写         |
| ----------- | ------------ | ------------------ |
| requirement | pd-assistant | specs 节点，后台   |
| spec-ui     | ui           | docs 节点，后台    |
| spec-tech   | engineer     | docs 节点，后台    |
| spec-test   | tester       | docs 节点，后台    |
| summary     | tech-leader  | deliver 节点，前台 |

## 9. 一次需求怎么走

![一次需求怎么走：从诉求到推送](assets/d7-one-requirement.png)

1. 用户把诉求给 tech-leader。tech-leader 用 deep-discuss 把需求聊清，用户确认，卡口 1。
2. tech-leader 派 pd-assistant 到后台写需求文档，同时和用户聊技术、UI、测试三份方案，用户确认，卡口 2。
3. tech-leader 用 draw-flow 把后续节点写进流程文件，用户确认开始执行，卡口 3。
4. tech-leader 一次派出 docs 和 develop 的全部后台任务：三份方案文档、设计稿、各项目的实现。联调任务也派出去，它在后台等实现结果。
5. tech-leader 等技术方案写完，和用户聊 CR 方案，用户确认，卡口 4。后台的实现同时在跑。
6. 实现和联调完成，tech-leader 驱动测试修复循环：tester 测，有问题派 engineer 修，直到通过。
7. tech-leader 驱动审查修改回归循环：reviewer 审，不符合派 engineer 改，直到通过。
8. tech-leader 写交付总结，用户确认提交，卡口 5。
9. tech-leader 提交、推送。流程结束。

动起来是这样：

![默认流程演示](assets/flow-demo.gif)

想亲手点，在浏览器里打开 [flow-demo.html](assets/flow-demo.html)：一步一步点，看后台任务并行、`ref` 等待、卡口停住，右侧的 `flow.yaml` 面板实时显示状态变化。

## 10. 多平台

技能是各家工具都认的通用层：一个 `SKILL.md`，frontmatter 必须有 `name` 和 `description`，其他平台的字段可以加，放在 `.agents/skills/` 这类目录下，Claude Code、Codex、Antigravity、Cursor、WorkBuddy、DeepSeek Harness、Pi 都能读。角色和卡口的具体机制各平台不同，核心流程不依赖它们。

| 平台                 | 技能                          | 插件清单                                         | 读 Claude Code 市场                 |
| -------------------- | ----------------------------- | ------------------------------------------------ | ----------------------------------- |
| Claude Code          | 原生                          | `.claude-plugin/plugin.json`                     | 原生                                |
| Codex                | 原生                          | `.codex-plugin/plugin.json`                      | 能直接读                            |
| Antigravity          | 原生                          | `.antigravity-plugin/plugin.json`                | 不复用，直接通过仓库 URL 或本地安装 |
| WorkBuddy            | 原生                          | `plugin.json` 兼容 Claude 格式，市场清单另出一份 | 未确认                              |
| Cursor               | 原生，兼容读 `.claude/skills` | `.cursor-plugin/`                                | 未确认                              |
| DeepSeek Harness、Pi | 读 `.agents/skills`           | 各自格式                                         | 不能                                |

第一版以 Claude Code、Codex、Antigravity 为先，后续按团队实际用的工具排顺序，清单层各出一份薄壳指向同一个 `skills/` 目录。

## 11. 路线

![三期路线](assets/d8-roadmap.png)

| 期                        | 内容                                                                                                     |
| ------------------------- | -------------------------------------------------------------------------------------------------------- |
| 一期 · 流程成型           | Claude Code 跑通默认流程；六角色、十四技能、五卡口；在一个真实业务仓库试点                               |
| 二期 · 多平台与配置       | Codex、Antigravity、WorkBuddy、Cursor 适配；流程点可配置；按诉求难度选默认流程                           |
| 三期 · 团队规范和工具沉淀 | 通过额外的项目开发团队自己的能力，如规范、MCP 服务等；用 workflow 做大仓库的多模块并行审查和批量同构改造 |

## 12. 数据边界

数据边界是横切的一层，不是节点：真实值不出本机文件，进对话、产物、提交的只有占位。扫到了不停、不问、不拦，脱敏之后继续往下走。

三处扫描共用同一组模式：

| 门       | 在哪                                 | 命中怎么办                                                                                         |
| -------- | ------------------------------------ | -------------------------------------------------------------------------------------------------- |
| 写产物前 | write-file、update-file 正文里的一步 | 命中片段替换成占位（`sk-****`、`<REDACTED:模式>`），日志记一条，继续                               |
| 提交前   | 规划接入 flow-commit 的文件清单步骤  | 命中的文件从本次提交清单剔除，其余照常提交，返回里列出剔除项，继续                                 |
| 工具入参 | 平台 hook                            | Claude Code 用 PreToolUse 的 `updatedInput` 把命中片段改写成占位后放行；没有改写能力的平台不挂这道 |

前两道是核心，技能里调脚本，哪个平台都一样；第三道是平台增强。

内置通用凭证模式：私钥块、`sk-` / `pk-` 前缀的 key、AWS 访问密钥、GitHub token、带引号的凭证字面量、裸凭证字面量、URL 里的账号密码以及 HTTP Authorization 认证头。裸字面量要求值里至少两个数字，`mockToken1`、`API_KEY_V2` 这类标识符不会误伤。插件仅内置通用规则，不含公司专属内容。

脚本在 `scripts/`：`data-redline-lib.sh` 是模式表，`data-redline-scan.sh` 逐文件扫，`hooks/data-redline-guard.sh` 是 Claude Code 的 hook 入口，`tests/data-redline.test.sh` 固化了 31 条正反例。脚本只报路径和模式名，不复述疑似秘密。

两条边界要说清：扫描是启发式兜底，不穷举个人信息、编码或拆分后的秘密，不能把「扫描通过」当成合规证明；真实值留在 `.env` 这类本机文件里，脚本运行时自己读，所以脱敏不影响执行。

## 附录

- 流程文件字段定义：[flow-schema.md](flow-schema.md)
- 流程文件类型：[common.ts](../code/types/common.ts)
- 图的源文件：`assets/*.html`，可在浏览器打开后改字再导出
