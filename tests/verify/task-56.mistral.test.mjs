// TASK-56 check: proves part rows (e.g. Atlas Blueprint/Neuroptics/Chassis) inherit the
// parent's mastered flag, so a mastered parent no longer shows its parts as
// "Unmastered + Unowned". Uses the OWNER'S REAL saved inventory (read only) through the
// real parser. FAILS if part rows stop copying parent.mastered.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
const inventoryFile = path.join(DEFAULT_DATA_DIR, 'user/inventory.json')
const parser = await import(path.join(root, 'src/lib/inventoryParser.js'))

test('source: part rows copy the parent mastered flag and masterable field', () => {
  const src = fs.readFileSync(path.join(root, 'src/lib/inventoryParser.js'), 'utf8')
  assert.ok(src.includes('mastered: Boolean(parent.mastered)'), 'part rows must inherit parent mastered flag')
  assert.ok(src.includes("Object.hasOwn(parent, 'masterable')"), 'part rows must inherit parent masterable field')
})

test('real save: Atlas parts parse as mastered + unowned (not Unmastered+Unowned)', { skip: !fs.existsSync(inventoryFile) }, async () => {
  const { exportsBundle, dict } = await loadRealHarness()
  const raw = JSON.parse(fs.readFileSync(inventoryFile, 'utf8'))
  const i18n = JSON.parse(fs.readFileSync(path.join(root, 'src/lib/i18n/en.json'), 'utf8'))
  const parsed = parser.parseInventory(raw, exportsBundle, dict, 'en', i18n)

  const atlas = parsed.all.find((i) => i.name === 'Atlas' && i.category === 'warframes')
  assert.ok(atlas, 'Atlas not found in parsed inventory')
  console.log('[task-56] Atlas mastered:', atlas.mastered)

  for (const partName of ['Atlas Blueprint', 'Atlas Neuroptics', 'Atlas Chassis']) {
    const part = parsed.all.find((i) => i.name === partName)
    assert.ok(part, partName + ' not found in parsed inventory')
    console.log(`[task-56] ${partName}: mastered=${part.mastered} owned=${part.owned} category=${part.category} awardsMastery=${part.awardsMastery}`)
    assert.equal(part.mastered, true, partName + ' must be mastered (inherited from parent Atlas)')
    assert.equal(part.owned, false, partName + ' is unowned in the real save')
    assert.equal(part.category, 'parts')
  }
})
