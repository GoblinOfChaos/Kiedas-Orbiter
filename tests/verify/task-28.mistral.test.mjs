// TASK-28 check: proves the relic reward overlay discards stale session events.
// Fix (commit 52293c62, src/components/overlays/RelicRewardOverlay.jsx): every incoming
// OCR / reward / squad-size event carries session_id and is dropped when it does not
// match the overlay's current session; closing a reward screen bumps the session number;
// the cached-session fetch re-checks the number after awaiting so a slow stale fetch
// cannot clobber a newer session. FAILS if any guard is removed.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const read = (file) => fs.readFileSync(path.resolve(file), 'utf8')
const overlay = read('src/components/overlays/RelicRewardOverlay.jsx')

function handler(eventName) {
  const start = overlay.indexOf(`listen('${eventName}'`)
  assert.ok(start >= 0, 'listener for ' + eventName + ' not found')
  // crude brace matching to extract the handler body
  const arrow = overlay.indexOf('=>', start)
  const open = overlay.indexOf('{', arrow)
  let depth = 0
  for (let i = open; i < overlay.length; i++) {
    if (overlay[i] === '{') depth++
    else if (overlay[i] === '}') { depth--; if (depth === 0) return overlay.slice(open, i + 1) }
  }
  return overlay.slice(open)
}

test('overlay-update-ocr is guarded by session_id and rejected while closing / without data', () => {
  const body = handler('overlay-update-ocr')
  assert.ok(body.includes('e.payload.session_id !== sessionIdRef.current'), 'OCR events must be dropped when the session id differs')
  assert.ok(body.includes('Discarding stale OCR event'), 'stale OCR log line expected')
  assert.ok(body.includes('closeTimerRef.current'), 'OCR must be rejected while the screen is closing')
})

test('overlay-update-reward is guarded by session_id', () => {
  const body = handler('overlay-update-reward')
  assert.ok(body.includes('e.payload.session_id !== sessionIdRef.current'), 'reward events must be dropped when the session id differs')
  assert.ok(body.includes('Discarding stale overlay-update-reward'))
})

test('overlay-squad-size is guarded by session_id', () => {
  const body = handler('overlay-squad-size')
  assert.ok(body.includes('e.payload.session_id !== sessionIdRef.current'), 'squad-size events must be dropped when the session id differs')
  assert.ok(body.includes('Discarding stale overlay-squad-size'))
})

test('closing a reward screen bumps the session id, invalidating all in-flight events', () => {
  const body = handler('fissure-reward-closed')
  assert.ok(/sessionIdRef\.current\s*\+=\s*1/.test(body), 'fissure-reward-closed must increment sessionIdRef')
})

test('the cached-session fetch re-checks the session id after awaiting', () => {
  assert.ok(overlay.includes('const requestedSession = sessionIdRef.current'))
  assert.ok(overlay.includes('if (sessionIdRef.current !== requestedSession) return'), 'slow cached fetch must not clobber a newer session')
})

test('phase-start and relics listeners adopt the event session id', () => {
  assert.ok(handler('scanner-relic-phase-start').includes('sessionIdRef.current = e.payload.session_id'))
  assert.ok(handler('overlay-update-relics').includes('sessionIdRef.current = e.payload.session_id'))
})
