import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { buildCoverageReport, runCoverageReport, TABLES } from '../scripts/lib/official-coverage-report.mjs'

const entries = {
  '/Lotus/Types/Items/Emotes/One': {}, '/Lotus/Types/Items/Emotes/Two': {},
  '/Lotus/Upgrades/Skins/Liset/One': {}, '/Lotus/Excluded/One': {},
  '/Lotus/Unknown/Alpha/One': { name: '/name/one' }, '/Lotus/Other/Beta/Two': {},
}
const notItems = { items: [{ uniqueName: '/Lotus/Excluded/One', reason: 'example' }] }

test('item tables have counts, groups and their own first-run comparison', () => {
  const args = {
    exportData: { ExportFlavour: entries, ExportWeapons: { '/Lotus/Weapons/Shown': {}, '/Lotus/Weapons/Hidden': {}, '/Lotus/Weapons/Gap': { name: 'Gap weapon' } }, ExportCustoms: { '/Lotus/StoreItems/Skins/Base': {} } },
    notItems: { items: [...notItems.items, { uniqueName: '/Lotus/Weapons/Hidden', reason: 'hidden' }] },
    shownKeys: new Set(['/lotus/weapons/shown']),
    baseAppearance: new Set(['/Lotus/Skins/Base']),
  }
  const first = buildCoverageReport({ ...args, previousKeys: ['/Lotus/Other/Beta/Two', '/Lotus/Unknown/Alpha/One'] })
  assert.equal(first.addedNames.length, 0)
  assert.ok(first.lines.includes('ExportWeapons: 3 entries, 1 shown, 1 hidden, 0 with no name, 1 with no screen'))
  assert.ok(first.lines.includes('/lotus/weapons/gap: 1'))
  assert.equal(first.tableCounts.ExportCustoms.notItem, 1)
  const next = buildCoverageReport({ ...args, previousKeys: { ...first.keysByTable, ExportWeapons: [] } })
  assert.equal(next.firstRun, false)
  assert.deepEqual(next.addedNames, ['ExportWeapons: /Lotus/Weapons/Gap'])
  assert.deepEqual(next.addedLabels, ['ExportWeapons: Gap weapon'])
  const flavourFirst = buildCoverageReport({ ...args, previousKeys: { ExportWeapons: [] } })
  assert.equal(flavourFirst.firstRun, false)
  assert.equal(flavourFirst.addedNames.length, 1)
})

test('counts groups and identifies new gaps', () => {
  const args = { exportData: { ExportFlavour: entries, dict: { '/name/one': 'Example name' } }, notItems }
  const first = buildCoverageReport(args)
  assert.equal(first.firstRun, true)
  assert.deepEqual(first.addedNames, [])
  assert.deepEqual(first.addedLabels, [])
  assert.equal(first.counts.shown, 3)
  assert.equal(first.counts.notItem, 1)
  assert.equal(first.counts.gaps, 2)
  assert.ok(first.lines.includes('Official data coverage: 3 entries read by a screen, 1 deliberately not items, 2 with no screen'))
  assert.ok(first.lines.some(line => line.includes('/lotus/unknown/alpha') && line.includes('1')))
  assert.ok(first.lines.some(line => line.includes('/lotus/other/beta') && line.includes('1')))
  assert.ok(first.lines.includes('First run: no earlier list to compare'))
  const next = buildCoverageReport({ ...args, previousKeys: ['/Lotus/Other/Beta/Two'] })
  assert.equal(next.firstRun, false)
  assert.deepEqual(next.addedNames, ['/Lotus/Unknown/Alpha/One'])
  assert.deepEqual(next.addedLabels, ['Example name'])
  const fallback = buildCoverageReport({ exportData: { ExportFlavour: entries }, notItems, previousKeys: [] })
  assert.deepEqual(fallback.addedLabels, ['Two', '/name/one'])
  assert.ok(next.lines.includes('New since last run: 1'))
  assert.ok(next.lines.some(line => line.includes('/Lotus/Unknown/Alpha/One')))
})

