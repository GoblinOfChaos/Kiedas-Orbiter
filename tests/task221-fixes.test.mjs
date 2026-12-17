import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { cleanStatName } from '../src/lib/rivenOcrI18n.js'
import { parseInventory } from '../src/lib/inventoryParser.js'
import { makeHarness } from '../scripts/lib/real-data-harness.mjs'

// (12) Short / whitespace OCR text must return '' (unknown) instead of guessing via kl.includes(rl)
test('cleanStatName returns empty string for whitespace and very short text instead of guessing', () => {
  for (const shortText of [' ', '   ', 'a', 'e', 'x', 'to', 'in', 'dam', 'cri', 'crit', 'chan']) {
    assert.equal(cleanStatName(shortText, new Map()), '', `expected unknown for ${JSON.stringify(shortText)}`)
  }
})

test('cleanStatName still resolves valid short exact stats and longer truncated stats', () => {
  assert.equal(cleanStatName('Heat', new Map()), 'heat_damage')
  assert.equal(cleanStatName('Cold', new Map()), 'cold_damage')
  assert.equal(cleanStatName('Zoom', new Map()), 'zoom')
  assert.equal(cleanStatName('Range', new Map()), 'range')
  assert.equal(cleanStatName('Damage to Grin', new Map()), 'damage_vs_grineer')
})

// (13) inventoryParser.js must define isGilded once without inner shadowing, preserving beast & modular behavior
test('inventoryParser.js defines isGilded once without inner shadowing', () => {
  const src = fs.readFileSync(new URL('../src/lib/inventoryParser.js', import.meta.url), 'utf8')
  const matches = src.match(/\bconst\s+isGilded\s*=/g) ?? []
  assert.equal(matches.length, 1, `expected 1 const isGilded declaration, found ${matches.length}`)
})

test('companion gilding and kubrow/kavat mastery behavior is preserved', () => {
  const harness = makeHarness({
    dict: {
      '/Lotus/Language/TestKubrow': 'Test Kubrow',
      '/Lotus/Language/TestPredasite': 'Test Predasite',
    },
    ExportImages: {},
    ExportSentinels: {
      '/Lotus/Types/Game/KubrowPet/TestKubrow': {
        name: '/Lotus/Language/TestKubrow',
        productCategory: 'KubrowPets',
      },
      '/Lotus/Types/Game/InfestedPredatorPet/TestPredasite': {
        name: '/Lotus/Language/TestPredasite',
        productCategory: 'KubrowPets',
      },
    },
  })

  const parsedUngilded = parseInventory({
    KubrowPets: [
      { ItemType: '/Lotus/Types/Game/KubrowPet/TestKubrow', UpgradeLevel: 30, XP: 900000 },
      { ItemType: '/Lotus/Types/Game/InfestedPredatorPet/TestPredasite', UpgradeLevel: 30, XP: 900000 },
    ],
    XPInfo: [
      { ItemType: '/Lotus/Types/Game/KubrowPet/TestKubrow', XP: 900000 },
      { ItemType: '/Lotus/Types/Game/InfestedPredatorPet/TestPredasite', XP: 900000 },
    ],
  }, harness.exportsBundle, harness.dict, 'en', null)

  const kubrow = (parsedUngilded.beasts || []).find(b => b.unique_name === '/Lotus/Types/Game/KubrowPet/TestKubrow')
  const ungildedPred = (parsedUngilded.beasts || []).find(b => b.unique_name === '/Lotus/Types/Game/InfestedPredatorPet/TestPredasite')
  assert.ok(kubrow, 'kubrow should be parsed')
  assert.equal(kubrow.mastered, true)
  assert.equal(kubrow.mastery_xp, 6000)
  assert.ok(ungildedPred, 'ungilded predasite should be parsed')
  assert.equal(ungildedPred.mastered, false)
  assert.equal(ungildedPred.mastery_xp, 0)

  const parsedGilded = parseInventory({
    KubrowPets: [
      { ItemType: '/Lotus/Types/Game/InfestedPredatorPet/TestPredasite', UpgradeLevel: 30, XP: 900000, Details: { Name: 'GildedPet' } },
    ],
    XPInfo: [
      { ItemType: '/Lotus/Types/Game/InfestedPredatorPet/TestPredasite', XP: 900000 },
    ],
  }, harness.exportsBundle, harness.dict, 'en', null)
  const gildedPred = (parsedGilded.beasts || []).find(b => b.unique_name === '/Lotus/Types/Game/InfestedPredatorPet/TestPredasite')
  assert.ok(gildedPred, 'gilded predasite should be parsed')
  assert.equal(gildedPred.mastered, true)
  assert.equal(gildedPred.mastery_xp, 6000)
})
