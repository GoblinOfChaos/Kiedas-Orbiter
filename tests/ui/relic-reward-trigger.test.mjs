import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const scanner = fs.readFileSync(new URL('../../src-tauri/src/log_scanner.rs', import.meta.url), 'utf8')
const rewardBranch = scanner.split('// === 4. Reward Screen Trigger ===')[1]
  .split('// === 5. Reward Screen Closure ===')[0]
const fixtureLines = (name) => fs.readFileSync(new URL(`../fixtures/ee-log/${name}.txt`, import.meta.url), 'utf8')
  .trim().split('\n')

// Source checks with verbatim game-log fixtures, not an execution of the Rust scanner.
test('reward scan entry accepts the two real reward messages, excluding picker and close messages', () => {
  const guard = rewardBranch.match(/^\s*if s\.contains\("([^"]+)"\) \|\| s\.contains\("([^"]+)"\) \{/)
  assert.ok(guard, 'scan entry must be guarded only by the two reward-screen messages')
  assert.deepEqual(guard.slice(1), ['Relic rewards initialized', 'ProjectionRewardChoice.lua: Got rewards'])
  const matchesGuard = (line) => guard.slice(1).some((message) => line.includes(message))
  for (const line of fixtureLines('rewards')) assert.equal(matchesGuard(line), true, line)
  for (const name of ['header', 'picker', 'close']) {
    for (const line of fixtureLines(name)) assert.equal(matchesGuard(line), false, line)
  }
  const scanCall = 'crate::ocr::detect_slot_count_from_icons(app_clone, false)'
  assert.equal(scanner.split(scanCall).length - 1, 1)
  assert.ok(rewardBranch.includes(scanCall), 'the only scan start belongs to the reward branch')
  assert.match(rewardBranch, /return;\s*\}\s*$/)
})

test('reward branch closes the picker before announcing reward detection', () => {
  const close = rewardBranch.indexOf('app.emit("relic-picker-closed"')
  const detected = rewardBranch.indexOf('REWARD SCREEN DETECTED')
  const scan = rewardBranch.indexOf('detect_slot_count_from_icons')
  assert.ok(close >= 0 && close < detected && detected < scan)
  assert.match(rewardBranch, /if s\.contains\("ProjectionRewardChoice.lua: Got rewards"\) \{\s*crate::ocr::REWARDS_RECEIVED\.store\(true/)
})

test('ordinary picker-close branches return without starting a reward scan', () => {
  const closeBranches = scanner.split('// === Relic Picker Close (MapRedux')[1]
    .split('// ─── Riven linked in chat')[0]
  assert.equal((closeBranches.match(/app\.emit\("relic-picker-closed"/g) || []).length, 2)
  assert.equal((closeBranches.match(/return;/g) || []).length, 2)
  assert.doesNotMatch(closeBranches, /detect_slot_count_from_icons|REWARD SCREEN DETECTED|ICON_SCAN_ACTIVE\.store\(true/)
})
