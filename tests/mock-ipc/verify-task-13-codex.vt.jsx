// Check the actual Dashboard boss-stage title, with saved game files read only.
// No browser, desktop app, network requests, or real settings writes.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

let kit, screen;

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv('MODE', 'preview');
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

test.each([
  ['en', "Roathe's Oblivion"],
  ['de', 'Roathes Vergessen'],
])('Dashboard boss stage shows the corrected %s title', async (locale, expectedTitle) => {
  const read = (relative) => JSON.parse(fs.readFileSync(path.join(kit.DATA, relative), 'utf8'));
  // This saved raw DE response has real Descents challenges. Do not invent a
  // boss entry or substitute a pre-translated title for the Dashboard's own work.
  const savedWorld = read('descendia_cache.json');
  expect(savedWorld.Descents?.[0]?.Challenges?.some((c) => c.Index === 21),
    'the saved DE response must contain the boss stage').toBe(true);
  const dictionary = read('data/export/dict.json');
  expect(dictionary['/Lotus/Language/CircleOfHell/CoHProtoframeDevil'])
    .toBe("Roathe's Oblivion");

  const savedSettings = read('data/user/settings.json');
  const rust = kit.installFakeRust({ answers: kit.realAnswers({
    // Change the language only in the fake replies, never on disk.
    load_settings: () => ({ ...savedSettings, gameLocale: locale, uiLocale: locale,
      'cursor-style': 'system', autoStartMonitoring: false, fissure_overlay_enabled: false }),
    fetch_url: ({ url }) => url === 'https://api.warframe.com/cdn/worldState.php'
      ? JSON.stringify(savedWorld) : null,
  }) });

  screen = await kit.drawScreen(() => import('../../src/screens/Dashboard.jsx'), { settleMs: 3000 });
  const bossRow = () => [...screen.el.querySelectorAll('[data-dashboard-card="desc"] span')]
    .find((el) => el.textContent.trim() === '21')?.parentElement;
  for (let attempt = 0; attempt < 20 && !bossRow(); attempt++) await kit.wait(300);
  const row = bossRow();
  expect(row, 'the real Dashboard must show the saved boss stage, numbered 21').toBeTruthy();
  const title = row.querySelector('p');
  expect(title?.textContent).toBe(expectedTitle);
  expect(title.classList.contains('uppercase')).toBe(true);
  expect(row.textContent).not.toMatch(/ROATS|ui\.dashboard\.roathe_oblivion/i);
  expect(rust.count('load_cached_inventory')).toBeGreaterThan(0);
  expect(rust.calls.some(({ cmd, args }) => cmd === 'resolve_asset_path'
    && args.relative === 'data/export/combined_export_cache.json')).toBe(true);
  expect(screen.errors).toEqual([]);
  console.log(`[task-13 ${locale}] stage=21 title=${title.textContent}; saved DE response, exports and inventory read only`);
});
