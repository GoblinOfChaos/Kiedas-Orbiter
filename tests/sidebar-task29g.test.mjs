import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync('src-tauri/src/overlay_utils.rs', 'utf8')
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length)
  assert.ok(a >= 0 && b > a, `missing section: ${start}`)
  return source.slice(a, b)
}

test('focus loss closes the sidebar while other overlays retain their focus handling', () => {
  const hide = section('FocusDecision::Hide => {', 'FocusDecision::Nothing => {}')
  const sidebar = hide.slice(hide.indexOf('if is_sidebar {'), hide.indexOf('} else {'))
  assert.match(hide, /is_sidebar && !SIDEBAR_HIDE_ON_FOCUS_LOSS[\s\S]*continue/)
  assert.match(sidebar, /hide_sidebar_window\(&ah, "focus-loss"\)/)
  assert.match(sidebar, /sidebar_saved\.lock\(\)\.unwrap\(\)/)
  assert.match(sidebar, /\.active = false/)
  assert.match(sidebar, /\.side = None/)
  assert.match(sidebar, /clear_shown_overlay\("overlay-sidebar"\)/)
  assert.match(sidebar, /emit\("sidebar-visible",[\s\S]*"visible": false/)
  assert.match(sidebar, /action=focus-loss-close/)
  assert.doesNotMatch(sidebar, /had_visible\.push/)
  assert.match(hide, /overlay-tl.*overlay-tr.*overlay-tc/)
  assert.match(hide, /had_visible\.push\(label\.clone\(\)\)/)
  assert.match(hide, /find_overlay_window\(&ah, label\)[\s\S]*w\.hide\(\)/)
  const show = section('FocusDecision::Show => {', 'FocusDecision::KeepWaiting => {')
  assert.match(show, /show_window_internal\(&ah, &label\)/)
  assert.doesNotMatch(show, /overlay-sidebar|restore_sidebar_after_focus/)
  assert.doesNotMatch(source, /restore_sidebar_after_focus|SIDEBAR_FOCUS_GENERATION/)
})
