// TASK-13 check: proves the "ROATS OBLIVION" dashboard label fix is in place.
// The boss section of the Dashboard must render the translation key
// ui.dashboard.roathe_oblivion, and every locale must define it with a real
// (non-empty, non-key) value; English must read exactly "Roathe's Oblivion".
// FAILS if the key is missing from any locale (t() would fall back to the raw key)
// or if the broken "ROATS" string is still anywhere in the UI source.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const read = (file) => fs.readFileSync(path.resolve(file), 'utf8')
const key = 'ui.dashboard.roathe_oblivion'

test('Dashboard.jsx renders the roathe_oblivion translation key for the boss label', () => {
  const dashboard = read('src/screens/Dashboard.jsx')
  assert.ok(dashboard.includes("t('" + key + "')"), 'Dashboard.jsx must render t(\'' + key + '\')')
})

test('English locale defines the fixed label "Roathe\'s Oblivion" (not ROATS OBLIVION)', () => {
  const en = JSON.parse(read('src/lib/i18n/en.json'))
  assert.equal(en.ui[key], "Roathe's Oblivion")
  const de = JSON.parse(read('src/lib/i18n/de.json'))
  assert.equal(de.ui[key], 'Roathes Vergessen')
})

test('every locale file defines the key with a non-empty value', () => {
  const dir = path.resolve('src/lib/i18n')
  const locales = fs.readdirSync(dir).filter((f) => f.endsWith('.json'))
  assert.ok(locales.length >= 13, 'expected at least 13 locale files, found ' + locales.length)
  for (const file of locales) {
    const data = JSON.parse(read(path.join('src/lib/i18n', file)))
    const value = data.ui && data.ui[key]
    assert.ok(typeof value === 'string' && value.trim().length > 0, file + ' missing/empty ' + key)
    assert.notEqual(value, key, file + ' still falls back to the raw key')
  }
})

test('no broken "ROATS" string remains anywhere in the app source or locales', () => {
  const files = ['src/screens/Dashboard.jsx', ...fs.readdirSync(path.resolve('src/lib/i18n')).filter((f) => f.endsWith('.json')).map((f) => 'src/lib/i18n/' + f)]
  for (const file of files) {
    assert.ok(!/roats/i.test(read(file)), file + ' still contains "ROATS"')
  }
})
