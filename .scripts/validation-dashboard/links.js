;(() => {
  'use strict'
  const key = (kind, ...parts) => 'v2:' + kind + ':' + encodeURIComponent(JSON.stringify(parts))
  const sceneKey = (scene) => 'v2:scene:' + scene
  const roundKey = (r) => key('round', r.scene, r.round, r.model)
  const runKey = (r) => key('run', r.scene, r.round, r.model, r.arm)
  function resolveLink(hash, scenarios, runs, reservedIds = new Set()) {
    if (!hash || reservedIds.has(hash)) return null
    const current = new Map(), legacy = new Map()
    function add(canonical, alias, target) {
      current.set(canonical, target)
      if (alias == null) return
      if (!legacy.has(alias)) legacy.set(alias, new Map())
      legacy.get(alias).set(canonical, target)
    }
    for (const { id } of scenarios) add(sceneKey(id), id, { kind: 'scene', scene: id })
    for (const run of runs) {
      let oldRound
      try { oldRound = run.scene + '-R' + run.round + '-' + encodeURIComponent(run.model) } catch { /* malformed UTF-16 has no legacy URL */ }
      add(roundKey(run), oldRound, { kind: 'round', scene: run.scene, run })
      add(runKey(run), oldRound == null ? null : oldRound + '-' + run.arm, { kind: 'run', scene: run.scene, run })
    }
    if (hash.startsWith('v2:')) return current.get(hash) ?? null
    const candidates = legacy.get(hash)
    return candidates?.size === 1 ? candidates.values().next().value : null
  }
  const api = { sceneKey, roundKey, runKey, resolveLink }
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  else window.validationLinks = api
})()
