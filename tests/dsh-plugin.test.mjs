import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

const registerProvider = async () => {
  const module = await import('../adapters/dsh/index.mjs')
  let provider
  module.apply({
    logger: { warn() {} },
    skills: {
      registerProvider(factory) {
        provider = factory({ invalidate() {}, signal: new AbortController().signal })
      },
    },
  })
  return provider
}

test('DSH bundle 声明指向可读的 patch、入口、图标与 locale', () => {
  assert.equal(manifest.dsh?.manifestVersion, 1)
  assert.match(manifest.engines?.dsh ?? '', /^\^0\.3\.0-rc\.4 \|\| \^0\.4\.0-rc\.1$/u)

  const patches = [manifest.dsh?.bundle?.patch].flat()
  assert.ok(patches.length > 0 && patches.every((path) => typeof path === 'string'))
  const rows = patches.flatMap((path) => {
    const parsed = parseYaml(readFileSync(join(root, path), 'utf8'))
    return (Array.isArray(parsed) ? parsed : []).flatMap((entry) => (Array.isArray(entry?.insert) ? entry.insert : []))
  })
  assert.ok(rows.some((row) => row?.name === manifest.name), 'DSH bundle 需要发布自身作为插件行')

  for (const path of [manifest.exports?.['.'], manifest.exports?.['./icon'], manifest.exports?.['./package.json']]) {
    assert.equal(typeof path, 'string')
    assert.ok(existsSync(join(root, path)))
  }
  assert.ok(statSync(join(root, manifest.exports['./icon'])).size <= 256 * 1024)
  for (const language of ['en', 'zh']) {
    const locale = JSON.parse(readFileSync(join(root, 'locale', `${language}.json`), 'utf8'))
    assert.ok(locale.meta?.title)
    assert.ok(locale.meta?.description)
  }
})

test('DSH 技能提供者列出并加载全部共享技能', async () => {
  const provider = await registerProvider()
  assert.equal(provider.name, 'coding-flow')

  const candidates = await provider.list({})
  const skillDirs = readdirSync(join(root, 'skills'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  assert.deepEqual(candidates.map((candidate) => candidate.name).sort(), skillDirs)

  for (const candidate of candidates) {
    assert.ok(candidate.description.trim())
    assert.equal(candidate.source, 'bundled')
    assert.equal(candidate.provider, 'coding-flow')
    assert.equal(candidate.rank, 600)
    assert.ok(existsSync(candidate.locator))
    assert.equal(candidate.resourceBase.kind, 'directory')
    assert.ok(existsSync(candidate.resourceBase.path))
  }

  const startFlow = candidates.find((candidate) => candidate.name === 'start-flow')
  const definition = await provider.get(startFlow, {})
  assert.equal(definition.name, 'start-flow')
  assert.ok(definition.content.length > 0)
  assert.ok(!definition.content.startsWith('---'))
  assert.ok(!('rank' in definition))
  assert.ok(!('locator' in definition))
  assert.ok(existsSync(join(definition.resourceBase.path, '../../roles/tech-leader.md')))
})
