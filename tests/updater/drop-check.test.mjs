import test from 'node:test'
import assert from 'node:assert/strict'
import { compareDropLists } from '../../scripts/updater/drop-check.mjs'

const official = {
  missionRewards: [{ place: 'Earth/Mantle (Excavation)', item: 'Oxium', rarity: 'Common', chance: 0.5 }],
  tauRewards: [{ place: 'Level 55 - 60 Tau Fornax Docks Bounty', item: 'Brysko Systems Blueprint', rarity: 'Rare', chance: 0.1 }],
}
const fan = [
  { place: 'Earth/Mantle (Excavation), Rotation A', item: 'oxium ', rarity: 'Common', chance: 50 },
  { place: 'Lith P10 Relic', item: 'Kullervo Prime Blueprint', rarity: 'Rare', chance: 2 },
]

test('names items only one of the two drop lists has, in both directions', () => {
  const r = compareDropLists(official, fan)
  assert.deepEqual(r.onlyOfficial, ['Brysko Systems Blueprint'])
  assert.deepEqual(r.onlyFan, ['Kullervo Prime Blueprint'])
  assert.equal(r.shared, 1)
})

test('faction purchases in the fan list are set aside, since the official page leaves them out on purpose', () => {
  const withShop = [...fan, { place: 'New Loka, Flawless', item: 'Abating Link (Trinity)', rarity: 'Common', chance: 100 }]
  const r = compareDropLists(official, withShop, { skipPlaces: new Set(['New Loka, Flawless']) })
  assert.deepEqual(r.onlyFan, ['Kullervo Prime Blueprint'])
})
