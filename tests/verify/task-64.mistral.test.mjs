// TASK-64 check: proves the "Grade Rivens" hotkey action label is localized - the
// Settings hotkeys list renders it via t('settings.hotkey_action_grade_rivens'), and the
// German locale carries "Rivens bewerten" (de.json:1538) while English has "Grade Rivens".
// FAILS if the key is removed from any locale or the Settings row stops using t().
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const read = (file) => fs.readFileSync(path.resolve(file), 'utf8')
const key = 'settings.hotkey_action_grade_rivens'

test('Settings renders the grade-rivens hotkey action through the translation function', () => {
  const settings = read('src/screens/Settings.jsx')
  assert.ok(settings.includes("t('" + key + "')"), 'Settings.jsx must use t(\'' + key + '\') for the action label')
  assert.ok(settings.includes("id: 'grade_rivens'"), 'the grade_rivens action row must exist')
})

test('German locale defines the label as "Rivens bewerten", English as "Grade Rivens"', () => {
  const de = JSON.parse(read('src/lib/i18n/de.json'))
  const en = JSON.parse(read('src/lib/i18n/en.json'))
  assert.equal(de.ui[key], 'Rivens bewerten')
  assert.equal(en.ui[key], 'Grade Rivens')
})

test('every locale defines the key with a non-empty, non-key value', () => {
  const dir = path.resolve('src/lib/i18n')
  const locales = fs.readdirSync(dir).filter((f) => f.endsWith('.json'))
  for (const file of locales) {
    const data = JSON.parse(read(path.join('src/lib/i18n', file)))
    const value = data.ui && data.ui[key]
    assert.ok(typeof value === 'string' && value.trim().length > 0, file + ' missing/empty ' + key)
    assert.notEqual(value, key, file + ' falls back to the raw key')
  }
  console.log('[task-64] locales with the key:', locales.length)
})
