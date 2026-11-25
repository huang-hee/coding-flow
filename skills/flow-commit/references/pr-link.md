# 生成同仓库合并请求链接

仅在推送成功后执行：

- 将已取得的 origin 地址换成 `https://<域名>/<路径>`：支持 scp、http、https、ssh 写法，去掉末尾 `/` 和 `.git`，账号、令牌、查询参数、片段、SSH 端口不进入网页地址。
- 只精确识别 `github.com`、`gitlab.com`、`gitee.com`、`gitea.com`；自定义域名、子域名、非默认网页端口、本地路径、file 远端或其他协议不给链接。不按域名包含关系猜平台。
- 「源分支」为本次已推送分支；「合入分支」为远端默认分支，从 `git ls-remote --symref origin HEAD` 的 `ref: refs/heads/<分支>` 取得。源分支就是远端默认分支时不给链接。
- 源分支、合入分支分别按 `encodeURIComponent` 规则编码，`/ # + & %` 等字符都编码；下面链接中的分支占位符均使用编码后的值。
- 按平台生成：
  - GitHub：`<网页地址>/compare/<源分支>?expand=1`。
  - GitLab：`<网页地址>/-/merge_requests/new?merge_request[source_branch]=<源分支>`。
  - Gitee：`<网页地址>/pull/new/<所有者>:<源分支>...<所有者>:<合入分支>`。所有者取网页地址路径的第一段，取不到则不给链接；不带 `source_repo`，不查询仓库 ID。
  - Gitea：`<网页地址>/compare/<合入分支>...<源分支>?expand=true`，与 Gitee 的分支顺序相反。
- 取不到远端默认分支时，GitHub、GitLab 仍按上述格式给链接，由网页选择默认目标；Gitee、Gitea 不给链接。没有 origin、地址认不出时也不给链接。
- 不主动合并、不发 MR、不发布。
