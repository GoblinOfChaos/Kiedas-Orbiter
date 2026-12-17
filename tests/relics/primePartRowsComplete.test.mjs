import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'

// TASK-18: a Nidus Prime Neuroptics row was once seen blank (not reproduced
// since; GitHub issue 144 could not be read offline). Regression guard: with
// the real inventory + official DE exports, every Prime Set part row must
// resolve a non-empty display name and image, so no part row can render blank.
const inventoryFile = path.join(DEFAULT_DATA_DIR, 'user/inventory.json')
const haveRealData = fs.existsSync(inventoryFile) && fs.existsSync(path.join(DEFAULT_DATA_DIR, 'export'))

test('real data: no blank Prime part rows; Nidus Prime Neuroptics resolves name and image', { skip: !haveRealData }, async () => {
  const { exportsBundle, dict, repo } = await loadRealHarness({ locale: 'en' })
  const { parseInventory } = await import(path.join(repo, 'src/lib/inventoryParser.js'))
  const raw = JSON.parse(fs.readFileSync(inventoryFile, 'utf8'))
  const inv = parseInventory(raw, exportsBundle, dict, 'en', null)

  const sets = inv.primeSets || {}
  assert.ok(Object.keys(sets).length > 0, 'expected prime sets in the real inventory')

  const blanks = []
  for (const [setName, set] of Object.entries(sets)) {
    if (!set.name || !set.image) blanks.push(`set ${setName}`)
    for (const part of set.parts || []) {
      if (!part.name || !part.image) blanks.push(`${setName} / ${part.unique_name} (name=${JSON.stringify(part.name)}, image=${JSON.stringify(part.image)})`)
    }
  }
  assert.deepEqual(blanks, [], 'blank part rows found')

  const nidus = sets['Nidus Prime']
  assert.ok(nidus, 'Nidus Prime set must be present in the parsed inventory')
  const neuro = (nidus.parts || []).find((p) => /neuroptics/i.test(p.name || '') || /HelmetComponent/i.test(p.unique_name || ''))
  assert.ok(neuro, 'Nidus Prime Neuroptics row must exist')
  assert.equal(neuro.name, 'Nidus Prime Neuroptics')
  assert.ok(typeof neuro.image === 'string' && neuro.image.length > 0, 'Neuroptics row must have an image')
})
