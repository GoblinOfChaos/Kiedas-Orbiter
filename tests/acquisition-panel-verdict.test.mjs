// TASK-271 / backlog TASK-257: judgePanelText decides whether the way-to-get
// panel text captured by the headless `find-acq` check shows a real
// acquisition sentence. No real data or app needed.

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { judgePanelText, readNamesFile } from '../scripts/lib/acquisition-panel-verdict.mjs'

const GOOD1 = 'HOW TO OBTAIN | Arcane Barricade | ADD AS FARMING TARGET | Where to start | 1 source | AVAILABLE SOURCE | Awarded for defeating The Hokra Brothers in Steel Path missions in the Tau System. | VIEW ON WARFRAME WIKI | REPORT SOURCE INFORMATION'
const GOOD2 = 'HOW TO OBTAIN | ADD AS FARMING TARGET | Where to start | 1 source | AVAILABLE SOURCE | Included with owning Brysko (the frame\'s own companion, in its default look). — Laika Hound Skin | SEARCH WARFRAME WIKI | REPORT SOURCE INFORMATION'
const GOOD3 = 'HOW TO OBTAIN | Arcane Persistence | 8 sources | AVAILABLE SOURCE | 11.1% | The Descendia: Infernum 6 and 13 Arcane Rewards (Steel Path) | Other acquisition sources | SEARCH WARFRAME WIKI | REPORT SOURCE INFORMATION'
const BAD_LABEL_ONLY = 'HOW TO OBTAIN | ADD AS FARMING TARGET | Where to start | 1 source | AVAILABLE SOURCE | Warframe | SEARCH WARFRAME WIKI | REPORT SOURCE INFORMATION'
const BAD_EMPTY = 'HOW TO OBTAIN | Arcane X | 0 sources | SEARCH WARFRAME WIKI'
const BAD_EMPTY_SOURCE = 'HOW TO OBTAIN | Arcane X | 1 source | AVAILABLE SOURCE | | SEARCH WARFRAME WIKI'

test('good panels with a real sentence pass', () => {
  for (const text of [GOOD1, GOOD2, GOOD3]) {
    const v = judgePanelText(text)
    assert.equal(v.ok, true, 'sample should pass, reason: ' + v.reason)
    assert.ok(v.lines.length >= 1, 'lines: ' + JSON.stringify(v.lines.slice(0, 5)))
    assert.equal(typeof v.reason, 'string')
  }
})

test('hard sentinel strings fail', () => {
  for (const text of ['NO ACQUISITION BUTTON', 'NO SEARCH BOX', 'PANEL TEXT NOT FOUND']) {
    const v = judgePanelText(text)
    assert.equal(v.ok, false, text)
    assert.ok(v.reason.length > 0)
  }
})

test('empty text, 0 sources, and empty source slot fail', () => {
  for (const text of ['', BAD_EMPTY, BAD_EMPTY_SOURCE]) {
    const v = judgePanelText(text)
    assert.equal(v.ok, false, 'text: ' + JSON.stringify(text) + ' reason: ' + v.reason)
  }
})

test('bare label only fails (the Laika case)', () => {
  const v = judgePanelText(BAD_LABEL_ONLY)
  assert.equal(v.ok, false, 'reason: ' + v.reason)
})

test('placeholder-only sentences fail', () => {
  for (const phrase of ['unresearched', 'not researched', 'no way-to-get', 'source unknown']) {
    const text = 'HOW TO OBTAIN | Item | 1 source | AVAILABLE SOURCE | ' + phrase + ' | SEARCH WARFRAME WIKI'
    const v = judgePanelText(text)
    assert.equal(v.ok, false, 'phrase: ' + phrase + ' reason: ' + v.reason)
  }
})

test('N sources marker without AVAILABLE SOURCE still judged', () => {
  const good = 'HOW TO OBTAIN | Item | 2 sources | Found in Railjack missions in the Veil Proxima. | SEARCH WARFRAME WIKI'
  assert.equal(judgePanelText(good).ok, true)
  const bad = 'HOW TO OBTAIN | Item | 2 sources | Market | SEARCH WARFRAME WIKI'
  assert.equal(judgePanelText(bad).ok, false)
})

test('no source line at all fails', () => {
  const v = judgePanelText('HOW TO OBTAIN | Item | ADD AS FARMING TARGET | SEARCH WARFRAME WIKI')
  assert.equal(v.ok, false)
})

test('readNamesFile trims, skips blanks and comments, dedupes, keeps order', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'names-'))
  const file = path.join(dir, 'names.txt')
  fs.writeFileSync(file, [
    '# comment line',
    'Laika Hound Skin',
    '',
    '  Arcane Barricade  ',
    'Laika Hound Skin',
    '#another comment',
    'Arcane Persistence',
    ''
  ].join('\n'))
  const names = readNamesFile(file)
  assert.deepEqual(names, ['Laika Hound Skin', 'Arcane Barricade', 'Arcane Persistence'])
})

test('a placeholder sentence such as "Not yet researched." is not a real line', () => {
  const r = judgePanelText('HOW TO OBTAIN | 1 source | AVAILABLE SOURCE | Not yet researched. | SEARCH WARFRAME WIKI | REPORT SOURCE INFORMATION')
  assert.equal(r.ok, false)
})

test('vaulted relic panel is an honest answer, "not been researched yet" is not', () => {
  const vaulted = 'HOW TO OBTAIN | Lith A1 Relic | ADD AS FARMING TARGET | Where to start | 0 sources | This relic is vaulted and has no active acquisition source. | SEARCH WARFRAME WIKI | REPORT SOURCE INFORMATION'
  assert.equal(judgePanelText(vaulted).ok, true)
  const open = 'HOW TO OBTAIN | Lith P10 Relic | Where to start | 1 source | AVAILABLE SOURCE | How to get this item has not been researched yet. | SEARCH WARFRAME WIKI'
  assert.equal(judgePanelText(open).ok, false)
})
