import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const wikiSources = JSON.parse(
  fs.readFileSync(new URL('../../src-tauri/data/assets/data/wiki-resource-sources.json', import.meta.url), 'utf8'),
)
const wikiPageAcquisition = JSON.parse(
  fs.readFileSync(new URL('../../src-tauri/data/assets/data/wiki-page-acquisition.json', import.meta.url), 'utf8'),
)

test('Forma acquisition includes 0.145% Daily Tribute chance and Clan Weekly Initiatives tiers', () => {
  const formaText = JSON.stringify(wikiSources.forma)
  assert.match(formaText, /0\.145%/)
  assert.match(formaText, /Clan Weekly Initiatives.*Tier 4/i)
  assert.match(formaText, /Clan Weekly Initiatives.*Tier 2/i)
  const formaBpText = JSON.stringify(wikiPageAcquisition['Forma Blueprint'])
  assert.match(formaBpText, /0\.145%/)
})

test('Orokin Catalyst and Orokin Reactor include Void Surplus 8%, Sorties/Archon Hunts 2.5%, Invasions 0.5%, and Daily Tribute', () => {
  for (const key of ['orokin catalyst', 'orokin reactor']) {
    const text = JSON.stringify(wikiSources[key])
    assert.match(text, /Void Surplus.*8%/i, `${key} missing Void Surplus 8%`)
    assert.match(text, /Sorties.*2\.5%/i, `${key} missing Sorties 2.5%`)
    assert.match(text, /Archon Hunts.*2\.5%/i, `${key} missing Archon Hunts 2.5%`)
    assert.match(text, /Invasion.*0\.5%/i, `${key} missing Invasion 0.5%`)
    assert.match(text, /Daily Tribute/i, `${key} missing Daily Tribute`)
  }
})

test('Pigment notes that Resource Drop Chance Boosters multiply quantity rather than drop chance', () => {
  const pigmentText = JSON.stringify(wikiSources.pigment)
  assert.match(pigmentText, /do not increase the drop chance/i)
  assert.doesNotMatch(pigmentText, /drop chance is doubled to 200%/i)
})
