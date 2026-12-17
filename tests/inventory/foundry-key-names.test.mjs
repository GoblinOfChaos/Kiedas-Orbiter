import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness } from '../../scripts/lib/real-data-harness.mjs'

const inventoryFile = path.join(process.env.HOME, '.local/share/kiedas-orbiter-preview/data/user/inventory.json')
const deKeysFile = path.join(process.env.HOME, '.local/share/kiedas-orbiter-preview/data/export/de/ExportKeys_en.json')
const haveRealData = fs.existsSync(inventoryFile) && fs.existsSync(deKeysFile)

// TASK-103: the Foundry's recipe name lookups used to omit the ExportKeys
// catalog, so quest/clan keys showed path-derived names ("Dojo Key") instead
// of DE's official names ("Clan Key"). These rows come from the app's real
// Foundry data path (parseInventory craftable buckets), checked against the
// official DE English PublicExport file.
test('Foundry key names match the official DE ExportKeys names', { skip: !haveRealData }, async () => {
  const { exportsBundle, dict, repo } = await loadRealHarness({ locale: 'en' })
  const { parseInventory } = await import(path.join(repo, 'src/lib/inventoryParser.js'))
  const inventory = JSON.parse(fs.readFileSync(inventoryFile, 'utf8'))
  const parsed = parseInventory(inventory, exportsBundle, dict, 'en', null)

  const deKeys = JSON.parse(fs.readFileSync(deKeysFile, 'utf8'))
  const official = new Map((deKeys.ExportKeys ?? []).filter((r) => r?.uniqueName && r?.name && !String(r.name).startsWith('/Lotus/'))
    .map((r) => [r.uniqueName, r.name]))
  assert.ok(official.size > 0, 'official ExportKeys_en.json has named records')

  const rows = [...(parsed.craftable ?? []), ...(parsed.craftable_extra ?? [])]
    .filter((row) => row?.resultType && official.has(row.resultType))
  assert.ok(rows.length >= 8, `expected the known key recipes in the Foundry, got ${rows.length}`)

  for (const row of rows) {
    const gameName = official.get(row.resultType)
    assert.equal(row.baseName, gameName, `${row.resultType} baseName`)
    assert.equal(row.bpName, gameName, `${row.resultType} bpName`)
  }

  // The specific reported case plus the other same-cause rows.
  const byResult = new Map(rows.map((row) => [row.resultType, row]))
  const expected = {
    '/Lotus/Types/Keys/DojoKey': 'Clan Key',
    '/Lotus/Types/Keys/FairyQuest/FairyQuestKeyChain': 'The Silver Grove',
    '/Lotus/Types/Keys/GolemQuest/GolemQuestKeyChainItem': 'The Jordas Precept',
    '/Lotus/Types/Keys/InfestedAladVQuest/AssassinateInfestedAladVKey': 'Mutalist Alad V Assassinate',
    '/Lotus/Types/Keys/InfestedAladVQuest/InfestedAladVQuestKeyChain': 'Patient Zero',
    '/Lotus/Types/Keys/LimboQuest/LimboQuestKeyChain': 'The Limbo Theorem',
    '/Lotus/Types/Keys/MirageQuest/MirageQuestKeyChain': 'Hidden Messages',
    '/Lotus/Types/Keys/MummyQuest/MummyQuestKeyChain': 'Sands of Inaros',
  }
  for (const [resultType, gameName] of Object.entries(expected)) {
    const row = byResult.get(resultType)
    assert.ok(row, `missing Foundry row for ${resultType}`)
    assert.equal(row.baseName, gameName, `${resultType}: app name must be the official "${gameName}"`)
  }
})
