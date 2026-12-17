import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

// A missing language key makes the app show the raw key text as the tab name.
test('every Inventory tab name has a real English label', () => {
  const en = fs.readFileSync('src/lib/i18n/en.json', 'utf8')
  const source = fs.readFileSync('src/screens/Inventory.jsx', 'utf8')
  const keys = [...source.matchAll(/t\('(ui\.inventory\.tab_[a-z_]+)'\)/g)].map((m) => m[1])
  assert.ok(keys.includes('ui.inventory.tab_railjack'))
  for (const key of new Set(keys)) {
    assert.match(en, new RegExp(`"${key.replace(/\./g, '\\.')}":\\s*"[^"]+"`), `${key} needs an English label`)
  }
})
