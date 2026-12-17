import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness } from '../../scripts/lib/real-data-harness.mjs'

// Investigation only: exercise regular Nidus and Foundry rows as well as
// Prime Sets. Passing cannot explain the historical, unspecified blank.
test('TASK-18: saved Nidus part and Foundry rows have names and image references', async () => {
  const { exportsBundle, dict, dataDir } = await loadRealHarness({ locale: 'en' })
  const { parseInventory } = await import('../../src/lib/inventoryParser.js')
  const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'user/inventory.json'), 'utf8'))
  const parsed = parseInventory(raw, exportsBundle, dict, 'en', null)
  const summary = []
  for (const name of ['Nidus', 'Nidus Prime']) {
    const parent = parsed.warframes.find((item) => item.name === name)
    assert.ok(parent, `${name}: equipment must exist`)
    const recipeEntry = Object.entries(exportsBundle.ExportRecipes)
      .find(([, recipe]) => recipe.resultType === parent.unique_name)
    assert.ok(recipeEntry, `${name}: official recipe must exist`)
    const [blueprint, recipe] = recipeEntry
    const foundry = [...parsed.craftable, ...parsed.craftable_extra]
      .find((item) => item.uniqueName === blueprint)
    assert.ok(foundry, `${name}: Foundry recipe must exist`)
    const checked = []
    for (const ingredient of recipe.ingredients || []) {
      const resource = exportsBundle.ExportResources[ingredient.ItemType]
      const expected = dict[resource?.name] || resource?.name
      if (!expected?.startsWith(`${name} `)) continue
      const row = foundry.ingredients.find((item) => item.itemType === ingredient.ItemType)
      assert.ok(row, `${ingredient.ItemType}: Foundry ingredient must exist`)
      assert.equal(row.name, expected)
      assert.ok(row.image?.trim(), `${expected}: Foundry image reference must exist`)
      const part = name === 'Nidus Prime'
        ? parsed.primeSets[name]?.parts.find((item) => item.unique_name === ingredient.ItemType)
        : parsed.parts.find((item) => item.unique_name === ingredient.ItemType || item.real_unique_name === ingredient.ItemType.replace(/Component$/, 'Blueprint'))
      assert.ok(part, `${expected}: inventory part must exist`)
      assert.equal(part.name, expected)
      assert.ok(part.image?.trim(), `${expected}: inventory image reference must exist`)
      checked.push(expected)
    }
    assert.ok(checked.length > 0, `${name}: must check real component rows`)
    assert.ok(checked.some((label) => /Neuroptics$/.test(label)), `${name}: Neuroptics must be checked`)
    summary.push({ name, checked })
  }
  // Written only after every assertion succeeds, independently of reporter detail.
  fs.writeFileSync(new URL('./task18-nidus-investigation.evidence.json', import.meta.url), `${JSON.stringify(summary, null, 2)}\n`)
})
