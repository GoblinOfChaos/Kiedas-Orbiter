import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const settings = read('src/screens/Settings.jsx');
test('reward test explicitly opens on the notification screen before sending sample data', async () => {
  const body = settings.split('const handleTestRelicReward = async () => {')[1]?.split('\n  };')[0];
  const calls = [];
  await vm.runInNewContext('(async () => {' + body + '})()', {
    invoke: async (cmd, args) => calls.push({cmd, args}),
    setTimeout: f => f(), console,
  });
  assert.equal(calls[0]?.cmd, 'show_test_overlay_window');
  assert.equal(calls[0]?.args.label, 'overlay-relic');
  assert.equal(calls[1]?.args.payload.test_overlay, true);
  assert.match(read('src/contexts/MonitoringContext.jsx'), /if \(!e.payload.test_overlay\) invoke\('show_overlay_window'/);
});

test('sample Riven data is displayed without a capture or pricing request', () => {
  const source = read('src/components/overlays/RivenOverlay.jsx');
  const body = source.split("listen('riven-test-card', (e) => {")[1]?.split('\n    }));')[0];
  assert.ok(body);
  for (const [isNew, cards, visible] of [[false, 1, true], [true, 1, false], [true, 2, true]]) {
    let shown = false;
    let hidden = false;
    let parsed;
    vm.runInNewContext('(() => {' + body + '})()', {
      e: { payload: { cards } }, isNew,
      captureGenRef: { current: 0 }, aliveRef: { current: false }, stuckHideTimerRef: {},
      clearStuckHideTimer() {}, clearDelayedHideTimer() {}, clearResult() {},
      setVisible: v => { shown = v; }, setParsed: v => { parsed = v; },
      hide: () => { hidden = true; }, setTimeout() {}, STUCK_HIDE_MS: 8000,
    });
    assert.equal(shown, visible);
    assert.equal(hidden, !visible);
    if (visible) assert.equal(parsed.name, 'Sample Riven');
  }
});
test('picker and both Riven tests open the required windows before sending data', async () => {
  for (const cards of [null, 1, 2]) {
    const marker = cards == null ? 'const handleTestRelicChoice = async () => {' : 'const handleTestRiven = async (cards) => {';
    const body = settings.split(marker)[1]?.split('\n  };')[0];
    assert.ok(body, marker);
    const calls = [];
    const timers = [];
    await vm.runInNewContext('(async () => {' + body + '})()', {
      cards, invoke: async (cmd, args) => { calls.push({cmd, args}); return undefined; }, console,
      setTimeout: (fn) => { timers.push(fn); return 1; }, clearTimeout() {}, relicChoiceTestTimerRef: {},
    });
    const shown = calls.filter(c => c.cmd === 'show_test_overlay_window').map(c => c.args.label);
    assert.equal(shown.length, cards ?? 1);
    assert.equal(shown[0], cards == null ? 'overlay-relic-picker' : 'overlay-riven-current');
    if (cards === 2) assert.equal(shown[1], 'overlay-riven-new');
    assert.equal(calls.at(-1).cmd, 'relay_event');
    if (cards == null) {
      // The relic-choice sample must show four era rows and close itself later (it used to stay open forever).
      assert.equal(calls.at(-1).args.event, 'relic-picker-data');
      assert.equal(calls.at(-1).args.payload.by_era.length, 4);
      assert.equal(timers.length, 1);
      timers[0]();
      assert.equal(calls.at(-1).args.event, 'relic-picker-closed');
    }
  }
});
test('test screen is retained for resizing; real opens and closes clear it', () => {
  const rust = read('src-tauri/src/main.rs');
  const utils = read('src-tauri/src/overlay_utils.rs');
  assert.match(rust, /fn show_test_overlay_window\(/);
  assert.match(rust, /show_test_overlay_window,/);
  assert.match(utils, /TEST_OVERLAY_MONITORS/);
  assert.match(rust, /fn show_overlay_window\([\s\S]*?clear_test_overlay_monitor\(&label\)/);
  assert.match(rust, /fn hide_overlay_window\([\s\S]*?clear_test_overlay_monitor\(&label\)/);
  assert.match(utils, /get_overlay_monitor[\s\S]*?TEST_OVERLAY_MONITORS[\s\S]*?warframe_monitor/);
});
