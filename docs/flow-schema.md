# 流程文件结构

流程文件是一个需求在业务仓库里的唯一运行态记录，路径 `coding-flow/<需求名>/flow.yaml`，一个需求一份，和代码同分支提交。本文按层级定义它的字段：顶级 → 节点 → 任务 → 技能调用 → 参数，再定义卡口，最后给出默认流程。对应的 TypeScript 类型在 `code/types/common.ts`。

## 顶级字段

| 字段       | 值                                                      | 说明                                                                                    | 作用                                                 |
| ---------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `schema`   | `1`                                                     | 流程文件格式的版本号。**当前版本未生效**，字段先占位，draw-flow 和 task-dispatch 不读它 | 字段变更后能识别旧文件                               |
| `name`     | 需求名                                                  | 和目录名 `coding-flow/<name>/` 一致                                                     | 定位这份流程和它的文档                               |
| `branch`   | 工作分支名                                              | 开流程时建的分支                                                                        | 新会话从当前分支反推到这份文件，实现恢复             |
| `status`   | `active` / `finished` / `abandoned`                     | 整条流程的状态。`deliver.commit` 完成翻 `finished`；用户明确放弃翻 `abandoned`          | 新会话一眼知道这条流程还要不要跑                     |
| `projects` | 项目属性数组，取值 `frontend` / `backend` / `fullstack` | 这个需求涉及的项目属性，`specs.discuss` 聊出来、`specs.draw-flow` 写入                  | engineer 起几个实例、有没有 `integrate` 节点，都看它 |
| `nodes`    | 节点数组                                                | 串行执行；前两个节点固定，其余由 `specs.draw-flow` 生成                                 | 流程的全部内容                                       |

顶级不设这些字段，原因如下：

- **当前节点指针**：第一个有未 `done` 前台任务的节点就是当前节点，从任务状态推得出。
- **创建时间、更新时间**：没有决策用到它。
- **难度等级、预设名**：第二期「按诉求难度等级选默认流程」再加，第一期 draw-flow 只有一套默认。
- **需求结论、方案结论**：不存值，参数里的 `ref` 从上下文和文档里取。

```yaml
schema: 1 # 当前版本未生效
name: <需求名>
branch: feat/<需求名>
status: active
projects: [frontend, backend]
nodes: []
```

## 节点字段

`nodes` 数组里的每一项：

| 字段    | 值                             | 说明                                                                                                                | 作用                                |
| ------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `node`  | 节点名，kebab-case，流程内唯一 | 固定节点 `clarify`、`specs`；生成节点 `docs`、`develop`、`integrate`、`prepare-review`、`test`、`review`、`deliver` | 跨节点引用任务时的前缀：`节点.任务` |
| `tasks` | 任务数组                       | 前台任务按顺序执行，后台任务到节点即启动                                                                            | 节点的全部内容                      |

节点层的三条规则：

1. **顺序即执行顺序**。数组里的先后就是节点的先后，不另写节点间依赖；跨节点的依赖写在任务参数的 `ref` 里。
2. **节点完成 = 前台任务全部 `done`**。前台任务 `done` 了流程才往后走；`background: true` 的任务不阻塞流程。只有后台任务的节点，任务启动后就算过了这个节点。
3. **固定与生成**。`clarify`、`specs` 是插件内置的固定节点；`specs.draw-flow` 把其余节点写进 `nodes`，需求变更时只重写生成的节点。

节点不设这些字段：

- **状态**：由任务状态推出，见规则 2。
- **停留确认**：由任务的 `confirm` 字段表达，见卡口一节。
- **描述文字**：节点名已经说明用途，描述放文档不放文件。

```yaml
nodes:
  - node: clarify
    tasks: []
  - node: specs
    tasks: []
```

## 任务字段

`tasks` 数组里的每一项：

| 字段         | 值                                                                            | 说明                                                                     | 作用                   |
| ------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------- |
| `task`       | 任务名，kebab-case，节点内唯一                                                | 跨节点引用写 `节点.任务`                                                 | 引用和定位             |
| `agent`      | `tech-leader` / `pd-assistant` / `ui` / `engineer` / `tester` / `reviewer`    | 谁做。`tech-leader` 是流程里定义的主 agent，一条任务派一个实例           | 派给谁                 |
| `background` | `true`                                                                        | 后台任务，不阻塞流程；省略即前台任务                                     | 前台还是后台           |
| `confirm`    | `true`                                                                        | 卡口：该任务 `done` 后要用户确认才往后走；只能标在前台任务上；省略即不停 | 要不要用户确认         |
| `pre_prompt` | 一段文本                                                                      | 调用技能前给执行者的提示，比如按专业审查补全内容；没有就省略             | 执行技能前的额外要求   |
| `skills`     | `[{ skill, params }, ...]`                                                    | 按顺序执行；没有就省略                                                   | 这条任务做什么、怎么做 |
| `status`     | `todo` / `waiting` / `doing` / `confirming` / `accepting` / `done` / `failed` | 运行时字段                                                               | 进度和恢复             |

