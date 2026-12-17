import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { cosmeticType, isCosmeticCustomsEntry } from '../src/lib/cosmeticType.js'

test('Lotus skins get their own category', () => {
  assert.equal(cosmeticType('/Lotus/Upgrades/Skins/Lotus/Example', '', 'Skin', new Set()), 'Lotus')
  assert.equal(cosmeticType('/Lotus/Upgrades/Skins/Unknown/Example', '', 'Skin', new Set()), 'Other')
  assert.equal(cosmeticType('/Lotus/Upgrades/Skins/Lotus/Example', '', 'Sigil', new Set()), 'Sigil')
})

test('four tabs have labels in all 15 languages and appear in the screen', () => {
  const files = fs.readdirSync('src/lib/i18n').filter(file => file.endsWith('.json'))
  assert.equal(files.length, 15)
  const screen = fs.readFileSync('src/screens/Cosmetics.jsx', 'utf8')
  assert.match(screen, /'palette', 'instrument', 'interface', 'lotus', 'decoration'/)
  for (const [key, label] of Object.entries({ palette: 'Color Palette', instrument: 'Instrument', interface: 'Interface', lotus: 'Lotus' })) {
    assert.ok(screen.includes(`${key}: 'cosmetics.kind_${key}'`))
    for (const file of files) {
      const data = JSON.parse(fs.readFileSync(path.join('src/lib/i18n', file), 'utf8'))
      assert.equal(data.ui[`cosmetics.kind_${key}`], label, file)
    }
  }
})

test('saved official Lotus skins all use the Lotus category', () => {
  const data = JSON.parse(fs.readFileSync(path.join(process.env.PREVIEW_DATA_DIR, 'export/combined_export_cache.json'), 'utf8'))
  let count = 0
  for (const [id, entry] of Object.entries(data.ExportCustoms)) {
    if (!/\/upgrades\/skins\/lotus\//i.test(id) || !isCosmeticCustomsEntry(id)) continue
    count++
    assert.equal(cosmeticType(id, entry?.icon, 'Skin', new Set()), 'Lotus', id)
  }
  assert.ok(count >= 8, `Found ${count} Lotus skins`)
})
