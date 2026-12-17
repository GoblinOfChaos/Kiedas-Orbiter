// TASK-6: Foundry resize stutter.
//
// The Foundry "all" tab renders its entire item grid at once (no virtual
// window like Mods/Inventory/Cosmetics use), so every width change reflows,
// re-truncates and re-paints every card, including the ~95% that are scrolled
// out of view. The fix gives each grid card a `.foundry-card` class that CSS
// maps to content-visibility:auto (with contain-intrinsic-size), letting the
// engine skip layout and paint for offscreen cards while keeping each card's
// box - and therefore the grid and the screen - identical at any width.
//
// These tests prove the wiring: every card the Foundry grid renders carries
// the class (SSR of the real screen with synthetic inventory data) and the
// stylesheet applies the containment to it. They deliberately do not assert
// real-data-derived numbers; the card census below only prints the scale.

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadCss } from './_flatCss.mjs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { renderToString } from 'react-dom/server'
import React from 'react'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

globalThis.window ??= { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) }
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} }
globalThis.__TAURI_INTERNALS__ ??= { transformCallback: () => 0, unregisterCallback() {}, invoke: async () => null, convertFileSrc: (value) => value, metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', currentWindow: { label: 'main' } } } }
globalThis.window.__TAURI_INTERNALS__ = globalThis.__TAURI_INTERNALS__

// Minimal stub of what Foundry reads from MonitoringContext during render:
// `count` primary weapons (3 unless told otherwise), each with a matching
// craftable recipe, so the default "all" tab renders one ItemCard per item.
function makeMonitoringStub(count = 3) {
  const ingredient = (name) => ({ itemType: `/Test/${name}`, name, need: 1, have: 0, isComponent: false })
  const recipeFor = (name) => ({
    resultType: `/Test/${name}`,
    uniqueName: `/Test/${name}Blueprint`,
    bpName: `${name} Blueprint`,
    bpCount: 1,
    ownedCount: 0,
    buildTime: 60,
    ingredients: [ingredient(`${name} Cell`)],
  })
  const items = Array.from({ length: count }, (_, index) => {
    const name = ['Braton', 'Gorgon', 'Hema'][index % 3] + (index >= 3 ? ` ${Math.floor(index / 3) + 1}` : '')
    return { unique_name: `/Test/${name}`, name, category: 'primary', owned: false, mastered: false }
  })
  return {
    inventoryData: {
      primary: items,
      craftable: items.map((item) => recipeFor(item.name)),
      foundry: [],
    },
    isInventoryLoading: false,
    EI: {},
    nameToImage: {},
    uniqueNameToName: {},
  }
}

const monitoringShim = [
  'export const useMonitoring = () => globalThis.__FOUNDRY_TEST_MONITORING__ ?? null',
  'export const MonitoringContext = null',
].join('\n')

async function buildFoundryScreen() {
  const viteRequire = createRequire(createRequire(import.meta.url).resolve('vite'))
  const esbuild = viteRequire('esbuild')
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'tests/ui/foundry-entry.jsx')],
    bundle: true, write: false, platform: 'node', format: 'esm', jsx: 'automatic',
    loader: { '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.webp': 'empty', '.ttf': 'empty', '.woff2': 'empty' },
    define: { 'import.meta.env.MODE': '"test"', 'import.meta.env': '{"MODE":"test"}' },
    packages: 'external',
    plugins: [{
      name: 'stub-vite-and-monitoring',
      setup(buildApi) {
        buildApi.onResolve({ filter: /\?(worker|url|raw)$/ }, (args) => ({ path: args.path, namespace: 'vite-stub' }))
        buildApi.onLoad({ filter: /.*/, namespace: 'vite-stub' }, () => ({ contents: 'export default class {}', loader: 'js' }))
        // Node has no import.meta.glob; neutralize it in the i18n module the
        // way foundry-drawer-i18n.test.mjs does for its SSR bundle.
        buildApi.onLoad({ filter: /src[\\/]lib[\\/]i18n\.js$/ }, (args) => ({ contents: fs.readFileSync(args.path, 'utf8').replace(/import\.meta\.glob\([^)]*\)/g, '{}'), loader: 'js' }))
        buildApi.onResolve({ filter: /contexts[\\/]MonitoringContext(\.jsx)?$/ }, () => ({ path: 'monitoring-stub', namespace: 'monitoring-stub' }))
        buildApi.onLoad({ filter: /.*/, namespace: 'monitoring-stub' }, () => ({ contents: monitoringShim, loader: 'js' }))
      },
    }],
  })
  // Write inside the repo tree so the externalized bare imports ('react',
  // 'react-dom') resolve against the app's own node_modules (same pattern as
  // foundry-drawer-i18n.test.mjs's tests/.cache/foundry-ui-ssr).
  const cacheDir = path.join(root, 'tests/.cache/foundry-resize-ssr')
  fs.mkdirSync(cacheDir, { recursive: true })
  const output = path.join(cacheDir, 'foundry-screen.mjs')
  fs.writeFileSync(output, result.outputFiles[0].text)
  return import(pathToFileURL(output).href)
}

