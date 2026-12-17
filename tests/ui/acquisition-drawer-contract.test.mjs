import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'

const root = new URL('../../', import.meta.url)
const read = (file) => fs.readFileSync(new URL(file, root), 'utf8')
const en = JSON.parse(read('src/lib/i18n/en.json'))
const t = (key, values = {}) => Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, value), en.ui[key] || key)
const require = createRequire(import.meta.url)
const { transformSync } = createRequire(require.resolve('vite'))('esbuild')
// Load the named components in memory for text-only checks. No app build,
// browser, window, network, saved data writes, or generated bundle is used.
registerHooks({
  resolve(spec, context, next) {
    try { return next(spec, context) } catch (error) {
      if (!spec.startsWith('.')) throw error
      for (const suffix of ['.js', '.jsx']) {
        try { return next(spec + suffix, context) } catch {}
      }
      throw error
    }
  },
  load(url, context, next) {
    const stub = (source) => ({ format: 'module', source, shortCircuit: true })
    if (/\/contexts\/UiContext\.jsx$/.test(url)) return stub('export const useUi = () => globalThis.__drawerUi;')
    if (/\/contexts\/MonitoringContext\.jsx$/.test(url)) return stub('export const useMonitoring = () => globalThis.__drawerMonitoring;')
    if (/\/contexts\/WikiNavigationContext\.jsx$/.test(url)) return stub('export const useWikiNavigation = () => ({openWiki(){}});')
    if (/\/logging\/(?:tauri|logger)\.js$/.test(url)) return stub('export const invoke = async () => null; export const event = () => {};')
    if (/\/(?:BugReporterModal|ItemImage|FarmingTargetAction)\.jsx$/.test(url) || url.endsWith('.css')) return stub('export default function Empty() { return null }')
    if (url.endsWith('.jsx')) return stub(transformSync(fs.readFileSync(fileURLToPath(url), 'utf8'), { loader: 'jsx', jsx: 'automatic', format: 'esm' }).code)
    return next(url, context)
  },
})
let contract = {}
try { contract = await import('../../src/lib/acquisitionDrawerContract.js') } catch (error) {
  if (error.code !== 'ERR_MODULE_NOT_FOUND' || !error.message.includes('acquisitionDrawerContract')) throw error
}
function assemble(item, options = {}) {
  assert.equal(typeof contract.assembleAcquisitionDrawer, 'function', 'one shared drawer assembler must exist')
  return contract.assembleAcquisitionDrawer(item, { t, ...options })
}
const item = (info = {}) => ({ displayName: 'Test item', uniqueName: '/Test/Item', info })
const source = { type: 'override', text: 'Test route' }
const recipe = { blueprintUniqueName: '/Test/Blueprint', blueprintCost: 100, buildCost: 200, buildTime: 3600, rushCost: 5, ingredients: [{ itemType: '/Test/Ingredient', name: 'Test ingredient', count: 2 }] }

test('one assembler supplies the heading, acquisition, blueprint, and crafting rows without changing its input', () => {
  const input = item({ sources: [source], recipe })
  const original = structuredClone(input)
  const drawer = assemble(input)
  assert.equal(drawer.header.displayName, input.displayName)
  assert.equal(drawer.header.uniqueName, input.uniqueName)
  assert.deepEqual(drawer.displaySources, [source])
  assert.equal(drawer.sourceStatus, 'sources')
  assert.equal(drawer.blueprint.heading, '1x Test item Blueprint')
  assert.equal(drawer.blueprintCost, '100 Credits')
  assert.equal(drawer.buildCost, '200 Credits')
  assert.equal(drawer.buildDuration, '1h')
  assert.equal(drawer.ingredients[0].ingredient.count, 2)
  assert.deepEqual(input, original)
})

for (const [name, info, loading, expected, show] of [
  ['empty', {}, false, 'unresearched', true],
  ['checking', {}, true, 'loading', true],
  ['vaulted', { vaulted: true }, false, 'vaulted', true],
  ['recipe only', { recipe: { ingredients: [] } }, false, 'recipe', false],
  ['known sources while vaulted', { vaulted: true, sources: [source] }, false, 'sources', true],
]) test(`shared rules for ${name}`, () => {
  const drawer = assemble(item(info), { codexLoading: loading })
  assert.equal(drawer.sourceStatus, expected)
  assert.equal(drawer.showAcquisition, show)
})

test('shared rows retain all mission sources inside expandable groups and separate component sources', () => {
  const missions = Array.from({ length: 45 }, (_, i) => ({ type: 'mission', node: `Test ${i}`, nodeName: `Test ${i}`, chance: (i + 1) / 100 }))
  const drawer = assemble(item({ sources: [...missions, { ...source, part: 'Test part' }] }))
  const leaves = (rows) => rows.flatMap((row) => row.sources ? leaves(row.sources) : [row])
  assert.equal(leaves(drawer.displaySources).length, 45)
  assert.ok(drawer.displaySources.some((row) => row.type.endsWith('-group')))
  assert.equal(drawer.displayComponentSources.length, 1)
})