test('wrapper saves reports and detects a newly planted gap', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'coverage-report-'))
  const exportPath = path.join(dir, 'export.json')
  const notItemsPath = path.join(dir, 'not-items.json')
  const outDir = path.join(dir, 'out')
  await fs.writeFile(exportPath, JSON.stringify({ ExportFlavour: entries }))
  await fs.writeFile(notItemsPath, JSON.stringify(notItems))
  assert.equal((await runCoverageReport({ root: dir, exportPath, notItemsPath, outDir })).ok, true)
  await fs.writeFile(exportPath, JSON.stringify({ ExportFlavour: { ...entries, '/Lotus/Planted/Group/New': {} } }))
  const next = await runCoverageReport({ root: dir, exportPath, notItemsPath, outDir })
  assert.equal(next.ok, true)
  assert.deepEqual(next.addedNames, ['/Lotus/Planted/Group/New'])
  assert.deepEqual(next.addedLabels, ['New'])
  assert.equal(next.firstRun, false)
  assert.ok(next.lines.some(line => line.includes('/Lotus/Planted/Group/New')))
  assert.match(await fs.readFile(path.join(outDir, 'latest.txt'), 'utf8'), /New since last run: 1/)
  assert.ok(JSON.parse(await fs.readFile(path.join(outDir, 'latest-keys.json'), 'utf8')).ExportFlavour.includes('/Lotus/Planted/Group/New'))
  assert.equal((await runCoverageReport({ root: dir, exportPath: path.join(dir, 'missing'), notItemsPath, outDir })).ok, false)
})

test('real data report excludes landing craft ornaments from gaps', async () => {
  const data = JSON.parse(await fs.readFile(path.join(process.env.PREVIEW_DATA_DIR, 'export/combined_export_cache.json'), 'utf8'))
  const liset = Object.keys(data.ExportFlavour).filter(key => key.toLowerCase().startsWith('/lotus/upgrades/skins/liset/'))
  const report = buildCoverageReport({ exportData: data, notItems: { items: [] } })
  assert.ok(liset.length > 0)
  assert.equal(report.keys.filter(key => key.toLowerCase().startsWith('/lotus/upgrades/skins/liset/')).length, 0)
})

test('wrapper saves table histories and keeps them when catalog reading fails', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'coverage-tables-'))
  const args = { root: dir, exportPath: path.join(dir, 'export.json'), notItemsPath: path.join(dir, 'not-items.json'), outDir: path.join(dir, 'out') }
  await fs.writeFile(args.exportPath, JSON.stringify({ ExportFlavour: entries, ExportWeapons: { '/Lotus/Weapons/Gap': { name: 'Gap' } } }))
  await fs.writeFile(args.notItemsPath, JSON.stringify(notItems))
  const computeShown = async () => ({ shownKeys: new Set(), baseAppearance: new Set() })
  const first = await runCoverageReport({ ...args, computeShown })
  assert.equal(first.ok, true)
  assert.equal(first.firstRun, true)
  assert.equal(first.addedNames.length, 0)
  const failedCatalog = await runCoverageReport({ ...args, computeShown: async () => { throw new Error('example failure') } })
  assert.equal(failedCatalog.ok, true)
  assert.ok(failedCatalog.lines.includes('Coverage for item tables: could not run (example failure)'))
  const saved = JSON.parse(await fs.readFile(path.join(args.outDir, 'latest-keys.json'), 'utf8'))
  assert.equal(saved.ExportWeapons[0], '/Lotus/Weapons/Gap')
  await fs.writeFile(args.exportPath, JSON.stringify({ ExportFlavour: entries, ExportWeapons: { '/Lotus/Weapons/Gap': { name: 'Gap' }, '/Lotus/Weapons/New': { name: 'New' } } }))
  const next = await runCoverageReport({ ...args, computeShown })
  assert.equal(next.ok, true)
  assert.deepEqual(next.addedLabels, ['ExportWeapons: New'])
})

