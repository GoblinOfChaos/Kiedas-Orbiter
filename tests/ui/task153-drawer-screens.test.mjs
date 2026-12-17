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

// TASK-153 screen-level check: draw the real item drawer (the one the app uses) from the real
// saved data for the items this task fixed, and read the words it would show on screen.
const haveRealData = fs.existsSync(DEFAULT_DATA_DIR + '/export')
const WANT = [
  // name, texts that must show, texts that must NOT show
  ['Dax Lustratus Shoulder Plates', ['Available as an event reward'], []],
  ['Protosomid Shoulder Guard', ['Operational Supply'], []],
  ['Red Veil Sigil', ['Red Veil'], []],
  ['Orokin Catalyst', ['Nightwave'], []],
  ['Sheev Blade', ['Invasions'], ['All components can be traded']],
  ['Striped Fur Pattern', ['natural coat patterns'], []],
  ['Disciple Sigil', ['Founders Program'], []],
  ['Catena Prime Ephemera', ['Gara Prime Access'], []],
  ['Cycron Solstice Skin', ['Nightwave Cred Offerings'], ['Category:']],
  ['Splat', [], ['Category:', 'Es:Splat']],
]

test('TASK-153: the real drawer shows place names and no junk for the fixed items', { skip: !haveRealData }, async () => {
  const harness = await loadRealHarness({ locale: 'en' })
  const { buildDropIndex } = await import('../../src/lib/dropsParser.js')
  const { buildAllAcquisitionIndexes, getAcquisitionInfo } = await import('../../src/lib/acquisitionInfo.js')
  const overrides = JSON.parse(read('src-tauri/data/assets/data/acquisition_overrides.json'))
  const indexes = buildAllAcquisitionIndexes(harness.exportsBundle)
  const dropIndex = buildDropIndex(harness.exportsBundle)
  globalThis.__drawerUi = { t, i18nData: en }
  globalThis.__drawerMonitoring = { dropIndex: {}, exportData: {} }
  const { default: Preview } = await import('../../src/preview/acquisition/PreviewAcquisitionDrawer.jsx')
  const failures = []
  const names = new Set(WANT.map(([name]) => name))
  const found = new Map()
  for (const key of Object.keys(harness.exportsBundle)) {
    if (!/^Export(Warframes|Weapons|Recipes|Resources|Sentinels|Gear|Misc|Customs|Upgrades)$/.test(key)) continue
    const table = harness.exportsBundle[key]
    const entries = Array.isArray(table) ? table.map((e) => [e.uniqueName, e]) : Object.entries(table || {})
    for (const [uniqueName, entry] of entries) {
      const raw = entry && (entry.name || entry.displayName)
      const displayName = raw && (harness.dict[raw] || raw)
      if (displayName && names.has(displayName) && !found.has(displayName)) found.set(displayName, { uniqueName, displayName })
    }
  }
  for (const [name, mustShow, mustNot] of WANT) {
    const base = found.get(name)
    if (!base) { failures.push({ name, why: 'item not found in the saved data' }); continue }
    const info = getAcquisitionInfo(
      base.uniqueName, name, dropIndex, overrides,
      indexes.recipeResultIndex, indexes.marketIndex, indexes.bundleIndex, indexes.syndicateIndex,
      indexes.wikiSigilIndex, indexes.wikiVendorIndex, indexes.wikiTennoGenIndex, indexes.wikiBaroIndex,
      indexes.exportVendorIndex, indexes.alwaysAvailableIndex, indexes.glyphSupplementIndex,
      indexes.wikiBlueprintIndex, indexes.wikiResearchIndex, indexes.relicStateIndex,
      indexes.wikiResourceIndex, indexes.wikiPageAcquisitionIndex, indexes.wikiAcquisitionStatusIndex,
      indexes.exaltedWeaponIndex, indexes.exportComponentIndex,
    )
    const html = renderToStaticMarkup(React.createElement(Preview, { item: { displayName: name, uniqueName: base.uniqueName, info }, onClose() {} }))
    const text = html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ')
    fs.mkdirSync(new URL('../../scratch/', import.meta.url), { recursive: true })
    fs.appendFileSync(new URL('../../scratch/task153-drawer-text.txt', import.meta.url), '## ' + name + '\n' + text + '\n\n')
    for (const s of mustShow) if (!text.includes(s)) failures.push({ name, missing: s })
    for (const s of mustNot) if (text.includes(s)) failures.push({ name, junk: s })
  }
  assert.equal(failures.length, 0, 'first 5: ' + JSON.stringify(failures.slice(0, 5)))
})
