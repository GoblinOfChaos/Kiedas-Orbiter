import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { cosmeticType, isCosmeticCustomsEntry } from '../src/lib/cosmeticType.js'

const families = new Set(['antimatter', 'cowgirl', 'excalibur'])
const parazons = ['DaxDuviriParazonSkin', 'EvilBaroParazonSkin', 'TnRailjackDataKnife']

test('Voidshell and Parazon examples go to their categories', () => {
  for (const [id, icon, expected] of [
    ['/Lotus/Upgrades/Skins/AntiMatter/NovaVoidShellSkin', '', 'Voidshell'],
    ['/Lotus/Upgrades/Skins/Cowgirl/MesaVoidShellHelmet', '', 'Voidshell'],
    ['/Lotus/Upgrades/Skins/Armor/WarframeDefaults/FrostVoidshellArmArmor', '', 'Voidshell'],
    ['/Lotus/Upgrades/Skins/TextureOverrides/X', '/Lotus/Interface/Icons/Cosmetics/TileableTextures/X.png', 'Voidshell'],
    ['/Lotus/Upgrades/Skins/Armor/SomeArmor', '', 'Armor'],
    ['/Lotus/Upgrades/Skins/Excalibur/SomeSkin', '', 'Warframe'],
    ...parazons.map(name => [`/Lotus/Upgrades/Skins/Parazon/${name}`, '', 'Parazon']),
    ['/Lotus/Upgrades/Skins/Elsewhere/ExampleParazonSkin', '', 'Parazon'],
  ]) assert.equal(cosmeticType(id, icon, 'Skin', families), expected, id)
  assert.equal(cosmeticType('/Lotus/ParazonEmote', '', 'Emote', families), 'Emote')
})

test('both category names exist in every language', () => {
  for (const file of fs.readdirSync('src/lib/i18n').filter(name => name.endsWith('.json'))) {
    const translations = JSON.parse(fs.readFileSync(path.join('src/lib/i18n', file), 'utf8'))
    assert.equal(translations.ui['cosmetics.kind_voidshell'], 'Voidshell', file)
    assert.equal(translations.ui['cosmetics.kind_parazon'], 'Parazon', file)
  }
})

test('real saved game data places every matching item in its category', () => {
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
    if (!isCosmeticCustomsEntry(id)) continue
    if (/voidshell/i.test(`${id} ${entry?.icon || ''}`) || /\/cosmetics\/tileabletextures\//i.test(entry?.icon || '')) {
      count++
      if (cosmeticType(id, entry?.icon, 'Skin', frameFamilies) !== 'Voidshell') errors.push(id)
    }
  }
  assert.ok(count >= 90, `Only ${count} Voidshell items found`)
  assert.equal(errors.length, 0, `First 5: ${JSON.stringify(errors.slice(0, 5))}`)
  for (const name of parazons) {
    const id = `/Lotus/Upgrades/Skins/Parazon/${name}`
    assert.ok(data.ExportCustoms[id], `Missing ${id}`)
    assert.equal(cosmeticType(id, data.ExportCustoms[id].icon, 'Skin', frameFamilies), 'Parazon', id)
  }
})
