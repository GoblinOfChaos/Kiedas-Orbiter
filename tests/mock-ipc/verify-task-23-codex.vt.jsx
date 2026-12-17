// Real Settings screen; desktop replies and saves stay in memory. No window,
// scanner, chooser, network request or write to the owner's files is started.
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';

let screen, clearMocks;
afterEach(async () => {
  if (screen) await screen.close();
  screen = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  clearMocks?.();
});

async function click(button) {
  expect(button, 'the requested EE.log button must exist').toBeTruthy();
  await React.act(async () => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

async function tick(ms) {
  await React.act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

test('TASK-23: Browse, auto-detect and typing save the chosen EE.log path and request a delayed restart', async () => {
  vi.stubEnv('MODE', 'preview');
  const { mockIPC, mockWindows } = await import('@tauri-apps/api/mocks');
  mockWindows('main');
  mockIPC(async () => null, { shouldMockEvents: true });
  const kit = await import('./kit.jsx');
  const { DATA, installFakeRust, drawScreen, realAnswers } = kit;
  clearMocks = kit.clearMocks;
  const { loadSettings } = await import('../../src/lib/settings');
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  // Fail rather than silently fall back if the real saved settings cannot be read.
  const settingsFile = path.join(DATA, 'data/user/settings.json');
  const originalBytes = fs.readFileSync(settingsFile);
  const ownerSettings = JSON.parse(originalBytes.toString('utf8'));
  const saved = {
    ...ownerSettings,
    use_ee_log: true, // Exercise the EE.log tracking mode without changing disk.
    uiLocale: 'en',
    'cursor-style': 'system',
    'cursor-tint': false,
  };
  // Deliberately artificial paths: the test does not claim these files exist.
  const browsePath = '/task-23-test/browsed/EE.log';
  let candidates = ['/task-23-test/library-one/EE.log', '/task-23-test/library-two/EE.log'];
  let chooserReply = browsePath;
  const restartedWith = [];
  const rust = installFakeRust({ answers: realAnswers({
    load_settings: () => ({ ...saved }),
    set_setting: ({ key, value }) => { saved[key] = value; return null; },
    'plugin:dialog|open': () => chooserReply,
    detect_ee_log_paths: () => [...candidates],
    ee_log_status: () => ({ exists: true, readable: true, modifiedAgoSecs: 7 }),
    stop_log_scanner: () => null,
    start_log_scanner: () => { restartedWith.push(saved.ee_log_path); return null; },
  }) });
  await loadSettings();
  screen = await drawScreen(() => import('../../src/screens/Settings.jsx'), { settleMs: 700 });
  const field = () => screen.el.querySelector('input[placeholder*="/Warframe/EE.log"]');
  expect(field(), 'the editable EE.log path must exist').toBeTruthy();
  expect(field().value, 'the field must load the real saved path').toBe(ownerSettings.ee_log_path ?? '');
  const row = field().closest('[data-preview-settings-row="ee-log-path"]');
  expect(row, 'EE.log controls belong together').toBeTruthy();
  const button = (label) => [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === label);
  const scanCalls = (from) => rust.calls.slice(from).filter(({ cmd }) => /^(stop|start)_log_scanner$/.test(cmd));
  const pathCalls = (from) => rust.calls.slice(from).filter(({ cmd, args }) =>
    cmd === 'stop_log_scanner' || cmd === 'start_log_scanner' || (cmd === 'set_setting' && args.key === 'ee_log_path'));
  async function expectRestart(from, chosen) {
    expect(saved.ee_log_path).toBe(chosen);
    expect(field().value).toBe(chosen);
    expect(scanCalls(from), 'saving must not restart immediately').toEqual([]);
    await tick(799);
    expect(scanCalls(from), 'restart must wait for the full typing delay').toEqual([]);
    await tick(1);
    expect(pathCalls(from)).toEqual([
      { cmd: 'set_setting', args: { key: 'ee_log_path', value: chosen } },
      { cmd: 'stop_log_scanner', args: {} },
      { cmd: 'start_log_scanner', args: {} },
    ]);
    expect(restartedWith.at(-1), 'the restart request must follow saving the new path').toBe(chosen);
    expect(rust.last('ee_log_status').args).toEqual({ path: chosen });
    expect(row.textContent).toContain('Found, updated 7 s ago');
  }

  // The owner's auto-start preference may request tracking while Settings
  // opens. Only count restarts caused by the path changes below.
  restartedWith.length = 0;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let from = rust.calls.length;
  await click(button('Browse'));
  expect(rust.calls.slice(from).filter(({ cmd }) => cmd === 'detect_ee_log_paths')).toHaveLength(1);
  const initial = ownerSettings.ee_log_path || candidates[0];
  const separator = Math.max(initial.lastIndexOf('/'), initial.lastIndexOf('\\'));
  expect(rust.last('plugin:dialog|open').args.options).toMatchObject({
    directory: false,
    multiple: false,
    defaultPath: separator > 0 ? initial.slice(0, separator) : undefined,
    filters: [{ name: 'EE.log', extensions: ['log'] }],
  });
  await expectRestart(from, browsePath);

  from = rust.calls.length;
  await click(button('Auto-detect'));
  expect(rust.calls.slice(from).filter(({ cmd }) => cmd === 'detect_ee_log_paths')).toHaveLength(1);
  for (const candidate of candidates) expect(button(candidate)).toBeTruthy();
  expect(pathCalls(from), 'detection must let the user choose before saving').toEqual([]);
  await click(button(candidates[1]));
  await expectRestart(from, candidates[1]);

  chooserReply = null;
  from = rust.calls.length;
  const dialogsBefore = rust.count('plugin:dialog|open');
  await click(button('Browse'));
  expect(rust.count('plugin:dialog|open')).toBe(dialogsBefore + 1);
  expect(rust.last('plugin:dialog|open').args.options.defaultPath).toBe('/task-23-test/library-two');
  await tick(1000);
  expect(pathCalls(from), 'cancelling Browse must preserve the saved path').toEqual([]);
  expect(saved.ee_log_path).toBe(candidates[1]);
  expect(field().value).toBe(candidates[1]);

  // Use the browser's native value setter so React sees actual typing.
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const type = async (value) => React.act(async () => {
    setValue.call(field(), value);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  from = rust.calls.length;
  await type('/task-23-test/typed/E');
  await tick(500);
  await type('/task-23-test/typed/EE.log');
  await tick(799);
  expect(scanCalls(from), 'continued typing must replace the earlier restart timer').toEqual([]);
  await tick(1);
  expect(pathCalls(from)).toEqual([
    { cmd: 'set_setting', args: { key: 'ee_log_path', value: '/task-23-test/typed/E' } },
    { cmd: 'set_setting', args: { key: 'ee_log_path', value: '/task-23-test/typed/EE.log' } },
    { cmd: 'stop_log_scanner', args: {} },
    { cmd: 'start_log_scanner', args: {} },
  ]);
  expect(restartedWith).toEqual([browsePath, candidates[1], '/task-23-test/typed/EE.log']);

  candidates = [];
  from = rust.calls.length;
  await click(button('Auto-detect'));
  expect(rust.calls.slice(from).filter(({ cmd }) => cmd === 'detect_ee_log_paths')).toHaveLength(1);
  expect(button('/task-23-test/library-one/EE.log')).toBeUndefined();
  expect(button('/task-23-test/library-two/EE.log')).toBeUndefined();
  expect(pathCalls(from), 'no detection results must preserve the chosen path').toEqual([]);

  // Closing and reopening the screen proves it reloads the saved value from
  // the test's in-memory desktop replies, not from the old input element.
  await screen.close();
  screen = null;
  vi.useRealTimers();
  await loadSettings();
  screen = await drawScreen(() => import('../../src/screens/Settings.jsx'), { settleMs: 700 });
  expect(field().value).toBe('/task-23-test/typed/EE.log');
  expect(screen.errors).toEqual([]);
  expect(fs.readFileSync(settingsFile).equals(originalBytes), 'the real settings file must remain unchanged').toBe(true);
  console.log('TASK-23: real saved path loaded; Browse, candidate selection, cancel, typing delay, status request and reopen checked. Native detection, disk saves and scanner file reads are not exercised.');
});
