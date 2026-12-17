// Reward pop-up: when the "relics" message and the four "reward result" messages reach the pop-up in the
// same instant (real case 2026-11-12 22:30:49: the pop-up window woke late), every result must still be
// shown. Before the fix all four were thrown away and the slots stayed on loading circles forever.
import { test, expect, afterEach, vi } from 'vitest';
import React from 'react';
import { emit } from '@tauri-apps/api/event';
import { flush } from '../../src/lib/logging/logger.js';
import { installFakeRust, drawScreen, clearMocks, realAnswers, wait } from './kit.jsx';

afterEach(() => { clearMocks(); vi.restoreAllMocks(); });

const slotNames = ['Akarius Prime Barrel', 'Braton Prime Barrel', 'Forma Blueprint', 'Lavos Prime Neuroptics Blueprint'];

test('Reward pop-up: results that arrive together with the relics message are kept', async () => {
  const rust = installFakeRust({ answers: realAnswers({ get_active_relic_session: null }) });
  const s = await drawScreen(() => import('../../src/components/overlays/RelicRewardOverlay.jsx'), { settleMs: 600 });

  await React.act(async () => {
    // All of these are sent in one go, with no screen redraw between them.
    emit('scanner-relic-phase-start', { session_id: 3, squad_size: 4 });
    emit('overlay-squad-size', { session_id: 3, squad_size: 4 });
    emit('overlay-update-relics', { session_id: 3, squad_relics: [], squad_size: 4 });
    slotNames.forEach((name, i) => emit('overlay-update-ocr', {
      session_id: 3, slot: i + 1, confirmed_reward: name,
      item: { ducats: 15, icon: '', inventory: { blueprintCount: 0 } },
    }));
  });
  await wait(800);

  // The pop-up now writes these notes to the app log (not the console): send the log out, then read it.
  await flush();
  const logged = rust.calls.filter((c) => c.cmd === 'structured_log_batch').flatMap((c) => c.args?.events || []).map((e) => e.event);
  const discarded = logged.filter((n) => n === 'relic.overlay.discard_late_ocr');
  const accepted = logged.filter((n) => n === 'relic.overlay.update_ocr');
  expect(discarded, 'no result may be thrown away').toHaveLength(0);
  expect(accepted).toHaveLength(4);
  await s.close();
});
