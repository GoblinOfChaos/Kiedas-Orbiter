import fs from 'node:fs'
import readline from 'node:readline'

export const xmlPagesFile = new URL('file:///home/jedwards/kiedas-orbiter/wiki_store/pages.jsonl')

export function rawSections(wikitext) {
  const headings = [...wikitext.matchAll(/^(={2,6})\s*([^=\n]+?)\s*\1\s*$/gm)]
  return headings.map((match, index) => ({
    heading: match[2], level: match[1].length,
    text: wikitext.slice(match.index + match[0].length, headings[index + 1]?.index ?? wikitext.length),
  }))
}

export async function readXmlPages(file = xmlPagesFile) {
  const pages = new Map()
  const lines = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })
  for await (const line of lines) {
    if (!line.trim()) continue
    const page = JSON.parse(line)
    pages.set(page.title, page)
  }
  return pages
}

// Keep wikitext untouched: it is already decoded by the XML conversion.
// Rendered DropLocations tables cannot be inferred from {{DropLocations}}.
export function resourceInputsFromPages(pages) {
  const result = {}
  const categoryPages = new Set(['Beacons (Prosecutor)', 'Helminth', 'Codex/ObjectList', 'Dirac', 'Entrati Family Tokens', 'Extractor', 'Fishing', 'Mining', 'Pigment', 'Plants', 'Region Resource', 'Resources', 'Attack Drone'])
  for (const [title, page] of pages) {
    if (page.ns !== 0 || (!categoryPages.has(title) && !/\{\{\s*ResourceInfobox\b/i.test(page.wikitext))) continue
    result[title] = {
      url: `https://wiki.warframe.com/w/${encodeURIComponent(title.replaceAll(' ', '_'))}`,
      revid: null,
      timestamp: page.timestamp,
      wikitext: page.wikitext,
    }
  }
  const sections = {}
  for (const [title, page] of Object.entries(result)) {
    sections[title] = { sections_html: rawSections(page.wikitext).filter(section => section.level <= 3)
      .map(section => `<h${section.level}>${section.heading}</h${section.level}>${section.text}`) }
  }
  return { pagesData: { source: 'xml-wiki/pages.jsonl', pages: result }, sectionsData: { pages: sections },
    gaps: ['Raw XML sections preserve templates; expanded DropLocations mission/enemy tables need offline template expansion.'] }
}

export async function loadXmlResourceInputs(file = xmlPagesFile) {
  return resourceInputsFromPages(await readXmlPages(file))
}
