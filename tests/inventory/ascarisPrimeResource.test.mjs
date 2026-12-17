import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'

// TASK-37: a "Ascaris Prime" resource was suspected to be a placeholder. DE's
// own export contains a real resource record for it, so the catalog entry is
// legitimate. Pin that record so the claim stays closed with evidence.
const exportDir = path.join(DEFAULT_DATA_DIR, 'export')
const haveRealData = fs.existsSync(exportDir)

test('real DE export: Ascaris Prime is a genuine resource record, not a placeholder', { skip: !haveRealData }, async () => {
  const { exportsBundle, dict, repo } = await loadRealHarness({ locale: 'en' })
  const res = exportsBundle.ExportResources || {}
  const entry = res['/Lotus/Types/Gameplay/Tau/Resources/TwelveBossResourcePrimesItem']
  assert.ok(entry, 'DE ExportResources must contain the Ascaris Prime resource')
  assert.equal(dict?.[entry.name] ?? entry.name, 'Ascaris Prime')
  assert.ok((dict?.[entry.description] ?? '').length > 0, 'resource must have a real description')

  // related real records prove the name is an established game term
  assert.equal(dict?.['/Lotus/Language/Items/VorBoltRemover'], 'Ascaris Negator')

  // and the app's catalog resolves it by name like any other resource
  const { parseInventory } = await import(path.join(repo, 'src/lib/inventoryParser.js'))
  const parsed = parseInventory({}, exportsBundle, dict, 'en', null)
  const row = (parsed.resources || []).find((r) => r.name === 'Ascaris Prime')
  assert.ok(row, 'Ascaris Prime must appear in the parsed resource catalog')
  assert.equal(row.unique_name, '/Lotus/Types/Gameplay/Tau/Resources/TwelveBossResourcePrimesItem')
})
