import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

for (const [screen, marker, forbidden] of [
  ['Inventory', 'const rowOffsets =', ['scrollModel', 'filteredItems', 'openItem']],
  ['Mods', 'scrollRowIntoView({', ['openItem']],
  ['Cosmetics', 'scrollRowIntoView({', ['openItem']],
  ['Relics', "querySelector('[data-preview-relic-open]')", ['openItem']],
  ['Rivens', "querySelector('[data-preview-riven-open]')", ['openRiven']],
  ['Foundry', 'const index = panelItemsRef.current.findIndex', ['filteredItems', 'sectionWidth']],
]) {
  test(`${screen} does not scroll again when item data refreshes`, () => {
    const source = fs.readFileSync(new URL(`../../src/screens/${screen}.jsx`, import.meta.url), 'utf8')
    const position = source.indexOf(marker)
    assert.ok(position >= 0, 'scroll action found')
    const end = source.indexOf('}, [', position)
    assert.ok(end >= 0, 'scroll dependencies found')
    const deps = source.slice(end + 4, source.indexOf(']', end)).split(',').map((s) => s.trim())
    for (const name of forbidden) assert.ok(!deps.includes(name), `${name} must not trigger scrolling`)
  })
}