test('crafting rows share blueprint origins and ingredient fallbacks; ineligible blueprint prices stay hidden', () => {
  const drawer = assemble(item({ recipe: { ...recipe, blueprintMarketEligible: false } }), {
    getItemDrops: () => [{ type: 'drop', location: 'Test location', chance: 0.25 }],
    resolveBlueprintOrigin: () => 'Test blueprint route',
  })
  assert.equal(drawer.blueprintCost, null)
  assert.ok(drawer.blueprint.rows.some((row) => row.text === 'Test blueprint route'))
  assert.ok(drawer.ingredients[0].drops.some((row) => row.location === 'Test location'))
})

for (const file of ['src/components/AcquisitionDrawer.jsx', 'src/preview/acquisition/PreviewAcquisitionDrawer.jsx']) {
  test(`${file} uses the shared result for every section`, () => {
    const text = read(file)
    assert.match(text, /blueprint=\{blueprint\}/)
    assert.match(text, /ingredients\.map\(\(\{ ingredient, drops \}/)
    assert.match(text, /sourceStatus === 'vaulted'/)
    assert.doesNotMatch(text, /const ownRows =|const componentRows =|const existingRows =|const blueprintCost =/)
  })
}

test('both drawer presentations contain the same assembled heading, route, blueprint, ingredients and costs', async () => {
  assemble(null)
  globalThis.__drawerUi = { t, i18nData: en }
  globalThis.__drawerMonitoring = { dropIndex: {}, exportData: {} }
  const { default: Stable } = await import('../../src/components/AcquisitionDrawer.jsx')
  const { default: Preview } = await import('../../src/preview/acquisition/PreviewAcquisitionDrawer.jsx')
  for (const Component of [Stable, Preview]) {
    const html = renderToStaticMarkup(React.createElement(Component, { item: item({ sources: [source], recipe }), onClose() {} }))
    for (const text of ['Test item', 'Test route', '1x Test item Blueprint', '2x Test ingredient', '100 Credits', '200 Credits', '1h']) assert.ok(html.includes(text), text)
    assert.equal((html.match(/data-blueprint-box="true"/g) || []).length, 1)
    assert.equal(renderToStaticMarkup(React.createElement(Component, { item: null, onClose() {} })), '')
    for (const info of [{}, { vaulted: true }, { recipe: { ingredients: [] } }]) {
      const expected = assemble(item(info))
      const emptyHtml = renderToStaticMarkup(React.createElement(Component, { item: item(info), onClose() {} }))
      if (expected.sourceStatus === 'unresearched') assert.ok(emptyHtml.includes(t('acquisition_drawer.unresearched_route')))
      if (expected.sourceStatus === 'vaulted') assert.ok(emptyHtml.includes(t('acquisition_drawer.vaulted_no_source')))
      if (!expected.showAcquisition) assert.ok(!emptyHtml.includes(t('acquisition_drawer.unresearched_route')))
    }
  }
})

test('real saved exports: blueprint and ingredient relic rows keep the official names and tiers', { skip: !fs.existsSync(`${DEFAULT_DATA_DIR}/export`) }, async () => {
  assemble(null)
  const harness = await loadRealHarness({ locale: 'en' })
  const { buildAllAcquisitionIndexes } = await import('../../src/lib/acquisitionInfo.js')
  const { deRelicTruth } = await import('../../src/lib/acquisitionModel/deRelicTruth.js')
  const indexes = buildAllAcquisitionIndexes(harness.exportsBundle)
  const found = [...indexes.recipeResultIndex].find(([uniqueName, value]) => /Prime/.test(uniqueName) && value.blueprintUniqueName && value.ingredients?.length && deRelicTruth(value.blueprintUniqueName, harness.exportsBundle)?.length)
  assert.ok(found, 'official exports contain a Prime recipe with relic rewards')
  const [uniqueName, realRecipe] = found
  const drawer = assemble({ uniqueName, displayName: 'Official export sample', info: { recipe: realRecipe } }, { exportData: harness.exportsBundle })
  const expected = deRelicTruth(realRecipe.blueprintUniqueName, harness.exportsBundle)
  const leaves = (rows) => rows.flatMap((row) => row.sources ? leaves(row.sources) : [row])
  const actual = leaves(drawer.blueprint.rows).filter((row) => row.type === 'relic')
  assert.equal(actual.length, expected.length)
  for (const row of actual) assert.ok(expected.some((fact) => fact.relic === row.relicName && fact.tier === row.rarity))
  for (const { ingredient, drops } of drawer.ingredients) {
    const facts = deRelicTruth(ingredient.itemType, harness.exportsBundle) || []
    for (const row of leaves(drops).filter((row) => row.type === 'relic')) assert.ok(facts.some((fact) => fact.relic === row.relicName && fact.tier === row.rarity))
  }
  console.log(`Official sample: ${uniqueName}; blueprint relics=${actual.length}; ingredients=${drawer.ingredients.length}`)
})

test('real data: a relic missing from a stale official copy shows its fan-list places with the note', { skip: !fs.existsSync(DEFAULT_DATA_DIR + '/export/de/DropTables.json') }, async () => {
  const { buildAcquisition } = await import('../../scripts/item-completeness.mjs')
  const { buildDropIndex } = await import('../../src/lib/dropsParser.js')
  const { convertDeDropTables } = await import('../../src/lib/deDropTables/convert.js')
  const LITH_P10 = '/Lotus/Types/Game/Projections/T1VoidProjectionKullervoPrimeBBronze'
  // Read only. A stale official copy is acted out by removing Lith P10 from it.
  const official = JSON.parse(fs.readFileSync(DEFAULT_DATA_DIR + '/export/de/DropTables.json', 'utf8'))
  const stale = { ...official, sections: Object.fromEntries(Object.entries(official.sections).map(([k, rows]) => [k, rows.filter((r) => !/Lith P10\b/.test(r.item + ' ' + r.place))])) }
  const harness = await loadRealHarness({ locale: 'en' })
  const base = harness.exportsBundle
  const exportData = { ...base, DEDropTables: stale, DropsAll: convertDeDropTables(stale, base.DropsAll), FanDropsAll: base.DropsAll }
  harness.exportsBundle = exportData
  const dropIndex = buildDropIndex(exportData)
  const { result } = await buildAcquisition(harness, { unique_name: LITH_P10 }, 'Lith P10 Relic', null, dropIndex)
  globalThis.__drawerUi = { t, i18nData: en }
  globalThis.__drawerMonitoring = { dropIndex, exportData }
  const { default: Preview } = await import('../../src/preview/acquisition/PreviewAcquisitionDrawer.jsx')
  const note = t('acquisition_drawer.fan_drop_note')
  assert.ok(note.includes('community drop list'))
  const html = renderToStaticMarkup(React.createElement(Preview, { item: { displayName: 'Lith P10 Relic', uniqueName: LITH_P10, info: result }, onClose() {} }))
  assert.ok(html.includes(note), 'Lith P10 panel should carry the fan-list note')
  const plain = renderToStaticMarkup(React.createElement(Preview, { item: item({ sources: [source] }), onClose() {} }))
  assert.ok(!plain.includes(note), 'no note without fan-list lines')
})

test('real data: a creator glyph says its code comes from browse.wf; other items do not', { skip: !fs.existsSync(DEFAULT_DATA_DIR + '/assets/data/browse-wf-glyphs.json') }, async () => {
  const { buildAcquisition } = await import('../../scripts/item-completeness.mjs')
  const GLYPH = '/Lotus/Types/StoreItems/AvatarImages/AvatarImageCreatorAGGP'
  const harness = await loadRealHarness({ locale: 'en' })
  const { result } = await buildAcquisition(harness, { unique_name: GLYPH }, 'Aggp Glyph', null, {})
  globalThis.__drawerUi = { t, i18nData: en }
  globalThis.__drawerMonitoring = { dropIndex: {}, exportData: harness.exportsBundle }
  const { default: Preview } = await import('../../src/preview/acquisition/PreviewAcquisitionDrawer.jsx')
  const note = t('acquisition_drawer.browse_wf_note').split(';')[0] // before the apostrophe, which the page writes as a code
  assert.ok(note.includes('browse.wf'))
  const html = renderToStaticMarkup(React.createElement(Preview, { item: { displayName: 'Aggp Glyph', uniqueName: GLYPH, info: result }, onClose() {} }))
  assert.ok(html.includes('AGayGuyPlays'), 'the creator code is shown')
  assert.ok(html.includes(note), 'and marked as coming from browse.wf')
  assert.ok(!renderToStaticMarkup(React.createElement(Preview, { item: item({ sources: [source] }), onClose() {} })).includes(note))
})

test('an item filled from the fan items list says so in the panel; other items do not', async () => {
  globalThis.__drawerUi = { t, i18nData: en }
  const { default: Preview } = await import('../../src/preview/acquisition/PreviewAcquisitionDrawer.jsx')
  const note = t('acquisition_drawer.fan_item_note')
  assert.ok(note.includes('community items list'))
  globalThis.__drawerMonitoring = { dropIndex: {}, exportData: { FanFilledItems: ['/Test/Item'] } }
  assert.ok(renderToStaticMarkup(React.createElement(Preview, { item: item({ sources: [source] }), onClose() {} })).includes(note))
  globalThis.__drawerMonitoring = { dropIndex: {}, exportData: {} }
  assert.ok(!renderToStaticMarkup(React.createElement(Preview, { item: item({ sources: [source] }), onClose() {} })).includes(note))
})
