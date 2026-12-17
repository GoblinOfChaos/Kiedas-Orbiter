import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source checks only: this job cannot compile Rust or launch the app.
const main = readFileSync(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
const overlays = readFileSync(new URL('../src-tauri/src/overlay_utils.rs', import.meta.url), 'utf8');
const section = (source, start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));

function stepsInOrder(source, steps) {
  let previous = -1;
  for (const step of steps) {
    const at = source.indexOf(`"${step}"`);
    assert.ok(at > previous, `missing or out-of-order diagnostic step: ${step}`);
    previous = at;
  }
}

test('notification diagnostics save the window, thread, start, result and elapsed time', () => {
  const helper = section(overlays, 'pub(crate) fn notification_step', 'fn get_or_create_overlay_window');
  assert.match(helper, /crate::logger::log_message/);
  assert.match(helper, /overlay-tl.*overlay-tr.*overlay-tc/);
  assert.match(helper, /std::thread::current\(\)/);
  assert.match(helper, /thread\.id\(\)/);
  assert.match(helper, /thread\.name\(\)/);
  assert.match(helper, /label=\{label\}.*step=\{step\}/);
  stepsInOrder(helper, ['begin', 'ok']);
  assert.match(helper, /Err\(error\)/);
  assert.match(helper, /error=\{error\}/);
  assert.match(helper, /elapsed\(\)/);
  assert.match(helper, /if !matches!\([\s\S]*?return action\(\);/);
  assert.match(helper, /let result = action\(\);[\s\S]*\n    result\n\}/);
  assert.doesNotMatch(helper, /run_on_main_thread|spawn|recv|sleep|\.lock\(/);
});

test('first window creation records build, initial show, wrapper setup and initial hide', () => {
  const create = section(overlays, 'fn create_overlay_window', '// ── Public API');
  stepsInOrder(create, ['create.build', 'create.initial-show', 'create.gtk-wrapper', 'create.initial-hide']);
  assert.match(create, /notification_step\(label, "create.build", \|\| builder\.build\(\)/);
  assert.match(create, /notification_step\(label, "create.initial-show", \|\| window\.show\(\)/);
  assert.match(create, /notification_step\(label, "create.initial-hide", \|\| window\.hide\(\)/);
  assert.doesNotMatch(create, /run_on_main_thread|spawn|recv|sleep/);
});

test('notification request records lookup, show, sound choice, delay and message delivery', () => {
  const notify = section(main, 'async fn show_notification(', '#[tauri::command]\nfn get_platform_info');
  stepsInOrder(notify, ['request.begin', 'request.lookup', 'request.visibility', 'request.wipe', 'request.show', 'request.sound', 'request.ready-delay.begin', 'request.ready-delay.end', 'request.emit']);
  assert.match(notify, /notification_step\(label, "request.show", \|\| show_overlay_window/);
  assert.match(notify, /notification_step\(label, "request.emit", \|\| app_handle\.emit\("new-notification"/);
  assert.match(notify, /from_millis\(150\)/);
  assert.doesNotMatch(notify, /run_on_main_thread|\.recv\(/);
});

test('show diagnostics cover setup, monitor selection, platform show and final settings', () => {
  const show = section(overlays, 'pub fn show_window_internal', '// ── Sidebar overlay window');
  stepsInOrder(show, ['show.window', 'show.visibility', 'show.aot-keeper', 'show.track', 'show.main-shield', 'show.monitor', 'show.linux-visibility', 'show.main-focus', 'show.transient', 'show.override-redirect', 'show.x11-hints', 'show.window-show', 'show.x11-sync', 'show.position', 'show.deiconify', 'show.raise', 'show.always-on-top', 'show.click-through', 'show.skip-taskbar', 'show.platform-patches', 'show.restore-focus']);
});

test('both explicit dismissal and notification shrinking record hide results', () => {
  const hide = section(main, 'fn hide_overlay_window(', '/// Toggle the interactive');
  stepsInOrder(hide, ['hide.clear-tracking', 'hide.lookup', 'hide.window']);
  assert.match(hide, /notification_step\(&label, "hide.window", \|\| w\.hide\(\)/);
  const resize = section(overlays, 'pub fn resize_overlay_window', '// ── Warframe window tracking');
  stepsInOrder(resize, ['resize.remember-size', 'resize.window', 'resize.monitor', 'resize.hide.clear-tracking', 'resize.hide']);
  assert.match(resize, /notification_step\(label, "resize.hide", \|\| window\.hide\(\)/);
});
