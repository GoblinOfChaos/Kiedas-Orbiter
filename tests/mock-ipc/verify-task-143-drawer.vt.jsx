// TASK-143: the panel that opens when a Riven is clicked on the Rivens screen explains what the big and small letters mean (visible text, hidden screen, real saved data).
import { test, expect, afterEach } from 'vitest';
import { mockWindows, mockIPC, clearMocks } from '@tauri-apps/api/mocks';

afterEach(() => clearMocks());

test('Rivens click panel shows what the big and small letters mean', async () => {
  mockWindows('main');
  mockIPC(async () => null, { shouldMockEvents: true });
  window.AudioContext ??= class { async suspend() {} };
  const { installFakeRust, realAnswers, drawScreen, wait } = await import('./kit.jsx');
  installFakeRust({ answers: realAnswers({ load_settings: () => ({ gameLocale: 'en', uiLocale: 'en' }) }) });
  const screen = await drawScreen(() => import('../../src/screens/Rivens'), { settleMs: 800 });
  const React = (await import('react')).default;
  const letters = () => [...screen.el.querySelectorAll('span.font-black')].filter((el) => /^[SABCD]$/.test(el.textContent.trim()));
  for (let i = 0; i < 60 && letters().length === 0; i++) await wait(500);
  const cards = [...screen.el.querySelectorAll('.cursor-pointer')].filter((c) => c.querySelector('span.font-black'));
  let panelText = '';
  for (const card of cards.slice(0, 12)) {
    await React.act(async () => card.click());
    await wait(300);
    if (document.body.textContent.includes('Target combo')) { panelText = document.body.textContent; break; }
  }
  expect(panelText, 'click panel opened').not.toBe('');
  expect(panelText).toContain('Big letter: how good this combination of stats is for this weapon.');
  expect(panelText).toContain('On a negative stat, S means the smallest penalty it can have. It does not mean the stat is a wanted negative.');
  expect(panelText).toContain('Whether a stat is wanted is shown by the tag on its right');
  await screen.close();
});
