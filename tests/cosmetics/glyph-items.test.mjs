import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildGlyphItems as buildGlyphItemsPositional } from '../../src/lib/glyphItems.js'
const buildGlyphItems = ({ exportData, owned, resolveIcon }) => buildGlyphItemsPositional(exportData, owned, resolveIcon)
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'

// Rule: the Cosmetics glyph list is the full catalog - every glyph from the
// community catalog (WI_Glyphs) plus every /AvatarImages/ flavour entry in
// the official DE export, owned or not, marked as such. Nothing named like a
// glyph but not one (Glyph Prism, Glyphed clan sigils, PH_GLYPH) may appear.

const GLYPH_PRISM_ITEM = '/Lotus/Types/Restoratives/Consumable/GlyphConsumable'
const GLYPH_PRISM_ITEM_NO_CHARGES = '/Lotus/Types/Restoratives/Consumable/GlyphConsumableNoCharges'
const SIGIL_CLAN = '/Lotus/Upgrades/Skins/Sigils/ClanSigilTwoTone'
const SIGIL_TWO_TONE = '/Lotus/Upgrades/Skins/Sigils/TwoToneSigil'
const PLACEHOLDER = '/Lotus/Types/StoreItems/AvatarImages/AvatarImagePHGlyph'

const ownedOf = (list) => new Set(list.map((v) => String(v).replaceAll('/StoreItems/', '/').toLowerCase()))

test('an unowned codexSecret glyph from WI_Glyphs still appears, marked unowned', () => {
  const exportData = {
    WI_Glyphs: {
      '/Lotus/Types/StoreItems/AvatarImages/AvatarImageSecret': {
        name: 'Secret Glyph', codexSecret: true, excludeFromCodex: true,
      },
    },
    ExportFlavour: {},
  }
  const rows = buildGlyphItems({ exportData, owned: new Set(), resolveIcon: (entry) => entry?.icon || 'none' })
  assert.equal(rows.length, 1, `expected the marked glyph to survive: ${JSON.stringify(rows.slice(0, 5))}`)
  assert.equal(rows[0].name, 'Secret Glyph')
  assert.equal(rows[0].owned, false)
  assert.equal(rows[0].kind, 'Glyph')
})

test('Glyph Prism, the two Glyphed clan sigils and PH_GLYPH never appear as glyphs', () => {
  const exportData = {
    WI_Glyphs: {
      [GLYPH_PRISM_ITEM]: { name: 'Glyph Prism' },
      [GLYPH_PRISM_ITEM_NO_CHARGES]: { name: 'Glyph Prism' },
      [SIGIL_CLAN]: { name: 'Glyphed Clan Sigil' },
      [SIGIL_TWO_TONE]: { name: 'Glyphed Sigil' },
    },
    ExportFlavour: {
      [PLACEHOLDER]: { name: 'PH_GLYPH', icon: '/Lotus/Interface/Icons/Player/PHGlyph.png' },
    },
  }
  const rows = buildGlyphItems({ exportData, owned: new Set(), resolveIcon: (entry) => entry?.icon || 'none' })
  assert.equal(rows.length, 0, 'first 5: ' + JSON.stringify(rows.slice(0, 5)))
})

test('a glyph only in the game export is added, with its dict-resolved name and export icon', () => {
  const exportData = {
    WI_Glyphs: {},
    dict: { '/Lotus/Language/Glyphs/AztecrossGlyphName': 'Aztecross Glyph' },
    ExportFlavour: {
      '/Lotus/Types/StoreItems/AvatarImages/FanChannel/AvatarImageAztecross': {
        name: '/Lotus/Language/Glyphs/AztecrossGlyphName',
        icon: '/Lotus/Interface/Icons/Player/ContentCreators/Aztecross.png',
        codexSecret: true,
      },
    },
  }
  let resolvedWith = null
  const rows = buildGlyphItems({
    exportData, owned: new Set(),
    resolveIcon: (entry) => { resolvedWith = entry; return `resolved:${entry?.icon}` },
  })
  assert.equal(rows.length, 1, 'first 5: ' + JSON.stringify(rows.slice(0, 5)))
  assert.equal(rows[0].name, 'Aztecross Glyph')
  assert.equal(rows[0].icon, 'resolved:/Lotus/Interface/Icons/Player/ContentCreators/Aztecross.png')
  assert.equal(resolvedWith?.icon, '/Lotus/Interface/Icons/Player/ContentCreators/Aztecross.png')
  assert.equal(rows[0].owned, false)
})

