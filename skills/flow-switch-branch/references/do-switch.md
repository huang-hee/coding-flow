# 按步骤执行切换

## 1. 查分支状态

查询目标分支时，以及【新建起点】中查询源分支时，均按以下方式执行：

- 本地 `git rev-parse --verify --quiet refs/heads/<分支>`，有输出就是本地有。
- `git remote get-url origin` 报错表示没有 origin，不查远端；否则就 `git ls-remote --heads origin refs/heads/<分支>`，有输出是远端有分支，执行不成功算连不上。
- 远端有分支 → `git fetch origin refs/heads/<分支>`。
- 两边都有 → `git rev-list --left-right --count refs/heads/<分支>...refs/remotes/origin/<分支>`，左边领先数 M、右边落后数 N。

没有 origin 或连不上不阻塞，「异常列表」存入：没有远端 origin，只按本地处理 / 远端连不上，只按本地处理。

## 2. 切换或新建

本地有或远端有，用不到源分支：

- 本地有 → `git switch --quiet --no-overwrite-ignore --recurse-submodules <分支>`。
- 本地没有、远端有 → `git switch --quiet --no-overwrite-ignore --recurse-submodules --track origin/<分支>`，写明 `origin`。
- 出错 → 执行失败：切换到<分支>分支失败：<异常>。
- 成功 → 状态 `已切换`；如果本地远端都有：
  - 查询远端跟踪分支（执行`git rev-parse --abbrev-ref <分支>@{upstream}`）；如果报错表示没有跟随远端：执行`git branch --set-upstream-to=origin/<分支> <分支>`设置跟随；报错不阻塞，「异常列表」存入：<分支>分支跟随 origin/<分支> 失败：<异常>；
  - 查询远端跟踪分支成功返回则保留已有跟随，即使不是 origin/<分支>，也不重新设置

本地没有目标分支，远端也没有或不可达 → 读取[新建起点](./start-point.md)，按其中规则确定起点。定不出且不符合在当前位置新建的条件时，按对应原因执行失败。

- `git switch --quiet --no-overwrite-ignore --recurse-submodules --no-track -c <分支> <起点>`，在当前位置新建不带起点。出错 → 执行失败：新建并切换到<分支>分支失败：<异常>。成功 → 状态 `已新建`，记下起点，在当前位置新建没有起点。

切换和新建都带着工作区和暂存区的改动过去，和目标（或起点）冲突时 git 拒绝切换、原样留在当前分支，算出错；`--no-overwrite-ignore` 让被忽略但目标分支上有的文件（如 `.env`）不被静默覆盖；`--recurse-submodules` 把 submodule 检出到目标分支固定的提交，submodule 有未提交改动时拒绝切换，没初始化的submodule跳过。

## 3. 列出带过去的文件

成功后取新分支上没提交的文件，按新分支的 `.gitignore` 判断，可用 `&&` 接在切换命令后同一次执行。切换和新建命令保留 `--quiet`，抑制切换反馈中的文件列表，错误信息仍按失败处理。下面每条命令的 `<根>` 都替换为【验证仓库和参数】取得的完整根路径。返回清单仅取以下 `diff` 和 `ls-files` 命令的路径输出，按 NUL 分隔后取并集、去重；设置跟随的提示和 `echo` 文本不作为文件清单：

- 已跟踪文件相对 HEAD 的改动：`git -C "<根>" -c core.quotepath=false diff HEAD --name-only --no-renames -z`（一个提交都没有时改用 `git -C "<根>" -c core.quotepath=false ls-files --cached --full-name -z`）。
- 没 add 的新文件：`git -C "<根>" -c core.quotepath=false ls-files --others --exclude-standard --full-name -z`。
