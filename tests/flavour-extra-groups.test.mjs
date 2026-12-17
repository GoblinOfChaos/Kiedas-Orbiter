import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { FLAVOUR_EXTRA_GROUPS, buildFlavourExtraItems, countSkippedNoName } from '../src/lib/flavourExtraGroups.js'

test('reads named entries and counts unnamed entries', () => {
  const first = '/Lotus/Types/Game/KubrowPet/One'
  const second = '/Lotus/Types/Game/QuartersWallpapers/Two'
  const data = { dict: { '/name/one': 'One' }, ExportFlavour: {
    [first]: { name: '/name/one' }, [second]: { name: 'Two' },
    '/Lotus/Types/Game/KubrowPet/Unnamed': {}, '/Lotus/Outside/Other': { name: 'Outside' },
  } }
  const items = buildFlavourExtraItems(data, new Set([first.toLowerCase()]), (_entry, key, official) => `${key}:${official}`)
  assert.equal(items.length, 3)
  assert.equal(items[0].name, 'One')
  assert.equal(items[0].kind, 'Kubrow Color')
  assert.equal(items[0].owned, true)
  assert.equal(items[0].ownershipTier, 'universal')
  assert.equal(items[0].icon, `${first}:true`)
  assert.equal(items[1].kind, 'Quarters Stencil')
  assert.equal(items[1].type, 'Decoration')
  assert.equal(items[1].owned, false)
  assert.equal(items[1].ownershipTier, 'unowned')
  assert.equal(items[2].type, 'Other')
  assert.equal(countSkippedNoName(data), 1)
})

test('covers every named entry in each group in the saved official data', () => {
  const data = JSON.parse(fs.readFileSync(path.join(process.env.PREVIEW_DATA_DIR, 'export/combined_export_cache.json'), 'utf8'))
  const items = buildFlavourExtraItems(data, new Set(), () => null)
  for (const group of FLAVOUR_EXTRA_GROUPS) {
    const entries = Object.entries(data.ExportFlavour).filter(([key]) => key.toLowerCase().startsWith(group.prefix))
    assert.equal(items.filter(item => item.uniqueName.toLowerCase().startsWith(group.prefix)).length, entries.filter(([, entry]) => entry?.name).length, group.prefix)
  }
  const eligible = Object.entries(data.ExportFlavour).filter(([id]) => !id.toLowerCase().includes('/avatarimages/') && !/^\/lotus\/types\/items\/(titles|emotes)\//.test(id.toLowerCase()))
  assert.equal(items.length + countSkippedNoName(data), eligible.length)
  assert.equal(items.filter(item => !item.name || !item.kind).length, 0)
})

test('one reader includes new folders and categories without duplicating other readers', () => {
  const entries = {
    '/Lotus/Types/Game/PoseSets/Example': { name: 'Pose' },
    '/Lotus/Types/StoreItems/SuitCustomizations/Example': { name: 'Color' },
    '/Lotus/Types/Game/NotePacks/Example': { name: 'Music' },
    '/Lotus/Interface/Graphics/CustomUI/Example': { name: 'Background' },
    '/Lotus/NewFolder/Example': { name: 'New' },
    '/Lotus/NewFolder/Nameless': {},
    '/Lotus/Interface/AvatarImages/Example': { name: 'Glyph' },
    '/Lotus/Types/Items/Titles/Example': { name: 'Title' },
    '/Lotus/Types/Items/Emotes/Example': { name: 'Emote' },
    '/Lotus/Types/Items/Emotes/Nameless': {},
  }
  const data = { ExportFlavour: entries }
  const items = buildFlavourExtraItems(data, new Set(), () => null)
  assert.equal(items.length, 5)
  for (const [index, type] of ['Animation', 'Palette', 'Instrument', 'Interface', 'Other'].entries()) {
    assert.equal(items[index].type, type)
  }
  assert.equal(countSkippedNoName(data), 1)
})