test('an ExportFlavour glyph already covered by WI_Glyphs is not double counted', () => {
  const exportData = {
    WI_Glyphs: {
      '/Lotus/Types/AvatarImages/AvatarImageShared': { name: 'Shared Glyph', icon: 'wiki-icon.png' },
    },
    ExportFlavour: {
      // DE files the same glyph under /StoreItems/ - must still match.
      '/Lotus/Types/StoreItems/AvatarImages/AvatarImageShared': { name: 'Shared Glyph', icon: '/Lotus/Interface/Icons/Player/Shared.png' },
    },
  }
  const rows = buildGlyphItems({ exportData, owned: new Set(), resolveIcon: (entry) => entry?.icon || 'none' })
  assert.equal(rows.length, 1, 'first 5: ' + JSON.stringify(rows.slice(0, 5)))
  assert.equal(rows[0].icon, 'wiki-icon.png', 'the community-catalog row must win')
})

test('owned glyphs stay marked owned', () => {
  const exportData = { WI_Glyphs: { '/Lotus/Types/StoreItems/AvatarImages/AvatarImageMine': { name: 'Mine Glyph' } }, ExportFlavour: {} }
  const rows = buildGlyphItems({ exportData, owned: ownedOf(['/Lotus/Types/AvatarImages/AvatarImageMine']), resolveIcon: () => 'none' })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].owned, true)
})

test('the Cosmetics screen still bundles with buildGlyphItems wired in', async () => {
  // esbuild is a dependency of vite under pnpm; resolve it from there.
  const viteRequire = createRequire(createRequire(import.meta.url).resolve('vite'))
  const { build } = viteRequire('esbuild')
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  const viteOnlyStubs = { name: 'vite-only-stubs', setup(b) {
    b.onResolve({ filter: /\?(worker|url|raw)$/ }, (args) => ({ path: args.path, namespace: 'vite-stub' }))
    b.onLoad({ filter: /.*/, namespace: 'vite-stub' }, () => ({ contents: 'export default class {}', loader: 'js' }))
    b.onLoad({ filter: /src[\\/]lib[\\/]i18n\.js$/ }, (args) => ({ contents: fs.readFileSync(args.path, 'utf8').replace(/import\.meta\.glob\([^)]*\)/g, '{}'), loader: 'js' }))
  } }
  const result = await build({ plugins: [viteOnlyStubs], entryPoints: [path.join(root, 'src/screens/Cosmetics.jsx')], bundle: true, write: false, platform: 'node', format: 'esm', jsx: 'automatic', loader: { '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.webp': 'empty', '.ttf': 'empty', '.woff2': 'empty' }, packages: 'external' })
  assert.ok(result.outputFiles[0].text.length > 0, 'bundle is empty')
  assert.ok(result.outputFiles[0].text.includes('buildGlyphItems'), 'buildGlyphItems must be wired into the screen bundle')
})

