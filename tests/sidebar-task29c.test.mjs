import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

test('focus return no longer schedules sidebar release repeats', () => {
  const source = readFileSync('src-tauri/src/overlay_utils.rs', 'utf8')
  assert.doesNotMatch(source, /restore_sidebar_after_focus|SIDEBAR_FOCUS_GENERATION|focus-restore-release/)
})
