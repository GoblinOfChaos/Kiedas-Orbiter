import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs';

// Expectations transcribed from the saved Wiki acquisition corrections, not
// calculated from the value being checked. No network or saved-data writes.
const common = 'Purchased from Palladino in Iron Wake for 10 Riven Slivers (twice a week). Reward from Sorties, Archon Hunts, the Steel Path Circuit, Steel Path Descendia and The Icebind Chests. Sold by Acrithis in Duviri for 15 Pathos Clamps (weekly rotating stock, check his current offer).';
const teshin = 'Sold by Teshin in the Steel Path weekly rotation for 75 Steel Essence.';
const commonChecks = [
  /Palladino.*Iron Wake.*10 Riven Slivers.*twice a week/i,
  /Sorties/i, /Archon Hunts/i, /Steel Path Circuit/i,
  /Steel Path Descendia/i, /The Icebind Chests/i,
  /Acrithis.*Duviri.*15 Pathos Clamps.*weekly rotating stock/i,
];
const teshinCheck = /Teshin.*Steel Path weekly rotation.*75 Steel Essence/i;
const cases = [
  {
    name: 'Archgun Riven Mod',
    expected: 'Purchased from Arbitration Honors for 35 Vitus Essence.',
    checks: [/Arbitration Honors.*35 Vitus Essence/i],
  },
  {
    name: 'Companion Weapon Riven Mod',
    expected: 'Purchased from Cephalon Simaris for 100,000 Standing. Purchased from Acrithis in Duviri for 20 Pathos Clamps.',
    checks: [/Cephalon Simaris.*100,000 Standing/i, /Acrithis.*Duviri.*20 Pathos Clamps/i],
  },
  ...['Kitgun', 'Rifle', 'Shotgun', 'Zaw'].map((family) => ({
    name: `${family} Riven Mod`, expected: `${common} ${teshin}`,
    checks: [...commonChecks, teshinCheck],
  })),
  ...['Melee', 'Pistol'].map((family) => ({
    name: `${family} Riven Mod`, expected: common, checks: commonChecks,
  })),
  {
    name: 'Oull',
    expected: 'Obtained with a 25% chance when your Kuva Lich flees after the correct Requiem sequence. Obtained the same way from a Sister of Parvos. Also obtained by transmuting four Requiem Mods.',
    checks: [
      /25% chance.*Kuva Lich flees.*correct Requiem sequence/i,
      /same way from a Sister of Parvos/i,
      /transmuting four Requiem Mods/i,
    ],
  },
];

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function sourceText(sources) {
  return (sources || []).flatMap((row) => row.sources
    ? [row.text || '', sourceText(row.sources)] : [row.text || '']).join(' ').replace(/\s+/g, ' ').trim();
}

// Fail explicitly if loading app code never completes. A file-only success
// without the named checks and their evidence is not accepted as verification.
let completed = false;
process.on('exit', () => {
  if (!completed) {
    console.error('TASK-58 INCOMPLETE: the named acquisition checks did not finish.');
    process.exitCode = 1;
  }
});

test('TASK-58: corrected Riven and Oull instructions reach acquisition results using saved exports', { timeout: 165000 }, async (t) => {
  const deadline = setTimeout(() => assert.fail('TASK-58 did not finish within 160 seconds'), 160000);
  try {
    const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR;
    const officialMods = readJson(path.join(dataDir, 'export/ExportUpgrades.json'));
    const dict = readJson(path.join(dataDir, 'export/dict.json'));
    const savedText = readJson(new URL('../../src-tauri/data/assets/data/wiki-resources-acquisition.json', import.meta.url));
    const overrides = readJson(new URL('../../src-tauri/data/assets/data/acquisition_overrides.json', import.meta.url));
    const harness = await loadRealHarness({ dataDir, locale: 'en' });
    const { buildDropIndex } = await import('../../src/lib/dropsParser.js');
    const { registerHooks } = await import('node:module');
    // Supply the actual shipped files for desktop file reads, rather than the
    // real-data harness's empty answers. Acquisition selection remains real.
    const repo = new URL('../../', import.meta.url);
    registerHooks({
      resolve(specifier, context, next) {
        if (specifier === './logging/tauri' && context.parentURL?.endsWith('/src/lib/acquisitionData.js')) {
          const dataRoot = new URL('src-tauri/', repo).href;
          const source = `import fs from 'node:fs'; export const invoke = async (command, args) => { if (command !== 'read_file_bytes') throw new Error(command); return fs.readFileSync(new URL(args.relative, ${JSON.stringify(dataRoot)})); };`;
          return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
        }
        return next(specifier, context);
      },
    });
    const { loadAcquisitionData } = await import('../../src/lib/acquisitionData.js');
    await loadAcquisitionData();
    const { buildAllAcquisitionIndexes, getAcquisitionInfo } = await import('../../src/lib/acquisitionInfo.js');
    const indexes = buildAllAcquisitionIndexes(harness.exportsBundle);
    const dropIndex = buildDropIndex(harness.exportsBundle);
    let checkedIdentities = 0;

    for (const item of cases) {
      await t.test(item.name, () => {
        assert.equal(savedText[item.name.toLowerCase()], item.expected,
          `${item.name}: saved correction changed or was removed`);
        const matches = Object.entries(officialMods).filter(([, entry]) => (dict[entry.name] || entry.name) === item.name);
        assert.ok(matches.length > 0, `${item.name}: identity must exist in the owner's saved official catalog`);
        for (const [uniqueName] of matches) {
          const result = getAcquisitionInfo(
            uniqueName, item.name, dropIndex, overrides,
            indexes.recipeResultIndex, indexes.marketIndex, indexes.bundleIndex, indexes.syndicateIndex,
            indexes.wikiSigilIndex, indexes.wikiVendorIndex, indexes.wikiTennoGenIndex, indexes.wikiBaroIndex,
            indexes.exportVendorIndex, indexes.alwaysAvailableIndex, indexes.glyphSupplementIndex,
            indexes.wikiBlueprintIndex, indexes.wikiResearchIndex, indexes.relicStateIndex,
            indexes.wikiResourceIndex, indexes.wikiPageAcquisitionIndex, indexes.wikiAcquisitionStatusIndex,
            indexes.exaltedWeaponIndex, indexes.exportComponentIndex,
          );
          const text = sourceText(result.sources);
          t.diagnostic(`${item.name} | ${uniqueName} | ${text}`);
          assert.notEqual(result.unresearched, true, `${item.name}: missing acquisition instructions`);
          for (const check of item.checks) assert.match(text, check, `${uniqueName}: missing corrected instruction`);
          assert.doesNotMatch(text, /\{\{|\[\[|undefined|\/Lotus\//, `${item.name}: unfinished instructions`);
          checkedIdentities += 1;
        }
      });
    }
    t.diagnostic(`TASK-58 COMPLETE: checked ${cases.length} families and ${checkedIdentities} saved catalog identities; saved data was read only.`);
    completed = true;
  } finally {
    clearTimeout(deadline);
  }
});
