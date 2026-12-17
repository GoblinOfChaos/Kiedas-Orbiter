// TASK-59-ROUTES: proves scripts/wiki-audit/app-routes.mjs writes the item list
// the real app's current acquisition logic produces.
//
// The test runs the script itself as a child process (the same one-line
// invocation the wiki audit uses; the runtest wrapper already points
// PREVIEW_DATA_DIR at the owner's real saved-data folder) and then checks
// simple counts. No deep comparisons: every check is a count or a single
// item's lookup, per the COMMON.md memory rules.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileP = promisify(execFile)

// October baseline the task card names ("listed / with-a-real-source"),
// used to prove the untouched categories did not regress.
const OCTOBER_WITH_REAL_SOURCE = {
  warframes: 127, companions: 38, gear: 174, keys: 61, mods: 1766, regions: 5, arcanes: 170,
}

async function runScript() {
  const outFile = path.join(os.tmpdir(), `app-routes-task59-${process.pid}.json`)
  const env = { ...process.env }
  assert.ok(env.PREVIEW_DATA_DIR, 'PREVIEW_DATA_DIR must be set (the runtest wrapper sets it)')
  env.OUT = outFile
  const { stderr } = await execFileP(process.execPath, [path.resolve('scripts/wiki-audit/app-routes.mjs')], {
    env, maxBuffer: 64 * 1024 * 1024,
  })
  if (stderr) console.log('script stderr (first 500 chars):', stderr.slice(0, 500))
  const data = JSON.parse(fs.readFileSync(outFile, 'utf8'))
  fs.rmSync(outFile, { force: true })
  return data
}

function summarize(data) {
  const listed = {}
  const withReal = {}
  let errors = 0
  for (const entry of Object.values(data)) {
    if (entry.error) { errors += 1; continue }
    listed[entry.category] = (listed[entry.category] || 0) + 1
    if ((entry.sources || []).some((s) => s.type !== 'unresearched')) {
      withReal[entry.category] = (withReal[entry.category] || 0) + 1
    }
  }
  return { listed, withReal, errors }
}

test('app-routes: relic sources match the current app (Baro + vaulted wording)', async () => {
  const data = await runScript()
  const { listed, withReal, errors } = summarize(data)

  // No item may crash the resolver.
  assert.equal(errors, 0, `items failed with an error: ${JSON.stringify(
    Object.values(data).filter((v) => v.error).slice(0, 5))}`)

  // Axi A8 Intact (a Baro Ki'Teer relic): the real drawer shows
  // "Sold by Baro Ki'Teer." (see wiki-baro-acquisition.json / the Baro row
  // dropsParser.js injects), never a bare "unresearched" blank row.
  const a8 = Object.values(data).filter((v) => v.name === 'Axi A8 Intact' && v.category === 'relics')
  assert.ok(a8.length >= 1, 'Axi A8 Intact must be in the output')
  const baro = (a8[0].sources || []).filter((s) => s.type !== 'unresearched'
    && /baro/i.test(`${s.text || ''} ${s.source || ''}`))
  assert.ok(baro.length >= 1, `Axi A8 Intact needs a Baro source, got: ${
    JSON.stringify((a8[0].sources || []).slice(0, 5))}`)

  // Nearly every relic must end with a real answer (a Baro/drop route, or the
  // vaulted note the drawers render) instead of a blank "unresearched" row.
  assert.ok(withReal.relics >= 3000, `relics with a real source: ${withReal.relics} (of ${listed.relics}), first few unrouted keys: ${
    JSON.stringify(Object.values(data).filter((v) => v.category === 'relics' && !(v.sources || []).some((s) => s.type !== 'unresearched')).slice(0, 5).map((v) => `${v.name}: ${JSON.stringify(v.sources)}`))}`)

  // Resources: every ExportResources entry the app's own catalog rules keep
  // (scripts/item-completeness.mjs discoverSubjects applies the same
  // isExcludedInventoryResourceEntry filter as the real Inventory screen) must
  // be listed. October's 3,576 counted the ~1,736 ship-decoration, song,
  // photobooth-tile and VoidProjection rows the app now classifies as
  // decorations/cosmetics or relics, so the honest floor is the current
  // app-derived count (1,842 at the time of writing).
  assert.ok(listed.resources >= 1800, `resources listed: ${listed.resources}`)

  // The categories the task card says already matched October must not lose
  // ground (within the card's 2% rule, floors enforced below; the counts may
  // legitimately rise because the app now reads the newer
  // acquisition_overrides.json, see AGENT_REPORT.md).
  for (const [category, expected] of Object.entries(OCTOBER_WITH_REAL_SOURCE)) {
    const floor = Math.floor(expected * 0.98)
    assert.ok((withReal[category] || 0) >= floor,
      `${category}: with-a-real-source ${withReal[category] || 0} fell below the October baseline ${expected}`)
  }

  console.log('CATEGORY COUNTS listed:', JSON.stringify(listed))
  console.log('CATEGORY COUNTS withReal:', JSON.stringify(withReal))
  console.log(`Axi A8 Intact sources: ${JSON.stringify(a8[0].sources)}`)
})
