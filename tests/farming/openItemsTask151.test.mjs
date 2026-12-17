import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadRealHarness } from '../../scripts/lib/real-data-harness.mjs'

test('TASK-151I: Glaive Blueprint, Heat Dagger Blueprint, Basmu, Ceti Lacera, and Riven Mods', async t => {
  const harness = await loadRealHarness({ locale: 'en' })
  const { buildDropIndex } = await import('../../src/lib/dropsParser.js')
  const { buildAllAcquisitionIndexes, getAcquisitionInfo } = await import('../../src/lib/acquisitionInfo.js')
  const ix = buildAllAcquisitionIndexes(harness.exportsBundle)
  const di = buildDropIndex(harness.exportsBundle)
  const { discoverSubjects } = await import('../../scripts/item-completeness.mjs')
  const subjects = discoverSubjects(harness)
  const overrides = JSON.parse(fs.readFileSync('src-tauri/data/assets/data/acquisition_overrides.json', 'utf8'))
  const flat = rows => (rows || []).flatMap(row => row.sources ? flat(row.sources) : [row])

  function getDrawerLines(uniqueName, name) {
    const result = getAcquisitionInfo(uniqueName, name, di, overrides,
      ix.recipeResultIndex, ix.marketIndex, ix.bundleIndex, ix.syndicateIndex,
      ix.wikiSigilIndex, ix.wikiVendorIndex, ix.wikiTennoGenIndex, ix.wikiBaroIndex,
      ix.exportVendorIndex, ix.alwaysAvailableIndex, ix.glyphSupplementIndex,
      ix.wikiBlueprintIndex, ix.wikiResearchIndex, ix.relicStateIndex, ix.wikiResourceIndex,
      ix.wikiPageAcquisitionIndex, ix.wikiAcquisitionStatusIndex, ix.exaltedWeaponIndex, ix.exportComponentIndex)
    return flat(result.sources).map(row => String(row.text || ''))
  }

  function assertNoEmptyLines(name, lines) {
    assert.ok(lines.length > 0, `${name}: expected at least one source line`)
    const emptyIdx = lines.findIndex(line => line.trim().length === 0)
    assert.equal(emptyIdx, -1, `${name}: found empty source line at index ${emptyIdx}: ${JSON.stringify(lines)}`)
  }

  // A. Glaive Blueprint and Heat Dagger Blueprint
  for (const weaponName of ['Glaive', 'Heat Dagger']) {
    const bpName = `${weaponName} Blueprint`
    await t.test(bpName, () => {
      const subject = subjects.find(item => item.name.toLowerCase() === weaponName.toLowerCase())
      assert.ok(subject, `Missing real item: ${weaponName}`)
      const recipe = ix.recipeResultIndex.get(subject.uniqueName)
      const bpUnique = recipe?.blueprintUniqueName
      assert.ok(bpUnique, `Missing blueprintUniqueName for ${weaponName}`)
      const lines = getDrawerLines(bpUnique, bpName)
      const text = lines.join(' | ')
      assertNoEmptyLines(bpName, lines)
      assert.match(text, /Nightwave/i, `${bpName}: ${text}`)
      assert.doesNotMatch(text, /rotating/i, `${bpName}: should not say rotating: ${text}`)
      assert.match(text, /50/, `${bpName}: should keep 50 credit price: ${text}`)
      const overrideVal = overrides.components[`${weaponName}|Blueprint`]
      assert.ok(overrideVal, `Missing override for ${weaponName}|Blueprint`)
      assert.match(overrideVal, /Nightwave Offerings/i)
      assert.doesNotMatch(overrideVal, /rotating/i)
    })
  }

  // B. Riven Mods
  const generalRivenTypes = [
    { name: 'Rifle Riven Mod', teshin: true },
    { name: 'Pistol Riven Mod', teshin: false },
    { name: 'Melee Riven Mod', teshin: false },
    { name: 'Shotgun Riven Mod', teshin: true },
    { name: 'Kitgun Riven Mod', teshin: true },
    { name: 'Zaw Riven Mod', teshin: true },
  ]
  const sporadicPatterns = [
    /Enter Nihil's Oubliette.*60/i,
    /Nihil/i,
    /Nightwave.*rank/i,
    /1999 Calendar/i,
    /Tactical Alert/i,
    /Gift from the Lotus/i,
    /Daily Tribute.*Evergreen/i,
    /Clan Weekly Initiatives.*Tier 2/i,
  ]

  for (const { name, teshin } of generalRivenTypes) {
    await t.test(name, () => {
      const subject = subjects.find(item => item.name.toLowerCase() === name.toLowerCase())
      assert.ok(subject, `Missing real item: ${name}`)
      const lines = getDrawerLines(subject.uniqueName, subject.name)
      const text = lines.join(' | ')
      assertNoEmptyLines(name, lines)
      for (const p of [
        /Palladino/i, /Sortie/i, /Archon Hunt/i, /Steel Path Circuit/i,
        /Descendia/i, /Icebind/i, /Acrithis/i, ...sporadicPatterns,
      ]) {
        assert.match(text, p, `${name}: missing ${p}: ${text}`)
      }
      if (teshin) {
        assert.match(text, /Teshin/i, `${name}: should include Teshin: ${text}`)
      } else {
        assert.doesNotMatch(text, /Teshin/i, `${name}: should not include Teshin: ${text}`)
      }
    })
  }

  await t.test('Archgun Riven Mod', () => {
    const name = 'Archgun Riven Mod'
    const subject = subjects.find(item => item.name.toLowerCase() === name.toLowerCase())
    assert.ok(subject, `Missing real item: ${name}`)
    const lines = getDrawerLines(subject.uniqueName, subject.name)
    const text = lines.join(' | ')
    assertNoEmptyLines(name, lines)
    assert.match(text, /Arbitration Honors.*35 Vitus Essence/i, `${name}: ${text}`)
  })

  await t.test('Companion Weapon Riven Mod', () => {
    const name = 'Companion Weapon Riven Mod'
    const subject = subjects.find(item => item.name.toLowerCase() === name.toLowerCase())
    assert.ok(subject, `Missing real item: ${name}`)
    const lines = getDrawerLines(subject.uniqueName, subject.name)
    const text = lines.join(' | ')
    assertNoEmptyLines(name, lines)
    assert.match(text, /Cephalon Simaris.*100,000 Standing/i, `${name}: ${text}`)
    assert.match(text, /Acrithis.*20 Pathos Clamp/i, `${name}: ${text}`)
  })

  // C. Basmu and Ceti Lacera (weapon and blueprint)
  for (const weaponName of ['Basmu', 'Ceti Lacera']) {
    const subject = subjects.find(item => item.name.toLowerCase() === weaponName.toLowerCase())
    assert.ok(subject, `Missing real item: ${weaponName}`)
    const recipe = ix.recipeResultIndex.get(subject.uniqueName)
    const bpUnique = recipe?.uniqueName || subject.uniqueName

    for (const [label, uniqueName, itemName] of [
      [weaponName, subject.uniqueName, weaponName],
      [`${weaponName} Blueprint`, bpUnique, `${weaponName} Blueprint`],
    ]) {
      await t.test(label, () => {
        const lines = getDrawerLines(uniqueName, itemName)
        const text = lines.join(' | ')
        assertNoEmptyLines(label, lines)
        assert.match(text, /not currently (?:available|obtainable)/i, `${label}: ${text}`)
        assert.match(text, /Nights of Naberus.*October.*Daughter.*125 Mother Token/i, `${label}: ${text}`)
        assert.match(text, /trad(?:ed|able)/i, `${label}: ${text}`)
        assert.doesNotMatch(text, /Price listed in the export: 20x Marks of Valiance/i, `${label}: ${text}`)
        assert.ok(
          !(/Has no purchase limit/i.test(text) && /purchase limit of 1/i.test(text)),
          `${label}: contradicting purchase limit lines: ${text}`
        )
      })
    }
  }
})

// "Nora's Mix Vol. 6 Cred" is one currency name: the drawer must not cut the sentence after "Vol."
test('route splitter keeps Nora\'s Mix Vol. 6 Cred in one piece but still splits ordinary sentences', async () => {
  const { splitAcquisitionRouteText } = await import('../../src/lib/acquisitionInfo.js')
  assert.deepEqual(splitAcquisitionRouteText("Sold by Nightwave for 50 Nora's Mix Vol. 6 Cred."), ["Sold by Nightwave for 50 Nora's Mix Vol. 6 Cred."])
  assert.deepEqual(splitAcquisitionRouteText('Reward from Sorties. Sold by Teshin for 75 Steel Essence.'), ['Reward from Sorties.', 'Sold by Teshin for 75 Steel Essence.'])
})
