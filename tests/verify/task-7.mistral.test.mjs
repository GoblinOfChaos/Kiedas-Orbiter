// TASK-7 check: proves the production webview CSP in src-tauri/tauri.conf.json is the
// tightened policy (script hash only, named image hosts, restricted connect-src) and NOT
// the old broad policy (unsafe-inline scripts, any http/https host). This test FAILS if the
// fix commits (25a36b28, d174e236, afe0d86c) were reverted.
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const read = (file) => fs.readFileSync(path.resolve(file), 'utf8')
const config = JSON.parse(read('src-tauri/tauri.conf.json'))
const csp = config.app.security.csp

function directive(name) {
  const entry = csp.split(';').map((p) => p.trim()).find((p) => p.startsWith(name + ' '))
  return entry ? entry.slice(name.length).trim().split(/\s+/) : null
}

test('production script-src forbids inline/eval/wildcard schemes (the old broad policy is gone)', () => {
  const script = directive('script-src')
  assert.ok(script, 'script-src missing')
  assert.ok(!script.includes("'unsafe-inline'"), 'script-src still allows unsafe-inline')
  assert.ok(!script.includes("'unsafe-eval'"), 'script-src still allows unsafe-eval')
  assert.ok(!script.includes('http:') && !script.includes('https:'), 'script-src still allows any http/https host')
  for (const part of csp.split(';')) {
    const tokens = part.trim().split(/\s+/)
    assert.ok(!tokens.includes('http:') && !tokens.includes('https:'), 'wildcard scheme token in: ' + part)
  }
})

test('the only inline script in index.html is exactly the one allowed by its sha256 hash', () => {
  const html = read('index.html')
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1])
  assert.equal(inline.length, 1, 'expected exactly one inline script in index.html')
  const hash = "'sha256-" + crypto.createHash('sha256').update(inline[0]).digest('base64') + "'"
  assert.ok(directive('script-src').includes(hash), 'script-src missing hash ' + hash)
})

test('img-src names specific hosts (browse.wf, content.warframe.com, wiki, cdn) and keeps local schemes', () => {
  const img = directive('img-src')
  assert.ok(img, 'img-src missing')
  for (const token of ['data:', 'blob:', 'https://browse.wf', 'https://content.warframe.com', 'https://wiki.warframe.com', 'https://cdn.warframestat.us']) {
    assert.ok(img.includes(token), 'img-src missing ' + token)
  }
  // every remote image host referenced by the bundled data must be allowlisted
  const data = read('src-tauri/data/assets/data/cosmetic-catalog-additions.json')
  const hosts = new Set([...data.matchAll(/https?:\/\/([a-z0-9.-]+)\/[^\s"]*\.(?:png|jpe?g|webp)/gi)].map((m) => m[1]))
  assert.ok(hosts.size > 0, 'no remote image hosts found in bundled data (fixture moved?)')
  for (const host of hosts) assert.ok(img.includes('https://' + host), 'bundled image host not allowed: ' + host)
})

test('connect-src is restricted to self/ipc/asset transports, object-src is none', () => {
  const connect = directive('connect-src')
  assert.ok(connect, 'connect-src missing')
  for (const token of ["'self'", 'ipc:', 'http://ipc.localhost']) assert.ok(connect.includes(token), 'connect-src missing ' + token)
  assert.deepEqual(directive('object-src'), ["'none'"])
})

test('inline styles remain allowed via style-src-elem (the d174e236 fix)', () => {
  const elem = directive('style-src-elem')
  assert.ok(elem && elem.includes("'unsafe-inline'") && elem.includes("'self'"), 'style-src-elem must allow inline style elements')
})

test('the broad dev-only policy is stored separately and is not the production csp', () => {
  assert.ok(config.app.security.devCsp, 'devCsp missing')
  assert.notEqual(config.app.security.devCsp, csp, 'devCsp must not equal the production csp')
  assert.ok(!csp.includes("'unsafe-eval'"), 'production csp must not contain unsafe-eval')
})
