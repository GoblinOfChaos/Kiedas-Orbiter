// TASK-149: route-conflict checker noise fix.
// Runs scripts/wiki-audit/generate-route-conflicts.mjs twice:
//  - "before" list from the 2026-11-23 audit (generated once, kept as-is)
//  - "after" list with the checker fixes
// Then compares non-market pattern counts and verifies no real defect is hidden.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const repo = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
const generator = path.join(repo, 'scripts/wiki-audit/generate-route-conflicts.mjs')
const dataDir = '/home/jedwards/.local/share/kiedas-orbiter-preview/data'

function runGenerator(outName, { reuse = false } = {}) {
  const target = path.join(repo, 'scripts/wiki-audit', outName, 'route-conflicts.json')
  if (reuse && fs.existsSync(target)) {
    // keep the frozen "before" list generated with the pre-fix checker
  } else {
    fs.rmSync(path.join(repo, 'scripts/wiki-audit', outName), { recursive: true, force: true })
    execFileSync('node', [generator], {
      cwd: repo,
      timeout: 150000,
      env: {
        ...process.env,
        PREVIEW_DATA_DIR: dataDir,
        AUDIT_DIR: 'scripts/wiki-audit/out-2026-11-23',
        OUT_DIR: `scripts/wiki-audit/${outName}`,
      },
    })
  }
  return JSON.parse(fs.readFileSync(target, 'utf8'))
}

function nonMarketPatterns(report) {
  return report.patterns.filter((pattern) => pattern.app.route !== 'market')
}

// The three inputs below are local-only (the results folders are never saved to history). On a copy
// that lacks them this test skips with one plain line instead of failing.
const missingInputs = [
  ['scripts/wiki-audit/out-2026-11-23/audit-report.json', 'the 2026-11-23 audit results'],
  ['scripts/wiki-audit/out-149-before/route-conflicts.json', 'the frozen "before" conflict list'],
].filter(([file]) => !fs.existsSync(path.join(repo, file))).map(([, what]) => what)
if (!fs.existsSync(dataDir)) missingInputs.push('the preview data folder')
const skipReason = missingInputs.length ? `skipped: needs local results folders (${missingInputs.join('; ')})` : false
if (skipReason) console.log(skipReason)

test('task149: before/after route-conflict comparison', { skip: skipReason }, () => {
  const before = runGenerator('out-149-before', { reuse: true })
  const after = runGenerator('out-149-after')
  const beforeNonMarket = nonMarketPatterns(before)
  const afterNonMarket = nonMarketPatterns(after)
  const round1NonMarketCount = 25
  const round1MarketCount = 70
  const afterMarket = after.patterns.filter((pattern) => pattern.app.route === 'market')
  console.log(`before: patterns=${before.counts.patterns} nonMarket=${beforeNonMarket.length} pairs=${before.counts.routeConflictPairs}`)
  console.log(`round1: patterns=95 nonMarket=${round1NonMarketCount} market=${round1MarketCount}`)
  console.log(`after: patterns=${after.counts.patterns} nonMarket=${afterNonMarket.length} market=${afterMarket.length} pairs=${after.counts.routeConflictPairs}`)
  for (const pattern of afterNonMarket) {
    console.log(`after P${pattern.id.replace(/^P/, '')} n=${pattern.count} ${pattern.proposedClass} app="${pattern.app.text}" wiki=${pattern.wiki.kind}/${pattern.wiki.route} ex=${pattern.items.slice(0, 2).join(',')}`)
  }
  for (const noise of after.noisePatterns || []) {
    console.log(`noise ${noise.id} n=${noise.count} ${noise.reason} app="${noise.app.text}"`)
  }
  assert.ok(afterNonMarket.length < round1NonMarketCount,
    `after nonMarket ${afterNonMarket.length} should be < round1 ${round1NonMarketCount}`)
  assert.ok(afterNonMarket.length >= 3 && afterNonMarket.length <= 5,
    `after nonMarket ${afterNonMarket.length} should be in target range 3..5`)
  assert.equal(afterMarket.length, round1MarketCount,
    `market pattern count ${afterMarket.length} must stay equal to round1 ${round1MarketCount}`)
  assert.ok(after.noisePatterns.length > 0, 'dropped patterns must carry an explanation')
  const beforeNames = new Set(before.routeConflictPairs.map((pair) => pair.name))
  const afterRealPairs = after.routeConflictPairs.filter((pair) => !pair.noise)
  for (const pair of afterRealPairs) {
    assert.ok(beforeNames.has(pair.name), `kept pair ${pair.id} (${pair.name}) must exist in the before list`)
  }
  const realCandidates = afterRealPairs.filter((pair) => pair.proposedClass === 'app_wrong_wiki_right')
  assert.ok(realCandidates.length > 0, 'real app_wrong_wiki_right defects must still be flagged')
  for (const candidate of realCandidates) {
    console.log(`real-defect candidate ${candidate.id} ${candidate.name}: app="${candidate.app.text}"`)
  }
  for (const vesperText of ['Vesper Relay', 'Vesper Relay — Venus', 'Vesper Relay (Extra) — Venus']) {
    assert.ok(
      afterNonMarket.some((pattern) => pattern.app.text === vesperText && pattern.proposedClass === 'app_wrong_wiki_right'),
      `Enkaus Vesper Relay pattern "${vesperText}" must still be flagged`,
    )
  }
  assert.ok(
    afterRealPairs.some((pair) => /^Enkaus /.test(pair.name) && /Vesper Relay/.test(pair.app.text)),
    'Enkaus Vesper Relay pairs must still be present',
  )
})
