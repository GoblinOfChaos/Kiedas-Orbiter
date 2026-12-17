// TASK-16 check: proves the two-card riven comparison maps the correct desktop side.
// Fix (commit 3e479918, helper src/lib/rivenArming.js): in the two-window comparison
// (isNew=false) the overlay reads MIDDLE before a reroll, LEFT for the current card
// after a reroll, and MIDDLE again once the reroll is confirmed. FAILS if the position
// logic regresses to a fixed side.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRivenArmingState, applyRivenArming, RIVEN_ARMING_EVENTS as E } from '../../src/lib/rivenArming.js'

const read = (file) => fs.readFileSync(path.resolve(file), 'utf8')

test('comparison window (isNew=false): first arm scans Middle (before any reroll)', () => {
  let s = createRivenArmingState(false)
  s = applyRivenArming(s, E.SCREEN_OPEN)
  s = applyRivenArming(s, E.GRADE_ARMED)
  assert.equal(s.startOcr, true)
  assert.equal(s.position, 'Middle', 'before a reroll the Middle card must be read')
})

test('after a reroll the current card is read from Left, not Middle', () => {
  let s = createRivenArmingState(false)
  s = applyRivenArming(s, E.SCREEN_OPEN)
  s = applyRivenArming(s, E.GRADE_ARMED)
  s = applyRivenArming(s, E.REROLL)           // player rerolled: new roll appeared
  assert.equal(s.hasRerolled, true)
  s = applyRivenArming(s, E.GRADE_ARMED)      // next grade scan reads the current card
  assert.equal(s.startOcr, true)
  assert.equal(s.position, 'Left', 'after a reroll the current card sits on the Left')
})

test('confirming the reroll resets to Middle, and screen close resets everything', () => {
  let s = createRivenArmingState(false)
  s = applyRivenArming(s, E.SCREEN_OPEN)
  s = applyRivenArming(s, E.REROLL)
  s = applyRivenArming(s, E.REROLL_CONFIRMED)
  assert.equal(s.hasRerolled, false)
  s = applyRivenArming(s, E.GRADE_ARMED)
  assert.equal(s.position, 'Middle')
  s = applyRivenArming(s, E.REROLL)
  s = applyRivenArming(s, E.SCREEN_CLOSED)
  assert.deepEqual(
    { armed: s.armed, newRollSeen: s.newRollSeen, hasRerolled: s.hasRerolled },
    { armed: false, newRollSeen: false, hasRerolled: false }
  )
})

test('new-riven flow (isNew=true) still scans Middle and only after the new roll is seen', () => {
  let s = createRivenArmingState(true)
  s = applyRivenArming(s, E.SCREEN_OPEN)
  s = applyRivenArming(s, E.GRADE_ARMED)
  assert.equal(s.startOcr, false, 'a brand-new riven must not scan before its roll is seen')
  s = applyRivenArming(s, E.REROLL)
  assert.equal(s.clearResult, true)
  s = applyRivenArming(s, E.GRADE_ARMED)
  assert.equal(s.startOcr, true)
  assert.equal(s.position, 'Middle')
})

test('RivenOverlay consults the arming helper and scans the position it returns', () => {
  const overlay = read('src/components/overlays/RivenOverlay.jsx')
  assert.ok(overlay.includes('applyRivenArming(armingRef.current, event)'), 'overlay must run events through applyRivenArming')
  assert.ok(overlay.includes('doOcr(next.position)'), 'overlay must scan the position returned by the helper')
})
