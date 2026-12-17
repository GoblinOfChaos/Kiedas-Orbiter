import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { buildWikiStoreFromXml } from '../../scripts/wiki-store/build-from-xml.mjs';
import { createWikiStore } from '../../src/lib/wikiStore.js';

const ROOT = resolve('.');
// Real XML-built saved wiki and its converted data pages (two folders above the app; override with WIKI_ROOT).
const WIKI_ROOT = process.env.WIKI_ROOT || resolve(ROOT, '..', '..');
const PAGES_JSONL = join(WIKI_ROOT, 'wiki_store/pages.jsonl');
const MODULE_JSON_DIR = join(WIKI_ROOT, 'wiki_xml_export/module-json');
const SEPT_STORE_DIR = join(ROOT, 'src-tauri/data/assets/wiki-store');

async function fixtureDirs() {
  const root = await mkdtemp(join(tmpdir(), 'wiki-store-xml-test-'));
  const jsonDir = join(root, 'module-json');
  const outDir = join(root, 'out');
  await Promise.all([mkdir(jsonDir), mkdir(outDir)]);
  const pagesJsonl = join(root, 'modules.jsonl');
  await writeFile(pagesJsonl, [
    JSON.stringify({ title: 'Module:Test/data', ns: 828, timestamp: '2026-10-01T00:00:00Z', wikitext: 'return { lua = true }\n' }),
    JSON.stringify({ title: 'Module:Only/data', ns: 828, timestamp: '2026-10-02T00:00:00Z', wikitext: 'return { only = true }\n' }),
    JSON.stringify({ title: 'Module:Prefer/data', ns: 828, timestamp: '2026-10-03T00:00:00Z', wikitext: 'return { lua = true }\n' }),
  ].join('\n') + '\n');
  await writeFile(join(jsonDir, 'Module_Prefer_data.json'), '{"json":true}\n');
  return { root, pagesJsonl, moduleJsonDir: jsonDir, outDir };
}

test('builds a sorted complete index from XML jsonl, preferring JSON and setting revid to null', async () => {
  const dirs = await fixtureDirs();
  try {
    const index = await buildWikiStoreFromXml({
      pagesJsonl: dirs.pagesJsonl,
      moduleJsonDir: dirs.moduleJsonDir,
      outDir: dirs.outDir,
      snapshotDate: '2026-12-01',
    });

    assert.deepEqual(index.modules.map((m) => m.title), [
      'Module:Only/data',
      'Module:Prefer/data',
      'Module:Test/data',
    ]);
    assert.equal(index.formatVersion, 1);
    assert.equal(index.snapshotDate, '2026-12-01');
    assert.equal(index.modules[1].kind, 'json');
    assert.equal(index.modules[1].file, 'Module_Prefer_data.json.gz');
    assert.equal(index.modules[1].encoding, 'gzip');
    assert.equal(index.modules[1].revid, null);
    assert.equal(index.modules[1].timestamp, '2026-10-03T00:00:00Z');
    assert.equal(index.modules[2].kind, 'lua');
    assert.equal(index.modules[2].revid, null);

    for (const mod of index.modules) {
      const bytes = await readFile(join(dirs.outDir, 'modules', mod.file));
      assert.equal(mod.bytes, bytes.length);
      assert.equal(mod.sha256, createHash('sha256').update(bytes).digest('hex'));
    }
    assert.deepEqual(JSON.parse(await readFile(join(dirs.outDir, 'index.json'), 'utf8')), index);
  } finally {
    await rm(dirs.root, { recursive: true, force: true });
  }
});

test('rejects distinct titles in jsonl that collide after filename sanitization', async () => {
  const dirs = await fixtureDirs();
  try {
    await writeFile(dirs.pagesJsonl, [
      JSON.stringify({ title: 'Module:Foo/Bar', ns: 828, timestamp: '2026-10-01T00:00:00Z', wikitext: 'return {}' }),
      JSON.stringify({ title: 'Module:Foo_Bar', ns: 828, timestamp: '2026-10-01T00:00:00Z', wikitext: 'return {}' }),
    ].join('\n') + '\n');
    await assert.rejects(
      () => buildWikiStoreFromXml({ ...dirs, snapshotDate: '2026-12-01' }),
      /filename collision/i,
    );
  } finally {
    await rm(dirs.root, { recursive: true, force: true });
  }
});

