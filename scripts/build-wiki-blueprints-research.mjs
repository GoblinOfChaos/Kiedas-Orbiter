#!/usr/bin/env node
// Rebuilds the saved blueprint and clan-research data files from the wiki's
// module JSON pages (already downloaded by the wiki updater).
//
// Env:
//   WIKI_ROOT  root folder that holds wiki_xml_export (required)
//   OUT_DIR    output folder (default: src-tauri/data/assets/data under the current folder)

import fs from 'node:fs'
import path from 'node:path'

const MIN_BLUEPRINTS = 100
const MIN_RESEARCH = 100

function fail(message) {
  console.log(message)
  process.exit(1)
}

function readJsonObject(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function cleanName(name) {
  return typeof name === 'string' ? name.trim() : ''
}

function buildBlueprints(section) {
  const out = {}
  for (const key of Object.keys(section)) {
    const entry = section[key]
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    if (!Array.isArray(entry.Parts)) continue
    const parts = []
    for (const part of entry.Parts) {
      const name = cleanName(part && part.Name)
      if (!name) continue
      parts.push({
        name,
        count: (part && part.Count != null) ? part.Count : 1,
        type: (part && typeof part.Type === 'string') ? part.Type : null,
      })
    }
    out[key] = {
      name: cleanName(entry.Name) || `${key} Blueprint`,
      blueprintCost: entry.BPCost != null ? entry.BPCost : null,
      buildCost: entry.Credits != null ? entry.Credits : null,
      marketCost: entry.MarketCost != null ? entry.MarketCost : null,
      buildTime: entry.Time != null ? entry.Time : null,
      rushCost: entry.Rush != null ? entry.Rush : null,
      parts,
    }
  }
  return out
}

function buildResearch(section, labs) {
  const out = {}
  for (const key of Object.keys(section)) {
    const entry = section[key]
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const labRef = typeof entry.Lab === 'string' ? entry.Lab : ''
    const labNameFromLabs = labRef && labs && labs[labRef] && typeof labs[labRef] === 'object'
      ? cleanName(labs[labRef].Name)
      : ''
    const resources = []
    for (const res of Array.isArray(entry.Resources) ? entry.Resources : []) {
      const name = cleanName(res && res.Name)
      if (!name) continue
      resources.push({ name, count: (res && res.Count != null) ? res.Count : 1 })
    }
    out[key] = {
      lab: labNameFromLabs || labRef || null,
      credits: entry.Credits != null ? entry.Credits : null,
      time: entry.Time != null ? entry.Time : null,
      affinity: entry.Affinity != null ? entry.Affinity : null,
      prereq: entry.Prereq != null ? entry.Prereq : null,
      resources,
    }
  }
  return out
}

const wikiRoot = process.env.WIKI_ROOT
if (!wikiRoot) {
  fail('No wiki folder was given: set WIKI_ROOT to the folder that holds the wiki_xml_export folder.')
}

const moduleDir = path.join(wikiRoot, 'wiki_xml_export', 'module-json')
const blueprintsFile = path.join(moduleDir, 'Module_Blueprints_data.json')
const researchFile = path.join(moduleDir, 'Module_Research_data.json')

const blueprintsData = fs.existsSync(blueprintsFile) ? readJsonObject(blueprintsFile) : null
if (!blueprintsData) {
  fail('The wiki blueprints page data is missing or not valid JSON, so nothing was written.')
}
const researchData = fs.existsSync(researchFile) ? readJsonObject(researchFile) : null
if (!researchData) {
  fail('The wiki research page data is missing or not valid JSON, so nothing was written.')
}
if (!blueprintsData.Blueprints || typeof blueprintsData.Blueprints !== 'object' || Array.isArray(blueprintsData.Blueprints)) {
  fail('The wiki blueprints page data has no blueprints section, so nothing was written.')
}
if (!researchData.Research || typeof researchData.Research !== 'object' || Array.isArray(researchData.Research)) {
  fail('The wiki research page data has no research section, so nothing was written.')
}

const blueprints = buildBlueprints(blueprintsData.Blueprints)
const suitsSection = blueprintsData.Suits
const suits = suitsSection && typeof suitsSection === 'object' && !Array.isArray(suitsSection)
  ? buildBlueprints(suitsSection) : {}
let clashes = 0
for (const [key, entry] of Object.entries(suits)) {
  if (Object.hasOwn(blueprints, key)) clashes++
  else blueprints[key] = entry
}
const research = buildResearch(researchData.Research, researchData.Labs)

if (Object.keys(blueprints).length < MIN_BLUEPRINTS) {
  fail(`Only ${Object.keys(blueprints).length} buildable blueprints were found (at least ${MIN_BLUEPRINTS} are needed), so nothing was written.`)
}
if (Object.keys(research).length < MIN_RESEARCH) {
  fail(`Only ${Object.keys(research).length} research entries were found (at least ${MIN_RESEARCH} are needed), so nothing was written.`)
}

const outDir = process.env.OUT_DIR || path.join(process.cwd(), 'src-tauri', 'data', 'assets', 'data')
fs.mkdirSync(outDir, { recursive: true })

const blueprintsOutPath = path.join(outDir, 'wiki-blueprints-acquisition.json')
const researchOutPath = path.join(outDir, 'wiki-research-acquisition.json')
const tmpBlueprintsPath = `${blueprintsOutPath}.tmp`
const tmpResearchPath = `${researchOutPath}.tmp`

if (fs.existsSync(blueprintsOutPath)) {
  const oldBlueprints = readJsonObject(blueprintsOutPath)
  if (!oldBlueprints) fail('The existing blueprints output is not valid JSON, so nothing was written.')
  for (const [key, entry] of Object.entries(oldBlueprints)) {
    if (!Object.hasOwn(blueprints, key)) blueprints[key] = entry
  }
}

fs.writeFileSync(tmpBlueprintsPath, `${JSON.stringify(blueprints, null, 2)}\n`)
fs.writeFileSync(tmpResearchPath, `${JSON.stringify(research, null, 2)}\n`)
fs.renameSync(tmpBlueprintsPath, blueprintsOutPath)
fs.renameSync(tmpResearchPath, researchOutPath)

console.log(`Blueprints: ${Object.keys(blueprints).length}, research entries: ${Object.keys(research).length}. clashes: ${clashes}.`)
