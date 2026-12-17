import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('Riven letter legends are visible text, not hover hints', () => {
  const english = JSON.parse(readFileSync('src/lib/i18n/en.json', 'utf8'));

  // New keys exist in en.json
  for (const key of [
    'riven_grade_drawer.legend_overall',
    'riven_grade_drawer.legend_roll',
    'riven_grade_drawer.legend_wanted',
    'ui.riven_overlay.letters_caption',
  ]) {
    assert.ok(english.ui[key], `Missing English text: ${key}`);
  }

  // S on a negative stat is explained as the smallest penalty, not a wanted negative
  assert.ok(
    String(english.ui['riven_grade_drawer.legend_roll']).includes('does not mean the stat is a wanted negative'),
    'legend_roll must explain that S on a negative stat is not a wanted negative'
  );

  // Old hover-hint keys are gone
  for (const key of ['ui.riven_card.overall_letter_hint', 'ui.riven_card.stat_letter_hint']) {
    assert.ok(!english.ui[key], `Old key still present: ${key}`);
  }

  const drawer = readFileSync('src/components/RivenGradeDrawer.jsx', 'utf8');
  assert.ok(drawer.includes("t('riven_grade_drawer.legend_overall')"), 'RivenGradeDrawer is missing legend_overall');
  assert.ok(drawer.includes("t('riven_grade_drawer.legend_roll')"), 'RivenGradeDrawer is missing legend_roll');
  assert.ok(drawer.includes("t('riven_grade_drawer.legend_wanted')"), 'RivenGradeDrawer is missing legend_wanted');

  const overlay = readFileSync('src/components/overlays/RivenOverlay.jsx', 'utf8');
  assert.ok(overlay.includes("t('ui.riven_overlay.letters_caption')"), 'RivenOverlay is missing letters_caption');

  const card = readFileSync('src/components/RivenCard.jsx', 'utf8');
  for (const [file, text] of [['RivenCard.jsx', card], ['RivenOverlay.jsx', overlay]]) {
    assert.ok(!text.includes('stat_letter_hint'), `${file} still uses stat_letter_hint`);
    assert.ok(!text.includes('overall_letter_hint'), `${file} still uses overall_letter_hint`);
    assert.ok(text.includes('title={statGrade.label}'), `${file} lost title={statGrade.label}`);
  }
});
