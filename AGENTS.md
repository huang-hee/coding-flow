# agents-workflow

多平台 agent 插件市场。仓库根目录的 `.claude-plugin/marketplace.json` 里存储Claude Code插件清单，插件在`plugins/<插件名>/`目录下。

## 目录

```text
agents-workflow/
├── .claude-plugin/
│   └── marketplace.json        # claude市场清单，市场名 agents-workflow，插件条目存储在plugins字段下
├── plugins/
│   ├── agent-dev-flow/         # 正式插件：开发流程
│   │   ├── .claude-plugin/
│   │   │   └── plugin.json     # claude插件清单，version 只写在这里
│   │   ├── skills/             # flow-commit、update-file、write-file
│   │   ├── code/
│   │   │   ├── index.ts        # 流程入口
│   │   │   ├── types/flow.ts   # flow.yaml 的类型定义
│   │   │   └── templates/      # flow.yaml 与五份文档模板
│   │   ├── hooks/              # 插件 hook 入口
│   │   ├── scripts/            # 插件用到的脚本
│   │   └── tests/              # 回归测试
│   └── learn/                  # Claude Code 练习插件，不面向使用者
│       ├── .claude-plugin/
│       │   └── plugin.json     # 插件清单，version 只写在这里
│       ├── skills/             # 参数注入、仅手动调用、! 注入脚本
│       ├── agents/             # code-improver 只读审查
│       ├── hooks/              # hooks.json 与 scripts/ 护栏脚本
│       ├── bin/                # echo-name，启用后进 Bash 的 PATH
│       ├── mcp/server.mjs      # 零依赖 MCP server
│       └── .mcp.json
├── docs/                       # 方案、流程定义、可行性报告
│   └── assets/                 # 配图与图的 HTML 源文件
├── README.md
├── .prettierrc.json
└── .editorconfig
```

## 命名

- 插件名用 kebab-case，且目录名、`plugin.json` 的 `name`、插件条目的 `name` 三处一致
- skill 的目录名和 frontmatter 的 `name` 一致
- 插件名发生更改，需要定义好`renames`字段，`renames`字段不知道如何定义查询文档

## 版本

- `version` 只写在 `plugin.json`，市场条目里不写
- 每次更新插件相关的文件，发布推送之前必须升插件版本，默认升 patch，新增技能、agent 或 hook 升 minor

## 改完插件要做的事

- 提交前执行 `node scripts/check.mjs`，必须通过

## 跨平台约定

- skill 的 frontmatter 只用 `name` 和 `description`
- 插件里不允许放任何团队或者用户个人专属内容，如团队工具使用、规范、API等等

## 文档

- 不写过程流水账，只写知识和结论，不写日期、版本号、改动记录
- 文档写完必须用户确认无误后才能提交推送
