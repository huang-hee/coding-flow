import { readFile, readdir } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'coding-flow-skills'
export const inject = ['skills']

const SKILLS_ROOT = fileURLToPath(new URL('../../skills/', import.meta.url))
const PROVIDER = 'coding-flow'
const BUNDLED_RANK = 600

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

const parseBoolean = (value, key, fallback) => {
  if (value === undefined || value === '') return fallback
  if (['true', 'yes', 'on', '1'].includes(value.toLowerCase())) return true
  if (['false', 'no', 'off', '0'].includes(value.toLowerCase())) return false
  throw new Error(`${key} must be a YAML boolean`)
}

const parseSkill = (raw) => {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  if (frontmatter === null) throw new Error('missing YAML frontmatter')

  const fields = {}
  const lines = frontmatter[1].split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (line.trim() === '' || line.trimStart().startsWith('#') || /^\s/u.test(line)) continue
    const colon = line.indexOf(':')
    if (colon < 1) continue
    const key = line.slice(0, colon).trim()
    let value = line.slice(colon + 1).trim()
    const blockStyle = /^([|>])[+-]?$/u.exec(value)?.[1]
    if (blockStyle !== undefined) {
      const block = []
      while (index + 1 < lines.length && (lines[index + 1].trim() === '' || /^\s/u.test(lines[index + 1]))) {
        index += 1
        block.push(lines[index])
      }
      const indents = block.filter((entry) => entry.trim() !== '').map((entry) => /^\s*/u.exec(entry)[0].length)
      const indent = indents.length === 0 ? 0 : Math.min(...indents)
      const stripped = block.map((entry) => entry.slice(Math.min(indent, entry.length)))
      value = blockStyle === '|' ? stripped.join('\n').trimEnd() : stripped.join(' ').replace(/\s+/gu, ' ').trim()
    } else {
      value = unquote(value)
    }
    fields[key] = value
  }

  const name = fields.name
  const description = fields.description
  if (typeof name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(name)) {
    throw new Error('name must be kebab-case')
  }
  if (typeof description !== 'string' || description.trim() === '') {
    throw new Error('description must not be empty')
  }

  return {
    name,
    description,
    whenToUse: fields.whenToUse ?? fields.when_to_use,
    invocation: {
      modelInvocable: !parseBoolean(fields['disable-model-invocation'], 'disable-model-invocation', false),
      userInvocable: parseBoolean(fields['user-invocable'], 'user-invocable', true),
    },
    content: raw.slice(frontmatter[0].length).trimStart(),
  }
}

const toPosix = (path) => path.split(sep).join('/')

export function apply(ctx) {
  const reported = new Set()
  const report = (file, error) => {
    const message = `coding-flow: cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`
    if (reported.has(message)) return
    reported.add(message)
    ctx.logger.warn(message)
  }

  const readSkill = async (directory, skillName, signal) => {
    const file = join(directory, 'SKILL.md')
    const raw = await readFile(file, { encoding: 'utf8', signal })
    const skill = parseSkill(raw)
    if (skill.name !== skillName) throw new Error(`name must match its directory "${skillName}"`)
    return { file, skill }
  }

  ctx.skills.registerProvider(() => ({
    name: PROVIDER,
    async list(options) {
      const signal = options?.signal
      if (signal?.aborted) return []
      const entries = await readdir(SKILLS_ROOT, { withFileTypes: true })
      const candidates = []
      for (const entry of entries.filter((item) => item.isDirectory()).sort((left, right) => left.name.localeCompare(right.name))) {
        const directory = join(SKILLS_ROOT, entry.name)
        try {
          const { file, skill } = await readSkill(directory, entry.name, signal)
          candidates.push({
            name: skill.name,
            description: skill.description,
            ...(skill.whenToUse === undefined ? {} : { whenToUse: skill.whenToUse }),
            invocation: skill.invocation,
            source: 'bundled',
            provider: PROVIDER,
            rank: BUNDLED_RANK,
            locator: file,
            path: file,
            resourceBase: { kind: 'directory', path: toPosix(directory) },
          })
        } catch (error) {
          if (signal?.aborted) throw error
          report(entry.name, error)
        }
      }
      return candidates
    },
    async get(candidate, options) {
      const signal = options?.signal
      try {
        const raw = await readFile(candidate.locator, { encoding: 'utf8', signal })
        const skill = parseSkill(raw)
        const { rank: _rank, locator: _locator, ...summary } = candidate
        return { ...summary, description: skill.description, invocation: skill.invocation, content: skill.content }
      } catch (error) {
        if (signal?.aborted) throw error
        report(candidate.name, error)
        return undefined
      }
    },
  }))
}
