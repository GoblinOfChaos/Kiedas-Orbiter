import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeVendors } from '../scripts/build-wiki-vendors-acquisition.mjs'

test('mergeVendors handles both offering shapes and vendor renames', () => {
  const wikiVendors = {
    Market: {
      Offerings: [
        { '1': 'Braton', '2': 25000 },
        ['Lex', 50000],
      ],
    },
    'Release Vestigial Motes': {
      Offerings: [
        ['Jade'],
      ],
    },
    'Baro Ki\'Teer': {
      Offerings: [
        { '1': 'Primed Flow' },
      ],
    },
  }

  const existing = {
    Braton: ['In-Game Market'],
    Jade: ['Release Vestigal Motes'],
  }

  const { result, report } = mergeVendors(wikiVendors, existing)

  assert.deepEqual(result.Braton, ['In-Game Market'])
  assert.deepEqual(result.Jade, ['Release Vestigal Motes'])
  assert.deepEqual(result.Lex, ['In-Game Market'])
  assert.deepEqual(result['Primed Flow'], ["Baro Ki'Teer"])
  assert.deepEqual(report.addedItems, [
    { item: 'Lex', vendors: ['In-Game Market'] },
    { item: 'Primed Flow', vendors: ["Baro Ki'Teer"] },
  ])
  assert.deepEqual(report.addedVendors, [])
  assert.deepEqual(report.heldNotOnWiki, [])
})

test('mergeVendors appends missing vendors, adds new items sorted, and keeps app-only items/vendors', () => {
  const wikiVendors = {
    'Master Teasonai': {
      Offerings: [
        { '1': 'Kubrow Egg' },
        ['Alpha Mod'],
      ],
    },
    Market: {
      Offerings: [
        ['Alpha Mod'],
        { '1': 'Kubrow Egg' },
      ],
    },
  }

  const existing = {
    'Kubrow Egg': ['Earth', 'Master Teasonai'],
    'Nightwave Aura': ['Nightwave'],
  }

  const { result, report } = mergeVendors(wikiVendors, existing)

  // Existing item order and vendor order preserved; missing wiki vendor appended at end
  assert.deepEqual(Object.keys(result), ['Kubrow Egg', 'Nightwave Aura', 'Alpha Mod'])
  assert.deepEqual(result['Kubrow Egg'], ['Earth', 'Master Teasonai', 'In-Game Market'])
  // App-only item kept untouched
  assert.deepEqual(result['Nightwave Aura'], ['Nightwave'])
  // Wholly new item gets its wiki vendors sorted alphabetically
  assert.deepEqual(result['Alpha Mod'], ['In-Game Market', 'Master Teasonai'])

  assert.deepEqual(report.addedItems, [
    { item: 'Alpha Mod', vendors: ['In-Game Market', 'Master Teasonai'] },
  ])
  assert.deepEqual(report.addedVendors, [
    { item: 'Kubrow Egg', vendors: ['In-Game Market'] },
  ])
  assert.deepEqual(report.heldNotOnWiki, [
    { item: 'Kubrow Egg', vendors: ['Earth'] },
    { item: 'Nightwave Aura', vendors: ['Nightwave'] },
  ])
})

test('mergeVendors is idempotent when run twice on its own output', () => {
  const wikiVendors = {
    Market: {
      Offerings: [{ '1': 'Soma' }, ['Vasto']],
    },
    'Cephalon Simaris': {
      Offerings: [['Soma']],
    },
  }

  const existing = {
    Soma: ['In-Game Market'],
    'App Only Item': ['Nightwave'],
  }

  const first = mergeVendors(wikiVendors, existing)
  const second = mergeVendors(wikiVendors, first.result)

  assert.deepEqual(second.result, first.result)
  assert.deepEqual(Object.keys(second.result), Object.keys(first.result))
  assert.deepEqual(second.report.addedItems, [])
  assert.deepEqual(second.report.addedVendors, [])
  assert.deepEqual(second.report.heldNotOnWiki, first.report.heldNotOnWiki)
})

test('mergeVendors is pure and does not mutate inputs', () => {
  const wikiVendors = {
    Market: {
      Offerings: [{ '1': 'New Item' }, ['Shared Item']],
    },
  }
  const existing = {
    'Shared Item': ['Old Vendor'],
  }

  const wikiSnapshot = JSON.stringify(wikiVendors)
  const existingSnapshot = JSON.stringify(existing)

  const { result } = mergeVendors(wikiVendors, existing)
  result['Shared Item'].push('Mutated After')

  assert.equal(JSON.stringify(wikiVendors), wikiSnapshot)
  assert.equal(JSON.stringify(existing), existingSnapshot)
})
