import test from 'node:test'
import assert from 'node:assert/strict'
import { compareItemLists, compareRelics, officialRelicName } from '../../scripts/updater/item-check.mjs'

test('names items only one side has, by official ID', () => {
  const official = [
    { uniqueName: '/Lotus/Powersuits/Brysko/Brysko', name: 'Brysko' },
    { uniqueName: '/Lotus/Upgrades/Skins/Odd/OnlyOfficial', name: 'Only Official' },
  ]
  const fan = [
    { uniqueName: '/Lotus/Powersuits/Brysko/Brysko', name: 'Brysko' },
    { uniqueName: '/Lotus/Weapons/New/FanOnly', name: 'Fan Only' },
    { name: 'No ID entry' },
  ]
  const r = compareItemLists(official, fan)
  assert.deepEqual(r.onlyFan, [{ uniqueName: '/Lotus/Weapons/New/FanOnly', name: 'Fan Only' }])
  assert.deepEqual(r.onlyOfficial.map((e) => e.uniqueName), ['/Lotus/Upgrades/Skins/Odd/OnlyOfficial'])
  assert.equal(r.shared, 1)
})

test('store copies of an item count as the same item', () => {
  const r = compareItemLists([{ uniqueName: '/Lotus/Types/A' }], [{ uniqueName: '/Lotus/StoreItems/Types/A' }])
  assert.equal(r.shared, 1)
  assert.deepEqual([r.onlyFan, r.onlyOfficial], [[], []])
})

test('official relic places read as relic names', () => {
  assert.equal(officialRelicName('Lith P10 Relic (Intact)'), 'Lith P10 Intact')
  assert.equal(officialRelicName('Requiem II Relic (Radiant)'), 'Requiem II Radiant')
})

test('names relics only one side has and relics whose contents differ', () => {
  const official = [
    { place: 'Lith P10 Relic (Intact)', item: 'Kullervo Prime Blueprint' },
    { place: 'Lith P10 Relic (Intact)', item: 'Forma Blueprint' },
    { place: 'Meso V18 Relic (Intact)', item: 'Rauta Prime Barrel' },
    { place: 'Neo Z1 Relic (Intact)', item: 'Odd Part' },
  ]
  const fan = [
    { name: 'Lith P10 Intact', rewards: [{ item: { name: 'Kullervo Prime Blueprint' } }, { item: { name: 'forma blueprint' } }] },
    { name: 'Meso V18 Intact', rewards: [{ item: { name: 'Rauta Prime Stock' } }] },
    { name: 'Axi Q9 Intact', rewards: [] },
  ]
  const r = compareRelics(official, fan)
  assert.deepEqual(r.onlyOfficial, ['Neo Z1 Intact'])
  assert.deepEqual(r.onlyFan, ['Axi Q9 Intact'])
  assert.deepEqual(r.contentsDiffer, [{ relic: 'Meso V18 Intact', onlyOfficial: ['Rauta Prime Barrel'], onlyFan: ['Rauta Prime Stock'] }])
  assert.equal(r.shared, 2)
})

test('relic names match whatever the letter case, and general relic entries without a refinement are skipped', () => {
  const r = compareRelics([{ place: 'Requiem Ii Relic (Intact)', item: 'Kuva' }], [
    { name: 'Requiem II Intact', rewards: [{ item: { name: 'Kuva' } }] },
    { name: 'Lith Relic', rewards: [] },
  ])
  assert.deepEqual([r.onlyOfficial, r.onlyFan, r.contentsDiffer, r.shared], [[], [], [], 1])
})
