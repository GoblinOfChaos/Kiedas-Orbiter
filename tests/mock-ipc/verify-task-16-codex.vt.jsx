// Checks the real comparison windows without opening the app or taking screenshots.
// Saved inventory/export files are read only. OCR replies below are simulated:
// two different owned weapon names make a swapped card visible in the assertions.
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { test, expect, afterEach } from 'vitest';
import { emit } from '@tauri-apps/api/event';
import { mockWindows } from '@tauri-apps/api/mocks';
import { DATA, installFakeRust, drawScreen, clearMocks, realAnswers, wait } from './kit.jsx';
import { applyRivenArming, createRivenArmingState, RIVEN_ARMING_EVENTS } from '../../src/lib/rivenArming.js';

afterEach(() => clearMocks());

function ownedCards() {
  const read = (relative) => JSON.parse(fs.readFileSync(path.join(DATA, 'data', relative), 'utf8'));
  const inventory = read('user/inventory.json');
  const weapons = read('export/ExportWeapons.json');
  const dict = read('export/dict.json');
  const cards = [];
  for (const upgrade of inventory.Upgrades || []) {
    if (!upgrade.ItemType?.includes('/Randomized/')) continue;
    const fingerprint = JSON.parse(upgrade.UpgradeFingerprint || '{}');
    const exportedName = weapons[fingerprint.compat]?.name;
    const name = dict[exportedName] || exportedName;
    if (!name || name.startsWith('/Lotus/') || cards.some((card) => card.name === name)) continue;
    cards.push({ name, text: `${name} | MR ${fingerprint.lvlReq} | rerolls ${fingerprint.rerolls || 0}` });
    if (cards.length === 2) break;
  }
  expect(cards, 'two distinct owned unveiled weapons must be available; no invented game names').toHaveLength(2);
  return cards;
}

async function send(event) {
  await React.act(async () => { await emit(event); });
  await wait(20);
}

test.each([
  ['overlay-riven-current', false],
  ['overlay-riven-new', true],
])('%s reads and displays its own comparison card', async (label, isNew) => {
  const [currentCard, newCard] = ownedCards();
  let phase = 'single';
  const fake = installFakeRust({ answers: realAnswers({
    get_known_weapon_names: [currentCard.name, newCard.name],
    get_localized_weapon_names: [],
    show_overlay_window: null,
    hide_overlay_window: null,
    ocr_riven_card: ({ position }) => {
      const cardsByPosition = phase === 'comparison'
        ? { Left: currentCard, Middle: newCard }
        : { Middle: phase === 'accepted' ? newCard : currentCard };
      const card = cardsByPosition[position];
      if (!card) throw new Error(`Unexpected card position ${position} during ${phase}`);
      return { text: card.text };
    },
  }) });
  mockWindows(label);
  const screen = await drawScreen(() => import('../../src/components/overlays/RivenOverlay.jsx'), { settleMs: 600 });
  const positions = () => fake.calls.filter(({ cmd }) => cmd === 'ocr_riven_card').map(({ args }) => args.position);
  const expectedPositions = [];
  async function grade(position, card) {
    await send('riven-grade-armed');
    if (position) expectedPositions.push(position);
    expect(positions(), `${label}: exact capture requests during ${phase}`).toEqual(expectedPositions);
    if (card) {
      expect(screen.text()).toContain(card.name);
      expect(screen.text()).not.toContain(card === currentCard ? newCard.name : currentCard.name);
      expect(fake.last('show_overlay_window')?.args.label).toBe(label);
    }
  }
  try {
    await send('riven-screen-open');
    await grade(isNew ? null : 'Middle', isNew ? null : currentCard);
    if (isNew) expect(screen.text()).toBe('');

    phase = 'comparison';
    await send('riven-reroll');
    await grade(isNew ? 'Middle' : 'Left', isNew ? newCard : currentCard);
    // A second press must still read the same side, not swap the cards.
    await grade(isNew ? 'Middle' : 'Left', isNew ? newCard : currentCard);
    await send('riven-reroll');
    await grade(isNew ? 'Middle' : 'Left', isNew ? newCard : currentCard);

    phase = 'accepted';
    await send('riven-reroll-confirmed');
    await grade(isNew ? null : 'Middle', isNew ? null : newCard);

    // Close while comparing, then open a fresh one-card screen.
    phase = 'comparison';
    await send('riven-reroll');
    await grade(isNew ? 'Middle' : 'Left', isNew ? newCard : currentCard);
    await send('riven-screen-closed');
    expect(screen.text()).toBe('');
    phase = 'single';
    await send('riven-screen-open');
    await grade(isNew ? null : 'Middle', isNew ? null : currentCard);

    // Opening a fresh screen must also reset a comparison without a close.
    phase = 'comparison';
    await send('riven-reroll');
    phase = 'single';
    await send('riven-screen-open');
    await grade(isNew ? null : 'Middle', isNew ? null : currentCard);
    expect(screen.errors).toEqual([]);
    console.log(`[TASK-16] ${label}: ${positions().join(' -> ')}; displayed the expected saved weapon name.`);
  } finally {
    await screen.close();
  }
});

test('opening, accepting, and closing independently reset both card choices', () => {
  const { SCREEN_OPEN, GRADE_ARMED, REROLL, REROLL_CONFIRMED, SCREEN_CLOSED } = RIVEN_ARMING_EVENTS;
  for (const isNew of [false, true]) {
    for (const reset of [SCREEN_OPEN, REROLL_CONFIRMED, SCREEN_CLOSED]) {
      let choice = applyRivenArming(createRivenArmingState(isNew), REROLL);
      choice = applyRivenArming(choice, GRADE_ARMED);
      expect([choice.startOcr, choice.position]).toEqual([true, isNew ? 'Middle' : 'Left']);
      choice = applyRivenArming(choice, reset);
      expect([choice.armed, choice.newRollSeen, choice.hasRerolled]).toEqual([false, false, false]);
      choice = applyRivenArming(choice, GRADE_ARMED);
      expect([choice.startOcr, choice.position], `${isNew ? 'new' : 'current'} after ${reset}`)
        .toEqual(isNew ? [false, null] : [true, 'Middle']);
    }
  }
});
