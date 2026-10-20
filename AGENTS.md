# coding-flow

单插件市场：市场`coding-flow`只有 `coding-flow` 一个插件，插件根就是仓库根。除 `.git` 外整个仓库都会随插件分发给安装者。

## 目录

```text
coding-flow/
├── .claude-plugin/
│   ├── marketplace.json        # 市场清单，市场名 coding-flow，只有一个条目，source 为 "./"
│   └── plugin.json             # 插件清单，version 只写在这里
├── skills/                     # flow-commit、update-file、write-file
├── code/
│   ├── index.ts                # 流程入口
│   ├── types/flow.ts           # flow.yaml 的类型定义
│   └── templates/              # flow.yaml 与五份文档模板
├── hooks/                      # 插件 hook 入口
├── scripts/                    # 插件运行时用到的脚本
├── tests/                      # 回归测试
├── docs/                       # 方案、流程定义、可行性报告
│   └── assets/                 # 配图与图的 HTML 源文件
├── .scripts/                   # 仓库检查脚本，不属于插件功能
├── README.md
├── .prettierrc.json
└── .editorconfig
```

- 仓库根下的 `skills/`、`agents/`、`hooks/`、`bin/`、`.mcp.json` 等会被当成插件组件加载，不要用这些名字放与插件无关的内容
- 仓库自己的开发脚本放 `.scripts/`，插件运行时脚本放 `scripts/`

## 命名

- 插件名用 kebab-case，且 `plugin.json` 的 `name` 与市场条目的 `name` 一致
- skill 的目录名和 `SKILL.md` frontmatter 的 `name` 一致
- 插件名发生更改，需要定义好`renames`字段，`renames`字段不知道如何定义查询文档
- 增删技能时同步 README 的技能索引

## 版本

- `version` 只写在 `plugin.json`，格式 `x.y.z`，市场条目里不写
- 每次推送发布之前必须升插件版本，默认升 patch，新增技能、agent 或 hook 升 minor

## 提交前

- 每次提交由 `pre-commit` 自动执行下面两项
  - 提交前执行 `node .scripts/check.mjs`，必须通过
  - 本机安装了 Claude Cli 时，再执行 `bash .scripts/validate-claude.sh`，必须通过

## 同步后

- `clone` 后执行一次 `git config core.hooksPath .githooks`

## 跨平台约定

- skill 的 frontmatter 必须有 `name` 和 `description` 两个 frontmatter 字段，其他agent平台兼容字段可以存在
- 插件里不允许放任何团队或者用户个人专属内容，如团队工具使用、规范、API等等

## 文档

- 不写过程流水账，只写知识和结论，不写日期、版本号、改动记录
- 文档写完必须用户确认无误后才能提交推送
