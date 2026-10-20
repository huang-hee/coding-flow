#!/usr/bin/env node
// 检查市场清单与插件清单是否一致，只依赖 Node，不依赖任何 agent 平台。
// 本仓库是单插件市场：市场只有一个条目，source 为 "./"，插件清单 .claude-plugin/plugin.json 就在仓库根。
// 只读不写：发现问题全部列出后以退出码 1 结束，全部通过时退出码 0。平台自己的清单校验见 validate-*.sh。

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// 仓库根：本脚本在 .scripts/ 下，往上一级。不用 process.cwd()，从任何目录执行结果都一样
const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
const kebab = /^[a-z0-9]+(-[a-z0-9]+)*$/
const semver = /^\d+\.\d+\.\d+$/
// 先收集所有问题再统一报告，一次运行就能看到全部错误
const errors = []

// 解析失败时记一条错误并返回 undefined，调用方用 ?. 跳过后续检查
const readJson = (rel) => {
  try {
    return JSON.parse(readFileSync(join(repo, rel), 'utf8'))
  } catch (e) {
    errors.push(`${rel}：${e.message}`)
  }
}

const market = readJson('.claude-plugin/marketplace.json')
const plugin = readJson('.claude-plugin/plugin.json')
const entries = market?.plugins ?? []

if (market && entries.length !== 1) errors.push(`marketplace.json：应只有一个插件条目，现在有 ${entries.length} 个`)

const [entry] = entries
if (entry) {
  if (entry.source !== './') errors.push(`marketplace.json：条目 source 应为 "./"，现在是 ${JSON.stringify(entry.source)}`)
  if ('version' in entry) errors.push('marketplace.json：version 只写在 plugin.json，条目里不写')
  if (plugin && entry.name !== plugin.name) errors.push(`marketplace.json：条目 name "${entry.name}" 与 plugin.json 的 "${plugin.name}" 不一致`)
}

if (plugin) {
  if (!kebab.test(plugin.name ?? '')) errors.push(`plugin.json：name "${plugin.name}" 不是 kebab-case`)
  if (!semver.test(plugin.version ?? '')) errors.push(`plugin.json：version 必须是 x.y.z，现在是 ${JSON.stringify(plugin.version)}`)
}

// 用 exitCode 而不是 process.exit()：stderr 接管道时是异步写，立即退出可能截断输出
if (errors.length) {
  console.error(errors.map((e) => `✘ ${e}`).join('\n'))
  process.exitCode = 1
} else {
  console.log(`✔ ${plugin.name}@${plugin.version}：市场清单与插件清单一致`)
}
