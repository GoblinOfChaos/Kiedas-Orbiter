// Source checks only: these do not prove GTK/X11 or in-game behaviour.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const main = readFileSync(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8')
const overlay = readFileSync(new URL('../src-tauri/src/overlay_utils.rs', import.meta.url), 'utf8')
function section(text, start, end) {
  const a = text.indexOf(start)
  const b = text.indexOf(end, a + start.length)
  assert.ok(a >= 0 && b > a, `missing section: ${start}`)
  return text.slice(a, b)
}

test('size command uses the cached sidebar and the dedicated resize operation', () => {
  const command = section(main, 'fn set_sidebar_width(', 'fn sidebar_ungrab(')
  assert.match(command, /overlay_utils::resize_sidebar_internal\(&app_handle, &side, width as u32\)\?/)
  assert.doesNotMatch(command, /get_webview_window|saved\.mon_[xywh]/)
  assert.match(command, /write_json_atomic\(&path, &settings\)\?/)
})

test('sidebar resize runs on the UI thread and changes X11 geometry without mapping or creating windows', () => {
  const resize = section(overlay, 'pub fn resize_sidebar_internal(', 'pub fn hide_sidebar_internal(')
  assert.match(resize, /find_overlay_window/)
  assert.match(resize, /run_on_main_thread/)
  assert.match(resize, /XMoveResizeWindow\(xdisplay, xid, target_x, mon_y, phys_w, mon_h\)/)
  assert.doesNotMatch(resize, /get_or_create|XMapWindow|XUnmapWindow|apply_x11_overlay_hints|\.show\(/)
  assert.match(resize, /win\.set_size/)
  assert.match(resize, /win\.set_position/)
})

test('show and resize share geometry that keeps either edge attached to the monitor', () => {
  const geometry = section(overlay, 'fn sidebar_geometry(', 'pub fn show_sidebar_internal(')
  assert.match(geometry, /entry_width\.max\(200\)\.min/)
  assert.match(geometry, /"right" => mon_x \+ mon_w as i32 - phys_w as i32/)
  assert.match(geometry, /_ => mon_x/)
  for (const name of ['pub fn show_sidebar_internal(', 'pub fn resize_sidebar_internal(']) {
    const body = overlay.slice(overlay.indexOf(name))
    assert.match(body, /sidebar_geometry\(&monitor, entry_width, side\)/)
  }
})

test('sidebar show checks current visibility on the UI thread and avoids hide/show cycling', () => {
  const show = section(overlay, 'pub fn show_sidebar_internal(', 'pub fn resize_sidebar_internal(')
  const queued = show.indexOf('run_on_main_thread')
  assert.ok(show.indexOf('let was_visible') > queued)
  assert.match(show, /if !sidebar_expected\(&app\) \{ return; \}/)
  assert.match(show, /apply_x11_overlay_hints\(xdisplay, xid, false,/)
  assert.doesNotMatch(show, /apply_x11_overlay_hints\(xdisplay, xid, was_visible,/)
})

test('focus loss closes the sidebar and focus return does not restore it', () => {
  const watcher = section(overlay, 'pub fn spawn_focus_watcher(', '#[cfg(test)]')
  assert.doesNotMatch(watcher, /restore_sidebar_after_focus/)
  assert.match(watcher, /hide_sidebar_window\(&ah, "focus-loss"\)/)
  const wanted = section(overlay, 'fn sidebar_expected(', 'pub fn spawn_focus_watcher(')
  assert.match(wanted, /sidebar_saved\.lock\(\)\.unwrap\(\)\.active/)
  assert.match(wanted, /SHOWN_OVERLAYS/)
})

test('sidebar hide updates GTK and X11 on the UI thread', () => {
  const hide = section(overlay, 'fn hide_sidebar_window(', 'fn overlay_size(')
  assert.match(hide, /find_overlay_window/)
  assert.match(hide, /run_on_main_thread/)
  assert.match(hide, /win\.hide\(\)/)
  assert.match(hide, /XUnmapWindow/)
})

test('show, hide, resize and focus loss write diagnostic lines to the app log', () => {
  for (const action of ['show', 'hide', 'resize', 'focus-loss-close']) {
    assert.ok(overlay.includes(`"[SIDEBAR] action=${action}`), `missing ${action} log`)
  }
  const diagnostics = section(overlay, 'fn log_sidebar_window(', 'fn sidebar_geometry(')
  assert.match(diagnostics, /crate::logger::log_to_disk/)
  for (const field of ['inner_size()', 'outer_position()', 'xid', 'process::id()']) {
    assert.ok(diagnostics.includes(field), `missing diagnostic ${field}`)
  }
})
