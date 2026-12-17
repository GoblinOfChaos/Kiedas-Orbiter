import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as timing from '../../src/lib/logging/screenInstrumentation.js';
import { readComponent } from '../helpers/relic-screen-harness.mjs';

const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

function navigation() {
  assert.equal(typeof timing.beginScreenNavigation, 'function', 'navigation must start timing at the screen choice');
  let now = 100;
  const calls = [];
  const tracker = timing.beginScreenNavigation({
    route: 'relics', now: () => now,
    setContextFn: (context) => calls.push({ context }),
    startSpanFn: (name, metadata) => {
      calls.push({ name, metadata });
      return { complete: (payload, metadata) => calls.push({ payload, metadata }) };
    },
    warnFn: (...warning) => calls.push({ warning }),
  });
  return { tracker, calls, time: (value) => { now = value; } };
}

function screen(onReady, isCurrent = () => true) {
  assert.equal(typeof timing.observeScreenReady, 'function', 'completion must wait for usable content');
  let busy = true;
  let mutation;
  let disconnected = 0;
  let nextId = 0;
  const frames = new Map();
  const root = { querySelector: (selector) => {
    assert.equal(selector, '[data-screen-loading="true"]');
    return busy ? {} : null;
  } };
  const cleanup = timing.observeScreenReady({
    root, onReady, isCurrent,
    requestFrame: (fn) => { frames.set(++nextId, fn); return nextId; },
    cancelFrame: (id) => frames.delete(id),
    Observer: class {
      constructor(fn) { mutation = fn; }
      observe(node, options) { assert.equal(node, root); assert.equal(options.subtree, true); }
      disconnect() { disconnected++; }
    },
  });
  return {
    cleanup,
    update(value) { busy = value; mutation(); },
    frame() { const pending = [...frames.values()]; frames.clear(); pending.forEach((fn) => fn()); },
    get pending() { return frames.size; },
    get disconnected() { return disconnected; },
  };
}

test('navigation includes the wait before the page exists, loading, and a paint opportunity', () => {
  const n = navigation(); // Choice at 100 ms.
  n.time(2100); // The screen module and its expensive calculations finish later.
  const s = screen(() => n.tracker.complete());
  s.frame(); s.frame();
  assert.equal(n.calls.filter((call) => call.payload).length, 0, 'loading is not usable');
  n.time(4100);
  s.update(false);
  s.frame();
  assert.equal(n.calls.filter((call) => call.payload).length, 0, 'wait for a paint opportunity');
  n.time(4132);
  s.frame();
  const completed = n.calls.find((call) => call.payload);
  assert.equal(n.calls.find((call) => call.name).name, 'screen.navigation');
  assert.equal(completed.payload.duration_ms, 4032);
  assert.equal(completed.metadata.durationMs, 4032);
  assert.equal(completed.payload.route, 'relics');
  assert.equal(n.calls.find((call) => call.warning).warning[0], 'screen.navigation.slow');
  assert.equal(n.tracker.complete(), 0, 'one opening produces only one completion');
  assert.equal(s.pending, 0);
  assert.equal(s.disconnected, 1);
  s.cleanup();
});

test('a loading message appearing between frames postpones completion', () => {
  let completed = 0;
  const s = screen(() => completed++);
  s.update(false);
  s.frame();
  s.update(true);
  s.frame(); s.frame();
  assert.equal(completed, 0);
  s.update(false);
  s.frame(); s.frame();
  assert.equal(completed, 1);
  s.cleanup();
});

test('leaving or replacing a screen cancels its pending completion', () => {
  let completed = 0;
  let current = true;
  const s = screen(() => completed++, () => current);
  s.update(false);
  s.frame();
  current = false;
  s.frame();
  s.cleanup();
  s.update(false); s.frame(); s.frame();
  assert.equal(completed, 0);
  assert.equal(s.pending, 0);
});

test('an immediately usable screen still waits for painting and does not warn below 750 ms', () => {
  const n = navigation();
  const s = screen(() => n.tracker.complete());
  s.update(false);
  n.time(200); s.frame(); s.frame();
  assert.equal(n.calls.find((call) => call.payload).payload.duration_ms, 100);
  assert.equal(n.calls.some((call) => call.warning), false);
  s.cleanup();
});

