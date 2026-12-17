import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { cosmeticType, isCosmeticCustomsEntry } from '../src/lib/cosmeticType.js'

const families = new Set(['antimatter', 'cowgirl', 'excalibur'])

test('MeleeDangles Sugatra examples and normal melee skins', () => {
  for (const [id, icon, expected] of [
    // Sugatra (melee charm) fixtures: uniqueName under /MeleeDangles/, icon under Cosmetics/Sugatras/
    ['/Lotus/Upgrades/Skins/MeleeDangles/AnpuSugatra', '/Lotus/Interface/Icons/Cosmetics/Sugatras/AnpuSugatra.png', 'Sugatra'],
    ['/Lotus/Upgrades/Skins/MeleeDangles/KiTeerSugatra', '/Lotus/Interface/Icons/Cosmetics/Sugatras/KiTeerSugatra.png', 'Sugatra'],
    ['/Lotus/Upgrades/Skins/MeleeDangles/CatenoPrimeSugatra', '/Lotus/Interface/Icons/Cosmetics/Sugatras/CatenoPrimeSugatra.png', 'Sugatra'],
    // A normal melee skin must stay Melee
    ['/Lotus/Upgrades/Skins/SteamWorkshop/DaggerCrubbakSkin', '/Lotus/Interface/Icons/Store/Weapon/Dagger/DaggerCrubbak.png', 'Melee'],
  ]) assert.equal(cosmeticType(id, icon, 'Skin', families), expected, id)
})

test('Sugatra category name exists in every language', () => {
  for (const file of fs.readdirSync('src/lib/i18n').filter(name => name.endsWith('.json'))) {
    const translations = JSON.parse(fs.readFileSync(path.join('src/lib/i18n', file), 'utf8'))
    assert.equal(translations.ui['cosmetics.kind_sugatra'], 'Sugatra', file)
  }
})

test('real saved game data places every MeleeDangles item in Sugatra', () => {
  assert.ok(process.env.PREVIEW_DATA_DIR, 'PREVIEW_DATA_DIR must be set')
  const data = JSON.parse(fs.readFileSync(path.join(process.env.PREVIEW_DATA_DIR, 'export/combined_export_cache.json'), 'utf8'))
  const frameFamilies = new Set()
  for (const [id, entry] of Object.entries(data.ExportWarframes || {})) {
    if (entry?.productCategory !== 'Suits') continue
    const match = /^\/Lotus\/Powersuits\/([^/]+)\//.exec(id)
    if (match) frameFamilies.add(match[1].toLowerCase())
    for (const word of (data.dict?.[entry?.name] || entry?.name || '').split(/[^A-Za-z0-9]+/)) {
      if (word && word.toLowerCase() !== 'prime') frameFamilies.add(word.toLowerCase())
    }
  }
  let count = 0
  const errors = []
  for (const [id, entry] of Object.entries(data.ExportCustoms || {})) {
    if (!/\/skins\/meleedangles\//i.test(id)) continue
    if (!isCosmeticCustomsEntry(id)) continue
    count++
    if (cosmeticType(id, entry?.icon, 'Skin', frameFamilies) !== 'Sugatra') errors.push(id)
  }
  assert.ok(count >= 55, `Only ${count} MeleeDangles Sugatra items found`)
  assert.equal(errors.length, 0, `First 5: ${JSON.stringify(errors.slice(0, 5))}`)
})
