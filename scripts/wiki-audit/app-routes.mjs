import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
const REPO=new URL('../..', import.meta.url).pathname.replace(/\/$/, '')
const { applyMerges } = await import(REPO+'/scripts/de-export/apply-merges.mjs')
const { loadRealHarness } = await import(REPO+'/scripts/lib/real-data-harness.mjs')
const { discoverSubjects } = await import(REPO+'/scripts/item-completeness.mjs')
const { buildDropIndex } = await import(REPO+'/src/lib/dropsParser.js')
const A = await import(REPO+'/src/lib/acquisitionInfo.js')
const { loadAcquisitionData } = await import(REPO+'/src/lib/acquisitionData.js')
const B = await import(REPO+'/src/lib/sourceLabel.js')
const root = await fs.mkdtemp(path.join(os.tmpdir(),'acq-'))
const merged = await applyMerges({ dataDir: process.env.PREVIEW_DATA_DIR, out: root, cacheDir: process.env.KIEDAS_DE_EXPORT_CACHE })
if (process.env.DE_DROPS) await fs.copyFile(process.env.DE_DROPS, path.join(merged.exportDir, 'DropsAll.json'))
const harness = await loadRealHarness({ exportDir: merged.exportDir, dataDir: root })
await loadAcquisitionData()
const ex = harness.exportsBundle
const dropIndex = buildDropIndex(ex)
const idx = A.buildAllAcquisitionIndexes(ex)
const recipeIndex = A.buildRecipeResultIndex(ex)
const subjects = discoverSubjects(harness)
// The real screens pass the acquisition_overrides.json file (src/screens/Relics.jsx,
// Inventory.jsx, Mods.jsx and FarmingTargets.jsx all read
// data/assets/data/acquisition_overrides.json and hand it to getAcquisitionInfo as
// the overrides argument) - not the old warframe-items-acquisition.json
// (exports.AcquisitionItems) this script used to pass.
const overridesData = ex.AcquisitionOverrides || {}
// Vaulted relics have no drop rows in the current app logic. The Relics screen and
// the acquisition drawers then render one fixed note instead of a source list
// (src/lib/i18n/en.json key acquisition_drawer.vaulted_no_source). Read the exact
// sentence from the app's own English locale instead of re-wording it here.
const VAULTED_NOTE_LOCALE_KEY = 'acquisition_drawer.vaulted_no_source'
let vaultedNote = 'This relic is vaulted and has no active acquisition source.'
try { vaultedNote = JSON.parse(await fs.readFile(REPO+'/src/lib/i18n/en.json', 'utf8'))[VAULTED_NOTE_LOCALE_KEY] || vaultedNote } catch { /* keep fallback */ }
// The relic drawers look relics up under their catalog display name, which is the
// base relic name plus " Relic" ("Axi A8 Relic"), never under the refinement-graded
// row name ("Axi A8 Intact", src/screens/Relics.jsx line 238: item.name). Structured
// lookups that key on the display name (Baro, Market, TennoGen, ...) only match the
// catalog form, so feed getAcquisitionInfo the same name the screens feed it.
const RELIC_REFINEMENT_RE = /\s+(?:Intact|Exceptional|Flawless|Radiant)$/i
const appDisplayName = (subject) => {
  if (subject.category !== 'relics') return subject.name
  const base = RELIC_REFINEMENT_RE.test(subject.name) ? subject.name.replace(RELIC_REFINEMENT_RE, '') : subject.name
  return / relic$/i.test(base) ? base : `${base} Relic`
}
const out = {}
const outFile = process.env.OUT
for (const s of subjects) { const nm = s.name
  try {
  const r = A.getAcquisitionInfo(s.uniqueName, appDisplayName(s), dropIndex, overridesData, recipeIndex,
    idx.marketIndex, idx.bundleIndex, idx.syndicateIndex, idx.wikiSigilIndex, idx.wikiVendorIndex, idx.wikiTennoGenIndex, idx.wikiBaroIndex,
    idx.exportVendorIndex, idx.alwaysAvailableIndex, idx.glyphSupplementIndex, idx.wikiBlueprintIndex, idx.wikiResearchIndex, idx.relicStateIndex,
    idx.wikiResourceIndex, idx.wikiPageAcquisitionIndex, idx.wikiAcquisitionStatusIndex, idx.exaltedWeaponIndex, idx.exportComponentIndex)
  // Every acquisition-drawer row gets a visible label in the app: sources
  // without a ready-made sentence are labelled through the shared factual
  // place chain (src/lib/sourceLabel.js, used by getSourceLabel's fallback in
  // src/lib/acquisitionDrawerContract.js). Without this, structured rows such
  // as the Baro row injected by dropsParser.js (dropsParser.js:564, which
  // carries its text in syndicateName/place rather than text) were written as
  // blank rows and the audit read them as unresearched.
  let sources = r.sources.map(x=>({type:x.type,
    text: (x.text && String(x.text).trim()) || (x.type !== 'unresearched' ? B.sourceLabel(x) : ''),
    location:x.location, relic:x.relicName || x.relicManifest, chance:x.chance, rarity:x.rarity, source:x.source}))
  // Vaulted relics: the current acquisition model returns no sources at all for
  // them and the Relics screen/drawers explain the vault state in their place.
  // Record that same sentence so the audit sees the app's real answer instead of
  // inventing a drop route, and so pre-2015 wording like the old "Vaulted relic"
  // row is not misread as today's behavior.
  if (s.category === 'relics' && r.vaulted === true && sources.length === 0) {
    sources = [{ type: 'non-drop', text: vaultedNote, source: 'Relic vault state (DE ExportRelics)' }]
  }
  out[s.uniqueName] = { name: nm, category: s.category, sources }
  } catch (e) { out[s.uniqueName] = { name: nm, error: String(e.message).slice(0,120) } }
}
await fs.writeFile(outFile, JSON.stringify(out))
await fs.rm(root,{recursive:true,force:true})
