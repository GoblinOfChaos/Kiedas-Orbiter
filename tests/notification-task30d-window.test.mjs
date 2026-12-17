// TASK-30D check (source-reading only): proves the two window fixes in
// src-tauri/src/overlay_utils.rs are present in the source.
//
//   FIX 1: hiding a notification card (via resize_overlay_window(label, 1, 1))
//          must not overwrite the remembered real window size, otherwise the
//          next show maps the card ~420 px too far right before snapping back.
//   FIX 2: resizing an already-visible notification window must not
//          unmap/remap it (the remap right after the card painted leaves a
//          stale "ghost" frame = the duplicate card the owner sees).
//
// HONEST LIMITATION: this job cannot compile Rust, launch the app or capture
// the screen, so this test proves the CODE SHAPE only, not the on-screen
// result. It FAILS on the original code and PASSES with the fixes applied.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const overlays = readFileSync(
  new URL('../src-tauri/src/overlay_utils.rs', import.meta.url),
  'utf8',
)

function section(source, start, end) {
  const s = source.indexOf(start)
  assert.ok(s >= 0, `section start not found: ${start}`)
  const e = source.indexOf(end, s + start.length)
  assert.ok(e > s, `section end not found after start: ${end}`)
  return source.slice(s, e)
}

test('FIX 1: the pure size-remembering rule exists and uses the existing hide threshold', () => {
  const fn = section(overlays, 'fn should_remember_overlay_size', 'pub fn resize_overlay_window')
  assert.match(fn, /height > 40\.0/, 'must reuse the exact small-height threshold of the hide branch')
})

test('FIX 1: the remember-size step no longer stores the tiny 1x1 hide size', () => {
  const resize = section(overlays, 'pub fn resize_overlay_window', '// ── Warframe window tracking')
  const remember = section(resize, '"resize.remember-size"', '"resize.window"')
  // Guarded remember: only real sizes are stored.
  assert.match(remember, /if should_remember_overlay_size\(height\)[\s\S]*?set_last_overlay_size\(label, width, height\)/,
    'remember-size must be guarded by the should_remember_overlay_size rule')
  // The original unconditional one-liner step is gone.
  assert.ok(!/\|\| \{ set_last_overlay_size\(label, width, height\); Ok\(\(\)\) \}\)/.test(remember),
    'remember-size still stores the size unconditionally, including hide requests')
  // The same single decision drives the actual resize-vs-hide branch, so a
  // remembered size and the branch that applies it can never disagree.
  assert.match(resize, /if should_remember_overlay_size\(height\) \{[\s\S]*?"resize\.monitor"/)
  // The hide path itself is untouched: it still hides the window.
  assert.match(resize, /"resize\.hide\.clear-tracking"/)
  assert.match(resize, /"resize\.hide", \|\| window\.hide\(\)/)
})

test('FIX 2: the resize path no longer unmap/remaps an already-visible notification window', () => {
  const resize = section(overlays, 'pub fn resize_overlay_window', '// ── Warframe window tracking')
  const linux = section(resize, '"resize.visibility"', '"resize.position"')
  // The notification labels are recognised and passed a flag that never unmaps.
  assert.match(linux, /matches!\(label, "overlay-tl" \| "overlay-tr" \| "overlay-tc"\)/,
    'resize must special-case the notification overlays')
  assert.match(linux, /let hints_already_mapped = was_visible && !is_notification;/)
  assert.match(linux, /apply_x11_overlay_hints\(xdisplay, xid, hints_already_mapped, None\)/,
    'resize must pass the hints_already_mapped flag to apply_x11_overlay_hints')
  // The original raw pass of was_visible (which unmaps+remaps when true) is gone.
  assert.ok(!/apply_x11_overlay_hints\(xdisplay, xid, was_visible, None\)/.test(linux),
    'resize still unmap/remaps a freshly painted card via the raw was_visible flag')
  // A window that was hidden is still hinted here and still shown by the very
  // next step (the show remains its first map) — first-show path preserved.
  assert.match(linux, /if !was_visible \{\s*\n\s*notification_step\(label, "resize\.show", \|\| window\.show\(/)
})

test('FIX 2 guardrail: the show path keeps its deliberate unmap/remap for KWin layer re-evaluation', () => {
  const show = section(overlays, 'pub fn show_window_internal', '// ── Sidebar overlay window')
  assert.match(show, /apply_x11_overlay_hints\(xdisplay, xid, was_visible, None\)/,
    'show_window_internal must keep passing was_visible so an already-visible window is re-layered on purpose')
  assert.match(show, /if !was_visible \{[\s\S]*?"show\.window-show"/,
    'first show must still call window.show()')
})

test('the Rust side carries a unit test for the size-remembering rule', () => {
  const tests = section(overlays, '#[cfg(test)]', 'pub fn stop_focus_watcher')
  assert.match(tests, /fn hide_requests_do_not_poison_the_remembered_size\(\)/)
  assert.match(tests, /assert!\(!should_remember_overlay_size\(1\.0\)\)/, 'the 1x1 hide size must be rejected')
  assert.match(tests, /assert!\(should_remember_overlay_size\(150\.0\)\)/, 'a real card size must be remembered')
})
