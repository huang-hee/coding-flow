#!/usr/bin/env bash
# 用 Claude Code 自带的校验器检查清单，需要本机装了 claude
# validate 指向仓库根时只校验 marketplace.json 和插件组件，plugin.json 要单独指定才会校验
set -euo pipefail
cd "$(dirname "$0")/.."

claude plugin validate --strict .
claude plugin validate --strict .claude-plugin/plugin.json
