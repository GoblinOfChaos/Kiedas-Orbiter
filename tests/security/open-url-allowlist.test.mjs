import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const read = (file) => fs.readFileSync(path.resolve(file), 'utf8')

function extractRustAllowedDomains(mainRs) {
  const match = mainRs.match(/const\s+OPEN_URL_ALLOWED_DOMAINS\s*:\s*&\[&str\]\s*=\s*&\[([\s\S]*?)\];/)
  assert.ok(match, 'Expected OPEN_URL_ALLOWED_DOMAINS constant in src-tauri/src/main.rs')
  return [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1].toLowerCase())
}

function isHostAllowed(host, allowedDomains) {
  const h = host.toLowerCase()
  return allowedDomains.some((domain) => h === domain || h.endsWith('.' + domain))
}

test('open_url validates links before opening them', () => {
  const mainRs = read('src-tauri/src/main.rs')
  const fnMatch = mainRs.match(/async fn open_url\b[\s\S]*?\{([\s\S]*?)\n\}/)
  assert.ok(fnMatch, 'Could not locate async fn open_url in src-tauri/src/main.rs')
  const firstNonCommentLine = fnMatch[1]
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('//'))
  assert.ok(
    firstNonCommentLine && firstNonCommentLine.includes('validate_open_url(&url)?'),
    `open_url must call validate_open_url(&url)? first thing, got: ${firstNonCommentLine}`
  )
})

test('every link in About.jsx is covered by OPEN_URL_ALLOWED_DOMAINS in main.rs', () => {
  const mainRs = read('src-tauri/src/main.rs')
  const allowedDomains = extractRustAllowedDomains(mainRs)
  assert.ok(allowedDomains.length > 0, 'OPEN_URL_ALLOWED_DOMAINS must not be empty')

  const aboutJsx = read('src/screens/About.jsx')
  const urls = [...aboutJsx.matchAll(/https?:\/\/[^'"`\s)]+/g)].map((m) => m[0])
  assert.ok(urls.length > 0, 'Expected at least one URL in src/screens/About.jsx')

  const bad = []
  for (const raw of urls) {
    const u = new URL(raw)
    if (u.protocol !== 'https:' || !isHostAllowed(u.hostname, allowedDomains)) {
      bad.push(raw)
    }
  }
  assert.equal(bad.length, 0, 'Uncovered About.jsx links (first 5): ' + JSON.stringify(bad.slice(0, 5)))
})
