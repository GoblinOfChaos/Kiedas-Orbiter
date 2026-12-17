import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readOfficialRecords, buildBundle, unsortedReport } from '../../scripts/updater/build-bundle.mjs'
import { learnTable } from '../../scripts/updater/sorting-table.mjs'

const dir = () => mkdtemp(join(tmpdir(), 'bundle-'))
const put = (d, name, value) => writeFile(join(d, name), JSON.stringify(value))
const gun = (n) => ({ uniqueName: `/Lotus/Weapons/Tenno/LongGuns/Gun${n}`, name: `Gun ${n}` })
const table = learnTable(Array.from({ length: 10 }, (_, i) => [`/Lotus/Weapons/Tenno/LongGuns/Gun${i}`, 'primary']))

test('reads every list in every file, with names', async () => {
  const d = await dir()
  await put(d, 'ExportWeapons_en.json', { ExportWeapons: [gun(1)], ExportRailjackWeapons: [gun(2)] })
  await put(d, 'snapshot.json', { files: [] })
  const recs = await readOfficialRecords(d)
  assert.deepEqual(recs.map(r => [r.category, r.list, r.name]), [['ExportWeapons', 'ExportWeapons', 'Gun 1'], ['ExportWeapons', 'ExportRailjackWeapons', 'Gun 2']])
})

test('nothing is dropped and the same ID in two lists stays twice', async () => {
  const d = await dir()
  await put(d, 'ExportWeapons_en.json', { ExportWeapons: [gun(1)], ExportOther: [gun(1)] })
  const b = buildBundle({ records: await readOfficialRecords(d), table, hiddenKeys: new Set() })
  assert.equal(b.entries.length, 2)
})

test('places known, new, hidden, not-item and unknown entries', async () => {
  const d = await dir()
  await put(d, 'ExportWeapons_en.json', { ExportWeapons: [gun(1), gun(50), { uniqueName: '/Lotus/Weapons/Tenno/LongGuns/Hidden1' }] })
  await put(d, 'ExportRegions_en.json', { ExportRegions: [{ uniqueName: 'SolNode1', name: 'Galatea' }] })
  await put(d, 'ExportBrandNew_en.json', { ExportBrandNew: [{ uniqueName: '/Lotus/Brand/New/Kind/Thing', name: 'Thing' }] })
  const b = buildBundle({ records: await readOfficialRecords(d), table, hiddenKeys: new Set(['/lotus/weapons/tenno/longguns/hidden1']) })
  const by = Object.fromEntries(b.entries.map(e => [e.uniqueName, [e.place, e.rule]]))
  assert.deepEqual(by['/Lotus/Weapons/Tenno/LongGuns/Gun1'], ['primary', 'exact'])
  assert.deepEqual(by['/Lotus/Weapons/Tenno/LongGuns/Gun50'], ['primary', 'folder'])
  assert.deepEqual(by['/Lotus/Weapons/Tenno/LongGuns/Hidden1'], ['hidden', 'hidden'])
  assert.deepEqual(by.SolNode1, ['not-item:star chart', 'not-item'])
  assert.deepEqual(by['/Lotus/Brand/New/Kind/Thing'], ['unsorted', 'unsorted'])
  assert.deepEqual(b.unsortedByFolder, { '/lotus/brand/new/kind': 1 })
  assert.equal(b.counts.byRule.folder, 1)
})

test('records keep the official parent', async () => {
  const d = await dir()
  await put(d, 'ExportResources_en.json', { ExportResources: [{ uniqueName: '/Lotus/A/B/C/D', name: 'D', parentName: '/Lotus/Types/Items/SongItem' }] })
  const [r] = await readOfficialRecords(d)
  assert.equal(r.parent, '/Lotus/Types/Items/SongItem')
})

test('uses official labels and owner kind decisions, and groups what is left', async () => {
  const records = [
    ...[1, 2, 3].map((n) => ({ category: 'ExportWeapons', list: 'ExportWeapons', uniqueName: `/Lotus/Weapons/Tenno/LongGuns/Gun${n}`, name: `Gun ${n}`, parent: '/Lotus/Gun' })),
    { category: 'ExportWeapons', list: 'ExportWeapons', uniqueName: '/Lotus/Odd/Place/Here/NewGun', name: 'New Gun', parent: '/Lotus/Gun' },
    { category: 'ExportUpgrades', list: 'ExportUpgrades', uniqueName: '/Lotus/Upgrades/Focus/Ward/Active/X', name: 'X', parent: null },
    { category: 'ExportResources', list: 'ExportResources', uniqueName: '/Lotus/Songs/Folder/One/Song1', name: 'Song 1', parent: null },
    { category: 'ExportResources', list: 'ExportResources', uniqueName: '/Lotus/Songs/Folder/One/Song2', name: 'Song 2', parent: null },
  ]
  const kindRules = [{ match: '/lotus/upgrades/focus/*/', place: 'hidden', why: 'Focus upgrades stay hidden' }]
  const b = buildBundle({ records, table, hiddenKeys: new Set(), kindRules })
  const by = Object.fromEntries(b.entries.map((e) => [e.uniqueName, e.rule]))
  assert.equal(by['/Lotus/Odd/Place/Here/NewGun'], 'parent')
  assert.equal(by['/Lotus/Upgrades/Focus/Ward/Active/X'], 'kind-rule')
  assert.deepEqual(b.unsorted, [{ folder: '/lotus/songs/folder/one', count: 2, items: [{ uniqueName: '/Lotus/Songs/Folder/One/Song1', name: 'Song 1', category: 'ExportResources' }, { uniqueName: '/Lotus/Songs/Folder/One/Song2', name: 'Song 2', category: 'ExportResources' }] }])
})

test('the report flags a rise in unsorted and names the new groups', () => {
  const now = { counts: { byPlace: { unsorted: 5 } }, unsorted: [{ folder: '/a', count: 3, items: [{ name: 'A1' }] }, { folder: '/b', count: 2, items: [{ name: 'B1' }] }] }
  const before = { counts: { byPlace: { unsorted: 3 } }, unsorted: [{ folder: '/a', count: 3, items: [] }] }
  const text = unsortedReport(now, before)
  assert.match(text, /WARNING: unsorted went up from 3 to 5/)
  assert.match(text, /New group: \/b \(2\)/)
  assert.doesNotMatch(unsortedReport(before, before), /WARNING/)
})