`status` 的流转：

| 值                | 什么时候                                                                                                                                         | 谁写                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| `todo`            | 写进流程文件时的初值                                                                                                                             | draw-flow                          |
| `waiting`         | 参数里 `ref` 的目标还没 `done`                                                                                                                   | 执行者自己                         |
| `doing`           | 开始执行                                                                                                                                         | 执行者自己                         |
| `confirming`      | 标了 `confirm` 的任务做完等用户确认；或内部循环的技能到 `max_rounds` 仍未满足该技能的通过条件，停下等用户选择                                               | 执行者自己                         |
| `accepting`       | 后台任务出了产物、等用户验收，可能还会改。`ref` 引用它时视为可取，拿当前产物；流程走到 deliver 节点仍是 `accepting` 的，由 tech-leader 标 `done` | 执行者自己，最后一步由 tech-leader |
| `done` / `failed` | 执行结束；标了 `confirm` 的任务要用户确认后才写 `done`                                                                                           | 执行者自己                         |

任务层的三条规则：

1. **结构和运行时分开写**。节点和任务的增删改只由 draw-flow 做；`status` 由该任务的执行者写，每个执行者只碰自己那条任务的记录；写入调插件脚本 `scripts/flow-status.sh <任务> <状态>`，脚本加锁做原子替换，只改那一行。
2. **前台任务按数组顺序执行，后台任务到节点即启动**。前台任务之间的先后由顺序保证，不写依赖。
3. **完工通知只做触发**。收到通知去看文件、派下一个；状态以文件为准，不以通知为准。

任务不设这些字段：

- **`depends_on`**：要等谁，就在参数里引用谁的结果，见参数约定。
- **`type` / `subTasks` / `round`**：循环在技能内部，流程文件里不出现循环体，轮次看技能的返回。
- **`result`**：不存值，`ref` 从上下文、通知、产物里取。
- **`instances`**：draw-flow 按 `projects` 直接写几条任务，不在一条任务上标数量。

```yaml
- task: frontend
  agent: engineer
  background: true
  status: todo
  skills: []
```

## 技能调用字段

`skills` 数组里的每一项：

| 字段     | 值     | 说明                                                         |
| -------- | ------ | ------------------------------------------------------------ |
| `skill`  | 技能名 | 插件 `skills/<name>/SKILL.md` 的 `name`                      |
| `params` | 对象   | 结构由该技能的 SKILL.md 定义，流程文件不规定键名；没有就省略 |

规则：同一条任务里按数组顺序执行，前一个返回了再执行下一个。

循环不在流程文件里表达。需要循环的技能在内部调用通用的 `skill-loop` 技能递归自身，轮次上限是它自己的参数。默认流程里这样做的有 `implement`（编码到自测通过）、`test-fix-loop`（测试、修复到通过）、`review-code-test-loop`（审查、修改、回归到通过）。

## 参数约定

任何技能的 `params` 都可以用这两条约定，流程文件只管这两条。

**1. `ref` 引用**。参数值可以是某次执行的返回，写 `'$ref[<路径>]'`：

| 写法                  | 取什么                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------ |
| `节点.任务`           | 该任务最后一个技能调用的返回                                                                                 |
| `节点.任务.技能`      | 该任务里指定那次技能调用的返回                                                                               |
| `节点.任务.技能.字段` | 指定那次技能调用返回数据（`data`）里的字段，多级字段接着用 `.` 往下取，比如 `docs.spec-tech.write-file.path` |

引用要加单引号：在 `{ }`、`[ ]` 里不加引号，`[` `]` 会被当成 YAML 的数组。

`ref` 就是等待：目标没 `done`，任务标 `waiting`；目标完成，结果送达，任务继续。`ref` 不影响任务是前台还是后台。要等谁，就引用谁的结果，比如 `commit` 的 `files` 列出全部要提交的产物，就自动等它们写完。

