// TASK-58 check: proves the riven acquisition texts were corrected to match the wiki
// audit (commits 24fe66eb, 4ceed3b0) in src-tauri/data/assets/data/wiki-resources-acquisition.json:
// Archgun riven = Arbitration Honors 35 Vitus Essence; Companion weapon riven = Simaris
// 100k Standing / Acrithis 20 Pathos Clamps; other families = Palladino 10 slivers +
// Sorties/Archon/Steel Path/etc; Oull = Kuva Lich/Sister 25% + transmute 4 Requiem mods.
// Also asserts every riven value sanitizes to clean sentences (no wiki residue).
// FAILS if any of these texts regress.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { toCurrentSourceSentences } from '../../src/lib/acquisitionText.js'

const data = JSON.parse(fs.readFileSync(path.resolve('src-tauri/data/assets/data/wiki-resources-acquisition.json'), 'utf8'))
const RESIDUE = /\{\{|\}\}|\[\[|\]\]|\{\||\|\}/

test('archgun riven mod points to Arbitration Honors for 35 Vitus Essence', () => {
  const v = data['archgun riven mod']
  assert.ok(v, 'archgun riven mod key missing')
  assert.match(v, /Arbitration Honors/i)
  assert.match(v, /35\s*Vitus Essence/i)
  assert.ok(!/Simaris|Palladino/i.test(v), 'must not point at the old wrong vendor')
})

test('companion weapon riven mod lists Simaris (100k Standing) and Acrithis (20 Pathos Clamps)', () => {
  const v = data['companion weapon riven mod']
  assert.ok(v, 'companion weapon riven mod key missing')
  assert.match(v, /Cephalon Simaris/i)
  assert.match(v, /100,000\s*Standing/i)
  assert.match(v, /Acrithis/i)
  assert.match(v, /20\s*Pathos Clamps/i)
})

test('weapon riven families list Palladino / Iron Wake slivers plus Sorties, Archon Hunts, Steel Path', () => {
  for (const key of ['rifle riven mod', 'shotgun riven mod', 'pistol riven mod', 'melee riven mod', 'kitgun riven mod', 'zaw riven mod']) {
    const v = data[key]
    assert.ok(v, key + ' missing')
    assert.match(v, /Palladino/i, key)
    assert.match(v, /Iron Wake/i, key)
    assert.match(v, /10\s*Riven Slivers/i, key)
    assert.match(v, /Sorties/i, key)
    assert.match(v, /Archon Hunts/i, key)
    assert.match(v, /Steel Path/i, key)
  }
})

test('oull lists Kuva Lich / Sister of Parvos 25% and transmuting four Requiem mods', () => {
  const v = data['oull']
  assert.ok(v, 'oull key missing')
  assert.match(v, /25%\s*chance/i)
  assert.match(v, /Kuva Lich/i)
  assert.match(v, /Sister of Parvos/i)
  assert.match(v, /transmuting four Requiem Mods/i)
})

test('every riven-related value sanitizes to clean sentences with no wiki residue', () => {
  for (const [key, value] of Object.entries(data)) {
    if (!/riven|oull/i.test(key)) continue
    const raw = typeof value === 'string' ? value : (value?.location ?? '')
    const out = toCurrentSourceSentences(raw)
    assert.ok(out.length >= 1, key + ' must produce at least one sentence, got ' + JSON.stringify(out))
    for (const s of out) assert.ok(!RESIDUE.test(s), key + ' sanitized residue: ' + s)
  }
})
