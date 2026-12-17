// Real Settings handlers with fake Rust replies. No browser window or real reload.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

let React, kit, screen, originalWindow, pending, release, reload, reloadEvidence;

beforeEach(async () => {
  // A real reload creates fresh module variables, including safeReload's guard.
  vi.resetModules();
  vi.stubEnv('MODE', 'preview');
  // Providers use the desktop event connection while they are imported. The
  // public Tauri mock supplies transformCallback as well as invoke.
  const { mockIPC, mockWindows } = await import('@tauri-apps/api/mocks');
  mockWindows('main');
  mockIPC(async () => null, { shouldMockEvents: true });
  expect(window.__TAURI_INTERNALS__.transformCallback).toBeTypeOf('function');
  vi.stubGlobal('AudioContext', class { async suspend() {} });
  window.AudioContext = globalThis.AudioContext;
  window.webkitAudioContext = globalThis.AudioContext;
  React = await import('react');
  kit = await import('./kit.jsx');
  screen = null;
  pending = new Set();
  release = [];
  reloadEvidence = [];
  originalWindow = window;
  reload = vi.fn(() => reloadEvidence.push({ at: Date.now(), pending: [...pending] }));
  // jsdom's Location.reload cannot be redefined. Replace only window's view of
  // location, keeping the real document, events, Tauri mocks and Settings code.
  const location = { ...window.location, reload };
  vi.stubGlobal('window', new Proxy(originalWindow, {
    get(target, key) { return key === 'location' ? location : Reflect.get(target, key, target); },
  }));
});