test('rebuilds real XML wiki store into temp dir and wiki-store-xml-build, verifies layout/hashes/reader, and diffs against September copy', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'wiki-store-xml-real-'));
  const tempOut = join(tempRoot, 'out');
  const tempReaderCopy = join(tempRoot, 'reader-copy');
  try {
    const index = await buildWikiStoreFromXml({
      pagesJsonl: PAGES_JSONL,
      moduleJsonDir: MODULE_JSON_DIR,
      outDir: tempOut,
      snapshotDate: '2026-12-01',
    });


    const xmlTitlesCheck = new Set(
      (await readFile(PAGES_JSONL, 'utf8'))
        .split(/\r?\n/)
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l).title),
    );
    const extraModules = index.modules.filter((m) => !xmlTitlesCheck.has(m.title)).map((m) => ({ title: m.title, file: m.file, kind: m.kind }));
    assert.equal(extraModules.length, 0, 'first 5 extra modules: ' + JSON.stringify(extraModules.slice(0, 5)));

    assert.equal(index.formatVersion, 1);
    assert.equal(index.snapshotDate, '2026-12-01');
    assert.ok(Date.parse(index.generatedAt) > 0);
    const expectedModules = [...xmlTitlesCheck].filter((x) => x.startsWith('Module:')).length;
    assert.equal(index.modules.length, expectedModules);

    const jsonCount = index.modules.filter((m) => m.kind === 'json').length;
    const luaCount = index.modules.filter((m) => m.kind === 'lua').length;
    const expectedJson = (await readdir(MODULE_JSON_DIR)).filter((f) => f.endsWith('.json') && !f.startsWith('_')).length;
    assert.equal(jsonCount, expectedJson);
    assert.equal(luaCount, expectedModules - expectedJson);

    const actualFiles = (await readdir(join(tempOut, 'modules'))).sort();
    assert.equal(actualFiles.length, index.modules.length);

    const mismatches = [];
    for (const mod of index.modules) {
      const filePath = join(tempOut, 'modules', mod.file);
      const bytes = await readFile(filePath);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      if (mod.bytes !== bytes.length || mod.sha256 !== sha256 || mod.encoding !== 'gzip' || mod.revid !== null) {
        mismatches.push({ title: mod.title, expectedBytes: mod.bytes, actualBytes: bytes.length, shaMatch: mod.sha256 === sha256 });
      }
      // Verify gzip decompresses cleanly (and JSON parses if kind === 'json')
      const text = gunzipSync(bytes).toString('utf8');
      if (mod.kind === 'json') JSON.parse(text);
    }
    assert.equal(mismatches.length, 0, 'first 5 mismatches: ' + JSON.stringify(mismatches.slice(0, 5)));

    // Verify every module in September copy that is also in XML is present in the new build
    const septIndex = JSON.parse(await readFile(join(SEPT_STORE_DIR, 'index.json'), 'utf8'));
    const xmlTitles = new Set(
      (await readFile(PAGES_JSONL, 'utf8'))
        .split(/\r?\n/)
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l).title),
    );
    const newByTitle = new Map(index.modules.map((m) => [m.title, m]));
    const septByTitle = new Map(septIndex.modules.map((m) => [m.title, m]));

    const missingExpected = [];
    for (const title of septByTitle.keys()) {
      if (xmlTitles.has(title) && !newByTitle.has(title)) {
        missingExpected.push(title);
      }
    }
    assert.equal(missingExpected.length, 0, 'first 5 missing expected: ' + JSON.stringify(missingExpected.slice(0, 5)));

    // Compute diff stats: new, missing, changed vs September copy
    const added = [];
    const missing = [];
    const changed = [];
    for (const title of newByTitle.keys()) {
      if (!septByTitle.has(title)) added.push(title);
    }
    for (const title of septByTitle.keys()) {
      if (!newByTitle.has(title)) missing.push(title);
    }
    for (const [title, newMod] of newByTitle.entries()) {
      const oldMod = septByTitle.get(title);
      if (!oldMod) continue;
      const oldText = gunzipSync(await readFile(join(SEPT_STORE_DIR, 'modules', oldMod.file))).toString('utf8');
      const newText = gunzipSync(await readFile(join(tempOut, 'modules', newMod.file))).toString('utf8');
      if (oldText !== newText) {
        changed.push({ title, oldKind: oldMod.kind, newKind: newMod.kind });
      }
    }

    console.log(JSON.stringify({
      septCount: septIndex.modules.length,
      newCount: index.modules.length,
      jsonCount,
      luaCount,
      addedCount: added.length,
      addedExamples: added.slice(0, 5),
      missingCount: missing.length,
      missingExamples: missing.slice(0, 5),
      changedCount: changed.length,
      changedExamples: changed.slice(0, 5),
    }, null, 2));

    // Copy new output over a temp copy and verify createWikiStore reader works on it
    await cp(tempOut, tempReaderCopy, { recursive: true });
    const readerIndex = JSON.parse(await readFile(join(tempReaderCopy, 'index.json'), 'utf8'));
    const store = createWikiStore({
      invoke: async (command, args) => {
        if (command === 'wiki_store_index') return readerIndex;
        if (command === 'wiki_store_get_bytes') {
          return await readFile(join(tempReaderCopy, 'modules', args.file));
        }
        throw new Error(`unexpected command: ${command}`);
      },
    });

    const abilityJson = await store.getModule('Module:Ability/data');
    assert.equal(abilityJson.kind, 'json');
    assert.equal(abilityJson.revid, null);
    assert.equal(typeof abilityJson.data, 'object');

    const abilityLua = await store.getModule('Module:Ability');
    assert.equal(abilityLua.kind, 'lua');
    assert.equal(abilityLua.revid, null);
    assert.equal(typeof abilityLua.data, 'string');

    assert.equal(await store.ageDays(new Date('2026-12-03T12:00:00Z')), 2);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});
