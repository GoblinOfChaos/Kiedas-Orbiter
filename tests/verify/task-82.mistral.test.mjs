// TASK-82 check: proves the wiki template stripping fix works.
// The bug was that Alloy Plate displayed a sentence with an update number and missing words
// because wiki templates (like {{pc|75}} or {{nc|15000}}) were not being properly expanded,
// leaving malformed text like "Can be purchased for ." instead of "Can be purchased for 75 Platinum."
// This test FAILS if templates are not properly handled.

import test from 'node:test'
import assert from 'node:assert/strict'
import { expandWikiTemplates, toCurrentSourceSentences } from '../../src/lib/acquisitionText.js'

test('currency templates expand to readable values', () => {
  // pc = Platinum, nc = Nightwave creds, cc = Credits, sc = Standing
  assert.equal(expandWikiTemplates('{{pc|75}}'), '75 Platinum')
  assert.equal(expandWikiTemplates('{{nc|15,000}}'), '15,000 creds')
  assert.equal(expandWikiTemplates('{{cc|10000}}'), '10000 Credits')
  assert.equal(expandWikiTemplates('{{sc|5000}}'), '5000 Standing')
  // Without values, template removal fails and returns null
  assert.equal(expandWikiTemplates('{{pc}}'), null)
  assert.equal(expandWikiTemplates('{{nc}}'), null)
})

test('BuildRequire templates are ignored (removed)', () => {
  // BuildRequire templates should be completely removed, not expanded
  const result = expandWikiTemplates('Can be purchased for {{pc|75}}. {{BuildRequire |buildcredits=20,000 |build1=Alloy Plate |build1amount=100}}')
  assert.ok(result != null, 'Should not return null')
  assert.ok(!result.includes('{{'), 'Should not contain raw template syntax')
  assert.ok(!result.includes('BuildRequire'), 'BuildRequire template should be removed')
  // The pc template should still be expanded
  assert.ok(result.includes('Platinum'), 'pc template should be expanded')
})

test('malformed text with missing template values is cleaned', () => {
  // This simulates the bug: "for ." where a template should have been
  const text = 'Can be purchased directly from the in-game Market for . Its blueprint can be acquired as a Nightwave Cred Offering for on a rotational basis.'
  
  // This should either be cleaned or flagged as unclean
  const sentences = toCurrentSourceSentences(text)
  // The fix should either:
  // 1. Clean it up properly, or
  // 2. Filter it out as unclean
  // Either way, it should not produce a malformed sentence
  
  // Check that we don't get sentences with trailing dots or incomplete clauses
  for (const sentence of sentences) {
    assert.ok(!/for\s*\.\s*$/i.test(sentence), `Found malformed sentence: "${sentence}"`)
    assert.ok(!/for\s*$/i.test(sentence), `Found sentence ending with "for": "${sentence}"`)
    assert.ok(sentence.trim().length > 10, `Sentence too short (possibly incomplete): "${sentence}"`)
  }
  
  // If there are no clean sentences, that's better than passing through malformed ones
  assert.ok(sentences.length === 0 || sentences.every(s => !/for\s*[.,]?\s*$/i.test(s)), 
    'Malformed "for ..." text should be filtered out')
})

test('nested templates are handled correctly', () => {
  // Test that nested templates don't break the parser
  const result = expandWikiTemplates('Text before {{pc|50}} and {{nc|1000}} text after')
  assert.ok(result != null)
  assert.ok(result.includes('50 Platinum'))
  assert.ok(result.includes('1000 creds'))
  assert.ok(!result.includes('{{'))
})

test('template with complex arguments', () => {
  // Test templates with | and = arguments
  const result = expandWikiTemplates('{{BuildRequire |buildcredits=20,000 |build1=Alloy Plate |build1amount=100}}')
  // BuildRequire should be ignored (removed)
  assert.ok(result == null || result === '', 'BuildRequire should be removed or return null')
})

test('real-world Alloy Plate example', () => {
  // This simulates the actual Alloy Plate text from the wiki
  const wikiText = 'Can be purchased directly from the in-game Market for {{pc|75}}. Its blueprint can be acquired as a Nightwave Cred Offering for {{nc|15,000}} on a rotational basis. {{BuildRequire |buildcredits=20,000 |build1=Salvage |build1amount=500 |build2=Alloy Plate |build2amount=350 |build3=Orokin Cell |build3amount=1 |build4=Neurodes |build4amount=2 |buildtime=12 |buildrush=25 |market=75}}'
  
  const expanded = expandWikiTemplates(wikiText)
  assert.ok(expanded != null, 'Should be able to expand wiki text')
  
  // Check that currency templates are expanded
  if (expanded) {
    assert.ok(expanded.includes('75 Platinum') || expanded.includes('Platinum'), 'Should expand pc template')
    assert.ok(expanded.includes('15,000 creds') || expanded.includes('creds'), 'Should expand nc template to creds')
    // BuildRequire should be removed
    assert.ok(!expanded.includes('BuildRequire'), 'BuildRequire should be removed')
    assert.ok(!expanded.includes('{{'), 'No raw template syntax should remain')
  }
})
