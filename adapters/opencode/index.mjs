import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PLUGIN_ID = 'coding-flow'
const SKILLS_ROOT = fileURLToPath(new URL('../../skills/', import.meta.url))
const ROLES_ROOT = fileURLToPath(new URL('../../roles/', import.meta.url))

const unquote = (raw) => {
  const value = raw.trim()
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replaceAll("''", "'")
  }
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try {
      return JSON.parse(value)
    } catch {
      return value.slice(1, -1)
    }
  }
  return value
}

const parseMarkdown = (raw) => {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  if (frontmatter === null) throw new Error('missing YAML frontmatter')

  const fields = {}
  for (const line of frontmatter[1].split(/\r?\n/)) {
    if (line.trim() === '' || line.trimStart().startsWith('#') || /^\s/u.test(line)) continue
    const colon = line.indexOf(':')
    if (colon < 1) continue
    fields[line.slice(0, colon).trim()] = unquote(line.slice(colon + 1))
  }

  if (typeof fields.name !== 'string' || fields.name === '') throw new Error('name must not be empty')
  if (typeof fields.description !== 'string' || fields.description === '') throw new Error('description must not be empty')
  return { fields, body: raw.slice(frontmatter[0].length).trimStart() }
}

const report = (file, error) => {
  console.error(`coding-flow: cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`)
}

const readSkills = async () => {
  const entries = await readdir(SKILLS_ROOT, { withFileTypes: true })
  const skills = []
  for (const entry of entries.filter((item) => item.isDirectory()).sort((left, right) => left.name.localeCompare(right.name))) {
    const path = join(SKILLS_ROOT, entry.name, 'SKILL.md')
    try {
      const { fields, body } = parseMarkdown(await readFile(path, 'utf8'))
      if (fields.name !== entry.name) throw new Error(`name must match its directory "${entry.name}"`)
      skills.push({
        id: `${PLUGIN_ID}:${fields.name}`,
        name: fields.name,
        description: fields.description,
        ...(fields['disable-model-invocation'] === 'true' ? { autoinvoke: false } : {}),
        path,
        content: body,
      })
    } catch (error) {
      report(`skills/${entry.name}/SKILL.md`, error)
    }
  }
  return skills
}

const readRoles = async () => {
  const entries = await readdir(ROLES_ROOT, { withFileTypes: true })
  const roles = []
  for (const entry of entries.filter((item) => item.isFile() && item.name.endsWith('.md')).sort((left, right) => left.name.localeCompare(right.name))) {
    try {
      const { fields, body } = parseMarkdown(await readFile(join(ROLES_ROOT, entry.name), 'utf8'))
      if (`${fields.name}.md` !== entry.name) throw new Error(`name must match its file "${entry.name}"`)
      roles.push({ name: fields.name, description: fields.description, body })
    } catch (error) {
      report(`roles/${entry.name}`, error)
    }
  }
  return roles
}

// ID 带插件前缀：update 遇到已有的 ID 会改那一份，裸名会改到用户自己的同名角色
// 正文放 instructions：system 会整段替换宿主的基础提示词，工具用法说明也跟着没了
const defineRole = (editor, role) => {
  const id = `${PLUGIN_ID}:${role.name}`
  editor.update(id, (agent) => {
    agent.name = id
    agent.description = role.description
    agent.mode = 'subagent'
    agent.instructions = role.body
  })
}

// setup 里抛错会让宿主禁用整个插件，回调里抛错同样如此，所以读取和注册都按条目各自兜住
async function setup(ctx) {
  const skills = await readSkills().catch((error) => (report('skills/', error), []))
  const roles = await readRoles().catch((error) => (report('roles/', error), []))

  await ctx.skill.transform((editor) => {
    for (const skill of skills) {
      try {
        if (!editor.get(skill.id)) editor.add(skill)
      } catch (error) {
        report(`skill ${skill.id}`, error)
      }
    }
  })

  await ctx.agent.transform((editor) => {
    for (const role of roles) {
      try {
        defineRole(editor, role)
      } catch (error) {
        report(`role ${role.name}`, error)
      }
    }
  })
}

export default { id: PLUGIN_ID, setup }
