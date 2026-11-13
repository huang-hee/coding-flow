#!/usr/bin/env node
// 从当前子会话的首条元数据匹配岗位；不维护跨调用状态或项目角色文件。
import { closeSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const roles = new Map(['tech-leader', 'pd-assistant', 'ui', 'engineer', 'tester', 'reviewer'].map((role) => [role.replaceAll('-', '_'), role]))
const maxContextBytes = 48 * 1024

// 只读取已落盘的首行，避免扫描整段会话或依赖派发工具完成的顺序。
function readMetadata(path) {
  if (typeof path !== 'string' || !path) throw new Error('缺少子会话 transcript_path')
  const fd = openSync(path, 'r')
  try {
    const chunks = []
    const buffer = Buffer.alloc(8192)
    for (let size = 0; size < 1024 * 1024;) {
      const count = readSync(fd, buffer, 0, buffer.length, null)
      if (!count) break
      const end = buffer.subarray(0, count).indexOf(10)
      chunks.push(Buffer.from(buffer.subarray(0, end < 0 ? count : end)))
      size += count
      if (end >= 0) return JSON.parse(Buffer.concat(chunks).toString('utf8'))
    }
    throw new Error('子会话首条记录不完整或过大')
  } finally {
    closeSync(fd)
  }
}

function context(event, text) {
  // 配合 additionalContextLimit: 0，职责完整送达；超限时拒绝注入而非截断。
  if (Buffer.byteLength(text, 'utf8') > maxContextBytes) throw new Error('角色与派发约定超过上下文上限')
  return { hookSpecificOutput: { hookEventName: event, additionalContext: text } }
}

export function roleHook(input) {
  const event = input?.hook_event_name
  if (event !== 'SessionStart' && event !== 'SubagentStart') return null
  let marked = false
  try {
    const dispatch = () => readFileSync(join(pluginRoot, 'adapters/codex/dispatch.md'), 'utf8').trim()
    if (event === 'SessionStart') return context(event, dispatch())

    const entry = readMetadata(input.transcript_path)
    const meta = entry.payload
    const source = meta?.source?.subagent?.thread_spawn
    if (entry.type !== 'session_meta' || !source) throw new Error('子会话元数据格式不受支持')
    if (!input.agent_id || !input.session_id || meta.id !== input.agent_id || meta.session_id !== input.session_id) {
      throw new Error('子会话与根会话身份不匹配')
    }
    if (!meta.parent_thread_id || meta.parent_thread_id !== source.parent_thread_id) throw new Error('直接父会话身份不匹配')
    if (typeof meta.agent_path !== 'string' || !meta.agent_path.startsWith('/root/') || meta.agent_path !== source.agent_path) {
      throw new Error('任务路径不匹配')
    }
    const taskName = meta.agent_path.split('/').at(-1)
    if (!taskName.startsWith('cf_')) return null
    marked = true
    const match = /^cf_(tech_leader|pd_assistant|ui|engineer|tester|reviewer)__([a-z0-9]+(?:_[a-z0-9]+)*)$/.exec(taskName)
    const role = match && roles.get(match[1])
    if (!role) throw new Error('未知岗位或无效任务标记')
    if (meta.forked_from_id != null) throw new Error('角色任务必须使用独立上下文，不能继承父会话历史')
    if (input.agent_type !== 'default' || (source.agent_role != null && source.agent_role !== 'default'))
      throw new Error('角色任务必须使用原生 default 子 agent')

    const markdown = readFileSync(join(pluginRoot, 'agents', `${role}.md`), 'utf8').replace(/\r\n/g, '\n')
    const asset = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(markdown)
    if (!asset || !new RegExp(`^name: ${role}$`, 'm').test(asset[1]) || !asset[2].trim()) throw new Error('角色文件的名称或正文无效')
    const identity = JSON.stringify({ role, task_name: taskName, agent_id: input.agent_id })
    return context(event, `coding-flow 角色加载标识：${identity}\n\n${asset[2].trim()}\n\n${dispatch()}`)
  } catch (error) {
    const reason = `coding-flow 角色适配失败：${error.message}`
    return {
      systemMessage: reason,
      ...(marked ? context(event, `${reason}。不执行本次角色任务，向主会话返回 coding-flow-role-unavailable 及原因。`) : {}),
    }
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const output = roleHook(JSON.parse(readFileSync(0, 'utf8')))
    if (output) console.log(JSON.stringify(output))
  } catch (error) {
    console.log(JSON.stringify({ systemMessage: `coding-flow hook 输入无效：${error.message}` }))
  }
}
