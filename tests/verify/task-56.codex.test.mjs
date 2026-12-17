import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire, registerHooks } from 'node:module';

// Read the saved game files only. No app, browser, build, or network is used.
const dataDir = process.env.PREVIEW_DATA_DIR
  || '/home/jedwards/.local/share/kiedas-orbiter-preview/data';
const names = ['Atlas Blueprint', 'Atlas Neuroptics', 'Atlas Chassis'];

// Only desktop communication is replaced; the inventory and mastery code is real.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@tauri-apps/api/core') {
      return {
        url: 'data:text/javascript,export const invoke=async()=>null;export const convertFileSrc=p=>p;',
        shortCircuit: true,
      };
    }
    return next(specifier, context);
  },
});

function inventoryFilter() {
  const source = fs.readFileSync(new URL('../../src/screens/Inventory.jsx', import.meta.url), 'utf8');
  // Use the already installed reader for JavaScript, as task-47 does.
  const require = createRequire(import.meta.url);
  const reactRequire = createRequire(require.resolve('@vitejs/plugin-react'));
  const { parse } = reactRequire('@babel/parser');
  const tree = parse(source, { sourceType: 'module', plugins: ['jsx'] });
  const found = new Map();
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'VariableDeclarator' && ['FILTER_CONFIG', 'filteredItems'].includes(node.id?.name)) {
      const expression = node.id.name === 'filteredItems' ? node.init.arguments[0] : node.init;
      found.set(node.id.name, source.slice(expression.start, expression.end));
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  }
  visit(tree);
  assert.equal(found.size, 2, 'read the actual Inventory filter and its enabled choices');
  const config = Function(`return (${found.get('FILTER_CONFIG')});`)();
  assert.deepEqual(config.all, ['owned', 'mastered']);
  return (items, filters, awardsMastery) => Function(
    'tabItems', 'currentFilters', 'awardsMastery', 'FILTER_CONFIG',
    'activeTab', 'searchQuery', 'sortCriteria', 'sortDirection',
    `return (${found.get('filteredItems')})();`,
  )(items, filters, awardsMastery, config, 'all', 'Atlas', 'name', 'asc');
}

// Register before importing app code so an unfinished import cannot pass silently.
test('TASK-56: saved Atlas parts inherit mastery and leave Unmastered + Unowned', { timeout: 170000 }, async (t) => {
  const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8'));
  const exports = JSON.parse(fs.readFileSync(path.join(dataDir, 'export/combined_export_cache.json'), 'utf8'));
  const officialWarframes = JSON.parse(fs.readFileSync(path.join(dataDir, 'export/ExportWarframes.json'), 'utf8'));
  const officialRecipes = JSON.parse(fs.readFileSync(path.join(dataDir, 'export/ExportRecipes.json'), 'utf8'));
  const officialAtlas = Object.entries(officialWarframes).find(([, entry]) => entry.name === 'Atlas');
  assert.ok(officialAtlas, 'Atlas identity must come from the saved official game catalog');

  const { parseInventory } = await import('../../src/lib/inventoryParser.js');
  const { awardsMastery } = await import('../../src/lib/masteryState.js');
  const parsed = parseInventory(raw, exports, exports.dict, 'en', null);
  const atlas = parsed.warframes.find((item) => item.unique_name === officialAtlas[0]);
  assert.ok(atlas, 'the real saved data must produce Atlas');
  assert.equal(atlas.mastered, true, 'the saved Atlas must be mastered for this reproduction');
  const parts = names.map((name) => {
    const matches = parsed.parts.filter((item) => item.name === name && item.parent_unique_name === atlas.unique_name);
    assert.equal(matches.length, 1, `exactly one saved catalog row for ${name}`);
    return matches[0];
  });
  const filter = inventoryFilter();
  const selectedNames = (items) => items.filter((item) => names.includes(item.name)
    && item.parent_unique_name === atlas.unique_name).map((item) => item.name).sort();
  const expected = [...names].sort();

  await t.test('all three real, unowned parts share Atlas mastery and eligibility', () => {
    for (const part of parts) {
      const recipe = officialRecipes[part.blueprint_unique_name];
      assert.ok(recipe, `${part.name} must have a saved official recipe`);
      assert.equal(recipe.resultType, part.name === 'Atlas Blueprint' ? atlas.unique_name : part.unique_name);
      assert.equal(part.category, 'parts', part.name);
      assert.equal(part.owned, false, `${part.name} is unowned in this save`);
      assert.equal(part.mastered, atlas.mastered, `${part.name} must inherit Atlas mastery`);
      assert.equal(Object.hasOwn(part, 'masterable'), Object.hasOwn(atlas, 'masterable'), part.name);
      assert.equal(part.masterable, atlas.masterable, `${part.name} inherits mastery eligibility`);
      assert.equal(awardsMastery(part), true, `${part.name} qualifies for mastery filters`);
      assert.equal(parsed.all.filter((item) => item.unique_name === part.unique_name).length, 1,
        `${part.name} is present once in the All collection`);
    }
    t.diagnostic(JSON.stringify(parts.map((part) => ({
      name: part.name, mastered: part.mastered, owned: part.owned,
      category: part.category, awardsMastery: awardsMastery(part),
    }))));
  });

  await t.test('actual Inventory filtering keeps all three under Unowned and Mastered + Unowned', () => {
    assert.deepEqual(selectedNames(filter(parsed.all, {}, awardsMastery)), expected);
    assert.deepEqual(selectedNames(filter(parsed.all, { owned: 'no' }, awardsMastery)), expected);
    assert.deepEqual(selectedNames(filter(parsed.all, { owned: 'no', mastered: 'yes' }, awardsMastery)), expected);
  });

  await t.test('actual Inventory filtering excludes all three under Unmastered + Unowned', () => {
    assert.deepEqual(selectedNames(filter(parsed.all, { owned: 'no', mastered: 'no' }, awardsMastery)), []);
  });

  await t.test('the previous false mastery value would put all three back in the unfinished results', () => {
    // Change copies in memory only, to prove the filter checks the repaired value.
    // The saved inventory and the app source remain untouched.
    const previousParts = parts.map((part) => ({ ...part, mastered: false }));
    assert.deepEqual(selectedNames(filter(previousParts, { owned: 'no', mastered: 'no' }, awardsMastery)), expected);
  });
});