afterEach(async () => {
  if (screen) await screen.close();
  // Release held replies only after all observations, so none leak into another case.
  await React.act(async () => { for (const done of release) done(null); });
  vi.useRealTimers();
  kit.clearMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function hold(command) {
  pending.add(command);
  return new Promise((resolve) => release.push((value) => {
    pending.delete(command);
    resolve(value);
  }));
}

async function settings(extra = {}) {
  const rust = kit.installFakeRust({ answers: kit.realAnswers({
    load_settings: () => ({ gameLocale: 'en', uiLocale: 'en', grade_rivens_hotkey_seeded: true }),
    ...extra,
  }) });
  screen = await kit.drawScreen(() => import('../../src/screens/Settings.jsx'), { settleMs: 1500 });
  return rust;
}

async function click(button) {
  expect(button, 'the requested Settings button must exist').toBeTruthy();
  await React.act(async () => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

const languageButton = () => [...screen.el.querySelectorAll('#preview-settings-language button')]
  .find((button) => button.textContent.trim() === 'Deutsch');
const overlay = () => [...screen.el.querySelectorAll('.fixed.inset-0')]
  .find((el) => el.querySelector('.animate-spin'));

test('Settings: a language change must reload when check_exports does not answer', async () => {
  const rust = await settings({ check_exports: (args) => args.force ? hold('check_exports') : 'skipped' });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const warning = vi.spyOn(console, 'error');
  const start = Date.now();
  await click(languageButton());
  await React.act(async () => { await vi.advanceTimersByTimeAsync(119999); });
  expect(reload).not.toHaveBeenCalled();
  expect(warning).not.toHaveBeenCalled();
  expect(Boolean(overlay())).toBe(true);
  await React.act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(warning).toHaveBeenCalledExactlyOnceWith('Language data check timed out after 120 s; reloading anyway');
  expect(reload).not.toHaveBeenCalled();
  // The unanswered request also uses safeReload's existing 1500 ms wait limit.
  await React.act(async () => { await vi.advanceTimersByTimeAsync(1500); });
  const elapsed = Date.now() - start;
  expect(rust.last('check_exports').args).toEqual({ locale: 'de', force: true });
  expect(pending.has('check_exports')).toBe(true);
  console.log('[language-reload no answer] fakeTimeMs=' + elapsed + ' warningAfterMs=120000 reloadCalls=' + reload.mock.calls.length
    + ' reloadAfterMs=' + (reloadEvidence[0] ? reloadEvidence[0].at - start : null)
    + ' loadingOverlay=' + Boolean(overlay()) + ' pendingNow=' + JSON.stringify([...pending])
    + ' pendingAtReload=' + JSON.stringify(reloadEvidence[0]?.pending ?? null));
  expect(reload, 'language change must reload despite the unanswered check_exports').toHaveBeenCalledTimes(1);
  expect(reloadEvidence[0].pending).toContain('check_exports');
  expect(reloadEvidence[0].at - start).toBe(121500);
  expect(screen.errors).toEqual([]);
});

test('Settings: a language change reloads when check_exports fails', async () => {
  const rust = await settings({ check_exports: (args) => {
    if (args.force) throw new Error('TASK12 deliberate check_exports failure');
    return 'skipped';
  } });
  const start = Date.now();
  await click(languageButton());
  await kit.wait(2200);
  console.log('[language-reload failed reply] waitedMs=' + (Date.now() - start)
    + ' reloadCalls=' + reload.mock.calls.length + ' loadingOverlay=' + Boolean(overlay())
    + ' reloadAfterMs=' + (reloadEvidence[0] ? reloadEvidence[0].at - start : null)
    + ' pendingAtReload=' + JSON.stringify(reloadEvidence[0]?.pending ?? null));
  expect(rust.last('check_exports').args).toEqual({ locale: 'de', force: true });
  expect(reload).toHaveBeenCalledTimes(1);
  expect(screen.errors).toEqual([]);
});

test('Settings: confirmed Reload UI reloads with another command still pending', async () => {
  let stalled = false;
  const rust = await settings({
    get_platform_info: () => stalled ? hold('get_platform_info') : { is_appimage: false, os: 'linux', arch: 'x86_64' },
  });
  // Use a real existing read command through the app's tracked command path.
  const before = rust.count('get_platform_info');
  stalled = true;
  const { invoke } = await import('../../src/lib/logging/tauri');
  void invoke('get_platform_info');
  await kit.wait(20);
  expect(pending.has('get_platform_info')).toBe(true);
  const confirm = vi.spyOn(originalWindow, 'confirm').mockReturnValue(true);
  const warning = vi.spyOn(console, 'warn');
  const button = [...screen.el.querySelectorAll('button')].find((el) => el.textContent.trim() === 'Reload UI');
  const start = Date.now();
  await click(button);
  await kit.wait(2200);
  console.log('[language-reload Reload UI] waitedMs=' + (Date.now() - start)
    + ' reloadCalls=' + reload.mock.calls.length
    + ' reloadAfterMs=' + (reloadEvidence[0] ? reloadEvidence[0].at - start : null)
    + ' pendingAtReload=' + JSON.stringify(reloadEvidence[0]?.pending ?? null));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(rust.count('get_platform_info')).toBe(before + 1);
  expect(reload).toHaveBeenCalledTimes(1);
  expect(reloadEvidence[0].pending).toContain('get_platform_info');
  expect(reloadEvidence[0].at - start).toBeGreaterThanOrEqual(1400);
  const reloadEvents = rust.calls.filter(({ cmd }) => cmd === 'structured_log_batch')
    .flatMap(({ args }) => args.events).filter(({ event }) => event === 'reload.pending');
  expect(reloadEvents).toHaveLength(1);
  expect(reloadEvents[0]).toMatchObject({
    level: 'info',
    payload: { pending: ['get_platform_info'], waited_ms: expect.any(Number), timeout_ms: 1500 },
  });
  expect(reloadEvents[0].payload.waited_ms).toBeGreaterThanOrEqual(1400);
  expect(reloadEvents[0].payload.waited_ms).toBeLessThanOrEqual(reloadEvidence[0].at - start);
  expect(warning).toHaveBeenCalledExactlyOnceWith('reload.pending', reloadEvents[0].payload);
  expect(warning.mock.invocationCallOrder[0]).toBeLessThan(reload.mock.invocationCallOrder[0]);
  expect(screen.errors).toEqual([]);
});
