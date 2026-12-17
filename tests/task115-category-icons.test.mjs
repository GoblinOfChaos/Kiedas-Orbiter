// TASK-115: every inventory category must resolve to a distinct icon file, and
// every mapped file must exist in src-tauri/data/assets/ui/Categories/.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const src = readFileSync(new URL('../src/screens/Inventory.jsx', import.meta.url), 'utf8')

// Extract the shared CATEGORY_ICONS table from the source.
const decl = src.match(/const CATEGORY_ICONS = \{([^}]*)\};/)
assert.ok(decl, 'CATEGORY_ICONS table must be declared in src/screens/Inventory.jsx')
const entries = decl[1]
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
  .map((pair) => {
    const m = pair.match(/^([A-Za-z_]+):\s*'([^']*)'$/)
    assert.ok(m, 'bad CATEGORY_ICONS pair: ' + pair)
    return [m[1], m[2]]
  })

const iconsDir = new URL('../src-tauri/data/assets/ui/Categories/', import.meta.url).pathname

test('the 16 file-backed categories each map to a different existing file', () => {
  const fileBacked = entries.filter(([id]) => id !== 'peely_pix')
  assert.equal(fileBacked.length, 16, 'expected 16 file-backed categories, got ' + fileBacked.length)
  const seen = new Set()
  for (const [id, name] of fileBacked) {
    assert.ok(!seen.has(name), 'icon name reused for a different category: ' + name)
    seen.add(name)
  }
  for (const [id, name] of fileBacked) {
    assert.ok(existsSync(iconsDir + name + '.png'), id + ' -> Categories/' + name + '.png must exist')
  }
})

test('peely_pix keeps the store-picture fallback and is not a file-backed name', () => {
  const peely = entries.find(([id]) => id === 'peely_pix')
  assert.ok(peely, 'peely_pix must stay in the table (store picture fallback)')
  assert.equal(peely[1], 'Mods')
})
