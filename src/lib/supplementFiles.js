// The optional data files read at start-up by BOTH the main window and the overlay.
// One list, one loader, so the two windows can no longer drift apart.
// Each file is optional: a missing or unreadable file is skipped on its own.
export const SUPPLEMENT_FILES = [
  ['ExportAvionics_fixed.json', 'ExportAvionicsFixed'],
  ['mod-icon-map.json', 'ModIconMap'],
  ['card-overlay-map.json', 'CardOverlayMap'],
  ['peely-pix-map.json', 'PeelyPixMap'],
  ['peely-pix-names.json', 'PeelyPixNames'],
  ['warframe-items-acquisition.json', 'AcquisitionItems'],
  ['wiki-sigils-acquisition.json', 'WikiSigilAcquisition'],
  ['browse-wf-glyphs.json', 'BrowseWfGlyphs'],
  ['wiki-resources-acquisition.json', 'WikiResourceAcquisition'],
  ['wiki-page-acquisition.json', 'WikiPageAcquisition'],
  ['wiki-acquisition-status.json', 'WikiAcquisitionStatus'],
  ['wiki-vendors-acquisition.json', 'WikiVendorAcquisition'],
  ['wiki-tennogen-acquisition.json', 'WikiTennoGenAcquisition'],
  ['wiki-baro-acquisition.json', 'WikiBaroAcquisition'],
  ['wiki-blueprints-acquisition.json', 'WikiBlueprintAcquisition'],
  ['wiki-research-acquisition.json', 'WikiResearchAcquisition'],
]

// Hand-reviewed additions for real cosmetics missing from the export data
// (every entry was individually verified, so it is merged unconditionally).
export const COSMETIC_ADDITIONS_FILE = 'cosmetic-catalog-additions.json'

const parseBytes = (bytes) => (bytes ? JSON.parse(new TextDecoder().decode(new Uint8Array(bytes))) : null)

// Reads every file in parallel (same as the main window always did) and sets each
// one on `exports` under its key. Returns the cosmetic additions (or null).
export async function loadSupplementFiles(exports, readBytes) {
  const read = async (file) => {
    try {
      return parseBytes(await readBytes(`data/assets/data/${file}`))
    } catch {
      return null
    }
  }
  const [cosmeticAdditions, ...values] = await Promise.all([
    read(COSMETIC_ADDITIONS_FILE),
    ...SUPPLEMENT_FILES.map(([file]) => read(file)),
  ])
  SUPPLEMENT_FILES.forEach(([, key], i) => {
    if (values[i]) exports[key] = values[i]
  })
  return cosmeticAdditions
}
