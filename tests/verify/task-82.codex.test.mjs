import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { expandWikiTemplates, toCurrentSourceSentences } from '../../src/lib/acquisitionText.js'

// This recorded reproduction and the formatting examples below come from
// tests/farming/acquisitionText.test.mjs. They are formatting checks, not
// independent evidence that the historical Market offer remains available.
const alloyReproduction = 'Beginning in {{ver|9}} materials could be purchased directly from the market for {{Resource|Platinum}}. {{pc|30}} for 1500 [[Alloy Plate]].'
const alloyExpected = ['30 Platinum for 1500 Alloy Plate.']
const forbidden = /\{\{|\}\}|\[\[|\]\]|\bfor\s*[.,]|\bfor\s*$|\b(?:Beginning in|Update\s+\d+|Version\s+\d+)/i
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')

function checkAlloy(clean) {
  // Exact words are required: merely discarding every sentence must fail.
  assert.deepEqual(clean(alloyReproduction), alloyExpected)
  assert.deepEqual(clean('{{pc|30}} for 1500 [[Alloy Plate]].'), alloyExpected)
  assert.deepEqual(clean('Beginning in {{ver|9}} materials could be purchased directly from the market for {{Resource|Platinum}}.'), [])
}

test('TASK-82: recorded Alloy Plate sentence keeps the price and drops update history', (t) => {
  checkAlloy(toCurrentSourceSentences)
  t.diagnostic('Recorded Alloy Plate reproduction: 30 Platinum for 1500 Alloy Plate.; historical sentence excluded.')
})

test('TASK-82: different wiki instructions keep their words or reject the whole sentence', (t) => {
  const examples = [
    ['{{pc|30}}', '30 Platinum'],
    ['{{Nc|20}} creds', '20 creds'],
    ['{{dc|410}}', '410 Ducats'],
    ['{{Resource|Pathos Clamp|Pathos Clamps}}', 'Pathos Clamps'],
    ['{{D|Electricity}} {{WF|Ash}} {{M|Mod name}} {{Companion|Kubrow}}', 'Electricity Ash Mod name Kubrow'],
    ['{{ver|9}}', 'Update 9'],
    // Synthetic combination of the recorded price and the supported wrapper;
    // it introduces no new game price or acquisition claim.
    ['{{nowrap|{{pc|30}}}}', '30 Platinum'],
    ['{{unknown-template|value}}', null],
  ]
  for (const [raw, expected] of examples) assert.equal(expandWikiTemplates(raw), expected, raw)
  const unknown = '{{unknown-template|value}} for 1500 [[Alloy Plate]].'
  assert.deepEqual(toCurrentSourceSentences(unknown + ' ' + '{{pc|30}} for 1500 [[Alloy Plate]].'), alloyExpected,
    'An unsupported instruction must discard its sentence without deleting its clean neighbor')
  t.diagnostic(`Checked ${examples.length} formatting examples, including plural names, nested formatting and unknown instructions.`)
})

test('TASK-82: real saved Alloy Plate and template-heavy resource text stay readable', (t) => {
  const dataDir = process.env.PREVIEW_DATA_DIR || '/home/jedwards/.local/share/kiedas-orbiter-preview/data'
  const readOnlyFiles = [
    path.join(dataDir, 'assets/data/wiki-resource-sources.json'),
    path.join(dataDir, 'assets/data/wiki-resources-acquisition.json'),
  ]
  const before = readOnlyFiles.map((file) => fs.readFileSync(file))
  const savedSources = JSON.parse(before[0])
  const savedRawText = JSON.parse(before[1])
  const alloy = savedSources['alloy plate']
  assert.ok(alloy?.foundText, 'Real saved Alloy Plate instructions are required')
  assert.equal(alloy.url, 'https://wiki.warframe.com/w/Alloy_Plate')
  assert.ok(Number.isInteger(alloy.revid) && alloy.revid > 0, 'Saved wiki revision is required')
  const cleaned = toCurrentSourceSentences(alloy.foundText)
  assert.ok(cleaned.length > 0)
  assert.equal(cleaned.join(' '), alloy.foundText, 'Keep all of the saved clean Alloy Plate instructions')
  assert.ok(cleaned.every((sentence) => !forbidden.test(sentence)))

  for (const name of ['incubator power core', 'eidolon lens']) {
    const raw = savedRawText[name]
    assert.equal(typeof raw, 'string', `Missing saved text: ${name}`)
    assert.match(raw, /\{\{BuildRequire\b/, `${name} must really contain the construction instructions being checked`)
    const sentences = toCurrentSourceSentences(raw)
    const firstSentence = raw.slice(0, raw.indexOf('. ') + 1)
    assert.ok(firstSentence.length > 0)
    assert.ok(sentences.includes(firstSentence), `${name}: keep its complete acquisition sentence`)
    assert.ok(sentences.every((sentence) => !forbidden.test(sentence)), `${name}: no broken wiki text`)
    assert.doesNotMatch(sentences.join(' '), /buildcredits|build1amount|buildrush|buildtime/i)
  }
  readOnlyFiles.forEach((file, index) => assert.equal(hash(fs.readFileSync(file)), hash(before[index]),
    'The owner’s saved files must remain unchanged'))
  t.diagnostic(`Read-only saved data: ${dataDir}; Alloy Plate wiki revision ${alloy.revid}; two construction-template examples checked.`)
})

test('TASK-82: removing either part of the cleanup is rejected without editing the app', async (t) => {
  const file = new URL('../../src/lib/acquisitionText.js', import.meta.url)
  const bytes = fs.readFileSync(file)
  const source = bytes.toString('utf8')
  const brokenCopies = [
    ['delete wiki instructions instead of preserving their words', source.replace(
      'const expanded = expandWikiTemplates(candidate)',
      "const expanded = candidate.replace(/{{[^{}]*}}/g, '')")],
    ['let old update sentences through', source.replace(
      'isHistoricalClause(sentence) || isUnclean(sentence)', 'isUnclean(sentence)')],
  ]
  for (const [description, changed] of brokenCopies) {
    assert.notEqual(changed, source, `The removal must actually change the in-memory copy: ${description}`)
    const broken = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'))
    assert.throws(() => checkAlloy(broken.toCurrentSourceSentences), assert.AssertionError,
      `The same Alloy Plate check must reject this removal: ${description}`)
  }
  assert.equal(hash(fs.readFileSync(file)), hash(bytes), 'The app file must remain unchanged')
  t.diagnostic('TASK-82 COMPLETE: both deliberately broken in-memory copies rejected; no screen or live-app behavior tested.')
})
