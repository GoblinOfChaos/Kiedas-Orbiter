// TASK-64: actual Settings action text, before and after choosing German.
// Desktop replies are simulated; the owner's saved settings are read only.
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { test, expect, afterEach, vi } from 'vitest';
import { mockIPC, mockWindows, clearMocks } from '@tauri-apps/api/mocks';

vi.stubEnv('MODE', 'preview');
mockWindows('main');
mockIPC(async () => null, { shouldMockEvents: true });
vi.stubGlobal('AudioContext', class { async suspend() {} });
window.AudioContext = globalThis.AudioContext;
window.webkitAudioContext = globalThis.AudioContext;
const { DATA, installFakeRust, drawScreen, realAnswers, wait } = await import('./kit.jsx');
const { loadSettings } = await import('../../src/lib/settings');

let screen;
afterEach(async () => {
  if (screen) await screen.close();
  clearMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const actionOptions = () => [...screen.el.querySelectorAll('#preview-settings-hotkeys option[value="grade_rivens"]')];
const selectedAction = () => [...screen.el.querySelectorAll('#preview-settings-hotkeys select')]
  .find((select) => select.value === 'grade_rivens');

test('TASK-64: the saved Riven shortcut changes from Grade Rivens to Rivens bewerten after choosing Deutsch', async () => {
  const settingsFile = path.join(DATA, 'data/user/settings.json');
  const originalBytes = fs.readFileSync(settingsFile);
  const saved = JSON.parse(originalBytes.toString('utf8'));
  // Keep real shortcuts and preferences. Only the starting language is
  // controlled, with no separate interface-language override.
  const settings = { ...structuredClone(saved), gameLocale: 'en', uiLocale: null };
  const savedRiven = saved.hotkeys?.find((entry) => entry.action === 'grade_rivens');
  expect(savedRiven, 'the real saved settings must contain the Riven action').toBeTruthy();

  const originalWindow = window;
  const reload = vi.fn();
  // Prevent an actual reload; reopening Settings below simulates its result.
  vi.stubGlobal('window', new Proxy(originalWindow, {
    get(target, key) {
      return key === 'location' ? { reload } : Reflect.get(target, key, target);
    },
  }));
  const rust = installFakeRust({ answers: realAnswers({
    load_settings: () => structuredClone(settings),
    set_setting: ({ key, value }) => { settings[key] = structuredClone(value); return null; },
  }) });

  await loadSettings();
  screen = await drawScreen(() => import('../../src/screens/Settings.jsx'), { settleMs: 1500 });
  expect(actionOptions().length, 'Riven action choices must be present in Settings > Hotkeys').toBeGreaterThan(0);
  for (const option of actionOptions()) expect(option.textContent).toBe('Grade Rivens');
  expect(selectedAction()?.selectedOptions[0].textContent).toBe('Grade Rivens');
  expect(selectedAction().closest('[data-preview-settings-row]').textContent).toContain(savedRiven.shortcut);
  expect(screen.errors).toEqual([]);
  console.log('[TASK-64] Before language change: selected Riven action is Grade Rivens.');

  const deutsch = [...screen.el.querySelectorAll('#preview-settings-language button')]
    .find((button) => button.textContent.trim() === 'Deutsch');
  expect(deutsch, 'the real language picker must offer Deutsch').toBeTruthy();
  await React.act(async () => { deutsch.click(); });
  await wait(2200);
  expect(settings.gameLocale).toBe('de');
  expect(rust.calls.some(({ cmd, args }) => cmd === 'set_setting' && args.key === 'gameLocale' && args.value === 'de')).toBe(true);
  expect(rust.calls.some(({ cmd, args }) => cmd === 'check_exports' && args.locale === 'de' && args.force === true)).toBe(true);
  expect(reload, 'choosing German must request a reload').toHaveBeenCalledTimes(1);
  await screen.close();
  screen = null;

  // Use the app's actual settings reader and translation loader again.
  // No substitute translator or hard-coded screen is supplied by this test.
  await loadSettings();
  screen = await drawScreen(() => import('../../src/screens/Settings.jsx'), { settleMs: 1500 });
  expect(actionOptions().length).toBeGreaterThan(0);
  for (const option of actionOptions()) {
    expect(option.textContent).toBe('Rivens bewerten');
    expect(option.textContent).not.toBe('Grade Rivens');
    expect(option.textContent).not.toBe('settings.hotkey_action_grade_rivens');
  }
  expect(selectedAction()?.selectedOptions[0].textContent).toBe('Rivens bewerten');
  expect(selectedAction().closest('[data-preview-settings-row]').textContent).toContain(savedRiven.shortcut);
  expect(settings.hotkeys).toEqual(saved.hotkeys);
  expect(screen.errors).toEqual([]);
  expect(fs.readFileSync(settingsFile).equals(originalBytes), 'real saved settings must remain unchanged').toBe(true);
  console.log(`[TASK-64] COMPLETED: ${actionOptions().length} Riven action choices and the selected saved shortcut say Rivens bewerten after choosing Deutsch; real saved settings are unchanged. Desktop appearance remains unproven.`);
});
