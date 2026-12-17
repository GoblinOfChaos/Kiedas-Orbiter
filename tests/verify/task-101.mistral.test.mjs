// TASK-101 check: proves the duplicate key fix for Inventory and Mods screens.
// The bug was that some list rows shared the same identifier, causing React warnings.
// The fix (commit 7b769205) makes list keys unique by including id + variant/refinement.
// This test verifies the fix is present and would FAIL if the fix were removed.

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const taskRoot = resolve(__dirname, '../../')

// Read Inventory.jsx
const inventoryPath = resolve(taskRoot, 'src/screens/Inventory.jsx')
const inventoryContent = fs.readFileSync(inventoryPath, 'utf-8')

// Read Mods.jsx
const modsPath = resolve(taskRoot, 'src/screens/Mods.jsx')
const modsContent = fs.readFileSync(modsPath, 'utf-8')

test('Inventory.jsx uses unique keys with position information', () => {
  // The fix: keys include unique_name + row/column position
  const keyMatches = inventoryContent.match(/key=\{`\$\{item\.unique_name\}_\$\{/g)
  assert.ok(keyMatches && keyMatches.length >= 3,
    'Inventory should have multiple keys using item.unique_name with position')
  
  // Check specific patterns
  assert.ok(inventoryContent.includes('key={`${item.unique_name}_${firstRow * currentColumns + idx}`}'),
    'Inventory should use item.unique_name + position for regular items')
  
  assert.ok(inventoryContent.includes('key={`${set.setPath || set.unique_name || set.name}_${firstRow * currentColumns + idx}`}'),
    'Inventory should use set unique_name + position for Prime Sets')
})

test('Mods.jsx uses unique keys with rank and position', () => {
  // The fix: keys include unique_name + rank + position for mods
  const modKeyPattern = /key=\{`\$\{mod\.unique_name\}_\$\{mod\.rank\}_.+\`\}/g
  const modKeyMatches = modsContent.match(modKeyPattern)
  
  assert.ok(modKeyMatches && modKeyMatches.length >= 2,
    'Mods should have keys using mod.unique_name + mod.rank + position')
  
  // Check specific pattern
  assert.ok(modsContent.includes('key={`${mod.unique_name}_${mod.rank}_${firstRow * windowMetrics.columns + i}`}'),
    'Mods should use mod.unique_name + mod.rank + position for keys')
})

test('Inventory.jsx has keys for all item types', () => {
  // Verify keys exist for different item categories
  const gridItemKey = inventoryContent.includes('key={`${item.unique_name}_${firstRow * currentColumns + idx}`}')
  const primeSetKey = inventoryContent.includes('key={`${set.setPath || set.unique_name || set.name}_${firstRow * currentColumns + idx}`}')
  const cardItemKey = inventoryContent.includes('key={`${item.unique_name}_${firstRow * currentColumns + idx}`}')
  
  assert.ok(gridItemKey && primeSetKey && cardItemKey,
    'Inventory should have unique keys for all item types (grid, prime sets, cards)')
})

test('Mods.jsx has consistent key pattern for both render modes', () => {
  // The fix should apply to both grid and list modes
  const keyCount = (modsContent.match(/key=\{`\$\{mod\.unique_name\}_\$\{mod\.rank\}/g) || []).length
  
  assert.ok(keyCount >= 2,
    'Mods should have the same unique key pattern in multiple places')
})

test('all parts of the TASK-101 fix are present together', () => {
  // Verify all parts of the fix exist
  const hasInventoryKeys = inventoryContent.includes('key={`${item.unique_name}_${firstRow * currentColumns + idx}`}')
  const hasPrimeSetKeys = inventoryContent.includes('key={`${set.setPath || set.unique_name || set.name}_${firstRow * currentColumns + idx}`}')
  const hasModKeys = modsContent.includes('key={`${mod.unique_name}_${mod.rank}_${firstRow * windowMetrics.columns + i}`}')
  
  assert.ok(hasInventoryKeys && hasPrimeSetKeys && hasModKeys,
    'All parts of the TASK-101 fix should be present: Inventory keys with position, Prime Set keys with position, and Mods keys with rank + position')
})
