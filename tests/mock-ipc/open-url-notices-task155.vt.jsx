// TASK-155: Dashboard news, Settings download and Collectibles guide each show the reason
// when the open-link command refuses a link. Fake answers only: no window, no network, no real writes.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

let kit, screen;
const REFUSAL = 'Blocked link: host example.com is not on the allowed list';
const refuse = () => { throw new Error(REFUSAL); };

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  const { mockIPC, mockWindows } = await import('@tauri-apps/api/mocks');
  mockWindows('main');
  mockIPC(async () => null, { shouldMockEvents: true });
  vi.stubGlobal('AudioContext', class { async suspend() {} });
  window.AudioContext = globalThis.AudioContext;
  window.webkitAudioContext = globalThis.AudioContext;
  kit = await import('./kit.jsx');
  screen = null;
});

afterEach(async () => {
  if (screen) await screen.close();
  kit?.clearMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const alertText = () => screen.el.querySelector('[role="alert"]')?.textContent || '';

test('Dashboard news shows the reason when its link is refused', async () => {
  vi.stubEnv('MODE', 'preview');
  const savedWorld = JSON.parse(fs.readFileSync(path.join(kit.DATA, 'descendia_cache.json'), 'utf8'));
  const world = { ...savedWorld, Events: [{
    Date: { $date: { $numberLong: String(Date.now()) } },
    Messages: [{ LanguageCode: 'en', Message: 'Task 155 test headline' }],
    Prop: 'https://example.com/news',
  }] };
  const savedSettings = JSON.parse(fs.readFileSync(path.join(kit.DATA, 'data/user/settings.json'), 'utf8'));
  const rust = kit.installFakeRust({ answers: kit.realAnswers({
    load_settings: () => ({ ...savedSettings, gameLocale: 'en', uiLocale: 'en', autoStartMonitoring: false, fissure_overlay_enabled: false }),
    fetch_url: ({ url }) => (url === 'https://api.warframe.com/cdn/worldState.php' ? JSON.stringify(world) : null),
    open_url: refuse,
  }) });
  screen = await kit.drawScreen(() => import('../../src/screens/Dashboard.jsx'), { settleMs: 3000 });
  const headline = () => [...screen.el.querySelectorAll('button')].find((b) => b.textContent.includes('Task 155 test headline'));
  for (let i = 0; i < 20 && !headline(); i++) await kit.wait(300);
  expect(headline(), 'the fake news headline must be on the Dashboard').toBeTruthy();
  expect(alertText()).toBe('');
  await vi.importActual('react').then(({ act }) => act(async () => headline().click()));
  await kit.wait(100);
  expect(rust.last('open_url')?.args).toEqual({ url: 'https://example.com/news' });
  expect(alertText()).toContain(REFUSAL);
});

test('Settings download button shows the reason when its link is refused', async () => {
  const rust = kit.installFakeRust({ answers: kit.realAnswers({
    // The update check answers "a newer version exists" with a download link that is not allowed.
    'plugin:updater|check': () => ({
      available: true, rid: 1, currentVersion: '1.0.0', version: '9.9.9', date: '2026-01-01T00:00:00Z', body: 'test',
      rawJson: { platforms: { 'linux-x86_64': { url: 'https://example.com/update.AppImage' } } },
    }),
    // The install then fails, which is the only time the manual download link is shown.
    'plugin:updater|download_and_install': () => { throw new Error('fake install failure'); },
    open_url: refuse,
  }) });
  screen = await kit.drawScreen(() => import('../../src/screens/Settings.jsx'), { settleMs: 1500 });
  const { act } = await import('react');
  const install = () => [...screen.el.querySelectorAll('button')].find((b) => /Install Update/i.test(b.textContent));
  for (let i = 0; i < 20 && !install(); i++) await kit.wait(300);
  expect(install(), 'the Install Update button must appear when an update is offered').toBeTruthy();
  await act(async () => install().click());
  await kit.wait(300);
  const button = () => [...screen.el.querySelectorAll('button')].find((b) => /download/i.test(b.textContent) && /manual/i.test(b.textContent));
  for (let i = 0; i < 20 && !button(); i++) await kit.wait(300);
  expect(button(), 'the manual download button must appear when an update is offered').toBeTruthy();
  expect(alertText()).toBe('');
  await act(async () => button().click());
  await kit.wait(100);
  expect(rust.last('open_url')?.args).toEqual({ url: 'https://example.com/update.AppImage' });
  expect(alertText()).toContain(REFUSAL);
});

test('Collectibles guide shows the reason when its link is refused', async () => {
  const file = path.join(kit.DATA, 'data/assets/data/collectible-locations.json');
  const locations = JSON.parse(fs.readFileSync(file, 'utf8'));
  // Point every guide source at a site that is not allowed (the real ones are wiki links, which never use the command).
  for (const group of [locations.seriesMeta, locations.fragmentGuides]) {
    for (const entry of Object.values(group || {})) if (entry && entry.source) entry.source = 'https://example.com/guide';
  }
  const rust = kit.installFakeRust({ answers: kit.realAnswers({
    read_file_bytes: ({ relative }) => (relative === 'data/assets/data/collectible-locations.json'
      ? [...Buffer.from(JSON.stringify(locations))]
      : [...fs.readFileSync(path.join(kit.DATA, relative))]),
    open_url: refuse,
  }) });
  screen = await kit.drawScreen(() => import('../../src/screens/Collectibles.jsx'), { settleMs: 1500 });
  const { act } = await import('react');
  const card = () => [...screen.el.querySelectorAll('button, div[role="button"], [class*="cursor-pointer"]')]
    .find((e) => /Somachord/i.test(e.textContent) && e.textContent.length < 200);
  for (let i = 0; i < 20 && !card(); i++) await kit.wait(300);
  expect(card(), 'the Somachord Tunes card must be on the Collectibles screen').toBeTruthy();
  await act(async () => card().click());
  await kit.wait(300);
  const guide = () => [...document.body.querySelectorAll('button')].find((b) => /guide|source|wiki/i.test(b.textContent) && b.className.includes('text-kronos-accent'));
  expect(guide(), 'the guide link button must be in the opened panel').toBeTruthy();
  expect(document.body.querySelector('[role="alert"]')).toBeNull();
  await act(async () => guide().click());
  await kit.wait(100);
  expect(rust.last('open_url')?.args).toEqual({ url: 'https://example.com/guide' });
  expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(REFUSAL);
});
