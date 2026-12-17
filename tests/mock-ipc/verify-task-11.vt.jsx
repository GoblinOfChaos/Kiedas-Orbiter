// TASK-11: the Rivens screen shows a letter next to each stat (hidden, fake answers, saved real data).
import { test, expect, afterEach } from 'vitest';
import { mockWindows, mockIPC, clearMocks } from '@tauri-apps/api/mocks';

afterEach(() => clearMocks());

test('Rivens screen cards show S/A/B/C/D letters next to stats', async () => {
  mockWindows('main');
  mockIPC(async () => null, { shouldMockEvents: true });
  window.AudioContext ??= class { async suspend() {} };
  const { installFakeRust, realAnswers, drawScreen, wait } = await import('./kit.jsx');
  installFakeRust({ answers: realAnswers({ load_settings: () => ({ gameLocale: 'en', uiLocale: 'en' }) }) });
  const screen = await drawScreen(() => import('../../src/screens/Rivens'), { settleMs: 800 });
  const letters = () => [...screen.el.querySelectorAll('span.font-black')]
    .map((el) => el.textContent.trim()).filter((t) => /^[SABCD]$/.test(t));
  for (let i = 0; i < 60 && letters().length === 0; i++) await wait(500);
  const found = letters();
  console.log(`[TASK-11 card] letters shown: ${found.length}, spread: ${JSON.stringify(found.reduce((m, l) => ({ ...m, [l]: (m[l] || 0) + 1 }), {}))}`);
  console.log(`[TASK-11 card] sample text: ${(screen.el.textContent || '').replace(/\s+/g, ' ').slice(0, 400)}`);
  expect(found.length).toBeGreaterThan(0);
  // Open the grade drawer on cards until one shows its breakdown.
  const React = (await import('react')).default;
  const cards = [...screen.el.querySelectorAll('.cursor-pointer')].filter((c) => c.querySelector('span.font-black'));
  let drawerLetters = [];
  for (const card of cards.slice(0, 12)) {
    await React.act(async () => card.click());
    await wait(300);
    const drawer = document.body;
    const rows = drawer ? [...drawer.querySelectorAll('span.font-black.align-middle')].map((e) => e.textContent.trim()).filter((t) => /^[SABCD]$/.test(t)) : [];
    if (rows.length) { drawerLetters = rows; console.log('[TASK-11 drawer] ' + 'card' + ' letters: ' + rows.join(',') + ' | text: ' + drawer.textContent.replace(/\s+/g, ' ').slice(0, 300)); break; }
  }
  console.log('[TASK-11 drawer] cards tried: ' + Math.min(12, cards.length) + ', letters found: ' + drawerLetters.length);
  expect(drawerLetters.length).toBeGreaterThan(0);
});
