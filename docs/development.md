# 本地开发

改插件自己的内容时看这份：仓库结构、各 agent 的本地安装和验证、提交前检查、版本约定。安装使用见 [README](../README.md)，给 agent 看的仓库规则在 [AGENTS.md](../AGENTS.md)。

## 准备

clone 后执行一次：

```bash
git config core.hooksPath .githooks   # 启用 pre-commit 和 pre-push
npm install                           # 安装 changesets，以及类型检查用的 TypeScript
```

## 仓库里有什么

<!-- prettier-ignore -->
| 路径 | 内容 |
| --- | --- |
| `.claude-plugin/marketplace.json` | Claude Code 与 Codex 共用的市场清单，市场名与唯一插件名均为 `coding-flow`，插件根即仓库根 |
| `.claude-plugin/plugin.json` | Claude Code 插件清单，显式声明共享角色，版本号由 `package.json` 同步 |
| `.codex-plugin/plugin.json` | Codex 技能入口与展示信息，直接引用共享技能 |
| `.antigravity-plugin/plugin.json` | Antigravity 平台原生清单，直接复用共享技能和模板 |
| `.github/plugin/` | GitHub Copilot 的插件清单和市场清单，直接引用共享技能和角色 |
| `.cursor-plugin/` | Cursor 的插件清单和市场清单，直接引用共享技能和角色 |
| `.grok-plugin/` | Grok 的插件清单和市场清单，直接引用共享技能和角色 |
| `package.json`、`adapters/dsh/` | DeepSeek Harness 的 bundle 声明、入口和补丁，入口把 `skills/` 注册成技能来源 |
| `package.json`、`adapters/opencode/` | opencode 的入口声明和入口，入口把 `skills/` 注册成技能、把 `roles/` 注册成子代理 |
| `package.json` 的 `pi` 字段 | Pi 的包声明，技能指向 `skills/`，角色指向 `roles/` |
| `locale/` | DeepSeek Harness 插件页显示的标题和描述 |
| `roles/` | 六个角色的共享定义，Claude Code、GitHub Copilot、Cursor 和 Grok 通过清单注册命名角色，opencode 由入口注册，Pi 由子代理包注册，Qwen Code、Qoder 和 WorkBuddy 读 Claude 清单 |
| `skills/` | 插件的技能 |
| `skills/start-flow/templates/` | 需求、UI 方案、技术方案、测试方案、交付总结五份文档模板 |
| `code/` | 角色和技能的逻辑代码、类型定义。公共类型和各技能的类型在 `code/types/`，流程文件 `state.yaml` 的在 `common.ts`；流程入口的逻辑在 `code/skills/start-flow.ts` 和 `code/skills/result-handlers/`，`code/index.ts` 还是空壳 |
| `tests/` | 脚本和宿主的回归测试。组件验证记录在 `tests/skills/`、`tests/agents/`、`tests/hooks/` |
| `docs/` | 方案文档、流程文件定义、待办、各平台可行性报告，`docs/skills/` 是各技能的说明，图放在各自的 `assets/` |
| `.scripts/` | 仓库自己的检查与校验脚本，不属于插件功能 |
| `.codex/config.toml` | 本仓库私有配置及开发 hook，忽略、不提交 |
| `AGENTS.md` | 给 agent 看的仓库规则，Claude Code 也直接读它 |

`roles/` 定义六个岗位。tech-leader 主导流程和任务派发，pd-assistant、ui、engineer、tester、reviewer 承担后台任务。

## 各 agent 的本地安装与验证