test('all screen choices use the timer before changing the selected screen', () => {
  const app = read('src/App.jsx');
  assert.match(app, /beginScreenNavigation\([\s\S]*?setActiveTab\(route\)/);
  assert.equal((app.match(/setActiveTab\(/g) || []).length, 1);
  assert.doesNotMatch(app, /onNavigate=\{setActiveTab\}/);
  assert.match(app, /<Suspense[\s\S]*?<ScreenOpening[\s\S]*?screens\[activeTab\]/);
  const opening = read('src/components/ScreenOpening.jsx');
  assert.match(opening, /navigationRef\.current === tracker/);
  assert.match(opening, /observeScreenReady/);
});

test('the screen wrapper observes only its own opening and returns its cleanup', () => {
  let effect;
  let observation;
  let completions = 0;
  let cleanups = 0;
  const root = {};
  const navigationRef = { current: { route: 'relics', complete: () => completions++ } };
  const Opening = readComponent('../../src/components/ScreenOpening.jsx', 'ScreenOpening', {
    useRef: () => ({ current: root }),
    useEffect: (fn) => { effect = fn; },
    observeScreenReady: (options) => { observation = options; return () => cleanups++; },
  });
  const child = { screen: 'unchanged' };
  const tree = Opening({ route: 'relics', navigationRef, children: child });
  assert.equal(tree.props.className, 'contents');
  assert.equal(tree.props.children, child);
  const cleanup = effect();
  assert.equal(observation.root, root);
  assert.equal(observation.isCurrent(), true);
  observation.onReady();
  assert.equal(completions, 1);
  navigationRef.current = { route: 'relics', complete() {} };
  assert.equal(observation.isCurrent(), false, 'even a later visit to the same screen has a different timer');
  cleanup();
  assert.equal(cleanups, 1);
  observation = null;
  Opening({ route: 'inventory', navigationRef, children: child });
  assert.equal(effect(), undefined);
  assert.equal(observation, null);
});

test('existing blocking loading messages are marked without waiting for background prices', () => {
  assert.match(read('src/components/UI.jsx'), /data-screen-loading="true"/);
  assert.match(read('src/preview/components/PreviewDataState.jsx'), /data-screen-loading=\{state === 'loading'/);
  for (const file of ['Dashboard', 'Cosmetics', 'PrimeResurgence']) {
    assert.match(read(`src/screens/${file}.jsx`), /<PageLayout\s+screenLoading/);
  }
  assert.match(read('src/screens/History.jsx'), /screenLoading=\{loading\}/);
  assert.match(read('src/screens/Market.jsx'), /data-screen-loading=\{loading/);
  assert.match(read('src/screens/Market.jsx'), /activeTab === 'tradeable_stock' && catalogStatus === 'loading'/);
});

test('capped sessions have a separate bounded screen-only writer (source check, Rust not executed)', () => {
  const rust = read('src-tauri/src/logger.rs');
  assert.match(rust, /if already_capped \{ return write_screen_timing_batch\(/);
  const capped = rust.slice(rust.indexOf('if file.metadata()'), rust.indexOf('for event in events {', rust.indexOf('if file.metadata()')));
  assert.match(capped, /logger\.session\.capped/);
  assert.match(capped, /return write_screen_timing_batch\(/);
  assert.match(rust, /fn write_screen_timing_batch/);
  assert.match(rust, /SCREEN_TIMING_CAP_BYTES: u64 = 1024 \* 1024/);
  assert.match(rust, /screen-timings\.jsonl/);
  assert.match(rust, /screen-timings\.previous\.jsonl/);
  assert.match(rust, /fs::rename\(&path, &previous\)/);
  assert.match(rust, /event\.schema != 1 \|\| event\.session_id != session_id/);
  assert.match(rust, /"screen\.navigation\.started" \| "screen\.navigation\.completed" \| "screen\.navigation\.slow"/);
  assert.match(rust, /"screen\.mount\.started" \| "screen\.mount\.completed" \| "screen\.render\.slow"/);
  assert.match(rust, /SESSION_SIZE_CAP_BYTES: u64 = 25 \* 1024 \* 1024/);
  assert.match(rust, /SCREEN_TIMING_MAX_EVENT_BYTES: usize = 4096/);
  assert.match(rust, /size \+ line\.len\(\) as u64 \+ 1 > SCREEN_TIMING_CAP_BYTES/);
  assert.match(rust, /writeln!\(file, "\{line\}"\)/);
  assert.match(rust, /fn screen_timings_survive_first_and_subsequent_capped_batches/);
  assert.match(rust, /fn screen_timing_rotation_keeps_two_bounded_files/);
});
