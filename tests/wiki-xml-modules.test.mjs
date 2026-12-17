import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { convertModules, DEFAULT_INPUT } from '../scripts/wiki-xml-modules-to-json.mjs';

const INPUT_JSONL = DEFAULT_INPUT;
const OUTPUT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-modules-test-'));
// The six old sample files are optional: the old data folder is being retired, so the comparison only runs when they are supplied.
const OLD_SAMPLE_DIR = process.env.OLD_SAMPLE_DIR || 'xml-modules/old-json-sample';

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function valuesEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!valuesEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!valuesEqual(a[k], b[k])) return false;
  }
  return true;
}

function firstDiffField(a, b, prefix = '') {
  if (a === b) return null;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object' || Array.isArray(a) !== Array.isArray(b)) {
    return { path: prefix || '(root)', oldVal: a, newVal: b };
  }
  if (Array.isArray(a)) {
    if (a.length !== b.length) {
      return { path: `${prefix}.length`, oldVal: a.length, newVal: b.length };
    }
    for (let i = 0; i < a.length; i++) {
      const d = firstDiffField(a[i], b[i], `${prefix}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  const allKeys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of allKeys) {
    if (!Object.prototype.hasOwnProperty.call(a, k)) {
      return { path: `${prefix}.${k}`, oldVal: undefined, newVal: b[k] };
    }
    if (!Object.prototype.hasOwnProperty.call(b, k)) {
      return { path: `${prefix}.${k}`, oldVal: a[k], newVal: undefined };
    }
    const d = firstDiffField(a[k], b[k], prefix ? `${prefix}.${k}` : k);
    if (d) return d;
  }
  return null;
}

let conversionSummary;

test('convert real modules.jsonl and verify required data pages', async () => {
  conversionSummary = await convertModules({
    inputPath: INPUT_JSONL,
    outputDir: OUTPUT_DIR,
  });

  console.log(
    `[SUMMARY] lines=${conversionSummary.totalLines} modulePages=${conversionSummary.totalModulePages} ` +
    `skippedDoc=${conversionSummary.skippedDocPages} dataAttempted=${conversionSummary.dataPagesAttempted} ` +
    `succeeded=${conversionSummary.succeeded.length} failed=${conversionSummary.failed.length}`,
  );
  if (conversionSummary.failed.length > 0) {
    console.log('[FAILURES]', JSON.stringify(conversionSummary.failed, null, 2));
  }

  assert.ok(conversionSummary.succeeded.length > 0, 'Expected at least one module to succeed');

  const requiredFiles = [
    ['Module_Mods_data.json', 'Mods'],
    ['Module_Arcane_data.json', 'Arcanes'],
    ['Module_Cosmetics_data.json', 'Cosmetics'],
    ['Module_Baro_data.json', 'Items'],
    ['Module_Vendors_data.json', 'Vendors'],
    ['Module_Warframes_data.json', 'Warframes'],
    ['Module_Blueprints_data.json', 'Blueprints'],
    ['Module_Void_data.json', 'PrimeData'],
    ['Module_Research_data.json', 'Research'],
    ['Module_Resources_data.json', 'Resources'],
    ['Module_Companions_data.json', 'Companions'],
    ['Module_Decorations_data.json', null],
    ['Module_Weapons_data.json', null],
    ['Module_Weapons_data_primary.json', null],
    ['Module_Weapons_data_secondary.json', null],
    ['Module_Weapons_data_melee.json', null],
    ['Module_Weapons_data_archwing.json', null],
    ['Module_Weapons_data_companion.json', null],
    ['Module_Weapons_data_modular.json', null],
    ['Module_Weapons_data_credits.json', null],
    ['Module_Weapons_data_misc.json', null],
  ];

  for (const [fileName, expectedKey] of requiredFiles) {
    const fullPath = path.join(OUTPUT_DIR, fileName);
    assert.ok(fs.existsSync(fullPath), `Missing required output file: ${fileName}`);
    const data = JSON.parse(fs.readFileSync(fullPath, 'utf8'));

    assert.ok(data._attribution, `${fileName} missing _attribution`);
    const attrStr = JSON.stringify(data._attribution);
    assert.ok(attrStr.includes('Warframe Wiki'), `${fileName} attribution missing Warframe Wiki`);
    assert.ok(attrStr.includes('CC BY-NC-SA 3.0'), `${fileName} attribution missing license`);
    assert.ok(!attrStr.includes('420gaming420'), `${fileName} attribution must not name outside converter`);

    const dataKeys = Object.keys(data).filter((k) => k !== '_attribution' && k !== '_comments');
    assert.ok(dataKeys.length > 0, `${fileName} has no data keys`);

    if (expectedKey) {
      assert.ok(isPlainObject(data[expectedKey]), `${fileName} missing object key ${expectedKey}`);
      assert.ok(Object.keys(data[expectedKey]).length > 0, `${fileName}.${expectedKey} is empty`);
    } else {
      const totalEntries = dataKeys.reduce((acc, k) => {
        const v = data[k];
        if (Array.isArray(v)) return acc + v.length;
        if (isPlainObject(v)) return acc + Object.keys(v).length;
        return acc + 1;
      }, 0);
      assert.ok(totalEntries > 0, `${fileName} is empty`);
    }
  }
});

test('deliberately broken module fails cleanly without stopping others', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-test-broken-'));
  try {
    const testJsonl = path.join(tmpDir, 'input.jsonl');
    const outDir = path.join(tmpDir, 'out');
    const lines = [
      JSON.stringify({ title: 'Module:Good/data', wikitext: 'return { Items = { Alpha = { Name = "Alpha" } } }' }),
      JSON.stringify({ title: 'Module:Broken/data', wikitext: 'return { broken syntax = [ [' }),
      JSON.stringify({ title: 'Module:Good/data/doc', wikitext: 'documentation only' }),
    ];
    fs.writeFileSync(testJsonl, lines.join('\n') + '\n', 'utf8');

    const res = await convertModules({ inputPath: testJsonl, outputDir: outDir });
    assert.equal(res.dataPagesAttempted, 2);
    assert.equal(res.skippedDocPages, 1);
    assert.equal(res.succeeded.length, 1);
    assert.equal(res.succeeded[0].title, 'Module:Good/data');
    assert.equal(res.failed.length, 1);
    assert.equal(res.failed[0].title, 'Module:Broken/data');
    assert.ok(res.failed[0].reason.length > 0);
    assert.ok(fs.existsSync(path.join(outDir, 'Module_Good_data.json')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('compare values against six old-json-sample files', { skip: !fs.existsSync(OLD_SAMPLE_DIR) }, () => {
  const sampleFiles = fs.readdirSync(OLD_SAMPLE_DIR).filter((f) => f.endsWith('.json')).sort();
  assert.equal(sampleFiles.length, 6);

  for (const fileName of sampleFiles) {
    const oldData = JSON.parse(fs.readFileSync(path.join(OLD_SAMPLE_DIR, fileName), 'utf8'));
    const newData = JSON.parse(fs.readFileSync(path.join(OUTPUT_DIR, fileName), 'utf8'));

    const oldTopKeys = Object.keys(oldData).filter((k) => k !== '_attribution' && k !== '_comments').sort();
    const newTopKeys = Object.keys(newData).filter((k) => k !== '_attribution' && k !== '_comments').sort();

    let sharedEntries = 0;
    let identicalEntries = 0;
    let differingEntries = 0;
    const diffExamples = [];

    for (const topKey of oldTopKeys) {
      if (!Object.prototype.hasOwnProperty.call(newData, topKey)) continue;
      const oldSection = oldData[topKey];
      const newSection = newData[topKey];
      if (isPlainObject(oldSection) && isPlainObject(newSection)) {
        for (const entryKey of Object.keys(oldSection)) {
          if (!Object.prototype.hasOwnProperty.call(newSection, entryKey)) continue;
          sharedEntries++;
          if (valuesEqual(oldSection[entryKey], newSection[entryKey])) {
            identicalEntries++;
          } else {
            differingEntries++;
            if (diffExamples.length < 5) {
              diffExamples.push({
                entry: `${topKey}.${entryKey}`,
                diff: firstDiffField(oldSection[entryKey], newSection[entryKey]),
              });
            }
          }
        }
      }
    }

    console.log(
      `[COMPARE] ${fileName}: oldTopKeys=[${oldTopKeys.join(',')}] newTopKeys=[${newTopKeys.join(',')}] ` +
      `shared=${sharedEntries} identical=${identicalEntries} differing=${differingEntries}`,
    );
    if (diffExamples.length > 0) {
      console.log(`[COMPARE_DIFFS] ${fileName} first 5:`, JSON.stringify(diffExamples, null, 2));
    }

    assert.deepEqual(newTopKeys, oldTopKeys, `${fileName} top-level keys mismatch`);
    assert.ok(sharedEntries > 0, `${fileName} had 0 shared entries`);
  }
});
