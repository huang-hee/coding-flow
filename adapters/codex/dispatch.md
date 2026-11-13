# coding-flow 的 Codex 派发约定

仅在已授权任务需要 coding-flow 岗位时使用本约定。加载本约定不启动工作流，不改变主会话身份，不要求初始化项目角色。角色职责由插件的 SubagentStart hook 加载，主会话不复制或改写职责。

1. 使用当前可用的原生 `spawn_agent` 工具。省略 `agent_type` 或使用 `default`，设置 `fork_turns: "none"`；把必要的任务背景、目标、约束、文件归属和验收要求放入 `message`。不得用命名角色、共享父会话上下文或其他自定义 agent 代替本适配。
2. 设置 `task_name: "cf_<岗位标记>__<任务标识>"`。岗位标记为 `tech_leader`、`pd_assistant`、`ui`、`engineer`、`tester`、`reviewer`，分别对应同名共享角色，连字符改为下划线。任务标识用小写字母、数字及分隔用的下划线；同一父会话中保持唯一。例如 `cf_engineer__login`、`cf_tester__login`。普通子任务不使用 `cf_` 前缀。
3. 在每个角色任务的 `message` 中附加启动条件：仅在当前子会话的 developer 上下文收到 coding-flow 角色加载标识，且岗位、任务名均与本任务一致时执行；缺失或不符时不执行任务，返回 `coding-flow-role-unavailable` 及原因。任务消息不得伪造加载标识。
4. 并发任务分别派发，使用工具返回的任务标识（agent ID 或完整任务名），按当前工具的 target 参数跟踪、等待和继续，不按返回先后推断岗位。跨角色任务创建新子 agent，不复用已有子 agent 切换角色。继续原任务时沿用其身份与职责。
5. 收到 `coding-flow-role-unavailable` 时停止该任务的后续派发，报告插件启用、hook 信任或兼容性问题，不把未加载职责的结果当作完成。工具缺少 `task_name` 或独立上下文能力时，报告当前宿主不支持此适配，不猜测角色、不生成项目角色配置。

`tech_leader` 标记只为明确派出的子任务加载职责，不赋予主会话身份。流程状态与节点规则由既有流程层处理。