test('real item tables account for every entry using the Inventory catalog', async () => {
  const { loadRealHarness } = await import('../scripts/lib/real-data-harness.mjs')
  const { parseInventory } = await import('../src/lib/inventoryParser.js')
  const { baseAppearanceSet, isCosmeticCustomsEntry } = await import('../src/lib/cosmeticType.js')
  const harness = await loadRealHarness({ locale: 'en', dataDir: process.env.PREVIEW_DATA_DIR })
  const parsed = parseInventory({}, harness.exportsBundle, harness.dict, 'en', null)
  const shownKeys = new Set()
  const shownNames = new Set()
  const baseAppearance = baseAppearanceSet(harness.exportsBundle)
  for (const rows of Object.values(parsed)) {
    if (!Array.isArray(rows)) continue
    for (const item of rows) {
      const name = item?.unique_name || item?.uniqueName
      if (typeof name === 'string') shownKeys.add(name.replaceAll('/StoreItems/', '/').toLowerCase())
      if (typeof item?.name === 'string' && item.name) shownNames.add(item.name.toLowerCase())
    }
  }
  const data = JSON.parse(await fs.readFile(path.join(process.env.PREVIEW_DATA_DIR, 'export/combined_export_cache.json'), 'utf8'))
  for (const [key, entry] of Object.entries(harness.exportsBundle.ExportCustoms || {})) {
    if (isCosmeticCustomsEntry(key) && entry?.name && !baseAppearance.has(key.replaceAll('/StoreItems/', '/'))) {
      shownKeys.add(key.replaceAll('/StoreItems/', '/').toLowerCase())
    }
  }
  const report = buildCoverageReport({ exportData: data, notItems: { items: [] }, shownKeys, shownNames, baseAppearance })
  for (const table of TABLES) {
    const counts = report.tableCounts[table]
    // Name matches are included in shown, so count them only once.
    assert.equal(counts.shown + counts.notItem + counts.nameless + counts.gaps, Object.keys(data[table] || {}).length, table)
  }
  const syandanas = Object.entries(data.ExportCustoms || {}).filter(([, entry]) => (data.dict?.[entry.name] || entry.name) === 'Cycuta Prime Syandana')
  assert.ok(syandanas.length > 0)
  for (const [key] of syandanas) assert.equal(report.keysByTable.ExportCustoms.includes(key), false)
  const unnamedRecipes = Object.entries(data.ExportRecipes || {}).filter(([, entry]) => !(data.dict?.[entry.name] || entry.name))
  assert.ok(unnamedRecipes.length > 0)
  for (const [key] of unnamedRecipes) assert.equal(report.keysByTable.ExportRecipes.includes(key), false)
})

test('unnamed and duplicate entries never enter saved gap lists or alert labels', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'coverage-nameless-'))
  const args = { root: dir, exportPath: path.join(dir, 'export.json'), notItemsPath: path.join(dir, 'not-items.json'), outDir: path.join(dir, 'out') }
  await fs.writeFile(args.exportPath, JSON.stringify({ ExportFlavour: {}, dict: { '/name/known': 'Known Item' }, ExportRecipes: {
    '/recipe/unnamed': {}, '/recipe/duplicate': { name: '/name/known' }, '/recipe/new': { name: 'New recipe' },
  } }))
  await fs.writeFile(args.notItemsPath, JSON.stringify({ items: [] }))
  const computeShown = async () => ({ shownKeys: new Set(), shownNames: new Set(['known item']) })
  const first = await runCoverageReport({ ...args, computeShown })
  assert.equal(first.ok, true)
  assert.equal(first.addedNames.length, 0)
  assert.ok(first.lines.includes('ExportRecipes: 3 entries, 1 shown, 0 hidden, 1 with no name, 1 with no screen'))
  await fs.writeFile(path.join(args.outDir, 'latest-keys.json'), JSON.stringify({ ExportRecipes: [] }))
  const next = await runCoverageReport({ ...args, computeShown })
  assert.deepEqual(next.addedLabels, ['ExportRecipes: New recipe'])
  assert.deepEqual(next.addedNames, ['ExportRecipes: /recipe/new'])
  const saved = JSON.parse(await fs.readFile(path.join(args.outDir, 'latest-keys.json'), 'utf8'))
  assert.deepEqual(saved.ExportRecipes, ['/recipe/new'])
})
