import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ALLOWED_KEYS_WITH_BARO_NOTE = new Set([
  "Baro Ki'Teer Glyph",
  "Ki'Teer Tribute Glyph",
  "Prisma Kavat Glyph",
  "Prisma Kubrow Glyph",
  "Prisma Lotus Glyph",
  "Cookie Kavat Glyph",
  "Cookie Kubrow Glyph",
  "In Mah Belly Glyph",
  "Vome-Fass Glyph",
  "Void Angel Glyph",
  "Ivara In Action Glyph",
  "Excalibur Proto-Armor In Action Glyph",
  "Baruuk Doan Silhouette Glyph",
  "Voruna in Action Glyph",
  "Entrati Eye Glyph 99 99 + 1,900 Credits 1,900",
  "Corpus Glyph 70 70 + 55,000 Credits 55,000",
  "Scaldra Glyph 93 93 + 1,906 Credits 1,906",
  "Techrot Glyph 98 98 + 1,901 Credits 1,901",
  "Kuva Glyph 75 75 + 50,000 Credits 50,000",
  "Murmur Glyph 60 60 + 75,000 Credits 75,000",
  "Grineer  Glyph 75 75 + 65,000 Credits 65,000",
  "TennoCon Crt Glyph 15 15 + 1,000 Credits 1,000",
  "Ava-Clem Community Glyph TennoCon 2025 Twitch Drop 20 20 + 33,333 Credits 33,333",
  "Koumei Dice Glyph 80 80 + 55,000 Credits 55,000",
  "1999 Drippy Glyph 1 Credits 1",
  "Community Clem Comic Glyph 1 Credits 1",
  "Singing Lotus Community Glyph TennoCon 2026 Twitch Drop 20 20 + 2,026 Credits 2,026",
  "Eskhatos Ki'Teer Glyph",
])

test('acquisition_overrides.json has no Baro glyph note on non-Baro glyphs', () => {
  const overridesPath = path.resolve('src-tauri/data/assets/data/acquisition_overrides.json')
  const overrides = JSON.parse(fs.readFileSync(overridesPath, 'utf8'))

  const unexpected = []
  const scan = (obj) => {
    for (const [key, value] of Object.entries(obj)) {
      if (typeof value === 'string') {
        if (value.startsWith('These Glyphs can be purchased from Baro') && !ALLOWED_KEYS_WITH_BARO_NOTE.has(key)) {
          unexpected.push(key)
        }
      } else if (value && typeof value === 'object') {
        scan(value)
      }
    }
  }
  scan(overrides)

  assert.equal(
    unexpected.length,
    0,
    `Found ${unexpected.length} non-Baro override(s) with Baro glyph note: ${JSON.stringify(unexpected)}`,
  )
})
