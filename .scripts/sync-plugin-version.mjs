#!/usr/bin/env node
// 把 package.json 的版本号同步进 .claude-plugin/plugin.json。
// changesets 只改 package.json，Claude Code 只读 plugin.json，所以 npm run version 在 changeset version 之后接着跑本脚本。
// 只替换 "version" 的值，不重写整个文件，保留原有的键顺序、缩进和换行。两处是否一致由 check.mjs 在提交前检查。
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// 仓库根：本脚本在 .scripts/ 下，往上一级
const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
const pluginPath = join(repo, '.claude-plugin/plugin.json')

// 解构取出 version 字段
const { version } = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'))
const source = readFileSync(pluginPath, 'utf8')

// 匹配 "version": "旧值"：\s* 容忍冒号前后的空白，捕获组 head 是值之前的部分，替换时原样保留
const pattern = /("version"\s*:\s*")[^"]*"/
// 用函数而不是 `$1${version}"` 做替换：版本号以数字开头时，"$1" 和后面的数字会连成 "$10" 这类写法，含义不确定
const next = source.replace(pattern, (_, head) => `${head}${version}"`)

// 写回前再解析一次：没找到字段、或者第一个匹配到的是嵌套对象里的 "version"，顶层版本号都对不上
if (JSON.parse(next).version !== version) {
  console.error('✘ .claude-plugin/plugin.json：没能把顶层 version 改成 ' + version + '，请手动检查文件')
  process.exitCode = 1
} else {
  writeFileSync(pluginPath, next)
  console.log(`✔ plugin.json 的 version 已同步为 ${version}`)
}