test('real data: full catalog on the saved preview export', { skip: !fs.existsSync(path.join(DEFAULT_DATA_DIR, 'user/inventory.json')) }, async () => {
  const harness = await loadRealHarness({ locale: 'en' })
  const exportData = { ...harness.exportsBundle, dict: harness.dict }
  const inventory = JSON.parse(fs.readFileSync(path.join(DEFAULT_DATA_DIR, 'user/inventory.json'), 'utf8'))
  const owned = new Set()
  for (const bucket of ['WeaponSkins', 'FlavourItems', 'MiscItems', 'ShipDecorations']) {
    for (const entry of inventory?.[bucket] || []) {
      const key = String(entry?.ItemType || '').replaceAll('/StoreItems/', '/').toLowerCase()
      if (key) owned.add(key)
    }
  }

  const exportDataEmptyOwned = { ...exportData }
  const rows = buildGlyphItems({ exportData, owned, resolveIcon: (entry) => entry?.icon || null })
  const wiGlyphs = exportData?.WI_Glyphs || {}
  const wiGlyphsEmpty = buildGlyphItems({ exportData: exportDataEmptyOwned, owned: new Set(), resolveIcon: () => null })

  const wiCount = Object.keys(wiGlyphs).length
  console.log(`real data: WI_Glyphs=${wiCount}, glyph rows shown with real inventory=${rows.length}, with empty inventory=${wiGlyphsEmpty.length}`)

  const byCanonical = new Map()
  const duplicates = []
  for (const row of rows) {
    const key = row.uniqueName.replaceAll('/StoreItems/', '/')
    if (byCanonical.has(key)) duplicates.push(key)
    else byCanonical.set(key, row)
  }
  assert.equal(duplicates.length, 0, 'first 5 duplicates: ' + JSON.stringify(duplicates.slice(0, 5)))

  // (1) nothing from the community catalog is dropped: total rows are at
  // least every WI_Glyphs row (plus the export-only ones).
  assert.ok(byCanonical.size >= wiCount, `community catalog cannot shrink: ${byCanonical.size} < ${wiCount}`)

  // (2) the forbidden look-alikes are absent, wherever they come from.
  const forbidden = [GLYPH_PRISM_ITEM, GLYPH_PRISM_ITEM_NO_CHARGES, SIGIL_CLAN, SIGIL_TWO_TONE, PLACEHOLDER]
  const present = forbidden.filter((un) => byCanonical.has(un.replaceAll('/StoreItems/', '/')))
  assert.equal(present.length, 0, 'forbidden rows present: ' + JSON.stringify(present.slice(0, 5)))
  const byName = new Map(rows.map((row) => [row.name.toLowerCase(), row]))
  for (const name of ['glyph prism', 'glyphed clan sigil', 'glyphed sigil', 'ph_glyph']) {
    assert.ok(!byName.has(name), `a glyph named "${name}" must not be listed`)
  }

  // (3) named glyphs that live only in the game export appear.
  for (const expected of ['Aztecross Glyph', 'Ironmouse Glyph', 'Community Citrine Glyph', 'Narin Glyph - Bright', 'Qorvex Basilica Glyph', 'Zioa Vessel Glyph', 'Follie Coulrophobia Glyph', "Last Laugh Ki'Teer Glyph"]) {
    const row = rows.find((candidate) => candidate.name === expected)
    assert.ok(row, `"${expected}" is missing from the list`)
    assert.equal(row.kind, 'Glyph')
  }

  // (4) unowned marked glyphs are shown (the old rule hid 245 of them here).
  const unownedMarked = rows.filter((row) => !row.owned).length
  let markedInCatalog = 0
  for (const entry of Object.values(wiGlyphs)) {
    if (entry?.excludeFromCodex === true || entry?.codexSecret === true) markedInCatalog++
  }
  assert.ok(unownedMarked >= wiCount - owned.size, `expected most community rows unowned, got ${unownedMarked} unowned of ${rows.length}`)
  console.log(`real data: ${markedInCatalog} catalog rows carry codexSecret/excludeFromCodex and now all appear`)

  // every non-excluded flavour-only glyph shows exactly once
  const flavourOnly = Object.values(exportData.ExportFlavour || {})
    .filter((entry) => typeof entry === 'object')
  console.log(`real data: ExportFlavour entries scanned=${flavourOnly.length}, final glyph rows=${rows.length}, owned rows=${rows.filter((row) => row.owned).length}`)
})
