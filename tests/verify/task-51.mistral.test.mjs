// TASK-51 check: proves the "broken sentences in drawers" fix - the named stored
// acquisition texts are complete, clean sentences that survive the app's own
// sanitizer (toCurrentSourceSentences) as exactly one sentence. FAILS if a stored
// record regresses to a fragment or wiki residue (which would render broken or empty).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { toCurrentSourceSentences } from '../../src/lib/acquisitionText.js'

const read = (file) => fs.readFileSync(path.resolve(file), 'utf8')
const overrides = JSON.parse(read('src-tauri/data/assets/data/acquisition_overrides.json'))
const pageAcq = JSON.parse(read('src-tauri/data/assets/data/wiki-page-acquisition.json'))
const acquisitionData = read('src/lib/acquisitionData.js')

const RESIDUE = /\{\{|\}\}|\[\[|\]\]|\{\||\|\}|\btype=\w|\bclass="/
function assertCompleteSentence(text, label, { exactlyOne = true } = {}) {
  assert.ok(typeof text === 'string' && text.trim().length > 10, label + ': missing/short')
  assert.ok(!RESIDUE.test(text), label + ': contains wiki residue: ' + text.slice(0, 80))
  assert.ok(/^[A-Z]/.test(text.trim()), label + ': must start with a capital: ' + text.slice(0, 60))
  assert.ok(/[.!?]$/.test(text.trim()), label + ': must end with terminal punctuation: ' + text.slice(-60))
  const out = toCurrentSourceSentences(text)
  assert.ok(out.length >= 1, label + ': sanitizer dropped the text entirely (empty-row mode): ' + JSON.stringify(out))
  if (exactlyOne) assert.equal(out.length, 1, label + ': sanitizer must keep exactly one sentence, got ' + JSON.stringify(out))
  for (const s of out) {
    assert.ok(!RESIDUE.test(s) && /[.!?]$/.test(s) && /^[A-Z]/.test(s), label + ': sanitized sentence must be clean: ' + s)
  }
  return out[0]
}

test('Hyacinth Fur Pattern override is one complete sentence', () => {
  const value = overrides.components['/Lotus/...Hyacinth Fur Pattern'] ?? overrides.components['Hyacinth Fur Pattern']
  const v = overrides.components['Hyacinth Fur Pattern']
  assert.equal(v, 'Obtained as one of the natural fur patterns of a hatched Kavat.')
  assertCompleteSentence(v, 'Hyacinth Fur Pattern')
})

test('Karak Wraith main record (acquisitionData.js) has complete instructions', () => {
  const m = acquisitionData.match(/"karak wraith":\s*\{[\s\S]*?\n  \}/)
  assert.ok(m, 'karak wraith record missing in acquisitionData.js')
  const block = m[0]
  for (const field of ['blueprint', 'general']) {
    const fm = block.match(new RegExp('"' + field + '":\\s*"((?:[^"\\\\]|\\\\.)*)"'))
    assert.ok(fm, field + ' missing')
    assertCompleteSentence(JSON.parse('"' + fm[1] + '"'), 'karak wraith ' + field, { exactlyOne: field === 'blueprint' })
  }
})

test('Karak Wraith Barrel wiki-page record is one complete sentence', () => {
  const rec = pageAcq['Karak Wraith Barrel']
  assert.ok(rec && rec.text, 'Karak Wraith Barrel record missing')
  assertCompleteSentence(rec.text, 'Karak Wraith Barrel')
})

test('no override value is empty (the empty-row failure mode)', () => {
  const empties = []
  const walk = (o, p) => {
    if (typeof o === 'string') { if (!o.trim()) empties.push(p) }
    else if (Array.isArray(o)) o.forEach((v, i) => walk(v, p + '[' + i + ']'))
    else if (o && typeof o === 'object') Object.entries(o).forEach(([k, v]) => walk(v, p + '/' + k))
  }
  walk(overrides, '')
  assert.deepEqual(empties, [], 'empty override values: ' + empties.slice(0, 5).join(', '))
})
