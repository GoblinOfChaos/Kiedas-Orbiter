// TASK-166: wiki image-size leftovers such as "30x30px" must not appear in acquisition text.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

test('no saved acquisition text keeps image-size leftovers', () => {
  const files = ['acquisition_overrides.json', 'acquisition_override_templates.json', 'wiki-master-acquisitions.json', 'wiki-resource-sources.json', 'wiki-resources-acquisition.json', 'verified-routes.json']
  const bad = []
  for (const f of files) {
    const t = fs.readFileSync('src-tauri/data/assets/data/' + f, 'utf8')
    for (const m of t.matchAll(/\b\d{2,3}x\d{2,3}px\w*/g)) bad.push(f + ': ' + m[0])
  }
  assert.deepEqual(bad, [])
})
