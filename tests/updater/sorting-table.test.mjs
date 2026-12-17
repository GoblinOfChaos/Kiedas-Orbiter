import test from 'node:test'
import assert from 'node:assert/strict'
import { pickPlace, learnTable, placeEntry, learnLabels, matchKindRule } from '../../scripts/updater/sorting-table.mjs'

// Official labels: parent and list learned from items the app already places.
const known = (n, parent, list = 'ExportResources') => ({ uniqueName: `/Lotus/Known/Folder/Deep/Item${n}`, parent, list })
const labelTable = learnTable([0, 1, 2, 3].map((n) => [`/Lotus/Known/Folder/Deep/Item${n}`, 'resources']))
const labelRecords = [0, 1, 2, 3].map((n) => known(n, '/Lotus/Types/Items/SongItem', 'ExportSongs'))

test('learnLabels learns a place per official parent and list when clear', () => {
  const labels = learnLabels(labelRecords, labelTable)
  assert.equal(labels.parents['/lotus/types/items/songitem'], 'resources')
  assert.equal(labels.lists.ExportSongs, 'resources')
})

test('learnLabels needs at least 3 placed items and 90% agreement', () => {
  const two = learnLabels(labelRecords.slice(0, 2), labelTable)
  assert.equal(two.parents['/lotus/types/items/songitem'], undefined)
  const mixedTable = learnTable([[labelRecords[0].uniqueName, 'resources'], [labelRecords[1].uniqueName, 'resources'], [labelRecords[2].uniqueName, 'cosmetics:Glyph'], [labelRecords[3].uniqueName, 'parts']])
  assert.equal(learnLabels(labelRecords, mixedTable).parents['/lotus/types/items/songitem'], null)
})

test('a new item in an unknown folder is placed by its official parent, then its list', () => {
  const labels = learnLabels(labelRecords, labelTable)
  const byParent = placeEntry(labelTable, '/Lotus/Brand/New/Place/Song9', { labels, record: { parent: '/Lotus/Types/Items/SongItem', list: 'Other' } })
  assert.deepEqual(byParent, { place: 'resources', rule: 'parent' })
  const byList = placeEntry(labelTable, '/Lotus/Brand/New/Place/Song9', { labels, record: { parent: null, list: 'ExportSongs' } })
  assert.deepEqual(byList, { place: 'resources', rule: 'list' })
  assert.deepEqual(placeEntry(labelTable, '/Lotus/Brand/New/Place/Song9', { labels, record: { list: 'Nope' } }), { place: 'unsorted', rule: 'unsorted' })
})

// Owner decisions for whole kinds.
const focusRule = [{ match: '/lotus/upgrades/focus/*/', place: 'hidden', why: 'Focus upgrades stay hidden' }]

test('matchKindRule matches whole kinds, with * standing for one folder', () => {
  assert.equal(matchKindRule(focusRule, '/Lotus/Upgrades/Focus/Tactic/Active/NewThing')?.place, 'hidden')
  assert.equal(matchKindRule(focusRule, '/Lotus/Upgrades/Focus/BrandNewSchool/Thing')?.place, 'hidden')
  assert.equal(matchKindRule(focusRule, '/Lotus/Upgrades/Focus/AttackLens'), null)
})

test('an owner kind decision beats learned guesses but never an item the app already shows', () => {
  const table = learnTable([['/Lotus/Upgrades/Focus/AttackLens', 'resources'], ...[1, 2, 3, 4].map((n) => [`/Lotus/Upgrades/Focus/Ward/Active/A${n}`, 'resources'])])
  assert.deepEqual(placeEntry(table, '/Lotus/Upgrades/Focus/AttackLens', { kindRules: focusRule }), { place: 'resources', rule: 'exact' })
  assert.deepEqual(placeEntry(table, '/Lotus/Upgrades/Focus/Ward/Active/New', { kindRules: focusRule }), { place: 'hidden', rule: 'kind-rule' })
})

test('pickPlace skips summary lists and foundry lists', () => {
  assert.equal(pickPlace([{ list: 'all' }, { list: 'weapons' }, { list: 'primary' }]), 'primary')
  assert.equal(pickPlace([{ list: 'foundry_primary_catalog' }, { list: 'craftable' }, { list: 'primary' }]), 'primary')
})

test('pickPlace sends items only the Foundry lists to foundry', () => {
  assert.equal(pickPlace([{ list: 'craftable' }, { list: 'all' }]), 'foundry')
  assert.equal(pickPlace([{ list: 'craftable' }, { list: 'foundry_primary_catalog' }]), 'foundry_primary_catalog')
  assert.equal(pickPlace([{ list: 'all' }]), null)
})

test('pickPlace uses the mod type for mods', () => {
  assert.equal(pickPlace([{ list: 'mods_catalog', category: 'Primary' }]), 'mods:Primary')
})

const folderOf = (n) => `/Lotus/Weapons/Tenno/LongGuns/Gun${n}`

test('known item keeps its exact place', () => {
  const t = learnTable([[folderOf(1), 'primary'], ['/Lotus/Weapons/Tenno/LongGuns/Odd', 'railjack']])
  assert.deepEqual(placeEntry(t, '/Lotus/Weapons/Tenno/LongGuns/Odd'), { place: 'railjack', rule: 'exact' })
  assert.deepEqual(placeEntry(t, '/lotus/weapons/tenno/longguns/gun1'), { place: 'primary', rule: 'exact' })
})

test('new item in a clear folder takes the folder place', () => {
  const t = learnTable(Array.from({ length: 10 }, (_, i) => [folderOf(i), 'primary']))
  assert.deepEqual(placeEntry(t, '/Lotus/Weapons/Tenno/LongGuns/BrandNew/BrandNewGun'), { place: 'primary', rule: 'folder' })
})

test('new item in a mixed folder is unsorted, not the majority', () => {
  const rows = Array.from({ length: 8 }, (_, i) => [folderOf(i), 'primary'])
  rows.push([folderOf(8), 'secondary'], [folderOf(9), 'secondary'])
  assert.deepEqual(placeEntry(learnTable(rows), folderOf(99)), { place: 'unsorted', rule: 'unsorted' })
})

test('folders shallower than 4 parts are never used', () => {
  const t = learnTable(Array.from({ length: 10 }, (_, i) => [`/Lotus/Types/X${i}`, 'resources']))
  assert.deepEqual(placeEntry(t, '/Lotus/Types/NewThing'), { place: 'unsorted', rule: 'unsorted' })
})

test('StoreItems paths match their plain form', () => {
  const t = learnTable([['/Lotus/Upgrades/Skins/A/B', 'appearance']])
  assert.equal(placeEntry(t, '/Lotus/StoreItems/Upgrades/Skins/A/B').place, 'appearance')
})

test('pickPlace uses a summary list when it is the only list showing the item', () => {
  assert.equal(pickPlace([{ list: 'prime_parts' }, { list: 'all' }]), 'prime_parts')
  assert.equal(pickPlace([{ list: 'all' }]), null)
})

test('a folder split across tabs of one screen places new items on that screen', () => {
  const t = learnTable([
    ['/Lotus/Upgrades/Skins/Frost/A', 'cosmetics:Warframe'], ['/Lotus/Upgrades/Skins/Frost/B', 'cosmetics:Animation'],
    ['/Lotus/Upgrades/Skins/Frost/C', 'cosmetics:Warframe'], ['/Lotus/Upgrades/Skins/Frost/D', 'cosmetics:Syandana'],
  ])
  assert.deepEqual(placeEntry(t, '/Lotus/Upgrades/Skins/Frost/New'), { place: 'cosmetics', rule: 'folder' })
})
