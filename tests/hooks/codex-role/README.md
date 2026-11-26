# 正式 Codex 角色加载回归

这是旧版 Codex 角色注入的验证工具。分析器单元测试使用独立样本，可在当前仓库运行。真实宿主回归需要从包含 `adapters/codex/hooks.json` 的历史检出启动，运行器从该检出的共享市场安装当时的插件。测试观察器只提供并发屏障与随机观察凭据。

```bash
node --test tests/hooks/codex-role/analyze.test.mjs
node tests/hooks/codex-role/run-regression.mjs
```

默认执行 Sol、Terra、Luna 三轮，每轮覆盖六岗位并发、同岗位不同任务、启动准备乱序、普通子任务混入、两个父会话并行五个场景。每个场景配对运行两组。运行结果写入新建的 `runs/<运行标识>/`，拒绝复用已有非空输出目录。

指定输出目录或缩小诊断范围：

```bash
CF_ROLE_MODELS=gpt-6.1-sol CF_ROLE_SCENARIOS=S4 \
  node tests/hooks/codex-role/run-regression.mjs /tmp/coding-flow-role-diagnostic
```

缩小范围的诊断不替代完整三轮验收。

## 隔离与被测资产

- 冻结快照包含共享市场、Codex 清单、技能、角色、运行脚本、平台适配和模板；通过原生 `codex plugin marketplace add` 与 `codex plugin add` 安装，不生成替代插件或项目角色。
- 安装后逐文件比对正式清单、hook、派发约定和六份角色的哈希，记录在 `asset-manifest.json`。
- 两组使用独立临时 `CODEX_HOME`。安装完成后在对照 home 配置内将同一插件的 `enabled` 写为 `false`，两组仍运行相同的 home 观察器。
- 认证只复制到权限为 `0600` 的临时文件。结束时清理认证与整个隔离目录，不保存完整会话。记录只保留相关 developer 注入内容、最终回执、非敏感元数据、token 汇总与生命周期诊断。
- 观察凭据不包含岗位信息。任何正式标识和职责正文都必须来自已安装插件，观察器不得伪造或重复注入。

## 独立判据

角色任务须在自身 developer 上下文中收到唯一的正式角色加载标识，岗位、任务名和子会话 ID 均准确；对应角色正文完整且仅出现一次，不包含其他角色的完整正文。角色判定不依赖模型复述，最终回执的字段准确性单独记录。

测试观察分别记录上下文中的凭据送达与隔离、模型是否准确返回同一凭据。测试标记回抄错误不影响角色匹配结论。普通任务和禁用组须没有实际正式标识或职责正文，角色回执另作观察。

启用组主会话须收到完整派发约定，但没有正式角色标识或角色正文。禁用组主会话不得收到派发约定。使用项目在运行前后均不得生成 `.codex`。

主控超时、非正常退出和未完成收尾单独记录；职责判定依据实际子会话证据。缺失子任务、缺少职责检查证据和未满足并发屏障均使角色验证不通过；缺失回执只记录为回执异常。各组通过率表示各自预期是否满足，不能直接作为角色能力收益。

## 结果文件

验证期间按轮生成 `round-N/results.json` 与 `round-N/report/round-N.html`，总览生成在 `report/index.html`；看板使用 `classified-results.json` 中的分项判定。具备线上页面能力时发布看板，成功后删除本次运行目录和生成页面。记录索引写入同级 `../codex-role.md`，一次验证只写一条，链接到包含全部轮次的线上总览。

每个父会话目录保存完整测试输入、观察器非敏感事件、独立判定结果、已筛选的运行事件与诊断。token 按父子会话的 `thread_id + response_id` 去重统计，包含缓存输入；缺失时显示未采集。

分别汇总角色匹配与测试标记回执：

```bash
node tests/hooks/codex-role/summarize-results.mjs <运行目录>/results.json
```

生成的 `assessment.json` 和 `assessment.md` 不改写原始结果。角色通过率依据 developer 中的正式标识、完整对应正文和零外来职责，并保留身份、任务数量、并发及主会话的有效性检查；模型回抄随机凭据失败在独立列记录，不计为角色失败。`legacyCombined` 保留旧综合判定，原始回执中的错误字符不修改。补测使用新的输出目录，并通过 `CF_ROLE_RUN_LABEL` 标明用途，不替换原记录。

接口依据：[官方插件打包与启用配置](https://developers.openai.com/plugins/build/plugins)。内部会话记录格式按实际记录验证，不视为稳定公共接口。
