# 新建起点

- 给了源分支，按【查分支状态】查询：
  - 本地有 → `refs/heads/<源分支>`。
  - 本地没有、远端有 → `refs/remotes/origin/<源分支>`。
  - 都没有再按标签：
    - 本地执行 `git show-ref --verify --quiet "refs/tags/<源分支>"`，退出码为 0 时用 `refs/tags/<源分支>`。
    - 本地没有、有 origin → `git ls-remote --tags origin refs/tags/<源分支>` 有就 `git fetch origin refs/tags/<源分支>:refs/tags/<源分支>` 拉到本地再用，拉取出错 → 无法获取来源分支信息：远端有<源分支>标签，拉取到本地失败。
    - 标签也没有 → 无法获取来源分支信息：本地和远端都没有<源分支>分支或标签，查时连不上改成：无法获取来源分支信息：本地没有<源分支>分支或标签，远端没连上。
- 没给，用默认分支：
  - 默认分支取 `git ls-remote --symref origin HEAD` 首行 `ref: refs/heads/<分支>`，取不到依次看 main、master。
  - 按【查分支状态】查询：
    - 本地有 → `refs/heads/<分支>`。
    - 本地没有、远端有 → `refs/remotes/origin/<分支>`。
    - 都没有：`git rev-parse --verify --quiet HEAD` 没输出（空仓库）→ 没有起点，在当前位置新建；否则 → 执行失败：未提供来源分支也无法获取默认分支信息。
- 当起点是本地分支、远端有同名分支且不同步 → 不阻塞，「异常列表」根据领先M和落后N的值存入：源分支<分支>本地落后远端 N 个提交 / 领先远端 M 个提交 / 落后远端 N 个提交，同时领先 M 个，已经分叉，新分支按本地的<分支>建。
