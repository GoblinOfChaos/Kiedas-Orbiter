import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadRealHarness } from '../../scripts/lib/real-data-harness.mjs'
import { buildGlyphItems } from '../../src/lib/glyphItems.js'

const norm = (path) => path.replaceAll('/StoreItems/', '/').toLowerCase()

test('glyphs include hidden and official entries, without excluded items or duplicates', () => {
  const glyph = '/Lotus/Types/AvatarImages/Hidden'
  const official = '/Lotus/Types/StoreItems/AvatarImages/NewGlyph'
  const entries = {
    [glyph]: { name: 'Hidden', codexSecret: true },
    '/Lotus/Types/Restoratives/Consumable/GlyphConsumable': { name: 'Glyph Prism' },
    '/Lotus/Types/Restoratives/Consumable/GlyphConsumableNoCharges': { name: 'Glyph Prism' },
    '/Lotus/Upgrades/Skins/Sigils/GlyphedClan': { name: 'Glyphed Clan Sigil' },
    '/Lotus/Upgrades/Skins/Sigils/Glyphed': { name: 'Glyphed Sigil' },
    '/Lotus/Types/StoreItems/AvatarImages/AvatarImagePHGlyph': { name: 'PH_GLYPH' },
  }
  const rows = buildGlyphItems({ WI_Glyphs: entries, ExportFlavour: { [official]: { name: '/name' }, '/Lotus/Types/StoreItems/AvatarImages/Hidden': { name: 'Duplicate' } }, dict: { '/name': 'New Glyph' } }, new Set(), () => null)
  assert.equal(rows.length, 2)
  assert.equal(rows.find((row) => row.uniqueName === glyph)?.owned, false)
  assert.equal(rows.find((row) => row.uniqueName === official)?.name, 'New Glyph')
})

test('saved game data includes the added glyphs once and reports the count', async () => {
  const { exportsBundle } = await loadRealHarness({ locale: 'en' })
  const inventory = JSON.parse(fs.readFileSync('/home/jedwards/.local/share/kiedas-orbiter-preview/data/user/inventory.json', 'utf8'))
  const owned = new Set(['WeaponSkins', 'FlavourItems', 'MiscItems', 'ShipDecorations'].flatMap((bucket) => (inventory[bucket] || []).map((entry) => entry.ItemType).filter(Boolean).map(norm)))
  const old = Object.entries(exportsBundle.WI_Glyphs || {}).filter(([path, entry]) => path && entry?.name && (owned.has(norm(path)) || (!entry.excludeFromCodex && !entry.codexSecret)))
  const rows = buildGlyphItems(exportsBundle, owned, () => null)
  const counts = new Map()
  for (const row of rows) counts.set(norm(row.uniqueName), (counts.get(norm(row.uniqueName)) || 0) + 1)
  const duplicates = [...counts].filter(([, count]) => count > 1)
  assert.equal(duplicates.length, 0, `first 5: ${JSON.stringify(duplicates.slice(0, 5))}`)
  const existing = new Set(Object.keys(exportsBundle.WI_Glyphs).map(norm))
  const added = rows.filter((row) => !existing.has(norm(row.uniqueName)))
  const forbidden = rows.filter((row) => /glyphconsumable(?:nocharges)?$|avatarimagephglyph$|\/upgrades\/skins\/sigils\//i.test(row.uniqueName))
  assert.equal(forbidden.length, 0, `first 5: ${JSON.stringify(forbidden.slice(0, 5))}`)
  assert.ok(added.length > 0, 'official glyphs missing from community list should appear')
  assert.ok(rows.some((row) => row.name === 'Community Citrine Glyph'), 'Community Citrine Glyph should appear')
  console.log(`Glyph rows before: ${old.length}; after: ${rows.length}; added official rows: ${added.length}; owned: ${rows.filter((row) => row.owned).length}`)
})
