import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

test('the web inspector is only a choosable extra, not always on in release builds', () => {
  const t = readFileSync(new URL('../src-tauri/Cargo.toml', import.meta.url), 'utf8')
  const tauriLine = t.split('\n').find((l) => l.startsWith('tauri = '))
  assert.doesNotMatch(tauriLine, /devtools/)
  assert.match(t, /^devtools = \["tauri\/devtools"\]$/m)
})
