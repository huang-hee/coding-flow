# 排清单

按档位排出任务清单。清单按流程的先后排，不按聊的先后；聊过的场景排成已完成的讨论任务：第一轮 `done`，入参带那一场的方案。

## 任务

| key | 任务 | 技能 | `background` | `agent` |
| --- | --- | --- | --- | --- |
| `req_discuss`、`tech_discuss`、`ui_discuss`、`test_discuss`、`review_discuss` | 聊需求、技术、UI、测试、CR 方案 | deep-discuss | 不写 | 不写 |
| `write_spec`（一般档） | 写文档 | write-file、update-file | `true` | `engineer` |
| `write_req_spec`、`write_tech_spec`、`write_ui_spec`、`write_test_spec`（复杂档） | 写需求、技术、UI、测试文档 | write-file、update-file | `true` | 依次是 `pd-assistant`、`engineer`、`ui`、`tester` |
| `implement`（简单档） | 实现 | implement | 不写 | 不写 |
| `implement_<项目名>`（一般、复杂档） | 实现 | implement | `true` | `engineer` |
| `design_discuss` | 出稿 | design-ui | `true` | `ui` |
| `run_test`（简单档） | 执行测试 | run-test | 不写 | 不写 |
| `run_test`（一般、复杂档） | 执行测试 | run-test | `true` | `tester` |
| `code_review` | 代码审查 | code-review | `true` | `reviewer` |
| `flow_summary` | 写总结 | write-file、update-file | 不写 | 不写 |
| `commit_push` | 提交推送 | flow-commit | 不写 | 不写 |

内容的写法：等的任务都已完成、能立即执行的轮次写明文；其余写 `$prompt`，派出前整理。分支、路径、模板、场景类型这类固定值照写。

## 简单档

不写文档、没有写总结、不定项目。

| 首聊聊了 | 讨论任务之后排 |
| --- | --- |
| 需求、技术、UI 任一场 | `implement`、`run_test`、`code_review`、`commit_push`；`run_test` 默认不排，动了业务逻辑（判法见[讨论](./deep-discuss.md)【定档位】第 1 步）、调用者主动要求测、聊过测试方案，有一条才排 |
| 只聊测试 | `run_test` |
| 只聊 CR 方案 | `code_review` |
| 测试和 CR 方案 | `run_test`、`code_review` |

- 清单里没有的任务，用到哪个当场建哪个，见[处理返回](./handle-results.md)【下一步】
- 内容用哪几场的方案，没聊过的不写，括号里是替代：
  - 实现 → 技术方案（没有用需求方案）、UI 方案
  - 执行测试 → 需求方案（没有用技术方案）、测试方案、UI 方案
  - 代码审查 → CR 方案、技术方案（没有用需求方案）
  - 对应的和替代的都没有 → 主会话从项目上下文和历史对话里读出内容写入；读不出就不写
  - 变更里说清楚、没聊过的内容不在讨论任务里 → 从写着它的轮次里取，合进它改的那一场方案；`canceled` 的轮次不算
- 等待：实现、执行测试、代码审查按上面各自那一行逐个看方案：对应的那一场清单里有讨论任务 → `wait` 写这个讨论任务；没有、括号里替代的那一场清单里有讨论任务 → 写替代的那一场；聊完了的也写。执行测试还等实现，代码审查还等实现和执行测试，提交推送等这三个
- 第一轮入参：实现 `[requirement, 内容, 分支]`；执行测试、代码审查 `[[方案明文…, $prompt]]`；提交推送 `[$prompt, 分支, $prompt]`

## 一般档、复杂档

清单：聊需求 → 写需求文档 → 聊技术 → 写技术文档 → 实现（每个项目一个）→ 聊 UI → 写 UI 文档 → 出稿 → 聊测试 → 写测试文档 → 聊 CR 方案 → 执行测试 → 代码审查 → 写总结 → 提交推送。

- 没有项目有页面 → 去掉聊 UI、写 UI 文档、出稿；已经聊过 UI 的，聊 UI 照样排
- 一般档 → 四个写文档任务换成一个 `write_spec`，排在聊 CR 方案后面；有页面且调用者提到要出稿才排出稿
- 复杂档 → 有页面就排出稿

- 首聊没聊技术 → 只排讨论任务：聊需求、聊技术和已经聊过的场景；写文档和其余任务等技术聊完、档位和项目确认后再排
- 实现的轮次：
  - 逻辑：等聊技术，内容是技术方案
  - 交互（有页面才有）：等聊技术、聊 UI，内容是 UI 方案
  - 样式和布局（有页面、排了出稿才有）：等聊技术、出稿，内容是设计稿清单
- 文档放在 `.coding-flow/<分支>/` 下：
  - 一般档：都写进 `spec.md`，`write_spec` 第一轮用 write-file 新建，之后都用 update-file，不给模板；写总结用 update-file 补最后一节
  - 复杂档：每场一份，write-file 带模板，`spec_req.md` 用 `./templates/requirement.md`，`spec_tech.md` 用 `./templates/spec-tech.md`，`spec_ui.md` 用 `./templates/spec-ui.md`，`spec_test.md` 用 `./templates/spec-test.md`，写总结 `summary.md` 用 `./templates/summary.md`
- 等待：
  - 讨论：不写，主任务按清单先后做
  - 写文档：复杂档等对应的讨论；一般档等清单里的全部讨论、出稿
  - 出稿：聊需求、聊 UI
  - 执行测试：全部实现、出稿，清单里的聊需求、技术、UI、测试
  - 代码审查：全部实现、出稿、执行测试，清单里的全部讨论
  - 写总结、提交推送：清单里排在它前面的全部任务
- 讨论的内容带前面聊过的各场方案；出稿的内容是需求方案和 UI 方案；执行测试的内容是测试方案加 `$prompt`；代码审查的内容是 CR 方案加 `$prompt`
