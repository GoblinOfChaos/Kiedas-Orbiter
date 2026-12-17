import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const srcDir = new URL('../src-tauri/src/', import.meta.url)

function readRust(name) {
  return fs.readFileSync(new URL(name, srcDir), 'utf8')
}

test('(5) de_keys_regions.rs validate_floors checks de_count (not merged_count) against 80% of mirror', () => {
  const code = readRust('de_keys_regions.rs')
  const start = code.indexOf('fn validate_floors(')
  assert.ok(start !== -1, 'validate_floors not found')
  const end = code.indexOf('\nfn ', start + 1)
  const body = code.slice(start, end === -1 ? undefined : end)

  assert.equal(
    body.includes('merged_count * 100 < mirror_count * 80'),
    false,
    'validate_floors still checks merged_count against 80% of mirror, which can never fail'
  )
  assert.ok(
    body.includes('de_count * 100 < mirror_count * 80'),
    'validate_floors must check de_count * 100 < mirror_count * 80'
  )
})

test('(10) de_i18n.rs refresh_de_locale continues refreshing other categories when one fails', () => {
  const code = readRust('de_i18n.rs')
  const start = code.indexOf('pub async fn refresh_de_locale(')
  assert.ok(start !== -1, 'refresh_de_locale not found')
  const end = code.indexOf('\n#[cfg(test)]', start)
  const body = code.slice(start, end === -1 ? undefined : end)

  const loopStart = body.indexOf('for category in categories')
  assert.ok(loopStart !== -1, 'category loop not found in refresh_de_locale')
  const loopBody = body.slice(loopStart)

  assert.equal(
    loopBody.includes('return Err('),
    false,
    'refresh_de_locale loop still returns early on first broken category'
  )
  assert.equal(
    /index_target\([^)]*\)\s*\?/.test(loopBody) || /fetch_json\([^)]*\)\.await\s*\?/.test(loopBody),
    false,
    'refresh_de_locale loop still uses ? to abort remaining categories'
  )
})

test('(7) stale_copies.rs skips cleanup if proc_dir cannot be read', () => {
  const code = readRust('stale_copies.rs')
  const start = code.indexOf('pub fn remove_stale_copies(')
  assert.ok(start !== -1, 'remove_stale_copies not found')
  const end = code.indexOf('\n#[cfg(test)]', start)
  const body = code.slice(start, end === -1 ? undefined : end)

  assert.equal(
    body.includes('if let Ok(proc_entries) = std::fs::read_dir(proc_dir)'),
    false,
    'remove_stale_copies still falls through to deletion when read_dir(proc_dir) fails'
  )
  assert.ok(
    body.includes('let Ok(proc_entries) = std::fs::read_dir(proc_dir) else'),
    'remove_stale_copies must return early when read_dir(proc_dir) fails'
  )
})
