# Git 仓库分支操作

仅在当前项目是 git 仓库时执行：

- 当前分支用 `git branch --show-current` 取，处于 detached HEAD 时按空算。
- 确定「工作分支」：没给「工作分支」或者为空 → 当前分支非空时取当前分支作为「工作分支」，当前分支为空时 → 中断：当前处于 detached HEAD，无法取到当前分支，请指定工作分支。
- 当前分支与「工作分支」相同 → 在工作分支上，继续（不切分支时「内容」读任一文件有异常按【参数验证】中断）。
- 需求实现，不在工作分支上 → 调 `coding-flow:flow-switch-branch` 切过去，没有就由它新建。
- 其他类型，不在工作分支上：
  - 工作区有尚未提交的改动（`git diff HEAD --name-only` 列出的已跟踪文件改动，加上 `git ls-files --others --exclude-standard` 列出的新文件）→ 不切，中断，原因写清当前分支、工作分支和没提交的文件，反馈给调用者。
  - 工作区干净 → 查工作分支在本地（`git rev-parse --verify --quiet refs/heads/<分支>`）和远端 origin（`git ls-remote --heads origin refs/heads/<分支>`）有没有。有就调 `coding-flow:flow-switch-branch` 切过去；本地没有、远端也没有或者连不上 → 中断，原因写清是分支不存在还是远端连不上，不新建。
- 切换失败 → 按环境问题中断，带上它返回的原因。切换成功 → 它返回的不阻塞信息存入「异常列表」，切分支时尚未提交的文件记下来随结果返回。
