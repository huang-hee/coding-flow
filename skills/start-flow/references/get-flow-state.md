# 获取流程状态

流程文件是 `.coding-flow/<当前分支>/state.yaml`，「当前分支」带 `/` 时目录原样嵌套。这里只读写流程文件顶层的 `status`。

读流程文件顶层的 `status`，得到「流程进度」：
| 流程进度 | 条件 |
| --- | --- |
| `没有` | 流程文件不存在 |
| `进行中` | `status` 为 `active` |
| `已完成` | `status` 为 `finished` |
| `已终止` | `status` 为 `abandoned` |