test('every card in the Foundry grid renders with the resize-cost containment class', async () => {
  globalThis.__FOUNDRY_TEST_MONITORING__ = makeMonitoringStub()
  try {
    const { FoundryScreen, UiContext } = await buildFoundryScreen()
    const uiValue = { t: (key) => key, ui: {}, locale: 'en', ready: true, i18nData: null }
    const html = renderToString(React.createElement(UiContext.Provider, { value: uiValue }, React.createElement(FoundryScreen)))
    // Guard the fixture itself: the synthetic inventory must actually reach
    // the grid, otherwise the class count below proves nothing.
    assert.match(html, /Braton/)
    const cardClassMatches = html.match(/foundry-card/g) ?? []
    assert.equal(cardClassMatches.length, 3, 'expected each of the 3 rendered Foundry cards to carry foundry-card')
    assert.match(html, /<button[^>]*foundry-card/)
    // The grid itself is unchanged: its column recipe must stay the
    // width-responsive auto-fill track so the layout at 900/1100/1400 px is
    // identical to before the fix.
    assert.match(html, /grid-cols-\[repeat\(auto-fill,minmax\(225px,1fr\)\)\]/)
  } finally {
    globalThis.__FOUNDRY_TEST_MONITORING__ = null
  }
})

test('the stylesheet maps the Foundry card class to offscreen layout/paint skipping', () => {
  const css = loadCss().toString()
  const rule = css.match(/\.foundry-card\s*{[^}]*}/)
  assert.ok(rule, '.foundry-card rule missing from src/index.css')
  assert.match(rule[0], /content-visibility:\s*auto/)
  assert.match(rule[0], /contain-intrinsic-size:\s*auto\s+225px\s+146px/)
})

test('the Foundry card class also covers the in-progress card', () => {
  const source = fs.readFileSync(path.join(root, 'src/screens/Foundry.jsx'), 'utf8')
  // The card roots: ItemCard (button) and InProgressCard (div) - one class
  // occurrence per root. ExtraRecipeCard was removed with the "More Recipes"
  // tab (TASK-126C); the Miscellaneous tab now reuses ItemCard.
  const roots = source.match(/foundry-card /g) ?? []
  assert.equal(roots.length, 2, 'expected the class on exactly the two card roots, found ' + roots.length)
})

// Informational census with the player's real data (never asserted - the live
// inventory moves as the player plays). This measures the relayout surface the
// fix addresses: how many fully-rendered cards the default "all" tab builds.
test('real-data census prints how many cards the Foundry all-tab renders', async (t) => {
  try {
    const { loadRealHarness } = await import('../../scripts/lib/real-data-harness.mjs')
    const inventoryParser = await import(pathToFileURL(path.join(root, 'src/lib/inventoryParser.js')).href)
    const harness = await loadRealHarness({ locale: 'en' })
    const inventoryFile = path.join(harness.dataDir, 'user/inventory.json')
    if (!fs.existsSync(inventoryFile)) {
      t.diagnostic('no real inventory file; census skipped')
      return
    }
    const parsed = inventoryParser.parseInventory(JSON.parse(fs.readFileSync(inventoryFile, 'utf8')), harness.exportsBundle, harness.dict, 'en', null)
    const ALL_KEYS = ['warframes', 'primary', 'secondary', 'melee', 'kitguns', 'zaws', 'amps', 'components', 'companions', 'companion_weapons', 'sentinels', 'moas', 'hounds', 'beasts', 'robotics', 'archwings', 'archweapons', 'necramechs', 'kdrives', 'consumables_catalog', 'landing_craft_catalog', 'appearance_catalog']
    const canonicalPath = (value) => value?.replaceAll('/StoreItems/', '/') || value
    const canonicalName = (value) => String(value || '').replace(/\s+Blueprint$/i, '').replace(/[^a-z0-9]/gi, '').toLowerCase()
    const recipeByResult = new Map()
    for (const recipe of parsed.craftable || []) {
      if (recipe.resultType) recipeByResult.set(`path:${canonicalPath(recipe.resultType)}`, recipe)
      for (const name of [recipe.bpName, recipe.baseName]) {
        const key = canonicalName(name)
        if (key) recipeByResult.set(`name:${key}`, recipe)
      }
    }
    const seen = new Set()
    let cards = 0
    for (const key of ALL_KEYS) {
      for (const item of parsed[key] || []) {
        if (!item.unique_name || seen.has(item.unique_name) || item.category === 'prime_parts') continue
        seen.add(item.unique_name)
        const recipe = recipeByResult.get(`path:${canonicalPath(item.unique_name)}`) || recipeByResult.get(`name:${canonicalName(item.name)}`)
        if (recipe) cards += 1
      }
    }
    // About 6 cards per row and 9 rows fit in a 1400px window.
    t.diagnostic(`Foundry all-tab renders ${cards} cards at once; about 54 fit on a 1400px screen, so roughly ${Math.max(0, cards - 54)} cards are offscreen relayout work on every width change`)
    assert.ok(cards >= 0)
  } catch (error) {
    t.diagnostic(`census skipped: ${error.message}`)
  }
})

