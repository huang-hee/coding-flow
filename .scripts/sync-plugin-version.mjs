#!/usr/bin/env node
// 把 package.json 的版本号同步进各平台的插件清单。
// 只替换 version，保留原有格式；提交前由 check.mjs 检查一致性。
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// 仓库根：本脚本在 .scripts/ 下，往上一级
const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
const manifests = [
  '.claude-plugin/plugin.json',
  '.codex-plugin/plugin.json',
  '.antigravity-plugin/plugin.json',
  '.cursor-plugin/plugin.json',
  '.grok-plugin/plugin.json',
  '.github/plugin/plugin.json',
]

// 解构取出 version 字段
const { version } = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'))

// 匹配 "version": "旧值"：\s* 容忍冒号前后的空白，捕获组 head 是值之前的部分，替换时原样保留
const pattern = /("version"\s*:\s*")[^"]*"/
// 用函数而不是 `$1${version}"` 做替换：版本号以数字开头时，"$1" 和后面的数字会连成 "$10" 这类写法，含义不确定
for (const manifest of manifests) {
  const pluginPath = join(repo, manifest)
  const source = readFileSync(pluginPath, 'utf8')
  const next = source.replace(pattern, (_, head) => `${head}${version}"`)
  // 写回前解析，确认替换的是顶层版本号。
  if (JSON.parse(next).version !== version) {
    console.error(`✘ ${manifest}：没能把顶层 version 改成 ${version}，请手动检查文件`)
    process.exitCode = 1
  } else if (next !== source) {
    writeFileSync(pluginPath, next)
    console.log(`✔ ${manifest} 的 version 已同步为 ${version}`)
  }
}
