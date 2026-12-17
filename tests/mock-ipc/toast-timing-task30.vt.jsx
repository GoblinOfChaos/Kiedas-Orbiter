// TASK-30: how long a pop-up notification card stays on screen on Linux.
// Two clocks exist: the card's own 5 s countdown (+0.3 s fade) and a 6 s backup the Rust side sends.
// This test measures when the card really disappears, and that the first card's late backup message
// does not remove the second card.
import { test, expect, afterEach } from 'vitest';
import React from 'react';
import { emit } from '@tauri-apps/api/event';
import { installFakeRust, drawScreen, clearMocks, realAnswers, wait } from './kit.jsx';

Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (X11; Linux x86_64) WebKit', configurable: true });

afterEach(() => { clearMocks(); });

const Wrapper = async () => {
  const { default: Toast } = await import('../../src/components/overlays/ToastOverlay.jsx');
  return { default: () => <Toast position="top-right" /> };
};

test('Linux toast: card leaves at about 5.3 s; first card backup (6 s) does not remove the second card', async () => {
  const rust = installFakeRust({ answers: realAnswers({ start_notif_autoclose_timer: null, resize_overlay_window: null }) });
  const s = await drawScreen(Wrapper, { settleMs: 200 });

  const t0 = Date.now();
  await React.act(async () => {
    emit('new-notification', { position: 'top-right', title: 'FIRSTCARD', message: 'one' });
    emit('new-notification', { position: 'top-right', title: 'SECONDCARD', message: 'two' });
  });
  await wait(100);
  expect(s.text()).toContain('FIRSTCARD');
  expect(rust.count('start_notif_autoclose_timer')).toBe(1);
  const firstId = rust.last('start_notif_autoclose_timer').args.id;

  let firstGone = null;
  while (Date.now() - t0 < 8000) {
    await wait(50);
    if (firstGone === null && !s.text().includes('FIRSTCARD')) firstGone = Date.now() - t0;
    // The Rust backup for the first card arrives at 6 s, as the real one would.
    if (Date.now() - t0 >= 6000 && !globalThis.__sent) {
      globalThis.__sent = true;
      await React.act(async () => { emit('expire-notification', firstId); });
    }
  }
  console.log('TASK30 first card gone after ms:', firstGone);
  expect(firstGone).toBeGreaterThan(4900);
  expect(firstGone).toBeLessThan(5800);
  expect(s.text(), 'second card must survive the first backup message').toContain('SECONDCARD');
  const secondId = rust.last('start_notif_autoclose_timer').args.id;
  expect(secondId).not.toBe(firstId);
  globalThis.__sent = false;
  await s.close();
}, 30000);
