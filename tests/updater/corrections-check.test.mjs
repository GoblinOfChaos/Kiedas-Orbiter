import test from 'node:test'
import assert from 'node:assert/strict'
import { buildIndex, checkList, extractLists, buildCorrectionsReport } from '../../scripts/updater/corrections-check.mjs'

const records = [
  { uniqueName: '/Lotus/A/Rifle', name: 'Soma' },
  { uniqueName: '/Lotus/A/Rifle2', name: 'Soma Prime' },
  { uniqueName: '/Lotus/B/Mod1', name: 'Serration' },
  { uniqueName: '/Lotus/B/Mod2', name: 'Serration' },
]

test('a key that is an official path is fine, a name with one match gets its path, a name with two is ambiguous, an unknown one is missing', () => {
  const index = buildIndex(records)
  const r = checkList(['/Lotus/A/Rifle', 'soma  prime', 'Serration', 'Gone Mod', '/Lotus/Old/Path'], index)
  assert.equal(r.total, 5)
  assert.deepEqual(r.ok, ['/Lotus/A/Rifle'])
  assert.deepEqual(r.nameOnly, [{ key: 'soma  prime', id: '/Lotus/A/Rifle2' }])
  assert.deepEqual(r.ambiguous, [{ key: 'Serration', ids: ['/Lotus/B/Mod1', '/Lotus/B/Mod2'] }])
  assert.deepEqual(r.missing, ['Gone Mod', '/Lotus/Old/Path'])
})

const recipeRecords = [
  { uniqueName: '/Lotus/W/Acceltra', name: 'Acceltra' },
  { uniqueName: '/Lotus/R/NanoSpores', name: 'Nano Spores' },
  { uniqueName: '/Lotus/W/AshPrime', name: 'Ash Prime' },
  { uniqueName: '/Lotus/P/AshPrimeNeuroptics', name: 'Ash Prime Neuroptics' },
]
const recipes = [
  { uniqueName: '/Lotus/Rec/AcceltraBP', resultType: '/Lotus/W/Acceltra', ingredients: [{ ItemType: '/Lotus/R/NanoSpores' }] },
  { uniqueName: '/Lotus/Rec/AshPrimeBP', resultType: '/Lotus/W/AshPrime', ingredients: [{ ItemType: '/Lotus/P/AshPrimeNeuroptics' }] },
]

test('item|part keys: the item must exist and the part must be one of its recipe ingredients or a named part; blueprint names resolve', () => {
  const index = buildIndex(recipeRecords, recipes)
  const r = checkList(['Acceltra|Nano Spores', 'Acceltra|Blueprint', 'Ash Prime|Neuroptics', 'Acceltra|Plutonium', 'Nope|Blueprint', 'Acceltra Blueprint'], index)
  assert.deepEqual(r.composite.map((c) => c.key), ['Acceltra|Nano Spores', 'Acceltra|Blueprint', 'Ash Prime|Neuroptics'])
  assert.deepEqual(r.partUnknown, [{ key: 'Acceltra|Plutonium', id: '/Lotus/W/Acceltra' }])
  assert.deepEqual(r.missing, ['Nope|Blueprint'])
  assert.deepEqual(r.nameOnly, [{ key: 'Acceltra Blueprint', id: '/Lotus/Rec/AcceltraBP' }])
})

test('game markup in official names is ignored, and a key naming a whole family of items counts as a family match', () => {
  const index = buildIndex([
    { uniqueName: '/Lotus/Arch/Amesha', name: '<ARCHWING> Amesha' },
    { uniqueName: '/Lotus/C/Verv1', name: 'Verv Shoulder Plates' },
    { uniqueName: '/Lotus/C/Verv2', name: 'Verv Chest Plate' },
    { uniqueName: '/Lotus/C/Tc', name: 'TennoCon 2017 Syandana' },
  ])
  const r = checkList(['Amesha', 'Verv', 'tennocon 2017', 'Concave'], index)
  assert.deepEqual(r.nameOnly, [{ key: 'Amesha', id: '/Lotus/Arch/Amesha' }])
  assert.deepEqual(r.family.map((f) => f.key), ['Verv', 'tennocon 2017'])
  assert.deepEqual(r.missing, ['Concave'])
})

test('lists are read from every hand-kept file by the way each is shaped', () => {
  const files = {
    'placeholder-exceptions.json': { _comment: 'x', items: [{ uniqueName: '/Lotus/A/Rifle', name: 'Soma' }] },
    'acquisition_overrides.json': { components: { '/Lotus/B/Mod1': 'text' }, mods: { Serration: 'text' }, rivens_general: { 0: 'R' } },
    'nightwave-always-available.json': { '/Lotus/B/Mod2': 'text' },
    'cosmetic-catalog-additions.json': { _comment: 'x', '/Lotus/A/Rifle2': { name: 'Soma Prime' } },
    'verified-routes.hand-added.json': { '/Lotus/A/Rifle': { routes: [] }, 'Basmu Blueprint': { routes: [] } },
  }
  const lists = extractLists(files)
  assert.deepEqual(Object.keys(lists).sort(), [
    'acquisition_overrides.components', 'acquisition_overrides.mods', 'cosmetic-catalog-additions',
    'nightwave-always-available', 'placeholder-exceptions', 'verified-routes.hand-added',
  ])
  assert.deepEqual(lists['placeholder-exceptions'], ['/Lotus/A/Rifle'])
  assert.deepEqual(lists['cosmetic-catalog-additions'], ['/Lotus/A/Rifle2'])
  assert.deepEqual(lists['verified-routes.hand-added'], ['/Lotus/A/Rifle', 'Basmu Blueprint'])
})

test('the report names missing hidden-on-purpose entries separately and says nothing when all is fine', () => {
  const index = buildIndex(records)
  const quiet = buildCorrectionsReport({ 'placeholder-exceptions': ['/Lotus/A/Rifle'] }, index)
  assert.equal(quiet.needsAttention, false)
  const loud = buildCorrectionsReport({ 'placeholder-exceptions': ['/Lotus/Gone'], 'acquisition_overrides.mods': ['Serration', 'Nope'] }, index)
  assert.equal(loud.needsAttention, true)
  assert.match(loud.text, /hidden-on-purpose/)
  assert.match(loud.text, /Gone/)
  assert.match(loud.text, /Nope/)
})

test('only notes that newly stopped matching are reported, and the first run reports none', async () => {
  const { diffMissing } = await import('../../scripts/updater/corrections-check.mjs')
  const results = { 'acquisition_overrides.mods': { missing: ['A', 'B'] }, 'placeholder-exceptions': { missing: ['/Lotus/H'] } }
  const first = diffMissing(results, null)
  assert.deepEqual(first.newlyMissing, [])
  assert.deepEqual(first.hiddenMissing, ['/Lotus/H'])
  assert.deepEqual(first.saved.sort(), ['acquisition_overrides.mods\tA', 'acquisition_overrides.mods\tB', 'placeholder-exceptions\t/Lotus/H'])
  const next = diffMissing({ 'acquisition_overrides.mods': { missing: ['A', 'B', 'C'] } }, ['acquisition_overrides.mods\tA'])
  assert.deepEqual(next.newlyMissing, [{ list: 'acquisition_overrides.mods', key: 'B' }, { list: 'acquisition_overrides.mods', key: 'C' }])
})
