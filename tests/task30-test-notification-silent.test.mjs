import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// TASK-30 Part 1 - double notification sound from the Settings test button.
//
// Source check only: this job cannot run the real app, so this test proves
// the CALL SHAPE, not the audible result. It reads the Settings screen and
// asserts that the test-notification handler plays the sound itself and
// then calls show_notification with `silent: true`, exactly like the real
// notification paths in MonitoringContext.jsx (which pass silent: true so
// the Rust backend does not play the sound a second time).
const settings = readFileSync(new URL('../src/screens/Settings.jsx', import.meta.url), 'utf8');
const monitoring = readFileSync(new URL('../src/contexts/MonitoringContext.jsx', import.meta.url), 'utf8');

function section(source, start, end) {
  const from = source.indexOf(start);
  assert.ok(from !== -1, `start marker not found: ${start}`);
  const to = source.indexOf(end, from);
  assert.ok(to > from, `end marker not found: ${end}`);
  return source.slice(from, to);
}

test('test-button handler plays the sound and marks the Rust side silent', () => {
  const handler = section(
    settings,
    'const handleTestNotification = (position, delay = 0) => {',
    'const handleTestRelicReward'
  );

  assert.match(handler, /invoke\('play_notification_sound'/,
    'test button must play the configured sound itself');
  assert.match(handler, /invoke\('show_notification'/,
    'test button must show the toast');
  assert.match(handler, /position[\s\S]{0,200}silent:\s*true/);
  // Silence must belong to the show_notification call, so the backend does
  // not play the same sound a second time.
  const call = section(handler, "invoke('show_notification'", '}).catch');
  assert.match(call, /silent:\s*true/,
    'show_notification from the test button must pass silent: true (Rust plays the sound itself unless silent)');
});

test('the real notification paths still pass silent: true (no regression)', () => {
  const reward = section(
    monitoring,
    "invoke('show_notification', {\n          title: r.title",
    '}).catch(console.error)'
  );
  assert.match(reward, /silent:\s*true/);

  const chat = section(
    monitoring,
    "invoke('show_notification', {\n              title: 'New Chat Message'",
    '}).catch(console.error)'
  );
  assert.match(chat, /silent:\s*true/);
});

test('the Rust backend plays the sound only when not silent (mechanism of the double sound)', () => {
  const rust = readFileSync(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
  const notify = section(rust, 'async fn show_notification(', 'fn get_platform_info');
  assert.match(notify, /let silent\s*=\s*silent\.unwrap_or\(false\)/,
    'missing silent flag defaults to playing the sound');
  assert.match(notify, /if !silent \{[\s\S]*?play_notification_sound[\s\S]*?\}/,
    'backend plays the sound itself unless the caller passed silent: true');
});
