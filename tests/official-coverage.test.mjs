import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { classifyOfficialEntries, FLAVOUR_RULES } from '../scripts/lib/official-coverage.mjs'
import { FLAVOUR_EXTRA_GROUPS } from '../src/lib/flavourExtraGroups.js'

test('catalog matches precede rules and exclusions, including StoreItems paths', () => {
  const result = classifyOfficialEntries({
    table: 'ExportWeapons',
    entries: { '/Lotus/StoreItems/Weapons/Shown': {}, '/Lotus/Weapons/Rule': {}, '/Lotus/StoreItems/Weapons/Hidden': {}, '/Lotus/Weapons/Gap': { name: 'Gap' } },
    shownKeys: new Set(['/lotus/weapons/shown']),
    rules: [{ prefix: '/lotus/storeitems/weapons/shown', screen: 'Other' }, { prefix: '/lotus/weapons/rule', screen: 'Rule' }],
    notItems: { items: [{ uniqueName: '/Lotus/Weapons/Shown', reason: 'ignored' }, { uniqueName: '/Lotus/Weapons/Hidden', reason: 'hidden' }] },
  })
  assert.equal(result.shown[0].screen, 'Inventory')
  assert.equal(result.shown[1].screen, 'Rule')
  assert.equal(result.notItem[0].reason, 'hidden')
  assert.equal(result.gaps[0].uniqueName, '/Lotus/Weapons/Gap')
})

test('unnamed entries and names already shown follow the item-table priority', () => {
  const result = classifyOfficialEntries({
    table: 'ExportCustoms',
    entries: {
      '/shown': {}, '/rule': {}, '/hidden': {}, '/base': {}, '/nameless': {},
      '/duplicate': { name: '/name/duplicate' }, '/gap': { name: 'New item' },
    },
    shownKeys: new Set(['/shown']),
    shownNames: new Set(['existing item', 'new item base']),
    dict: { '/name/duplicate': 'Existing Item' },
    rules: [{ prefix: '/rule', screen: 'Rule' }],
    notItems: { items: [{ uniqueName: '/hidden', reason: 'hidden' }] },
    baseAppearance: new Set(['/base']),
  })
  assert.equal(result.nameless.length, 1)
  assert.equal(result.nameless[0].uniqueName, '/nameless')
  assert.equal(result.nameless[0].reason, 'no display name')
  assert.equal(result.counts.nameless, 1)
  assert.equal(result.shown[0].screen, 'Inventory')
  assert.equal(result.shown[1].screen, 'Rule')
  assert.equal(result.shown[2].screen, 'shown under another record')
  assert.equal(result.notItem.length, 2)
  assert.equal(result.gaps.length, 1)
  assert.equal(result.gaps[0].uniqueName, '/gap')
})

test('flavour and item tables without a catalog keep their earlier treatment', () => {
  for (const args of [{ table: 'ExportFlavour', shownKeys: new Set() }, { table: 'ExportRecipes' }]) {
    const result = classifyOfficialEntries({ ...args, entries: { '/unnamed': {}, '/named': { name: 'Shown' } }, shownNames: new Set(['shown']) })
    assert.equal(result.gaps.length, 2)
    assert.equal(result.nameless.length, 0)
  }
})

test('classifies every fixture entry exactly once', () => {
  const entries = { '/a/one': {}, '/b/two': {}, '/c/three': {}, '/d/four': {}, '/e/five': {} }
  const result = classifyOfficialEntries({ table: 'Example', entries, rules: [{ prefix: '/a/', screen: 'A' }, { prefix: '/b/', screen: 'B' }], notItems: { items: [{ uniqueName: '/c/three', reason: 'Example', decidedBy: 'test', date: '2026-01-01' }] } })
  assert.equal(result.shown.length, 2)
  assert.equal(result.notItem.length, 1)
  assert.equal(result.notItem[0].reason, 'Example')
  assert.equal(result.gaps.length, 2)
  assert.equal(result.counts.shown + result.counts.notItem + result.counts.gaps, 5)
})

test('classifies real flavour entries: landing craft ornaments and emotes are shown', () => {
  const data = JSON.parse(fs.readFileSync(path.join(process.env.PREVIEW_DATA_DIR, 'export/combined_export_cache.json'), 'utf8'))
  const result = classifyOfficialEntries({ table: 'ExportFlavour', entries: data.ExportFlavour, rules: FLAVOUR_RULES, notItems: { items: [] } })
  const liset = Object.keys(data.ExportFlavour).filter(key => key.toLowerCase().startsWith('/lotus/upgrades/skins/liset/'))
  const emotes = Object.keys(data.ExportFlavour).filter(key => key.startsWith('/Lotus/Types/Items/Emotes/'))
  const gaps = new Set(result.gaps.map(item => item.uniqueName))
  const shown = new Set(result.shown.map(item => item.uniqueName))
  assert.ok(liset.length >= 80) // the saved official data can change; was 85, now 84 after the data refresh
  assert.equal(liset.filter(key => gaps.has(key)).length, 0) // the reader now shows them
  assert.ok(emotes.length > 0)
  assert.equal(emotes.filter(key => !shown.has(key)).length, 0)
  assert.equal(result.counts.shown + result.counts.notItem + result.counts.gaps, Object.keys(data.ExportFlavour).length)
  for (const group of FLAVOUR_EXTRA_GROUPS) {
    assert.equal(result.gaps.filter(item => item.uniqueName.toLowerCase().startsWith(group.prefix)).length, 0, group.prefix)
  }
})
