import { test, expect, afterEach } from 'vitest';
import React from 'react';
import { installFakeRust, drawScreen, clearMocks, realAnswers, wait } from './kit.jsx';

afterEach(() => clearMocks());

test('TASK-145: every Settings sample uses the chosen notification screen', async () => {
  let monitor = 'auto';
  const opened = [];
  const rust = installFakeRust({ answers: realAnswers({
    load_settings: () => ({ gameLocale: 'en', fissure_target_monitor: 'auto' }),
    get_available_monitors: () => [
      { index: 0, name: 'HDMI-1', width: 1920, height: 1080 },
      { index: 1, name: 'DP-1', width: 2560, height: 1440 },
    ],
    set_target_monitor: args => { monitor = args.monitor; },
    show_test_overlay_window: args => { opened.push({ label: args.label, monitor }); },
    hide_overlay_window: null,
    relay_event: null,
  }) });
  const s = await drawScreen(() => import('../../src/screens/Settings.jsx'), { settleMs: 1200 });
  try {
    for (const chosen of ['auto', 1]) {
      if (chosen === 1) {
        const radios = s.el.querySelectorAll('input[name="notif-monitor"]');
        await React.act(async () => { radios[1].click(); });
        await wait(100);
        const select = [...s.el.querySelectorAll('select')].find(el => [...el.options].some(o => /DP-1/.test(o.textContent)));
        expect(select).toBeTruthy();
        await React.act(async () => { select.value = '1'; select.dispatchEvent(new Event('change', { bubbles: true })); });
        await wait(100);
      }
      expect(monitor).toBe(chosen);
      for (const [text, labels, event] of [
        [/^Test relic reward overlay$/i, ['overlay-relic'], 'overlay-update-relics'],
        [/^Test relic choice pop-up$/i, ['overlay-relic-picker'], 'relic-picker-data'],
        [/^Test Riven pop-up \(1 card\)$/i, ['overlay-riven-current'], 'riven-test-card'],
        [/^Test Riven pop-up \(2 cards\)$/i, ['overlay-riven-current', 'overlay-riven-new'], 'riven-test-card'],
      ]) {
        const button = [...s.el.querySelectorAll('button')].find(b => text.test(b.textContent.trim()));
        expect(button, String(text)).toBeTruthy();
        const before = opened.length;
        const count = rust.calls.length;
        await React.act(async () => { button.click(); });
        await wait(2300);
        expect(opened.slice(before)).toEqual(labels.map(label => ({ label, monitor: chosen })));
        const calls = rust.calls.slice(count);
        expect(calls.some(c => c.cmd === 'relay_event' && c.args.event === event)).toBe(true);
        expect(calls.some(c => c.cmd === 'ocr_riven_card')).toBe(false);
      }
    }
  } finally { await s.close(); }
});
