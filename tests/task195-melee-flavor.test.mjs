import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const data = JSON.parse(fs.readFileSync('src-tauri/data/assets/data/wiki-resource-sources.json', 'utf8'))
const entry = data['melee upgrade segment']

test('1. Melee Upgrade Segment keeps only the inbox source, no flavor sentence', () => {
  const texts = [entry.foundText, ...entry.otherSections.map((s) => s.text)]
  assert.ok(texts.length >= 2)
  for (const t of texts) {
    assert.ok(t.includes('Whispers in the Walls'), t)
    assert.ok(!/Arcane Slot|Tennokai/.test(t), t)
  }
})

test('2. No entry was added or removed (470 entries)', () => {
  assert.equal(Object.keys(data).length, 470)
  assert.equal(data['zanuka hunter beacon']?.otherSections?.length, 1)
  assert.equal(data['zylok incarnon genesis']?.otherSections?.length, 2)
})

test('3. Rebuilding from the wiki page gives only the first sentence', async () => {
  const { buildWikiResourceSources } = await import('../scripts/build-wiki-resource-sources.mjs')
  const intro = 'The Melee Upgrade Segment is obtained in the in-game inbox upon completing the Whispers in the Walls quest. Installing it adds a Melee Arcane Slot, and it is also obtained as a prerequisite for related Tennokai bundle offerings.'
  const out = buildWikiResourceSources({ fetched: '2026-12-08', pages: { 'Melee Upgrade Segment': { wikitext: intro, url: 'x' } } })
  const built = JSON.parse(out)['melee upgrade segment']
  assert.ok(built, 'entry not built: ' + out.slice(0, 300))
  const all = JSON.stringify(built)
  assert.ok(all.includes('Whispers in the Walls'))
  assert.ok(!all.includes('Arcane Slot'), all)
})