**2. 条件读取技能的结构化结果**。`run-test` 的 `success` 表示本次执行是否完成，`data.status` 表示整体测试状态。判断用例全部通过时读取 `data.status` 是否为 `passed`，判断提前中断时读取它是否为 `interrupted`。[测试结果约定](skills/run-test.md#状态成功与返回)

## 卡口

卡口是任务完成后要用户确认才能往后走的点，分两类：

| 类       | 触发                                        | 问什么                                    | 状态                                               |
| -------- | ------------------------------------------- | ----------------------------------------- | -------------------------------------------------- |
| 固定卡口 | 任务标了 `confirm: true`，`done` 之后       | 结论对不对、要不要往下走                  | 等确认时 `confirming`，确认后 `done`               |
| 轮次卡口 | 内部循环的技能到 `max_rounds` 仍未满足该技能的通过条件 | 继续再跑几轮、停下标 `failed`、还是走变更 | 等确认时 `confirming`，按选择翻 `doing` / `failed` |

默认流程的五个固定卡口：

| 卡口 | 任务                     | 确认什么                               |
| ---- | ------------------------ | -------------------------------------- |
| 1    | `clarify.discuss`        | 需求结论                               |
| 2    | `specs.discuss`          | 技术 / UI / 测试方案结论               |
| 3    | `specs.draw-flow`        | 编排结果，是否开始执行                 |
| 4    | `prepare-review.discuss` | CR 方案                                |
| 5    | `deliver.summary`        | 改动总结，是否提交；一次覆盖提交和推送 |

规则：

1. **确认必须是用户的明确选择**。提问由 tech-leader 在主会话发起，选项穷举，一次只问一个卡口；用户没选就不算确认，不把「继续」「嗯」或没回答当成确认。Claude Code 上用 AskUserQuestion 提问，其他平台降级成对话里直接问。
2. **确认不通过走两条路，用户当场选**：重做本任务，带上反馈再跑一次，`done` 后再确认；或走变更流程，带上已有结论调用 `deep-discuss`，在对应场景重聊变更，再回到 draw-flow 重排未完成的节点。
3. **轮次卡口是 `skill-loop` 的规则**，到上限就停下问，不自己决定；`implement`、`test-fix-loop`、`review-code-test-loop` 经它继承这条。
4. **`confirm` 只能标在前台任务上**，draw-flow 校验。

## 默认流程

前后端都有、有 UI 稿的情况。单项目时没有 `integrate` 节点，`test-fix` 的 `build` 引 `develop.<项目>`；没有 UI 稿时没有 `design-ui` 任务，`frontend` 没有 `mockup` 参数。

```yaml
schema: 1 # 当前版本未生效
name: <需求名>
branch: feat/<需求名>
status: active
projects: [frontend, backend]
nodes:
  - node: clarify
    tasks:
      - task: discuss
        agent: tech-leader
        status: todo
        confirm: true
        skills:
          - { skill: deep-discuss, params: { scene: requirement } }

  - node: specs
    tasks:
      - task: write-prd
        agent: pd-assistant
        background: true
        status: todo
        pre_prompt: 审查聊定的需求内容，从产品需求设计专业角度补全优化内容
        skills:
          - { skill: write-file, params: { template: requirement, content: '$ref[clarify.discuss]' } }
      - task: discuss
        agent: tech-leader
        status: todo
        confirm: true
        skills:
          - { skill: deep-discuss, params: { scene: [tech, ui, test], requirement: '$ref[clarify.discuss]' } }
      - task: draw-flow
        agent: tech-leader
        status: todo
        confirm: true
        skills:
          - { skill: draw-flow, params: { specs: '$ref[specs.discuss]' } }

  # ---- 以下由 specs.draw-flow 生成 ----

  - node: docs
    tasks:
      - task: spec-ui
        agent: ui
        background: true
        status: todo
        pre_prompt: 审查聊定的 UI 方案内容，从 UI 设计专业角度补全优化内容
        skills:
          - { skill: write-file, params: { template: spec-ui, content: '$ref[specs.discuss]' } }
      - task: spec-tech
        agent: engineer
        background: true
        status: todo
        pre_prompt: 审查聊定的技术方案内容，从技术方案和架构设计专业角度补全优化内容
        skills:
          - { skill: write-file, params: { template: spec-tech, content: '$ref[specs.discuss]' } }
      - { task: design-ui, agent: ui, background: true, status: todo, skills: [{ skill: design-ui, params: { spec: '$ref[specs.discuss]' } }] }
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
          skills: [{ skill: implement, params: { project: frontend, design: '$ref[specs.discuss]', mockup: '$ref[docs.design-ui]' } }],
        }
      - {
          task: backend,
          agent: engineer,
          background: true,
          status: todo,
          skills: [{ skill: implement, params: { project: backend, design: '$ref[specs.discuss]' } }],
        }

  - node: integrate
    tasks:
      - task: joint
        agent: engineer
        background: true
        status: todo
        skills:
          - {
              skill: implement,
              params:
                { project: fullstack, scope: integration, spec: '$ref[docs.spec-tech]', frontend: '$ref[develop.frontend]', backend: '$ref[develop.backend]' },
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
          - { skill: test-fix-loop, params: { cases: '$ref[docs.spec-test]', build: '$ref[integrate.joint]', max_rounds: 5 } }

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
                - '$ref[develop.frontend]'
                - '$ref[develop.backend]'
                - '$ref[integrate.joint]'
                - '$ref[test.test-fix]'
                - '$ref[review.review-code-test]'
                - '$ref[specs.write-prd]'
                - '$ref[docs.spec-ui]'
                - '$ref[docs.spec-tech]'
                - '$ref[docs.spec-test]'
                - '$ref[deliver.summary]'
              message: '$ref[deliver.summary]'
```
