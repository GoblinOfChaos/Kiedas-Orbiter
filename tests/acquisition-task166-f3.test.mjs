import test from 'node:test'
import assert from 'node:assert/strict'
import { loadRealHarness } from '../scripts/lib/real-data-harness.mjs'

const harness = await loadRealHarness({ locale: 'en' })
const data = harness.exportsBundle
const info = await import('../src/lib/acquisitionInfo.js')
const { buildDropIndex } = await import('../src/lib/dropsParser.js')
const { discoverSubjects } = await import('../scripts/item-completeness.mjs')
const indexes = info.buildAllAcquisitionIndexes(data)
const drops = buildDropIndex(data)
const subjects = discoverSubjects(harness)

function rowsFor(path, name) {
  const i = indexes
  return info.getAcquisitionInfo(
    path, name, drops, data.AcquisitionOverrides,
    i.recipeResultIndex, i.marketIndex, i.bundleIndex, i.syndicateIndex,
    i.wikiSigilIndex, i.wikiVendorIndex, i.wikiTennoGenIndex, i.wikiBaroIndex,
    i.exportVendorIndex, i.alwaysAvailableIndex, i.glyphSupplementIndex,
    i.wikiBlueprintIndex, i.wikiResearchIndex, i.relicStateIndex,
    i.wikiResourceIndex, i.wikiPageAcquisitionIndex, i.wikiAcquisitionStatusIndex,
    i.exaltedWeaponIndex, i.exportComponentIndex,
  ).sources
}

function realItem(name) {
  const found = subjects.find((item) => item.name.toLowerCase() === name.toLowerCase())
  assert.ok(found, 'Real route missing: ' + name)
  return rowsFor(found.uniqueName, name)
}

test('1. Sun & Moon removes Not currently obtainable and includes Simaris standing', () => {
  const rows = rowsFor('/Lotus/Types/Friendly/PlayerControllable/Weapons/DuviriDualSwords', 'Sun & Moon')
  const texts = rows.map((r) => String(r.text || ''))
  assert.equal(texts.some((t) => /Not currently obtainable/i.test(t)), false, 'Unexpected Not currently obtainable: ' + JSON.stringify(texts))
  assert.ok(texts.some((t) => /The Duviri Paradox/i.test(t)), 'Missing Quest: The Duviri Paradox')
  assert.ok(texts.some((t) => /Simaris/i.test(t) && /100,000/.test(t)), 'Missing Cephalon Simaris 100,000 Standing route: ' + JSON.stringify(texts))
})

test('2. Railjack Mk III weapons do not repeat their own name', () => {
  for (const name of ['Apoc', 'Laith', 'Photor', 'Carcinnox', 'Pulsar']) {
    const found = subjects.find((item) => item.name.toLowerCase() === name.toLowerCase())
    assert.ok(found, 'Missing Railjack weapon: ' + name)
    const rows = rowsFor(found.uniqueName, name)
    const texts = rows.map((r) => String(r.text || ''))
    const doubled = texts.filter((t) => new RegExp(`${name}\\s+Mk\\s+${name}\\s+Mk`, 'i').test(t))
    assert.equal(doubled.length, 0, `${name} still has doubled Mk name: ` + JSON.stringify(doubled.slice(0, 5)))
  }
})

test('3. Lua Lenses show Lua Disruption Rotation C blueprint route instead of Focus tree', () => {
  const lenses = [
    ['/Lotus/Upgrades/Focus/AttackLensLua', 'Lua Madurai Lens'],
    ['/Lotus/Upgrades/Focus/DefenseLensLua', 'Lua Vazarin Lens'],
    ['/Lotus/Upgrades/Focus/PowerLensLua', 'Lua Zenurik Lens'],
    ['/Lotus/Upgrades/Focus/TacticLensLua', 'Lua Naramon Lens'],
  ]
  for (const [path, name] of lenses) {
    const rows = rowsFor(path, name)
    const texts = rows.map((r) => String(r.text || ''))
    assert.equal(texts.some((t) => /Unlocked via the Focus tree/i.test(t)), false, `${name} still shows Focus tree rule`)
    assert.ok(texts.some((t) => /Lua/i.test(t) && /Disruption/i.test(t) && /Rotation C/i.test(t)), `${name} missing Lua Disruption Rotation C: ` + JSON.stringify(texts))
  }
})

