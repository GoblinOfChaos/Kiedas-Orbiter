#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const VENDOR_RENAMES = {
  Market: 'In-Game Market',
  'Release Vestigial Motes': 'Release Vestigal Motes',
}

function compareStrings(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

function extractOfferingItemName(offering) {
  if (Array.isArray(offering)) {
    return typeof offering[0] === 'string' ? offering[0] : null
  }
  if (offering && typeof offering === 'object') {
    return typeof offering['1'] === 'string' ? offering['1'] : null
  }
  return null
}

function buildWikiView(wikiVendors) {
  const wikiView = new Map()
  if (!wikiVendors || typeof wikiVendors !== 'object') return wikiView

  for (const [vendorName, vendorData] of Object.entries(wikiVendors)) {
    if (!vendorData || !Array.isArray(vendorData.Offerings)) continue
    const renamedVendor = VENDOR_RENAMES[vendorName] ?? vendorName
    for (const offering of vendorData.Offerings) {
      const itemName = extractOfferingItemName(offering)
      if (!itemName || !itemName.trim()) continue
      let vendors = wikiView.get(itemName)
      if (!vendors) {
        vendors = new Set()
        wikiView.set(itemName, vendors)
      }
      vendors.add(renamedVendor)
    }
  }
  return wikiView
}

export function mergeVendors(wikiVendors, existing) {
  const safeExisting = existing && typeof existing === 'object' ? existing : {}
  const wikiView = buildWikiView(wikiVendors)

  const result = {}
  const addedItems = []
  const addedVendors = []
  const heldNotOnWiki = []

  for (const [item, rawVendors] of Object.entries(safeExisting)) {
    const existingList = Array.isArray(rawVendors) ? [...rawVendors] : []
    result[item] = existingList

    const wikiSet = wikiView.get(item)
    const held = existingList.filter((vendor) => !wikiSet || !wikiSet.has(vendor))
    if (held.length > 0) {
      heldNotOnWiki.push({ item, vendors: held })
    }

    if (wikiSet) {
      const existingSet = new Set(existingList)
      const missing = [...wikiSet].filter((vendor) => !existingSet.has(vendor)).sort(compareStrings)
      if (missing.length > 0) {
        result[item].push(...missing)
        addedVendors.push({ item, vendors: missing })
      }
    }
  }

  const newItemNames = [...wikiView.keys()]
    .filter((item) => !Object.hasOwn(safeExisting, item))
    .sort(compareStrings)

  for (const item of newItemNames) {
    const vendors = [...wikiView.get(item)].sort(compareStrings)
    result[item] = vendors
    addedItems.push({ item, vendors: [...vendors] })
  }

  addedItems.sort((a, b) => compareStrings(a.item, b.item))
  addedVendors.sort((a, b) => compareStrings(a.item, b.item))
  heldNotOnWiki.sort((a, b) => compareStrings(a.item, b.item))

  return {
    result,
    report: {
      addedItems,
      addedVendors,
      heldNotOnWiki,
    },
  }
}

function formatSummary(report) {
  const added = report.addedItems.length
  const updated = report.addedVendors.length
  const held = report.heldNotOnWiki.length
  const itemWord = (n) => (n === 1 ? 'item' : 'items')
  return `${added} ${itemWord(added)} added, ${updated} ${itemWord(updated)} got a new seller, ${held} ${itemWord(held)} kept that the wiki page does not list`
}

function main() {
  const args = process.argv.slice(2)
  if (args.length !== 4) {
    console.error('Usage: node scripts/build-wiki-vendors-acquisition.mjs WIKI_JSON EXISTING_JSON OUT_JSON REPORT_JSON')
    process.exit(1)
  }

  const [wikiPath, existingPath, outPath, reportPath] = args
  const wikiRaw = JSON.parse(fs.readFileSync(wikiPath, 'utf8'))
  const wikiVendors = wikiRaw && typeof wikiRaw === 'object' && 'Vendors' in wikiRaw ? wikiRaw.Vendors : wikiRaw
  const existing = JSON.parse(fs.readFileSync(existingPath, 'utf8'))

  const { result, report } = mergeVendors(wikiVendors, existing)
  const reportOut = {
    summary: formatSummary(report),
    ...report,
  }

  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true })
  fs.mkdirSync(path.dirname(path.resolve(reportPath)), { recursive: true })
  fs.writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8')
  fs.writeFileSync(reportPath, `${JSON.stringify(reportOut, null, 2)}\n`, 'utf8')
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  main()
}
