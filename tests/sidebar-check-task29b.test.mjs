import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('sidebar hidden check covers both sides, focus and real clicks', () => {
  const js = fs.readFileSync('scripts/headless/real-app-check.mjs', 'utf8');
  const sh = fs.readFileSync('scripts/headless/real-app-check.sh', 'utf8');
  const start = js.indexOf("async 'sidebar'()");
  assert.notEqual(start, -1, 'sidebar case exists');
  const body = js.slice(start, js.indexOf("async 'memory-read'()", start));
  for (const term of ['xdotool', 'shift+z', 'click', 'xwininfo', 'Map State', 'left', 'right', '380', '480', '640', '800', 'FOCUS_WATCHER', 'SIDEBAR', 'PASS', 'FAIL']) {
    assert.ok(body.includes(term), 'sidebar case includes ' + term);
  }
  assert.match(body, /(?:round|cycle).*<\s*3/s, 'three focus cycles');
  assert.match(sh, /sidebar/, 'wrapper lists sidebar');
  assert.match(sh, /memory-read[^\n]*sidebar|sidebar[^\n]*memory-read/, 'wrapper includes sidebar alongside memory-read');
  // The stand-in windows must not need tkinter (it is not installed in the build box).
  assert.ok(!body.includes('tkinter'), 'no tkinter in the sidebar case');
  assert.ok(body.includes('xeyes'), 'stand-in windows come from xeyes');
});
