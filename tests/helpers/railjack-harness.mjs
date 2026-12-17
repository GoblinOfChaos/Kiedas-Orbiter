import fs from 'node:fs'
import path from 'node:path'
import { loadRealHarness, makeHarness, DEFAULT_DATA_DIR } from '../../scripts/lib/real-data-harness.mjs'
import { loadRailjackWeapons } from '../../src/lib/railjack.js'

// The player's saved mirror has not been refreshed by the new Rust code yet.
// Reuse the app's cached-DE loader in memory; never rewrite the saved files.
export async function loadRailjackHarness(options = {}) {
  const harness = await loadRealHarness(options)
  const dataDir = options.dataDir || DEFAULT_DATA_DIR
  const exportsBundle = await loadRailjackWeapons(harness.exportsBundle, (relative) =>
    fs.readFileSync(path.join(dataDir, relative.replace(/^data\//, ''))))
  return makeHarness(exportsBundle, { dataDir, repo: harness.repo, sourceDictLocale: harness.sourceDictLocale })
}
