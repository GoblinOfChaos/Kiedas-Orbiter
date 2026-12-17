import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8')

test('the old mod-values file is gone and nothing loads it', () => {
  assert.equal(fs.existsSync(new URL('../src-tauri/data/assets/data/ExportUpgrades_fixed.json', import.meta.url)), false)
  assert.doesNotMatch(read('src/contexts/MirroredMonitoringProvider.jsx'), /ExportUpgrades_fixed/)
  assert.doesNotMatch(read('src/lib/inventoryParser.js'), /ExportUpgradesFixed/)
})

test('the overlay loading route loads the game upgrades file for English too', () => {
  const rs = read('src-tauri/src/main.rs')
  const start = rs.indexOf('fn load_all_exports_inner')
  const from = rs.indexOf('Load locale-specific ExportUpgrades', start)
  const block = rs.slice(from, rs.indexOf('for category in crate::de_i18n::DE_LOCALE_CATEGORIES', from))
  const beforeBranch = block.slice(0, block.lastIndexOf('if locale != "en" {'))
  assert.match(rs.slice(from, from + 1200), /ExportUpgradesLocalized/)
  // the upgrades block must not sit inside the non-English-only branch
  assert.match(beforeBranch, /ExportUpgradesLocalized/)
  assert.doesNotMatch(beforeBranch, /if locale != "en"/)
})
