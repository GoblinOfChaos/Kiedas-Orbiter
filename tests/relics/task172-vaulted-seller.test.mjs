// TASK-172: vaulted relics sold by Varzia (Prime Resurgence) must keep their
// seller source. wiki-vendors-acquisition.json lists them as "<era> <code>
// Relic" -> ["Varzia"], but opening a vaulted relic on the Relics screen
// showed "0 sources - no active acquisition source".
//
// Note: the React screen-render harness (tests/helpers/relic-screen-harness.mjs)
// cannot run in this environment (its tailwind/sucrase require fails even for
// the existing tests/ui/relics-mount-work.test.mjs), so the Relics.jsx side is
// guarded by a source assertion instead of a rendered-panel test.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadRealHarness } from '../../scripts/lib/real-data-harness.mjs';
import { normalizeRelicEntry } from '../../src/lib/relicEntry.js';
import { getRelicVaultedStatus } from '../../src/lib/relicParser.js';

const { buildAllAcquisitionIndexes, getAcquisitionInfo } = await import('../../src/lib/acquisitionInfo.js');

const SIX = ['Axi B10', 'Axi N14', 'Lith S20', 'Meso E8', 'Neo H5', 'Neo N25'];

let cached = null;
async function setup() {
  if (cached) return cached;
  const harness = await loadRealHarness({ locale: 'en' });
  const exportsBundle = harness.exportsBundle;
  const indexes = buildAllAcquisitionIndexes(exportsBundle);
  const overrides = exportsBundle.AcquisitionOverrides || {};
  const found = new Map();
  for (const [uniqueName, relic] of Object.entries(exportsBundle.ExportRelics || {})) {
    const norm = normalizeRelicEntry(relic, uniqueName);
    const display = norm.era && norm.category ? `${norm.era} ${norm.category}` : null;
    if (display && SIX.includes(display) && !found.has(display)) {
      found.set(display, {
        uniqueName,
        display,
        vaulted: getRelicVaultedStatus(relic, `${norm.era} ${norm.category}`.toLowerCase()),
      });
    }
  }
  // A vaulted relic no vendor sells, for the no-seller regression case.
  let vaultedNoSeller = null;
  for (const [uniqueName, relic] of Object.entries(exportsBundle.ExportRelics || {})) {
    const norm = normalizeRelicEntry(relic, uniqueName);
    if (!norm.era || !norm.category) continue;
    const display = `${norm.era} ${norm.category}`;
    if (SIX.includes(display)) continue;
    if (getRelicVaulted(relic, norm) !== true) continue;
    if (indexes.wikiVendorIndex?.has(`${display.toLowerCase()} relic`)) continue;
    vaultedNoSeller = { uniqueName, display };
    break;
  }
  cached = { exportsBundle, indexes, overrides, found, vaultedNoSeller };
  return cached;
}

function getRelicVaulted(relic, norm) {
  return getRelicVaultedStatus(relic, `${norm.era} ${norm.category}`.toLowerCase());
}

function acquisitionArgs(uniqueName, display, ctx) {
  const i = ctx.indexes;
  return [
    uniqueName,
    display,
    {},
    ctx.overrides,
    i.recipeResultIndex,
    i.marketIndex,
    i.bundleIndex,
    i.syndicateIndex,
    i.wikiSigilIndex,
    i.wikiVendorIndex,
    i.wikiTennoGenIndex,
    i.wikiBaroIndex,
    i.exportVendorIndex,
    i.alwaysAvailableIndex,
    i.glyphSupplementIndex,
    i.wikiBlueprintIndex,
    i.wikiResearchIndex,
    i.relicStateIndex,
    i.wikiResourceIndex,
    i.wikiPageAcquisitionIndex,
    i.wikiAcquisitionStatusIndex,
    i.exaltedWeaponIndex,
    i.exportComponentIndex,
  ];
}

test('the six Prime Resurgence relics exist in the saved data and are vaulted', async () => {
  const ctx = await setup();
  const missing = SIX.filter((name) => !ctx.found.has(name));
  assert.equal(missing.length, 0, `missing from ExportRelics: ${missing.join(', ')}`);
  const notVaulted = SIX.filter((name) => ctx.found.get(name).vaulted !== true);
  assert.equal(notVaulted.length, 0, `not vaulted: ${notVaulted.join(', ')}`);
  assert.ok(ctx.vaultedNoSeller, 'expected at least one vaulted relic without a vendor entry');
});

test('getAcquisitionInfo keeps the Varzia seller source for vaulted relics', async () => {
  const ctx = await setup();
  const problems = [];
  for (const name of SIX) {
    const relic = ctx.found.get(name);
    const info = getAcquisitionInfo(...acquisitionArgs(relic.uniqueName, relic.display, ctx));
    const withVarzia = (info.sources || []).filter((s) => String(s?.text || '').includes('Varzia'));
    if (withVarzia.length !== 1) {
      problems.push(`${name}: ${JSON.stringify((info.sources || []).slice(0, 5))}`);
    }
  }
  assert.equal(problems.length, 0, `no Varzia seller source for: ${problems.slice(0, 3).join(' | ')}`);
});

test('a vaulted relic no vendor sells still reports no active source', async () => {
  const ctx = await setup();
  const relic = ctx.vaultedNoSeller;
  const info = getAcquisitionInfo(...acquisitionArgs(relic.uniqueName, relic.display, ctx));
  assert.equal(
    (info.sources || []).length,
    0,
    `first sources: ${JSON.stringify((info.sources || []).slice(0, 5))}`,
  );
});

test('Relics openItem keeps seller sources for vaulted relics and drops only drop rows', () => {
  const source = fs.readFileSync(new URL('../../src/screens/Relics.jsx', import.meta.url), 'utf8');
  const branchStart = source.indexOf('if (item.vaulted === true) {');
  assert.ok(branchStart > 0, 'vaulted branch of openItem not found');
  const branch = source.slice(branchStart, source.indexOf('info: info }', branchStart));
  // The vaulted branch must keep non-drop sources (seller / status lines such
  // as "Sold by Varzia") and must not blanket-replace sources with [].
  assert.ok(!/sources:\s*\[\]/.test(branch), 'vaulted branch still wipes all sources with []');
  assert.ok(/sources:/.test(branch) && /filter\(/.test(branch),
    'vaulted branch must filter the old drop-table rows instead of clearing sources');
});
