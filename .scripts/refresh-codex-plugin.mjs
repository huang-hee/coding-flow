#!/usr/bin/env node
// 通过原生安装器刷新已安装的本地插件；安装器的配置写入限制在临时 CODEX_HOME。
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  closeSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { refreshTimeoutMs, remainingTime, runWithRefreshLock } from './plugin-refresh-lock.mjs'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const pluginId = 'coding-flow@coding-flow'
const runtimePaths = [
  '.claude-plugin',
  '.codex-plugin',
  'roles',
  'skills',
  'scripts',
  'hooks',
  'mcp',
  'assets',
  'settings.json',
]

const fingerprint = (root) => {
  const hash = createHash('sha256')
  const records = []
  const visit = (relative) => {
    const path = join(root, relative)
    if (!existsSync(path)) return
    const stat = lstatSync(path)
    if (stat.isDirectory()) {
      for (const name of readdirSync(path).sort()) visit(join(relative, name))
    } else if (stat.isFile()) {
      records.push([relative, stat.mode & 0o777, readFileSync(path)])
    } else throw new Error(`插件资产不能是符号链接或特殊文件：${path}`)
  }
  for (const relative of runtimePaths) visit(relative)
  for (const [relative, mode, content] of records.sort((a, b) => a[0].localeCompare(b[0], 'en'))) {
    hash.update(JSON.stringify([relative, mode, content.length]))
    hash.update(content)
  }
  return hash.digest('hex')
}

// 只对简单、明确的查询命令直接跳过；复合命令和未知命令交给内容比较。
export const isReadOnlyBash = (command = '') => {
  if (/[;&|><`$()\n]/.test(command)) return false
  const words = command.trim().split(/\s+/)
  if (['pwd', 'ls', 'cat', 'head', 'tail', 'wc', 'rg', 'grep', 'stat'].includes(words[0])) return true
  return (
    words[0] === 'git' && ['status', 'diff', 'log', 'show', 'ls-files', 'rev-parse'].includes(words[1]) && !words.some((word) => word.startsWith('--output'))
  )
}

const refreshContext = () => {
  const codexHome = resolve(process.env.CODEX_HOME || join(homedir(), '.codex'))
  const marketCache = join(codexHome, 'plugins/cache/coding-flow')
  const pluginCache = join(marketCache, 'coding-flow')
  if (!existsSync(pluginCache)) return null
  const { version } = JSON.parse(readFileSync(join(repo, '.codex-plugin/plugin.json'), 'utf8'))
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Codex 插件版本必须是 x.y.z')
  const installedRoot = join(pluginCache, version)
  // 已迁移或移除的目录可能是安装缓存与源码之间唯一的差别。
  const hasObsoleteAssets = () =>
    ['templates', 'agents', 'adapters/codex'].some((path) => existsSync(join(installedRoot, path)) && !existsSync(join(repo, path)))
  const changed = () => !existsSync(installedRoot) || hasObsoleteAssets() || fingerprint(repo) !== fingerprint(installedRoot)
  return { marketCache, changed }
}

export const refreshInstalledCodexPlugin = async () => {
  const deadline = performance.now() + refreshTimeoutMs
  const context = refreshContext()
  if (!context || !context.changed()) return false
  // 不同路径指向同一安装缓存时也共用一把锁。
  const lockName = createHash('sha256').update(realpathSync(context.marketCache)).digest('hex')
  try {
    const output = runWithRefreshLock(join(tmpdir(), `coding-flow-plugin-${lockName}.flock`), deadline, fileURLToPath(import.meta.url))
    remainingTime(deadline)
    return JSON.parse(output).refreshed
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('本地插件刷新需要可用的 python3')
    throw new Error(`插件缓存刷新失败：${error.stderr?.toString().trim() || error.message}`)
  }
}

const refreshUnderLock = (lockFd, budget) => {
  if (!Number.isInteger(lockFd) || lockFd < 3 || !Number.isInteger(budget) || budget <= 0 || budget > refreshTimeoutMs || !fstatSync(lockFd).isFile()) {
    throw new Error('无效的插件刷新工作进程参数')
  }
  const deadline = performance.now() + budget
  let temporary
  try {
    const context = refreshContext()
    if (!context) return false
    const { marketCache, changed } = context
    // 等待期间可能已有其他调用完成刷新，持锁后重新检查。
    if (!changed()) return false
    let listing
    try {
      listing = JSON.parse(
        execFileSync('codex', ['plugin', 'list', '--marketplace', 'coding-flow', '--json'], {
          cwd: repo,
          encoding: 'utf8',
          timeout: remainingTime(deadline, 15000),
          killSignal: 'SIGKILL',
          stdio: ['ignore', 'pipe', 'pipe', lockFd],
        }),
      )
    } catch (error) {
      throw new Error(`无法读取 Codex 插件安装状态：${error.stderr?.toString().trim() || error.message}`)
    }
    const installed = listing.installed?.find(
      (item) =>
        item.pluginId === pluginId &&
        item.enabled &&
        item.source?.source === 'local' &&
        realpathSync(item.source.path) === realpathSync(repo) &&
        item.marketplaceSource?.sourceType === 'local' &&
        realpathSync(item.marketplaceSource.source) === realpathSync(repo),
    )
    if (!installed) return false

    // 临时配置仅注册本地市场，无登录信息。只有目标市场的缓存连接到真实目录，
    // 由原生安装器完成原子替换；enabled 写在临时配置中，不读取或回写真实配置文件。
    temporary = mkdtempSync(join(tmpdir(), 'coding-flow-plugin-refresh-'))
    mkdirSync(join(temporary, 'plugins/cache'), { recursive: true })
    symlinkSync(realpathSync(marketCache), join(temporary, 'plugins/cache/coding-flow'), 'dir')
    writeFileSync(join(temporary, 'config.toml'), `[marketplaces.coding-flow]\nsource_type = "local"\nsource = ${JSON.stringify(repo)}\n`, { mode: 0o600 })
    execFileSync('codex', ['plugin', 'add', pluginId, '--json'], {
      cwd: temporary,
      env: { ...process.env, CODEX_HOME: temporary },
      timeout: remainingTime(deadline, 30000),
      killSignal: 'SIGKILL',
      stdio: ['ignore', 'pipe', 'pipe', lockFd],
    })
    if (changed()) throw new Error('安装期间源文件发生变化或缓存不完整，下次刷新将重试')
    remainingTime(deadline)
    return true
  } finally {
    try {
      if (temporary) rmSync(temporary, { recursive: true, force: true })
    } finally {
      closeSync(lockFd)
    }
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2)
    const locked = args[0] === '--locked'
    if (locked ? args.length !== 3 : args.some((arg) => arg !== '--quiet')) throw new Error('用法：node .scripts/refresh-codex-plugin.mjs [--quiet]')
    const refreshed = locked ? refreshUnderLock(Number(args[1]), Number(args[2])) : await refreshInstalledCodexPlugin()
    if (!args.includes('--quiet')) console.log(JSON.stringify({ refreshed }))
  } catch (error) {
    console.error(`✘ ${error.message}`)
    process.exitCode = 1
  }
}