// TASK-6 second pass: the grid now draws only the rows near the viewport using
// the same virtual window Mods.jsx/Cosmetics.jsx use, instead of rendering all
// ~900 cards at every width step. The DOM geometry is kept identical: the
// column count comes from getGridColumnCount in inventoryScroll.js, the closed
// form the CSS auto-fill track minmax(225px, 1fr) with an 8px gap resolves to,
// and the window grid keeps that exact track recipe. The window itself only
// activates once a real DOM measurement has run (the 50ms-throttled
// ResizeObserver path) - SSR and effect-less renders must keep drawing the
// full list, so this test proves the unmeasured fallback and the markup
// (fixed-stride spacer + window grid), not the live window.
test('the main Foundry grid renders as a fixed-stride window over the full list', async (t) => {
  const source = fs.readFileSync(path.join(root, 'src/screens/Foundry.jsx'), 'utf8')
  // Same shared window engine Mods.jsx/Inventory.jsx use - not a new method.
  assert.match(source, /import \{ getGridColumnCount \} from '\.\.\/lib\/inventoryScroll\.js'/)
  // Scroll owner is PageLayout's content area, measured like Mods/Cosmetics.
  assert.match(source, /contentRef=\{pageScrollRef\}/)
  assert.match(source, /new ResizeObserver\(scheduleMeasure\)/)
  // 50ms-throttled re-measure, same as the reference screens.
  assert.match(source, /resizeTimer = setTimeout\(\(\) => \{[\s\S]{0,60}measure\(\)[\s\S]{0,40}\}, 50\)/)
  // The rendered window is a slice of filteredItems bounded by row arithmetic.
  assert.match(source, /filteredItems\.slice\(firstRow \* windowMetrics\.columns, lastRow \* windowMetrics\.columns\)/)
  assert.match(source, /top: `\$\{firstRow \* FOUNDRY_ROW_STRIDE\}px`/)
  // Spacer holds the full list height on the fixed row stride; the window grid
  // keeps the exact auto-fill track recipe so column geometry is unchanged.
  assert.match(source, /height: `\$\{Math\.max\(0, rowCount \* FOUNDRY_ROW_STRIDE - FOUNDRY_COL_GAP\)\}px`/)
  assert.match(source, /grid-cols-\[repeat\(auto-fill,minmax\(225px,1fr\)\)\]/)
  // Column formula proven against the CSS equivalent at the three audit widths:
  // auto-fill minmax(225px,1fr) with 8px gaps yields exactly these counts.
  const inventoryScroll = await import(pathToFileURL(path.join(root, 'src/lib/inventoryScroll.js')).href)
  assert.equal(inventoryScroll.getGridColumnCount({ containerWidth: 1400, minCardWidth: 225, gap: 8 }), 6)
  assert.equal(inventoryScroll.getGridColumnCount({ containerWidth: 1100, minCardWidth: 225, gap: 8 }), 4)
  assert.equal(inventoryScroll.getGridColumnCount({ containerWidth: 900, minCardWidth: 225, gap: 8 }), 3)

  // SSR behaviour: with 12 synthetic items and state never measured
  // (effects do not run in renderToString), all 12 cards render through the
  // window wrapper, and the spacer height is the fixed-stride tall-list height.
  globalThis.__FOUNDRY_TEST_MONITORING__ = makeMonitoringStub(12)
  try {
    const { FoundryScreen, UiContext } = await buildFoundryScreen()
    const uiValue = { t: (key) => key, ui: {}, locale: 'en', ready: true, i18nData: null }
    const html = renderToString(React.createElement(UiContext.Provider, { value: uiValue }, React.createElement(FoundryScreen)))
    assert.match(html, /Braton/)
    const cardMatches = html.match(/foundry-card/g) ?? []
    assert.equal(cardMatches.length, 12, 'unmeasured render must draw the full list, drew ' + cardMatches.length)
    // Spacer: 12 rows x (146 + 8) - 8 = 1840px, measured against a 1-column
    // initial estimate (same initial state Mods/Cosmetics start from).
    assert.match(html, /height:1840px/)
    assert.match(html, /absolute inset-x-0 grid/)
    assert.match(html, /top:0px/)
  } finally {
    globalThis.__FOUNDRY_TEST_MONITORING__ = null
  }
})
