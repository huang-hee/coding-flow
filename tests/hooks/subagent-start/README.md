# SubagentStart 角色匹配探针

本目录验证 Codex 插件能否在子会话启动时，为并发任务准确注入对应的角色正文。探针不会注册命名角色，不生成使用项目的 `.codex/agents/`，不修改 Claude Code 或正式插件配置，也不验收岗位业务能力及完整工作流。

## 匹配依据

派发使用原生 `default` 子 agent、独立上下文和显式任务名，例如 `cf_engineer__login`。hook 从自己的 `transcript_path` 读取首条 `session_meta`，校验子会话 ID、根会话 ID、直接父会话 ID 和任务路径的一致性，再从任务路径最后一段选择白名单角色。角色正文来自实际安装的探针插件中的 `agents/*.md`。

不使用最近一次派发、全局当前角色或 FIFO 队列推断岗位。未知岗位和普通任务不注入；记录缺失或身份不一致时输出诊断并跳过注入。跳过注入不等于阻止子 agent 运行：`SubagentStart` 本身不提供可靠的启动阻断能力。

该方案依赖会话记录的内部格式。官方明确说明 transcript 不是稳定的 hook 接口；任务路径不可用、格式变化或远端记录无法读取时，需要受控失败。探针没有证明所有 Codex 客户端、远端会话或共享上下文派发均兼容。

## 场景与判据

真实模型场景覆盖六岗位并发、同岗位不同任务、职责准备完成乱序、普通子任务混入、两个父会话使用相同任务名并行派发。屏障确保同场景的子会话都进入启动 hook 后再继续；乱序场景增加不同准备延时。

每个已标记任务必须在自身 developer 消息中完整且仅一次收到对应职责，同时在最终 JSON 回执中返回本任务独有的随机凭据。凭据只由 hook 生成，不出现在派发输入中。检测同时检查其他任务凭据是否混入，不能仅凭模型自称岗位判断成功。

对照组使用相同模型、任务输入和并发屏障，只关闭职责注入。其通过表示按预期没有收到职责和凭据，不表示具备角色能力。九项合成记录测试另外检查身份错误、缺失记录、未知角色及深层子会话；这些检查不能替代真实运行验证。

Token 从父、子会话的使用记录按线程和响应 ID 去重汇总，包含缓存输入；不是费用估算。耗时包含受控屏障、延时和模型调度，只用于查看本次配对数据，不作为插件性能基准。看板只展示最终返回、可观察执行轨迹和判断依据，不采集隐藏思维链。

## 运行

需要已登录的本地 Codex CLI、Node.js 和可访问的三个测试模型。执行会产生真实模型用量。模型可通过 `CF_PROBE_MODELS` 指定，以逗号分隔。

```bash
node --test tests/hooks/subagent-start/probe-hook.test.mjs
node tests/hooks/subagent-start/run-probe.mjs /tmp/coding-flow-subagent-results
node tests/hooks/subagent-start/analyze-results.mjs /tmp/coding-flow-subagent-results/results.json
node tests/hooks/subagent-start/render-report.mjs /tmp/coding-flow-subagent-results/results.json /tmp/coding-flow-subagent-report
```

执行器在临时 Codex home 中安装最小探针插件，复用当前登录态的临时副本，完成后删除该认证副本。单次 hook 信任开关仅作用于隔离环境内已审阅的探针脚本，不修改真实用户、项目或插件的信任设置。正式适配仍需正常信任审核。

复判脚本需要运行时生成的临时会话记录仍然存在。验证期间的 `results.json` 和各组 `summary.json` 包含筛选后的 developer 注入证据、最终回执、身份信息和统计结果；不包含认证文件或完整会话记录。具备线上页面能力时发布看板，成功后删除本次运行结果、补测结果和生成页面；同级验证记录保留一次验证一条的线上总览链接。

## 参考

- [官方 Hooks：事件字段、上下文注入与 transcript 稳定性](https://learn.chatgpt.com/docs/hooks)
- [Codex hook 运行逻辑](https://github.com/openai/codex/blob/main/codex-rs/core/src/hook_runtime.rs)
- [子任务路径构造](https://github.com/openai/codex/blob/main/codex-rs/core/src/thread_spawn.rs)

完整验证结果见上一级的 [验证记录](../subagent-start.md)。
