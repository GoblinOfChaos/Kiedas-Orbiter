// TASK-102: Farming Targets must build its place list (and the screen model on top of it) once when it opens,
// not once per piece of opening data. Draws the real screen with the real saved data (read only), counts the
// build spans, and also checks the screen leaves its loading state. Run with: npx vitest run farming-rebuild-count --mode preview
import { test, expect, afterEach, vi } from 'vitest';
import { installFakeRust, drawScreen, clearMocks, realAnswers, wait } from './kit.jsx';

const spans = [];
vi.mock('../../src/lib/logging/logger.js', async (importOriginal) => {
  const mod = await importOriginal();
  return { ...mod, startSpan: (name, opts) => { spans.push(name); return mod.startSpan(name, opts); } };
});

afterEach(() => clearMocks());

test('FarmingTargets: place list built once on open', async () => {
  spans.length = 0;
  installFakeRust({ answers: realAnswers() });
  const s = await drawScreen(() => import('../../src/screens/FarmingTargets'), { settleMs: 800 });
  const emptyState = /No inventory data|Loading|loading/;
  for (let i = 0; i < 60 && emptyState.test(s.text()); i++) await wait(500);
  await wait(3000);
  const count = (n) => spans.filter((x) => x === n).length;
  console.log('[REBUILD COUNT] placeIndexBuilds=' + count('farming.place_index.build') + ' modelBuilds=' + count('farming.model.build') + ' chars=' + s.text().length);
  expect(emptyState.test(s.text())).toBe(false);
  expect(count('farming.place_index.build')).toBeLessThanOrEqual(1);
  expect(count('farming.model.build')).toBeLessThanOrEqual(1);
  await s.close();
});
