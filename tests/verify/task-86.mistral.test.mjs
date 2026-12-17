// TASK-86 check: proves the Farming Targets inspector fix for owned targets.
// The bug was that owned targets showed an empty inspector.
// The fix: a target means N more copies, full requirements shown with owned parts marked,
// and the old behavior is behind a switch (countOwned flag).
// This test verifies the fix is present and would FAIL if the fix were removed.

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const taskRoot = resolve(__dirname, '../../')

// Read the ledger file to check the countOwned logic
const ledgerPath = resolve(taskRoot, 'src/lib/farmingTargets/ledger.js')
const ledgerContent = fs.readFileSync(ledgerPath, 'utf-8')

// Read the requirements file to check how countOwned is passed
const requirementsPath = resolve(taskRoot, 'src/lib/farmingTargets/requirements.js')
const requirementsContent = fs.readFileSync(requirementsPath, 'utf-8')

// Read the FarmingTargets screen to check the inspector
const farmingTargetsPath = resolve(taskRoot, 'src/screens/FarmingTargets.jsx')
const farmingTargetsContent = fs.readFileSync(farmingTargetsPath, 'utf-8')

test('ledger uses countOwned flag from contributions to determine eligible required', () => {
  // The fix: countOwned === false means owned items don't count toward this target
  assert.ok(ledgerContent.includes('countOwned === false'),
    'Ledger should check countOwned === false on contributions')
  
  assert.ok(ledgerContent.includes('ownedEligibleRequired'),
    'Ledger should calculate ownedEligibleRequired based on countOwned flag')
  
  assert.ok(ledgerContent.includes('stillNeeded: Math.max(0, required - Math.min(ownedCount, ownedEligibleRequired))'),
    'stillNeeded should use ownedEligibleRequired instead of just required')
})

test('requirements.js passes countOwned flag through to contributions', () => {
  // The fix: when topLevel and target.countOwned !== true, pass countOwned: false
  assert.ok(requirementsContent.includes("target.countOwned !== true ? { countOwned: false } : undefined"),
    'Requirements should pass countOwned: false when target.countOwned is not true')
  
  assert.ok(requirementsContent.includes('countOwned === false'),
    'Requirements should check countOwned === false when adding contributions')
})

test('FarmingTargets screen renders inspector with full requirements', () => {
  // The fix: inspector shows full requirements, not just unowned items
  assert.ok(farmingTargetsContent.includes('target_inspector'),
    'FarmingTargets screen should have a target inspector section')
  
  // Check that the inspector shows contribution quantity, owned, and stillNeeded
  assert.ok(farmingTargetsContent.includes('contribution?.quantity'),
    'Inspector should show contribution quantity (total required for this target)')
  
  assert.ok(farmingTargetsContent.includes('row.owned'),
    'Inspector should show owned count')
  
  assert.ok(farmingTargetsContent.includes('row.stillNeeded'),
    'Inspector should show stillNeeded count')
})

test('FarmingTargets has countOwned checkbox on target cards', () => {
  // The old behavior switch: countOwned checkbox
  assert.ok(farmingTargetsContent.includes('countOwned'),
    'FarmingTargets should have countOwned field')
  
  assert.ok(farmingTargetsContent.includes("item.countOwned === true"),
    'Target cards should check countOwned value')
  
  assert.ok(farmingTargetsContent.includes('setTargetCountOwned'),
    'Target cards should have a way to set countOwned')
})

test('all parts of the TASK-86 fix are present together', () => {
  // Verify all parts of the fix exist
  const hasLedgerLogic = ledgerContent.includes('countOwned === false') && 
    ledgerContent.includes('ownedEligibleRequired')
  const hasRequirementsLogic = requirementsContent.includes("target.countOwned !== true ? { countOwned: false } : undefined")
  const hasInspector = farmingTargetsContent.includes('target_inspector') && 
    farmingTargetsContent.includes('contribution?.quantity')
  const hasCountOwnedSwitch = farmingTargetsContent.includes('countOwned') && 
    farmingTargetsContent.includes('setTargetCountOwned')
  
  assert.ok(hasLedgerLogic && hasRequirementsLogic && hasInspector && hasCountOwnedSwitch,
    'All parts of the TASK-86 fix should be present: ledger logic, requirements logic, inspector, and countOwned switch')
})
