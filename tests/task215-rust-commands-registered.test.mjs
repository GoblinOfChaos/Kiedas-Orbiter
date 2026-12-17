import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const src = new URL('../src-tauri/src/', import.meta.url)
const main = fs.readFileSync(new URL('main.rs', src), 'utf8')
const baseline = fs.readFileSync(new URL('../tests/rust-command-names.txt', import.meta.url), 'utf8').trim().split('\n')

const start = main.indexOf('tauri::generate_handler![')
const registered = main
  .slice(start + 'tauri::generate_handler!['.length, main.indexOf(']', start))
  .replace(/\/\/[^\n]*/g, '')
  .split(',').map((x) => x.trim()).filter(Boolean)
  .map((x) => x.split('::').pop())

test('all 111 commands are still registered, none added or lost', () => {
  assert.equal(new Set(registered).size, registered.length, 'a command is listed twice')
  assert.deepEqual([...registered].sort(), [...baseline].sort())
  assert.equal(baseline.length, 111)
})

test('every command function in the Rust files is on the registered list', () => {
  const missing = []
  for (const f of fs.readdirSync(src).filter((n) => n.endsWith('.rs'))) {
    const t = fs.readFileSync(new URL(f, src), 'utf8')
    for (const m of t.matchAll(/#\[tauri::command\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([a-z]+\))?\s+)?(?:async\s+)?fn\s+(\w+)/g)) {
      if (!registered.includes(m[1])) missing.push(`${f}:${m[1]}`)
    }
  }
  assert.deepEqual(missing, [])
})

test('no Rust file in the split is over 1,500 lines (main.rs is checked separately once the split is done)', () => {
  const big = fs.readdirSync(src).filter((n) => n.endsWith('.rs') && n !== 'main.rs')
    .map((n) => [n, fs.readFileSync(new URL(n, src), 'utf8').split('\n').length])
    .filter(([, n]) => n > 1500)
  // log_scanner.rs (1575), ocr.rs (1938) were already over before this phase; listed, not hidden
  assert.deepEqual(big.map(([n]) => n).sort(), ['log_scanner.rs', 'ocr.rs'])
})
