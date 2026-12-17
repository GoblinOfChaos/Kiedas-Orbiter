import { test, expect, afterEach } from 'vitest';
import React from 'react';
import { installFakeRust, drawScreen, clearMocks, realAnswers, wait } from './kit.jsx';

afterEach(() => clearMocks());

test('TASK-155: About screen shows an in-app notice when open_url blocks a link', async () => {
  installFakeRust({
    answers: realAnswers({
      open_url: () => {
        throw new Error('Blocked link: test rejection');
      },
    }),
  });
  const s = await drawScreen(() => import('../../src/screens/About.jsx'), { settleMs: 400 });
  try {
    const btn = [...s.el.querySelectorAll('button')].find((b) => /Cephalon Kronos/i.test(b.textContent));
    expect(btn).toBeTruthy();
    await React.act(async () => { btn.click(); });
    await wait(100);
    const alert = s.el.querySelector('[role="alert"]');
    expect(alert).toBeTruthy();
    expect(alert.textContent).toContain('Blocked link: test rejection');
  } finally {
    await s.close();
  }
});
