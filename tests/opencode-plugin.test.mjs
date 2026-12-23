import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

// 宿主的编辑器接口只取入口用到的部分；update 在角色不存在时按宿主的默认值新建，和宿主的行为一致
const setup = async () => {
  const { default: plugin } = await import('../adapters/opencode/index.mjs')
  const skills = new Map()
  const agents = new Map()
  await plugin.setup({
    skill: {
      transform: async (edit) => edit({ get: (id) => skills.get(id), add: (skill) => skills.set(skill.id, skill) }),
    },
    agent: {
      transform: async (edit) =>
        edit({
          get: (id) => agents.get(id),
          update(id, update) {
            const agent = agents.get(id) ?? { id, name: id, mode: 'primary', hidden: false }
            update(agent)
            agent.id = id
            agents.set(id, agent)
          },
        }),
    },
  })
  return { plugin, skills, agents }
}

test('opencode 入口由 exports["./server"] 指向，入口和共享资产都在 files 里', async () => {
  const entry = manifest.exports?.['./server']
  assert.equal(typeof entry, 'string')
  assert.ok(existsSync(join(root, entry)))

  const packed = manifest.files.map((path) => path.replace(/^\.\//u, '').replace(/\/$/u, ''))
  for (const path of [entry.replace(/^\.\//u, ''), 'skills', 'roles']) {
    assert.ok(
      packed.some((item) => path === item || path.startsWith(`${item}/`)),
      `files 需要包含 ${path}`,
    )
  }

  const { plugin } = await setup()
  assert.equal(plugin.id, manifest.name)
  assert.equal(typeof plugin.setup, 'function')
})

test('opencode 入口把全部共享技能注册成带插件前缀的 ID', async () => {
  const { skills } = await setup()
  const skillDirs = readdirSync(join(root, 'skills'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  assert.deepEqual(
    [...skills.keys()].sort(),
    skillDirs.map((name) => `${manifest.name}:${name}`),
  )

  for (const skill of skills.values()) {
    assert.equal(skill.id, `${manifest.name}:${skill.name}`)
    assert.ok(skill.description.trim())
    assert.ok(isAbsolute(skill.path) && existsSync(skill.path))
    assert.ok(skill.content.length > 0)
    assert.ok(!skill.content.startsWith('---'))
    assert.ok(!('autoinvoke' in skill))
  }

  const startFlow = skills.get(`${manifest.name}:start-flow`)
  assert.ok(existsSync(join(dirname(startFlow.path), '../../roles/tech-leader.md')))
})

test('opencode 入口把全部共享角色注册成可派发的子代理', async () => {
  const { agents } = await setup()
  const roleNames = readdirSync(join(root, 'roles'))
    .filter((name) => name.endsWith('.md'))
    .map((name) => name.slice(0, -3))
    .sort()
  assert.equal(agents.size, roleNames.length)

  for (const name of roleNames) {
    const agent = [...agents.values()].find((item) => item.id === name || item.id === `${manifest.name}:${name}`)
    assert.ok(agent, `缺少角色 ${name}`)
    assert.equal(agent.mode, 'subagent')
    assert.ok(agent.description?.trim())
    const body = agent.system ?? agent.instructions
    assert.ok(typeof body === 'string' && body.length > 0 && !body.startsWith('---'))
  }
})