从 GitHub 安装的命令在 [README](../README.md#安装)。这里是用本地克隆目录安装、改了源码怎么生效、怎么确认装上了。

### Claude Code

从本地克隆目录添加市场，再照 README 的命令安装：

```bash
claude plugin marketplace add /path/to/coding-flow
```

开发时不用安装也行，让这一次会话直接从目录加载，改了源码重开会话生效：

```bash
claude --plugin-dir /path/to/coding-flow
```

版本号不变时，`claude plugin update` 认为已是最新，不刷新已经装上的副本；先更新市场，再卸载重装才拿到新内容。装上后用 `claude plugin details coding-flow@coding-flow` 看加载出来的技能和角色。

清单在 `agents` 数组逐项列出 `roles/*.md`。校验清单和组件：

```bash
bash .scripts/validate-claude.sh
```

### Codex

Codex 和 Claude Code 共用 `.claude-plugin/marketplace.json`，其中 `source: "./"` 直接指向仓库根。Codex 通过 `.codex-plugin/plugin.json` 引用共享技能，安装器直接把插件源文件放入本地缓存。

在本仓库注册本地市场并安装：

```bash
codex plugin marketplace add .
codex plugin add coding-flow@coding-flow
```

也可以在 Codex 插件界面选择 `coding-flow` 本地市场安装。市场路径和安装机制见 [官方插件文档](https://developers.openai.com/plugins/build/plugins#how-local-marketplaces-work)。

若旧版在已有项目生成过 `.codex/agents/*.toml`，迁移时先用 `.codex/.coding-flow-agents.json` 核对归属与内容哈希，只清理未被手改的受管文件及旧状态。项目自定义角色继续由项目维护。

本地开发可在本仓库私有的 `.codex/config.toml` 中配置 hook，调用 `.scripts/refresh-codex-plugin-hook.mjs`，无需常驻监听：启动和输入时检查已安装且在当前项目启用的本地插件，有运行时文件变化才刷新缓存；编辑或 shell 执行后的检查异步执行，明确的纯查询 Bash 直接跳过。未安装或当前项目禁用时不自动安装、启用。外部编辑器保存后在下一次上述事件同步；仅选中侧边栏项目不会触发。新增组件或安装后使用新会话验收。

刷新使用临时 Codex 配置调用原生安装器，仅连接目标市场的真实缓存。安装器对 `enabled` 的写入留在临时配置中，用户级与项目级配置保持原样。开发脚本可以随仓库提交，`.codex/` 本机配置全部忽略。开发 hook 由本仓库私有配置注册，按当前项目的有效启用状态决定是否更新缓存。

手动刷新已安装的本地插件：

```bash
npm run plugin:reload
```

磁盘缓存、桌面插件清单缓存与已有会话的配置快照分别更新。同版本、同安装路径更新后，运行中的桌面后端可能继续使用旧清单。在当前项目聊天中按 `⌘⇧P` 或 `⌘K` 打开命令菜单，执行「强制重新加载技能」可清除插件与技能清单缓存；这不是通过 `/`、`@` 或 `$` 调用的技能，普通 MCP 刷新也不能替代这一步。本仓库的开发 hook 若显示待审核，在 Settings → Hooks 中确认其刷新脚本后再信任。

新开会话可核对更新后的插件与技能。已有会话及其子代理可能继续使用启动时的配置快照。

用本机 Codex CLI 验证共享市场安装、启用范围、旧缓存清理与并发刷新：

```bash
npm run test:codex
```

### Antigravity

Antigravity CLI（`agy`）、桌面端与 IDE 共用同一套插件加载体系。仓库通过 `.antigravity-plugin/plugin.json` 声明原生插件，直接复用 `skills/`（含流程与文档模板）与 `assets/`。角色正文存放在 `roles/`，避开 Antigravity 对根 `agents/` 的自动注册。

从本地克隆目录安装：

```bash
agy plugin install /path/to/coding-flow
```

本地验证不走安装命令：`agy plugin install` 只装到全局并复制一份，改源码后要重装。改用 `plugins.json` 的 entries 直读源码，改动实时生效：

- 在本仓库内调试：在被 `.gitignore` 忽略的 `.agents/plugins.json` 中写入 `{"entries": [{"path": "."}]}`，仅当前仓库生效。
- 跨业务仓库试用：工作区 `.agents/plugins.json` 不能指向工作区以外的路径，改在全局 `~/.gemini/config/plugins.json` 中写入 `{"entries": [{"path": "/path/to/coding-flow"}]}`，对所有项目生效。

检验清单与共享组件：

```bash
node .scripts/validate-antigravity.mjs
```

> 仓库根不放置 `plugin.json`（Codex 会优先加载根 `plugin.json` 而跳过 `.codex-plugin/plugin.json`），也不把仓库自用的 `AGENTS.md` 移入 `rules/`。详情见 [feasibility-antigravity.md](feasibility-antigravity.md)。

### DeepSeek Harness

桌面端和命令行 `dsh` 共用同一套插件加载。仓库根的 `package.json` 声明 bundle，`adapters/dsh/` 的入口把 `skills/` 注册成技能来源。

从本地克隆目录安装，桌面端在「安装第三方插件」里填目录的绝对路径，命令行：

```bash
dsh plugin --profile desktop add /path/to/coding-flow
```

本地目录安装是软链接，改了技能正文下一次调起就生效，增删技能或改描述后重启 DeepSeek Harness。

本地验证用临时 `DSH_HOME`，不动已有的 profile。输出末尾有 `coding-flow-skills` 这一行就是装上了：

```bash
DSH_HOME=/tmp/dsh-probe dsh plugin --profile web add "$PWD"
DSH_HOME=/tmp/dsh-probe dsh --profile web --dump-config
```

检验 bundle 声明和技能来源：

```bash
npm run test:dsh
```

### GitHub Copilot

命令行 `copilot` 和桌面端读 `.github/plugin/` 下的插件清单和市场清单。桌面端内置同一套命令行程序，市场登记和启用状态都存在 `~/.copilot/settings.json`。VS Code 里的 Copilot 从 `.github/plugin/marketplace.json` 读市场，插件清单读的是 `.claude-plugin/plugin.json`。

从本地克隆目录添加市场时，把 README 命令里的仓库名换成目录路径。本地目录注册的市场直读源码、不复制，改动在下一次会话生效。

本地验证用临时 `COPILOT_HOME`，不动已有的登记。缓存目录不跟着 `COPILOT_HOME` 走，要连缓存一起隔离再设 `COPILOT_CACHE_HOME`。`copilot skill list` 的 Plugin skills 里列出技能就是装上了：

```bash
COPILOT_HOME=/tmp/copilot-probe copilot plugin marketplace add "$PWD"
COPILOT_HOME=/tmp/copilot-probe copilot plugin install coding-flow@coding-flow
COPILOT_HOME=/tmp/copilot-probe copilot skill list
```

### Cursor

桌面端读 `.cursor-plugin/` 下的插件清单和市场清单。从本地克隆目录添加市场时，在 `Add Marketplace` 里选 `Import from Disk`。

Cursor 没有校验清单的命令，两份清单由 `node .scripts/check.mjs` 检查。导入后改了源码要不要重新导入、界面里怎么核对加载结果，都还没有实测，见 [feasibility-cursor.md](feasibility-cursor.md)。

### Grok

命令行 `grok` 读 `.grok-plugin/` 下的插件清单和市场清单。从本地克隆目录添加市场时，把 README 命令里的仓库名换成目录路径。安装是复制一份，改了源码后执行 `grok plugin update coding-flow` 重新复制。

本地验证用临时 `GROK_HOME`，不动已有的登记。输出里 `coding-flow` 这个插件的 `provides` 列出技能和角色的数量就是装上了：

```bash
GROK_HOME=/tmp/grok-probe grok plugin marketplace add "$PWD"
GROK_HOME=/tmp/grok-probe grok plugin install coding-flow --trust
GROK_HOME=/tmp/grok-probe grok inspect --json
```

`grok plugin validate` 只看清单写得对不对，角色有没有加载出来要看 `grok inspect --json`。

### opencode

命令行和桌面端连同一个后台服务，共用一份插件配置。只接 2.x。入口由 `package.json` 的 `exports["./server"]` 指到 `adapters/opencode/index.mjs`，它把 `skills/` 注册成 `coding-flow:<技能名>`，把 `roles/` 注册成子代理 `coding-flow:<角色名>`。角色正文放在 `instructions` 里，追加在宿主的基础提示词后面；放 `system` 会把基础提示词连同工具用法说明整段换掉。

本地目录不走安装命令，在配置的 `plugins` 里写目录的绝对路径，直读源码、不复制：

```jsonc
// ~/.config/opencode/opencode.json
{ "plugins": ["/path/to/coding-flow"] }
```

改动后会不会都自动重新加载没有实测，拿不准时重启 opencode。

本地验证用临时的配置、数据和缓存目录，不动已有的配置。命令带 `--standalone` 起一个单独的服务，不带时连的是正在用的后台服务。输出里有六个 `coding-flow:` 开头、`mode` 为 `subagent` 的角色就是注册上了：

```bash
export XDG_CONFIG_HOME=/tmp/opencode-probe/config XDG_DATA_HOME=/tmp/opencode-probe/data XDG_CACHE_HOME=/tmp/opencode-probe/cache XDG_STATE_HOME=/tmp/opencode-probe/state
export OPENCODE_CONFIG_DIR=$XDG_CONFIG_HOME/opencode
mkdir -p "$OPENCODE_CONFIG_DIR" && echo "{ \"plugins\": [\"$PWD\"] }" > "$OPENCODE_CONFIG_DIR/opencode.json"
opencode debug agents --standalone
```

技能列表要等插件加载完才有。插件在第一个请求之后才开始加载，一次性的 `opencode api GET /api/skill --standalone` 拿到的是空列表。起一个临时服务请求两次，第二次里有 10 个 `coding-flow:` 开头的技能，看完把服务停掉：

```bash
OPENCODE_SERVER_PASSWORD=probe opencode serve --port 4199 &
OPENCODE_SERVER_PASSWORD=probe opencode api --server http://127.0.0.1:4199 GET /api/skill
```

从 Git 安装只带 `package.json` 的 `files` 列出的路径，本地目录不过滤。入口要读的目录有增减时，提交后用 `opencode plugin add "git+file://$PWD"` 在临时目录里装一次，确认带全了。

检验入口注册的技能和角色：

```bash
npm run test:opencode
```

### Pi

`package.json` 的 `pi` 字段声明资源：`pi.skills` 指向 `skills/`；`pi.subagents.agents` 指向 `roles/`，Pi 自己不读这个键，由子代理包 `@tintinweb/pi-subagents` 读。

从本地克隆目录安装是引用、不复制：

```bash
pi install /path/to/coding-flow
```

Git 来源只认 `git:<主机>/<路径>` 和 `https://` 地址，本地目录不能当 Git 来源装。Git 安装是整仓克隆，再执行一次 `npm install --omit=dev`，不看 `files`。

本地验证用临时的 agent 目录，不动 `~/.pi`。`pi list` 只列包，技能有没有加载出来用 RPC 模式问：返回里有 10 个 `skill:<技能名>` 命令、`sourceInfo.origin` 是 `package` 就是装上了。RPC 模式启动时要有一个可用模型，没配过密钥时给一个占位的环境变量，这条命令不发模型请求：

```bash
export PI_CODING_AGENT_DIR=/tmp/pi-probe
pi install "$PWD"
(echo '{"id":"1","type":"get_commands"}'; sleep 5) | ANTHROPIC_API_KEY=placeholder pi --mode rpc --no-session --offline --model sonnet
```

角色要装了子代理包才有。它只认 `pi install` 登记过的包，`pi -e` 临时加载的不算。装上后在会话里输入 `/agents`，六个角色带着包来源的标记。

### Qwen Code

不加文件。Qwen Code 把仓库当 Claude 市场读，按 `.claude-plugin/marketplace.json` 找到插件，再把 `.claude-plugin/plugin.json` 转成自己的扩展，`agents` 数组列出的角色文件逐个复制成子代理。命令行、桌面端和 IDE 插件是同一套运行时。

从本地克隆目录安装是复制一份，改了源码后卸载重装：

```bash
qwen extensions install /path/to/coding-flow:coding-flow --consent
```

本地验证用临时 `QWEN_HOME`，不动 `~/.qwen`。输出里 Origin 是 `Claude`，Skills 列出 10 个、Agents 列出 6 个就是装上了：

```bash
QWEN_HOME=/tmp/qwen-probe qwen extensions install "$PWD:coding-flow" --consent
QWEN_HOME=/tmp/qwen-probe qwen extensions list
```

### TRAE CLI

不加文件。TRAE CLI 按 `.codex-plugin/plugin.json`、`.claude-plugin/plugin.json`、`.cursor-plugin/plugin.json`、`.trae-plugin/plugin.json` 的顺序找清单，本仓库命中第一个，所以只加载技能、不注册角色。这一节是按官方文档和安装包写的，还没有装机验证。

### Qoder

只接命令行 `qodercli`，不加文件。它先找 `.qoder-plugin/`、没有就读 `.claude-plugin/` 的市场清单和插件清单，`agents` 数组列出的角色文件注册成 `coding-flow:<角色名>`。`agents` 写成目录时它的清单解析会失败，所以 `.claude-plugin/plugin.json` 里保持逐个列文件。

桌面 App、IDE 和 JetBrains 插件只能导入 ZIP 包，没有接。IDE 和 JetBrains 插件还只认 `.qoder-plugin/plugin.json`。

从本地克隆目录添加市场时，把 README 命令里的仓库名换成目录路径。安装是复制一份，改了源码后执行 `qodercli plugins update coding-flow@coding-flow`。

本地验证用临时的 `HOME` 和 `QODER_CLI_HOME`，不动 `~/.qoder`。只换 `QODER_CLI_HOME` 时它还会写 `~/.config/git/ignore`，所以连 `HOME` 一起换。这几条命令都不用登录，清单校验通过、技能列出 10 个、角色列出 6 个就是装上了：

```bash
(
  export HOME=/tmp/qoder-probe/home QODER_CLI_HOME=/tmp/qoder-probe/cli
  mkdir -p "$HOME"
  qodercli plugins validate "$PWD"
  qodercli plugins marketplace add "$PWD"
  qodercli plugins install coding-flow@coding-flow
  qodercli skills list
  qodercli agents list
)
```

### WorkBuddy

不加文件。WorkBuddy 桌面端内嵌的是 CodeBuddy 命令行的运行时，命令行叫 `codebuddy`。它按 `.codebuddy-plugin/`、`.workbuddy-plugin/`、`.claude-plugin/` 的顺序找市场清单和插件清单，本仓库命中最后一个。技能和角色都注册成不带前缀的名字。

从本地克隆目录添加市场时，把 README 命令里的仓库名换成目录路径。安装是整仓复制一份。版本号不变时，`plugin update`、卸载重装、移除市场后重装都不刷新缓存，改了源码后删掉配置目录下的 `plugins/cache/coding-flow` 再装。`codebuddy --plugin-dir <目录>` 让这一次会话直接从目录加载。

本地验证用临时的 `HOME` 和 `CODEBUDDY_CONFIG_DIR`，不动 `~/.codebuddy`。只换 `CODEBUDDY_CONFIG_DIR` 时它还会写 `~/Library/Application Support/CodeBuddyExtension/` 和 `~/.npm`，所以连 `HOME` 一起换。校验清单、加市场、安装都不用登录：

```bash
(
  export HOME=/tmp/codebuddy-probe/home CODEBUDDY_CONFIG_DIR=/tmp/codebuddy-probe/config
  mkdir -p "$HOME"
  codebuddy plugin validate "$PWD/.claude-plugin/plugin.json"
  codebuddy plugin marketplace add "$PWD"
  codebuddy plugin install coding-flow@coding-flow
  codebuddy plugin list --json
)
```

技能和角色有没有加载出来，要登录后进会话输入 `/skills` 和 `/agents` 看，应有 10 个技能、6 个角色。桌面端的配置目录和命令行不同，两边装的插件是否互通没有实测。

## 提交前检查

`pre-commit` 运行仓库一致性检查 `node .scripts/check.mjs`，本机装了 Claude CLI 时再运行 `bash .scripts/validate-claude.sh`，装了 Antigravity CLI 时再运行 `node .scripts/validate-antigravity.mjs`。它检查各平台清单、版本和组件引用，不注册角色、不刷新安装缓存、不自动暂存；提交共享源文件与必要适配文件即可。

## 版本与发版

版本号以 `package.json` 的 `version` 为准，`npm run version` 升版本后同步写进六份插件清单。只有运行时文件变了才升版本：工程文件列在 `.changeset/config.json` 的 `changedFilePatterns` 里，其余都算运行时。改了运行时文件，在同一个提交里带一条 changeset。

本地开发时，Codex 通过 `npm run plugin:reload` 或开发 hook 刷新已安装缓存；Antigravity 用 `plugins.json` 的 entries 直读源码，无需刷新；Grok 执行 `grok plugin update coding-flow` 重新复制；GitHub Copilot、DeepSeek Harness、opencode 和 Pi 的本地目录安装直读源码；Qwen Code 卸载重装；Qoder 执行 `qodercli plugins update coding-flow@coding-flow`；WorkBuddy 删掉缓存后重装；Claude Code 用 `--plugin-dir` 直接从目录加载。都不需要升版本。

推送 main 用 `npm run release`。它只能在 main 上、工作区干净、远端 main 没有本地没有的提交时执行，建 Release 用的是本机已登录的 GitHub CLI（`gh`）。执行时按仓库状态依次做四步，做完的跳过：

1. 有待发版的 changeset 就 `npm run version`，提交 `chore: 发布 vX.Y.Z`
2. 当前版本没有 tag 就打 `vX.Y.Z`
3. `git push --follow-tags origin main`
4. `CHANGELOG.md` 里有、远端有 tag、还没有 Release 的版本，从低到高逐个建 GitHub Release，标题 `vX.Y.Z`，说明取 `CHANGELOG.md` 里该版本的段落

没有待发版的 changeset 时不升版本，tag 和 Release 都不缺就只推送。中途失败会停在那一步，不回滚，修好后重新执行。`npm run release -- --dry-run` 只打印将要执行的步骤，不改任何东西。

推送 main 时 `pre-push` 检查三项：没有待发版的 changeset；当前版本有对应的 tag；从这个 tag 到现在，运行时文件没有未写 changeset 的改动。`npm run release` 在推送前已经升完版本、打好 tag，这三项会通过；直接 `git push` 被拦下时改用 `npm run release`。推送其他分支不检查。

## 约定

- 技能正文必须有 `name` 和 `description` 两个 frontmatter 字段，其他agent平台兼容字段可以存在。正文不出现宿主工具的变量，保证跨平台能用，也不出现角色名。
- 插件不含任何公司专属内容；公司规范放业务仓库自己的规则文件。
- 插件目录里不放符号链接：Codex 和 Grok 安装时不会把它带进副本，`npm run plugin:reload` 遇到符号链接会报错。
- 图的源文件和导出的 PNG 放在一起：`docs/assets/` 下的 `.html` 和 `.mmd` 直接改，改完重新导出；`docs/skills/assets/` 下的 `.drawio` 和 `docs/assets/readme-flow.drawio` 由 `docs/skills/assets/` 里的 `.py` 脚本生成，改图时改脚本，再重新生成和导出。封面图 `d1-cover.png` 没有源文件。
- 文档图片每张不超过 500KB，按 1000 字节算 1KB。导出后执行 `python3 .scripts/compress-doc-images.py <图片或目录>`，没超过的不动；结构图用默认方式，带渐变的图和插画加 `--method liq`，只想看会怎么压加 `--dry-run`。依赖 Pillow。
