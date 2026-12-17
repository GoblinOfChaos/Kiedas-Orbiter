import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { test, expect, afterEach } from 'vitest';
import { emit } from '@tauri-apps/api/event';
import { installFakeRust, realAnswers, drawScreen, wait, clearMocks, DATA } from './kit.jsx';
import { loadRealHarness } from '../../scripts/lib/real-data-harness.mjs';
import { parseInventory } from '../../src/lib/inventoryParser.js';
import { getRivenStatGrade, loadRivenGoodRolls } from '../../src/lib/rivenGrader.js';

afterEach(() => clearMocks());

test('the real Riven pop-up shows the saved cards’ overall letters', async () => {
  const dataDir = path.join(DATA, 'data');
  const inventory = JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8'));
  const harness = await loadRealHarness({ dataDir, locale: 'en' });
  const rivens = parseInventory(inventory, harness.exportsBundle, harness.dict, 'en', null).rivens;
  let card;
  const fake = installFakeRust({ answers: realAnswers({
    load_settings: () => ({ gameLocale: 'en', uiLocale: 'en' }),
    get_known_weapon_names: () => ['Grimoire', 'Cedo', 'Plague Keewar', 'Tenet Agendus', 'Guandao', 'Bubonico'],
    get_localized_weapon_names: () => [],
    get_riven_base_data: ({ weaponName }) => {
      const saved = rivens.find((r) => r.weapon_name_en === weaponName);
      return saved ? { riven_type: saved.unique_name.split('/').pop() } : null;
    },
    ocr_riven_card: () => ({
      text: [
        `${card.weapon_name_en} Riven`,
        ...card.stats.map((stat) => `${stat.value} ${stat.tag}`),
        `MR ${card.mr || 10}`,
        String(card.rerolls || 0),
      ].join(' | '),
      rank: card.rank,
    }),
    estimate_riven_full: () => ({ price: 100, expected_value: 100 }),
  }) });
  await loadRivenGoodRolls();
  const screen = await drawScreen(() => import('../../src/components/overlays/RivenOverlay.jsx'));
  try {
    for (const [weapon, expected] of [
      ['Grimoire', 'A'], ['Cedo', 'A'], ['Plague Keewar', 'B'],
      ['Tenet Agendus', 'B'], ['Guandao', 'B'], ['Bubonico', 'D'],
    ]) {
      const candidates = rivens.filter((r) => r.weapon_name_en === weapon && r.stats?.length);
      card = weapon === 'Plague Keewar'
        ? candidates.find((r) => getRivenStatGrade(r, weapon).grade === 'B')
        : candidates[0];
      if (!card || card.stats.some((stat) => !stat.value || !stat.tag)) {
        throw new Error(`Saved card or displayed stat missing for ${weapon}`);
      }
      const previousCaptures = fake.count('ocr_riven_card');
      await React.act(async () => {
        await emit('riven-screen-open');
        await emit('riven-grade-armed');
      });
      for (let i = 0; i < 40 && fake.count('ocr_riven_card') === previousCaptures; i++) await wait(50);
      await wait(300);
      const badge = [...screen.el.querySelectorAll('span.font-black')]
        .find((el) => /^[SABCD]$/.test(el.textContent.trim()) && !el.classList.contains('align-middle'));
      expect(badge?.textContent.trim(), weapon).toBe(expected);
      // The explanation line must be visible text under the stats (the pop-up cannot be hovered).
      expect(screen.el.textContent, weapon + ' caption').toContain('Big letter: stat combo for this weapon.');
    }
  } finally {
    await screen.close();
  }
});