test('4. Void Offerings include price, discontinued note, and no stray Found at', () => {
  const offerings = [
    ['/Lotus/Types/Restoratives/Consumable/CreditChipLarge', 'Passionate Void Offering', '100,000'],
    ['/Lotus/Types/Restoratives/Consumable/CreditChipMedium', 'Faithful Void Offering', '10,000'],
    ['/Lotus/Types/Restoratives/Consumable/CreditChipSmall', 'Humble Void Offering', '1,000'],
  ]
  for (const [path, name, price] of offerings) {
    const rows = rowsFor(path, name)
    const texts = rows.map((r) => String(r.text || ''))
    assert.equal(texts.some((t) => /^Found at /i.test(t)), false, `${name} has stray Found at: ` + JSON.stringify(texts))
    assert.ok(texts.some((t) => t.includes(price)), `${name} missing price ${price}: ` + JSON.stringify(texts))
    assert.ok(texts.some((t) => /discontinued after the event/i.test(t)), `${name} missing discontinued note: ` + JSON.stringify(texts))
  }
})

test('5. Dorrclave Blade, Hilt, and String have complete construction sentence', () => {
  const parts = [
    ['/Lotus/Types/Recipes/Weapons/WeaponParts/TnDagathBladeWhipBladeBlueprint', 'Dorrclave Blade'],
    ['/Lotus/Types/Recipes/Weapons/WeaponParts/TnDagathBladeWhipHiltBlueprint', 'Dorrclave Hilt'],
    ['/Lotus/Types/Recipes/Weapons/WeaponParts/TnDagathBladeWhipStringBlueprint', 'Dorrclave String'],
  ]
  for (const [path, name] of parts) {
    const rows = rowsFor(path, name)
    const texts = rows.map((r) => String(r.text || ''))
    assert.equal(texts.some((t) => /immediately following(?:\s+the room's cons)?$/i.test(t)), false, `${name} is truncated: ` + JSON.stringify(texts))
    assert.ok(texts.some((t) => /immediately following the room's construction\./i.test(t)), `${name} missing completed sentence: ` + JSON.stringify(texts))
  }
})

test('6. Primed Sure Footed is a single line with 400, 600, and 900', () => {
  const rows = rowsFor('/Lotus/Upgrades/Mods/Warframe/Expert/AvatarKnockdownResistanceModExpert', 'Primed Sure Footed')
  const texts = rows.map((r) => String(r.text || ''))
  assert.equal(texts.length, 1, 'Expected 1 line for Primed Sure Footed, got: ' + JSON.stringify(texts))
  assert.match(texts[0], /400, 600, and 900 milestone until selected\./i)
})

test('7. Secondary and Primary Arcane Adapters split The Descendia and Teshin sentences', () => {
  for (const [path, name] of [
    ['/Lotus/Types/Items/MiscItems/WeaponSecondaryArcaneUnlocker', 'Secondary Arcane Adapter'],
    ['/Lotus/Types/Items/MiscItems/WeaponPrimaryArcaneUnlocker', 'Primary Arcane Adapter'],
  ]) {
    const rows = rowsFor(path, name)
    const texts = rows.map((r) => String(r.text || ''))
    assert.equal(texts.some((t) => /The Descendia\s+Can be purchased/i.test(t)), false, `${name} still runs sentences together: ` + JSON.stringify(texts))
    assert.ok(texts.some((t) => /The Descendia/i.test(t)), `${name} missing The Descendia`)
    assert.ok(texts.some((t) => /Teshin's Steel Path Honors for 15 Steel Essence/i.test(t)), `${name} missing Teshin route`)
  }
})

test('8. Sporulate Sac splits Requiem Obelisks from Rolizor/Spitia Infested Cysts', () => {
  const rows = rowsFor('/Lotus/Types/Items/Fish/Deimos/FishParts/DeimosInfestedFishEPartItem', 'Sporulate Sac')
  const texts = rows.map((r) => String(r.text || ''))
  assert.equal(texts.some((t) => /Requiem Obelisks\s+Sporulate Sacs/i.test(t)), false, 'Sporulate Sac still runs sentences together: ' + JSON.stringify(texts))
  assert.ok(texts.some((t) => /Requiem Obelisks/i.test(t)), 'Missing Requiem Obelisks')
  assert.ok(texts.some((t) => /Rolizor Infested/i.test(t)), 'Missing Rolizor Infested Cysts')
})
