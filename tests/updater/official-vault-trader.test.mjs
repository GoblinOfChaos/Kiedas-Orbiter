import test from 'node:test'
import assert from 'node:assert/strict'
import { officialVaultTrader, compareVaultStock, pickVaultTrader } from '../../src/lib/officialVaultTrader.js'

const ms = (iso) => ({ $date: { $numberLong: String(Date.parse(iso)) } })
// Shape copied from the live official world state, 2026-12-16 (PrimeVaultTraders[0], cut down).
const ws = { PrimeVaultTraders: [{
  Activation: ms('2026-11-26T19:00:00Z'), Expiry: ms('2027-01-07T19:20:00Z'),
  Manifest: [
    { ItemType: '/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVSevagothPrimeSinglePack', PrimePrice: 6 },
    { ItemType: '/Lotus/StoreItems/Types/Game/Projections/T4VoidProjectionSevagothHydroidVaultABronze', RegularPrice: 1 },
  ],
}] }
const fan = { activation: '2026-11-26T19:00:00.000Z', expiry: '2027-01-07T19:20:00.000Z', inventory: [
  { uniqueName: '/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVSevagothPrimeSinglePack', item: 'M P V Sevagoth Prime Single Pack', ducats: 6, credits: null },
  { uniqueName: '/Lotus/StoreItems/Types/Game/Projections/T4VoidProjectionSevagothHydroidVaultABronze', item: 'T4 Void Projection Sevagoth Hydroid Vault A Bronze', ducats: null, credits: 1 },
] }
const now = Date.parse('2026-12-16T12:00:00Z')

test('Varzia is read from the official world state in the shape the screen already uses', () => {
  const trader = officialVaultTrader(ws, now)
  assert.equal(trader.source, 'official')
  assert.equal(trader.expiry, '2027-01-07T19:20:00.000Z')
  assert.deepEqual(trader.inventory.map((e) => [e.uniqueName, e.ducats, e.credits]), fan.inventory.map((e) => [e.uniqueName, e.ducats, e.credits]))
})

test('no official entry, an empty one, or an ended one gives nothing', () => {
  assert.equal(officialVaultTrader(null, now), null)
  assert.equal(officialVaultTrader({ PrimeVaultTraders: [{ Manifest: [] }] }, now), null)
  assert.equal(officialVaultTrader(ws, Date.parse('2027-02-01T00:00:00Z')), null)
})

test('the official stock is used first; the fan copy only stands in, marked', () => {
  assert.equal(pickVaultTrader(officialVaultTrader(ws, now), fan).source, 'official')
  assert.equal(pickVaultTrader(null, fan).source, 'fan')
  assert.equal(pickVaultTrader(null, null), null)
})

test('the checker names stock only one side has', () => {
  assert.deepEqual(compareVaultStock(officialVaultTrader(ws, now), fan), { onlyOfficial: [], onlyFan: [] })
  const fewer = { ...fan, inventory: fan.inventory.slice(0, 1) }
  assert.deepEqual(compareVaultStock(officialVaultTrader(ws, now), fewer), { onlyOfficial: [fan.inventory[1].uniqueName], onlyFan: [] })
})
