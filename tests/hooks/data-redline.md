# PreToolUse 红线脱敏验证

[打开验证站点](https://coding-flow-redline-hooks.calmcrane.chatgpt.site/)

macOS arm64 使用独立用户目录、临时工作区与独立插件目录。模型协议由本地确定性夹具驱动，凭证均为无效合成字面量。组件组和对照组使用同一插件投影，仅组件组注册目标 hook。纯 hook 场景只加载红线组件。流程场景两组加载并实际读取同一份 `start-flow` 正文后触发真实工具。MCP 场景仅加载本地收件夹具。

| 验证时间（America/Los_Angeles） | 验证详情 | 验证资产 | 场景数 | 组件组业务符合 |
| --- | --- | --- | ---: | ---: |
| 2026-11-27 06:57 | [Claude Code 本机验收](https://coding-flow-redline-hooks.calmcrane.chatgpt.site/claude.html) | 最终冻结版 Claude hook、Node 入口及共享规则 | 18 | 18/18 |
| 2026-11-27 06:57 | [Codex 本机验收](https://coding-flow-redline-hooks.calmcrane.chatgpt.site/codex.html) | 最终冻结版 Codex hook、Node 入口及共享规则 | 15 | 15/15 |
| 2026-11-27 06:57 | [Antigravity 本机验收](https://coding-flow-redline-hooks.calmcrane.chatgpt.site/agy.html) | 最终冻结版 Antigravity hook、固定放行响应、Node 入口及共享规则 | 14 | 14/14 |
| 2026-11-27 06:36 | [Antigravity 首轮验收](https://coding-flow-redline-hooks.calmcrane.chatgpt.site/agy-initial.html) | 首轮冻结版 Antigravity hook、Node 入口及共享规则 | 7 | 6/7 |

最终冻结清单的 SHA-256 为 `142cbcc55e3a80f95fabc7ec06fff816b0e47c52a655a72dbd8ed7d23a3f17cc`。组件组与对照组各执行 47 个真实宿主场景，均符合各自判据。原有矩阵各 41 项，语言识别新增各 6 项。三端在两种上下文中实测了普通内容、敏感命令或文本、结构化 MCP、编辑定位、终端审批拒绝和缺少 Node。结构化案例核对了 MCP 实际消费的字段与本机回环 HTTP 实际收到的 Authorization 值。新增场景通过真实 Shell 输出、TypeScript 文件写入和同一 Codex 补丁的 .ts 与 .sh 落盘验证语言识别。

Antigravity 首轮在缺少 Node 时阻断写入，对照组实际写入原值。修复版在纯 hook 与流程上下文均实际落盘原值。成功回退的 stderr 未出现在 ACP 事件中，直接回放同一配置命令捕获了一条 `node: command not found`，stdout 为固定 `{"decision":"allow"}`，退出码为 0。Claude Code 和 Codex 在宿主事件中记录目标 hook 启动失败，工具继续收到原值。

前五项审查回放覆盖裸函数调用、Bearer 尾括号、JSON 数字原文、长普通文本和带空白引号密码。旧版在三种宿主事件协议下复现 15/15，最终版通过 15/15。

CR-06 原夹具回放保留旧期望，最终版为 45/51。六条差异来自将两个 JavaScript 片段分别送入三个明确的 Shell 工具字段。两种输入在原样和改写后都无法通过 `/bin/sh -n`，均退出 2。按执行语言回放用三种协议各测八个 .ts 样本和九个 Shell 样本，51/51 符合。JavaScript 逐字保留并通过 Node 语法检查，Shell 真实执行并核对标准输出及退出码。

CR-07 语言配对回放通过 7/7。相同歧义文本按执行上下文处理，已知 Shell 脱敏赋值、管道和 if 中的合成凭证，已知 JS/TS 保留跨行调用并脱敏相邻引号凭证。补丁协议回放覆盖 LF 与 CRLF。协议回放分开计数。

仓库红线自动用例 24/24，Codex 安装与刷新回归 7/7，仓库一致性和两个原生清单检查通过。Claude 的检查还报告了市场目录发布条件中的许可证和本地系统文件提示，运行时清单检查成功。

四份看板通过严格渲染。浏览器核对了成绩、明细筛选、成功和失败样本弹窗、深链刷新以及 390 像素宽的布局。

本轮为单轮真实宿主集成验收。流程组验证共享 hook 在流程上下文中的行为。原生 Windows、三轮不同真实模型以及完整工作流端到端验收待补。
