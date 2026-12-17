import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Neutralize Tauri imports exactly like scripts/lib/real-data-harness.mjs does,
// and resolve .json imports as ESM. Registered before the dynamic import below.
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === './logging/tauri' || spec === '@tauri-apps/api/core') return { url: 'data:text/javascript,export const invoke=async()=>null;export const convertFileSrc=(value)=>value;export const loggedFetch=async()=>null;', shortCircuit: true };
    try { return next(spec, ctx) } catch { return next(spec + '.js', ctx) }
  },
  load(url, context, nextLoad) {
    if (url.startsWith('file:') && url.endsWith('.json')) {
      const source = readFileSync(new URL(url), 'utf8');
      return { format: 'module', source: `export default ${source}\n`, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const asset = JSON.parse(readFileSync(join(root, 'src-tauri/data/assets/data/wiki-resource-sources.json'), 'utf8'));

test('TASK-90: Deepmines resource texts lose the pasted mushroom-effects table', async () => {
  const texts = [];
  const walk = (x) => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) { x.forEach(walk); return; }
    for (const v of Object.values(x)) {
      if (typeof v === 'string' && v.includes('Muck Bonnet Weapons inflict Toxin Damage')) texts.push(v);
      else if (v && typeof v === 'object') walk(v);
    }
  };
  walk(asset);
  assert.equal(texts.length, 4);
  const { stripDeepminesEffectsTable } = await import('../src/lib/acquisitionInfo.js');
  for (const raw of texts) {
    const out = stripDeepminesEffectsTable(raw);
    assert.ok(out.includes('can be harvested in the entrance caves of all Deepmines Bounties.'));
    assert.ok(!out.includes('inflict'));
    assert.ok(out.endsWith('.'));
    assert.ok(out.includes('Nightcap'));
  }
  assert.equal(stripDeepminesEffectsTable('Ordinary resource text.'), 'Ordinary resource text.');
  assert.equal(stripDeepminesEffectsTable(''), '');
});
