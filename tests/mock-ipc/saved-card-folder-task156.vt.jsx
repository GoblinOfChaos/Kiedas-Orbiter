// TASK-156: the saved mod-picture folder (browser storage) must be used only when it sits inside the app's data folder.
// Fake answers for everything on the Rust side; read-only. Case A: a saved folder OUTSIDE the data folder is ignored
// (the app asks Rust to make the pictures again). Case B: a saved folder INSIDE is trusted (no new picture-making).
import React from 'react';
import { test, expect, afterEach, vi } from 'vitest';
import { mockWindows, mockIPC } from '@tauri-apps/api/mocks';
vi.mock('../../src/lib/buildProfile', () => ({ IS_PREVIEW: true, BUILD_ID: 'task156saved' }));
mockWindows('main');
mockIPC(() => null, { shouldMockEvents: true });
const { installFakeRust, drawScreen, clearMocks, realAnswers } = await import('./kit.jsx');
afterEach(() => { clearMocks(); localStorage.clear(); });

const FAKE_ROOT = '/fake-app-data-root';
async function openAbout(savedFolder) {
  localStorage.clear();
  localStorage.setItem('kronos_card_images_path', savedFolder);
  localStorage.setItem('kronos_card_images_ready', '1');
  const answers = realAnswers({
    get_data_root_path: () => FAKE_ROOT,
    detect_warframe_cache: () => '/fake/warframe/cache',
    ensure_card_images: () => FAKE_ROOT + '/data/assets/card-images',
  });
  const settings = answers.load_settings;
  const rust = installFakeRust({ answers: { ...answers, load_settings: () => ({ ...settings(), uiLocale: 'en', gameLocale: 'en', autoStart: false }) } });
  const s = await drawScreen(() => import('../../src/screens/About.jsx'), { settleMs: 3000 });
  return { s, rust };
}

test('A saved card-picture folder OUTSIDE the data folder is ignored (pictures are made again)', async () => {
  const { s, rust } = await openAbout('/etc');
  try {
    console.log('[TASK-156 outside] ensure_card_images asked ' + rust.count('ensure_card_images') + ' time(s)');
    expect(rust.count('ensure_card_images'), 'outside folder must trigger a fresh picture-making step').toBeGreaterThan(0);
  } finally { await s.close(); }
});

test('A saved card-picture folder that climbs out of the data folder with .. is ignored', async () => {
  const { s, rust } = await openAbout(FAKE_ROOT + '/../etc');
  try {
    console.log('[TASK-156 climb-out] ensure_card_images asked ' + rust.count('ensure_card_images') + ' time(s)');
    expect(rust.count('ensure_card_images')).toBeGreaterThan(0);
  } finally { await s.close(); }
});

test('A saved card-picture folder INSIDE the data folder is trusted (no new picture-making)', async () => {
  const { s, rust } = await openAbout(FAKE_ROOT + '/data/assets/card-images');
  try {
    console.log('[TASK-156 inside] ensure_card_images asked ' + rust.count('ensure_card_images') + ' time(s)');
    expect(rust.count('ensure_card_images'), 'inside folder is reused').toBe(0);
  } finally { await s.close(); }
});
