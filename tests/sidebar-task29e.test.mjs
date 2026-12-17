import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function section(text, start, end) {
  const a = text.indexOf(start), b = text.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `missing section: ${start}`);
  return text.slice(a, b);
}

test('sidebar hotkey leaves main layout messages alone and keeps visibility notices', () => {
  const source = readFileSync('src-tauri/src/main.rs', 'utf8');
  const body = section(source, 'fn toggle_sidebar(', 'fn sidebar_stamp(');
  assert.doesNotMatch(body, /sidebar-mode-changed/);
  assert.equal((body.match(/app_handle\.emit\("sidebar-visible"/g) || []).length, 2);
  assert.match(body, /"visible": false/);
  assert.match(body, /"visible": true/);
});

test('hidden sidebar check compares the main window throughout both sides', () => {
  const source = readFileSync('scripts/headless/real-app-check.mjs', 'utf8');
  const body = section(source, "async 'sidebar'()", "async 'memory-read'()");
  for (const term of ['currentWindow.label', "!== 'main'", "Kieda's Orbiter Preview", 'xwininfo', 'baseline', 'bodyClass', 'flex-row-reverse', 'data-sidebar-mode', 'inactive', 'FAIL main window changed', "compareMain('left opened')", "compareMain('side right')", "compareMain('hotkey hide')", "compareMain('hotkey show')", "compareMain('focus away", "compareMain('focus back"]) {
    assert.ok(body.includes(term), `missing ${term}`);
  }
});
