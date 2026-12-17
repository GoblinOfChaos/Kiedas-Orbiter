import test from 'node:test'
import assert from 'node:assert/strict'
import { planMoves, applyMoves, changedItems, moveSafely } from '../../scripts/updater/move-corrections.mjs'
import { overrideTextFor } from '../../src/lib/overrideLookup.js'

const records = [
  { uniqueName: '/Lotus/M/Serration', name: 'Serration' },
  { uniqueName: '/Lotus/M/Hornet', name: 'Hornet Strike' },
  { uniqueName: '/Lotus/Skin/FollieA', name: 'Follie' },
  { uniqueName: '/Lotus/Card/FollieB', name: 'Follie' },
  { uniqueName: '/Lotus/C/Grimoire', name: 'Grimoire' },
]
const overrides = () => ({
  mods: { Serration: 'ser', 'Hornet Strike': 'hor', Gone: 'x' },
  components: { Follie: 'follie', Grimoire: 'grim', 'Soma|Blueprint': 'bp', '/Lotus/C/Grimoire': 'already' },
  rivens_general: { 0: 'R' },
})

test('only names with exactly one item in the whole catalog move; pair keys, rivens, shared names and unknown names stay', () => {
  const plan = planMoves(overrides(), records)
  assert.deepEqual(plan.map((m) => [m.section, m.key, m.id]).sort(), [
    ['components', 'Grimoire', '/Lotus/C/Grimoire'],
    ['mods', 'Hornet Strike', '/Lotus/M/Hornet'],
    ['mods', 'Serration', '/Lotus/M/Serration'],
  ])
})

test('a note saved under a different spelling (case) never showed, so it is not moved and not brought to life', () => {
  const ov = { mods: { serration: 'dead note' }, components: {} }
  assert.deepEqual(planMoves(ov, records), [])
})

test('applying a move puts the note under the path and removes the name; an existing path note is never overwritten', () => {
  const ov = overrides()
  const out = applyMoves(ov, planMoves(ov, records))
  assert.equal(out.mods['/Lotus/M/Serration'], 'ser')
  assert.equal(out.mods.Serration, undefined)
  assert.equal(out.components['/Lotus/C/Grimoire'], 'already')
  assert.equal(out.components.Grimoire, 'grim', 'a note whose path already has a different note stays under its name')
  assert.deepEqual(out.rivens_general, { 0: 'R' })
  assert.equal(ov.mods.Serration, 'ser', 'the input is not changed')
})

test('every item gets the same note before and after; a move that changes one is put back', () => {
  const ov = overrides()
  const moved = moveSafely(ov, records)
  assert.deepEqual(changedItems(ov, moved.overrides, records), [])
  // A catalog item the plan could not know about: it reads the old name key, so that move must be reverted.
  const extra = [...records, { uniqueName: '/Lotus/Other/Serration', name: 'Serration' }]
  const moved2 = moveSafely(ov, records, [{ dropIndexKey: '/Lotus/Other/Serration', displayName: 'Serration' }])
  assert.equal(moved2.overrides.mods.Serration, 'ser')
  assert.ok(moved2.reverted.some((r) => r.key === 'Serration'))
  assert.equal(overrideTextFor(moved2.overrides, { dropIndexKey: '/Lotus/Other/Serration', displayName: 'Serration' }), 'ser')
  assert.ok(extra.length === 6)
})
