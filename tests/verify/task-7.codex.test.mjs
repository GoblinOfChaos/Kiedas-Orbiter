import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_DATA_DIR, makeHarness } from '../../scripts/lib/real-data-harness.mjs'

// This checks saved production settings and real-data image addresses, not
// browser enforcement, downloaded bytes, or the policy inside an installed app.
const root = fileURLToPath(new URL('../../', import.meta.url))
const read = (file) => readFileSync(path.join(root, file), 'utf8')
const json = (file) => JSON.parse(read(file))
const security = json('src-tauri/tauri.conf.json').app.security
const html = read('index.html')
const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
const inline = scripts.filter((match) => !/\bsrc\s*=/i.test(match[1]))
const scriptHash = (body) => `'sha256-${createHash('sha256').update(body).digest('base64')}'`
const localConnections = [
  "'self'", 'ipc:', 'http://ipc.localhost', 'https://ipc.localhost',
  'asset:', 'asset-cache:', 'http://asset.localhost', 'https://asset.localhost',
  'http://asset-cache.localhost', 'https://asset-cache.localhost',
]
const imageSources = [
  "'self'", 'asset:', 'asset-cache:', 'http://asset.localhost', 'https://asset.localhost',
  'http://asset-cache.localhost', 'https://asset-cache.localhost', 'data:', 'blob:',
  'https://wiki.warframe.com', 'https://cdn.warframestat.us',
  'https://browse.wf', 'https://content.warframe.com',
]

function directives(policy) {
  assert.equal(typeof policy, 'string', 'Production policy must be enabled')
  const result = new Map()
  for (const part of policy.split(';').map((value) => value.trim()).filter(Boolean)) {
    const [name, ...sources] = part.split(/\s+/)
    assert.ok(!result.has(name), `Duplicate directive: ${name}`)
    result.set(name, sources)
  }
  return result
}

function checkPolicy(policy) {
  assert.equal(inline.length, 1, 'Expected exactly the existing overlay startup script')
  const rules = directives(policy)
  const required = {
    'default-src': ["'self'", 'ipc:', 'http://ipc.localhost', 'https://ipc.localhost'],
    'script-src': ["'self'", scriptHash(inline[0][2])],
    'style-src': ["'self'", "'unsafe-inline'"],
    'style-src-elem': ["'self'", "'unsafe-inline'"],
    'style-src-attr': ["'unsafe-inline'"],
    'img-src': imageSources,
    'media-src': ["'self'", 'asset:', 'http://asset.localhost', 'https://asset.localhost', 'data:', 'blob:'],
    'font-src': ["'self'", 'data:'],
    'connect-src': localConnections,
    'worker-src': ["'self'", 'blob:'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
  }
  // Reject added script-src-elem/attr rules as well as broader existing rules.
  assert.deepEqual([...rules.keys()].sort(), Object.keys(required).sort())
  for (const [name, expected] of Object.entries(required)) {
    assert.deepEqual([...rules.get(name)].sort(), [...expected].sort(), name)
  }
}

test('TASK-7: production policy permits the required sources without broad script/network access', () => {
  checkPolicy(security.csp)
  for (const script of scripts.filter((match) => /\bsrc\s*=/i.test(match[1]))) {
    assert.match(script[1], /\bsrc\s*=\s*["']\/(?!\/)/, 'External startup scripts must be app-local')
  }
})

test('TASK-7: preview and platform settings preserve the production restrictions', () => {
  const overrides = readdirSync(path.join(root, 'src-tauri'))
    .filter((file) => /^tauri\..+\.conf\.json$/.test(file))
  assert.ok(overrides.includes('tauri.preview.conf.json'))
  for (const file of overrides) {
    const override = json(`src-tauri/${file}`).app?.security
    const policy = override && Object.hasOwn(override, 'csp') ? override.csp : security.csp
    checkPolicy(policy)
    assert.ok(!override?.dangerousDisableAssetCspModification, `${file} disables policy adjustment`)
  }
  assert.ok(!security.dangerousDisableAssetCspModification)
})

test('TASK-7: saved official game exports produce image addresses covered by img-src', (t) => {
  const dataDir = process.env.PREVIEW_DATA_DIR || DEFAULT_DATA_DIR
  const officialDir = path.join(dataDir, 'export/de')
  const exportData = {}
  const files = readdirSync(officialDir).filter((file) => /_en\.json$/.test(file))
  assert.ok(files.length > 0, 'Real official exports are required; do not silently skip')
  for (const file of files) {
    Object.assign(exportData, JSON.parse(readFileSync(path.join(officialDir, file), 'utf8')))
  }
  exportData.ExportManifest = JSON.parse(readFileSync(path.join(officialDir, 'ExportManifest.json'), 'utf8'))
  assert.ok(exportData.ExportManifest.Manifest.length > 0, 'Official image manifest is required')
  // Use the same image-address builder as the app through the read-only harness.
  const { EI } = makeHarness(exportData, { dataDir, repo: root })
  const images = Object.values(EI)
  assert.ok(images.length > 0, 'Must check real generated image addresses')
  const sources = directives(security.csp).get('img-src')
  for (const address of images) {
    const url = new URL(address)
    assert.ok(sources.includes(url.protocol) || sources.includes(url.origin),
      `Image address is outside the configured sources: ${address}`)
  }
  t.diagnostic(`Checked ${images.length} generated image addresses from ${files.length} saved official export files; no network requests made.`)
})

test('TASK-7: checks reject removal of each part of the existing fix without editing app files', () => {
  const regressions = [
    security.devCsp,
    security.csp.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"),
    security.csp.replace("script-src 'self'", "script-src 'self' 'unsafe-eval'"),
    security.csp.replace("connect-src 'self'", "connect-src 'self' http: https:"),
    security.csp.replace(scriptHash(inline[0][2]), scriptHash(inline[0][2] + '\n')),
    security.csp.replace("style-src-elem 'self' 'unsafe-inline';", ''),
    security.csp.replace(' https://browse.wf', ''),
    security.csp.replace(' https://content.warframe.com', ''),
    security.csp.replace('connect-src', 'connect-src-removed'),
  ]
  for (const [index, policy] of regressions.entries()) {
    assert.throws(() => checkPolicy(policy), assert.AssertionError, `Regression ${index + 1} was accepted`)
  }
})
