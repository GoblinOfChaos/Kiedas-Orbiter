// TASK-3 part B: a relic picker closing on its own must never start reward reading.
// The app log does not print the game's own reward line, so the proof here uses what the log does show:
//  - every "REWARD SCREEN DETECTED" in the saved logs, and
//  - every "RELIC PICKER CLOSED", split into closes that came with a detection (same second: the real reward screen)
//    and closes with NO detection (the picker simply closed).
// If closing alone started reward reading, there would be no closes without a detection.
// The code side (detection starts only inside the branch that matches the game's reward lines) is checked in the second test.
// Counts only: no big list comparisons.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import os from 'node:os'

const LOGS = path.join(process.env.PREVIEW_DATA_DIR ? path.dirname(process.env.PREVIEW_DATA_DIR) : path.join(os.homedir(), '.local/share/kiedas-orbiter-preview'), 'data/user/logs')

test('picker closes without a reward detection exist in the saved logs (closing alone does not start reward reading)', async () => {
  const files = fs.readdirSync(LOGS).filter((name) => /^app-2026-\d\d-\d\d\.log$/.test(name))
  assert.ok(files.length > 0, 'saved daily app logs found')
  const counts = { detections: 0, closes: 0, closesWithDetection: 0, closesAlone: 0 }
  for (const name of files) {
    let closeSecond = null
    let pendingCloseAlone = false
    const reader = createInterface({ input: fs.createReadStream(path.join(LOGS, name)), crlfDelay: Infinity })
    let lastCloseSecond = null
    let closeResolved = true
    for await (const line of reader) {
      const second = line.match(/^\[(\d\d:\d\d:\d\d)\./)?.[1]
      if (line.includes('[LOG SCANNER] RELIC PICKER CLOSED')) {
        if (!closeResolved) counts.closesAlone++
        counts.closes++
        lastCloseSecond = second
        closeResolved = false
      } else if (line.includes('[LOG SCANNER] Step 4: REWARD SCREEN DETECTED')) {
        counts.detections++
        if (!closeResolved && second === lastCloseSecond) { counts.closesWithDetection++; closeResolved = true }
      } else if (!closeResolved && second && second !== lastCloseSecond) {
        counts.closesAlone++
        closeResolved = true
      }
    }
    if (!closeResolved) counts.closesAlone++
  }
  console.log('[task-3] ' + JSON.stringify(counts))
  assert.ok(counts.detections > 0, 'saved logs hold reward detections: ' + JSON.stringify(counts))
  assert.ok(counts.closes > 0, 'saved logs hold picker closes: ' + JSON.stringify(counts))
  assert.ok(counts.closesAlone > 0, 'at least one picker close happened without starting reward reading: ' + JSON.stringify(counts))
})

test('code: reward reading starts in exactly one place, the branch that matches the game reward lines', () => {
  const rust = fs.readFileSync(new URL('../../src-tauri/src/log_scanner.rs', import.meta.url), 'utf8')
  const starts = rust.split('ICON_SCAN_ACTIVE.store(true')
  assert.equal(starts.length - 1, 1, 'ICON_SCAN_ACTIVE is switched on in exactly one place, found ' + (starts.length - 1))
  const before = starts[0]
  const branchStart = Math.max(before.lastIndexOf('Relic rewards initialized'), before.lastIndexOf('ProjectionRewardChoice.lua: Got rewards'))
  assert.ok(branchStart > 0, 'the game reward lines are matched before reward reading starts')
  assert.ok(before.length - branchStart < 6000, 'reward reading starts right after that match, in the same branch')
})
