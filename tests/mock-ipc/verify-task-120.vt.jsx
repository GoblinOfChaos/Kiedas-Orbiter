// TASK-120: in a running mission (type Meso known) the relic choice pop-up must carry the per-type
// "Missing Prime Parts" table, never the old Top Ducat / Top Plat / Top Need lists.
// Uses the owner's real saved inventory (read only) through the fake-answer kit.
import fs from 'node:fs';
import { test, expect, afterEach, vi } from 'vitest';
import { emit } from '@tauri-apps/api/event';
import React from 'react';
import { installFakeRust, drawScreen, clearMocks, realAnswers, wait } from './kit.jsx';

afterEach(() => { clearMocks(); vi.restoreAllMocks(); });

test('TASK-120: a Meso mission sends and shows the Missing Prime Parts table only', async () => {
  const fake = installFakeRust({ answers: realAnswers({ get_active_relic_session: null, relay_event: null, show_overlay_window: null, resize_overlay_window: null }) });
  // Real app: the main window builds the payload; the pop-up window receives it. Here both live in one page.
  const s = await drawScreen(() => import('../../src/components/overlays/RelicPickerOverlay.jsx'), { settleMs: 2500 });

  // The saved inventory loads in the background; keep asking (up to 15 s) until the app can answer.
  let relays = [];
  for (let i = 0; i < 30 && relays.length === 0; i++) {
    await React.act(async () => { emit('relic-picker-opened', { void_tier: 'Meso', in_mission: true }); });
    await wait(500);
    relays = fake.calls.filter((c) => c.cmd === 'relay_event' && c.args?.event === 'relic-picker-data');
  }
  expect(relays.length, 'the app must hand a pop-up payload to the pop-up window').toBeGreaterThan(0);
  const payload = relays.at(-1).args.payload;
  const evidence = { keys: Object.keys(payload), rows: (payload.by_era || []).map((r) => ({ era: r.era, missing: r.missing })) };
  console.log('PAYLOAD KEYS', Object.keys(payload).join(','), 'ROWS', (payload.by_era || []).map((r) => r.era + ':' + (r.missing ? r.missing.count : '-')).join(' '));
  expect(payload.ducat_top).toBeUndefined();
  expect(payload.plat_top).toBeUndefined();
  expect(payload.need_top).toBeUndefined();
  expect(Array.isArray(payload.by_era)).toBe(true);
  expect(payload.by_era.length).toBeGreaterThan(0);

  await React.act(async () => { await emit('relic-picker-data', structuredClone(payload)); });
  await wait(300);
  const text = s.text().toUpperCase();
  evidence.popupText = text.slice(0, 600);
  fs.writeFileSync('/home/jedwards/.cache/claude-tmp/task-120-evidence.json', JSON.stringify(evidence, null, 1));
  expect(text).toContain('MISSING');
  expect(text).not.toContain('TOP NEED');
  expect(text).not.toContain('TOP DUCAT');
  expect(text).not.toContain('TOP PLAT');
  await s.close();
});
