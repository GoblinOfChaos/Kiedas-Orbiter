import test from 'node:test'
import assert from 'node:assert/strict'
import { loadRealHarness } from '../scripts/lib/real-data-harness.mjs'
import { buildFlavourExtraItems } from '../src/lib/flavourExtraGroups.js'

test('landing craft ornaments use names, pictures and saved ownership', () => {
  const first = '/Lotus/Upgrades/Skins/Liset/First'
  const second = '/Lotus/StoreItems/Upgrades/Skins/Liset/Second'
  const data = { dict: { NAME: 'First ornament' }, ExportFlavour: {
    [first]: { name: 'NAME' }, [second]: { name: 'Second ornament' },
    '/Lotus/Upgrades/Skins/Liset/Nameless': {}, '/Lotus/Other/Item': { name: 'Other' },
  } }
  const items = buildFlavourExtraItems(data, new Set([first.toLowerCase(), '/lotus/upgrades/skins/liset/second']), (entry, path, official) => `${path}:${official}`)
  assert.equal(items.length, 3)
  assert.equal(items[0].name, 'First ornament')
  assert.equal(items[0].owned, true)
  assert.equal(items[0].ownershipTier, 'universal')
  assert.equal(items[0].icon, `${first}:true`)
  assert.equal(items[1].owned, true)
  assert.equal(items[1].ownershipTier, 'universal')
  assert.equal(items[1].kind, 'Landing Craft Ornament')
  assert.equal(items[1].type, 'Decoration')
})

test('the saved official export keeps at least 80 ornaments and returns relay tickets', async () => {
  const { exportsBundle } = await loadRealHarness({ locale: 'en' })
  const items = buildFlavourExtraItems(exportsBundle, new Set(), () => '')
  assert.ok(items.filter(item => item.kind === 'Landing Craft Ornament').length >= 80)
  assert.ok(items.some((item) => item.name === 'Khadati Sumdali'))
  const tickets = Object.entries(exportsBundle.ExportFlavour).filter(([id, entry]) => id.toLowerCase().startsWith('/lotus/types/items/events/') && /relay ticket/i.test(exportsBundle.dict?.[entry?.name] || entry?.name || ''))
  assert.ok(tickets.length > 0)
  for (const [id] of tickets) assert.ok(items.some(item => item.uniqueName === id), id)
})
