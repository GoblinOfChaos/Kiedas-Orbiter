const PLACE_SECTIONS = new Set([
  'missionRewards', 'relicRewards', 'keyRewards', 'transientRewards', 'sortieRewards',
  'cetusRewards', 'solarisRewards', 'deimosRewards', 'zarimanRewards', 'entratiLabRewards', 'hexRewards',
]);
const SOURCE_SECTIONS = new Set([
  'modByAvatar', 'blueprintByAvatar', 'resourceByAvatar', 'sigilByAvatar', 'additionalItemByAvatar', 'relicByAvatar',
]);
// Bounty tables nest Rotation A/B/C headers around per-stage sub-headers
// ("Stage 1", "Final stage"); both values are required by the legacy shape.
const BOUNTY_SECTIONS = new Set([
  'cetusRewards', 'solarisRewards', 'deimosRewards', 'zarimanRewards', 'entratiLabRewards', 'hexRewards',
]);
const ITEM_SECTIONS = new Set(['modByDrop', 'blueprintByDrop', 'resourceByDrop']);

export const KNOWN_SECTIONS = [
  ...PLACE_SECTIONS, ...SOURCE_SECTIONS, ...ITEM_SECTIONS,
];

// One rule for every drop-page section: the documented ids, then new ids by
// their name, so a new region's tables are read without a code change.
// null means the section cannot be read and is skipped and named.
export function sectionKind(id) {
  if (BOUNTY_SECTIONS.has(id)) return 'bounty';
  if (PLACE_SECTIONS.has(id)) return 'place';
  if (SOURCE_SECTIONS.has(id)) return 'source';
  if (ITEM_SECTIONS.has(id)) return 'item';
  if (/Rewards$/.test(id)) return 'bounty';
  if (/ByAvatar$/.test(id)) return 'source';
  if (/ByDrop$/.test(id)) return 'item';
  return null;
}

export class DropTablesFormatError extends Error {
  constructor(message, section, sample) {
    super(message);
    this.name = 'DropTablesFormatError';
    this.section = section;
    this.sample = sample;
  }
}

function decodeHtml(value) {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function textOf(markup) {
  return decodeHtml(markup.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
}

function cellsOf(row) {
  return [...row.matchAll(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((match) => ({
    kind: match[1].toLowerCase(),
    text: textOf(match[2]),
  }));
}

function probability(value, section, sample) {
  const match = value.match(/^(.*?)\s*\((\d+(?:\.\d+)?)%\)$/);
  if (!match) {
    throw new DropTablesFormatError(`Unrecognised rarity row in ${section}: ${sample}`, section, sample);
  }
  const rarity = match[1].trim();
  const chance = Number(match[2]) / 100;
  return { rarity, chance, ...(chance === 0 && /under review/i.test(rarity) ? { underReview: true } : {}) };
}

function formatError(section, row, message = 'Unrecognised row shape') {
  throw new DropTablesFormatError(`${message} in ${section}: ${row.slice(0, 240)}`, section, row);
}

function sectionBody(html, start, end) {
  return html.slice(start, end);
}

export function parseDropTablesHtml(html) {
  if (typeof html !== 'string') throw new TypeError('Drop tables HTML must be a string');
  const sections = Object.fromEntries(KNOWN_SECTIONS.map((name) => [name, []]));
  const stats = { rows: 0, places: 0 };
  const places = new Set();
  const newSections = [];
  const unreadSections = [];
  const headings = [...html.matchAll(/<h3\s+id="([^"\s]+)"[^>]*>/gi)];

  for (let index = 0; index < headings.length; index += 1) {
    const section = headings[index][1];
    const start = headings[index].index + headings[index][0].length;
    const end = index + 1 < headings.length ? headings[index + 1].index : html.length;
    const kind = sectionKind(section);
    if (!kind) { unreadSections.push({ section, reason: 'unknown kind of section' }); continue; }
    const isNew = !KNOWN_SECTIONS.includes(section);
    const out = [];
    const sectionPlaces = new Set();
    try {
      readSection();
    } catch (error) {
      // Known sections stay strict; a new section that cannot be read is skipped and named.
      if (!isNew || !(error instanceof DropTablesFormatError)) throw error;
      unreadSections.push({ section, reason: error.message });
      continue;
    }
    sections[section] = [...(sections[section] ?? []), ...out];
    stats.rows += out.length;
    for (const place of sectionPlaces) places.add(place);
    if (isNew) newSections.push(section);

    function readSection() {
    let currentPlace = null;
    let rotation = null;
    let stage = null;
    let currentItem = null;
    const header = (text) => {
      if (kind === 'bounty' && !/^Rotation\s+/i.test(text)) stage = text;
      else { rotation = text; stage = null; }
    };
    for (const rowMatch of sectionBody(html, start, end).matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/gi)) {
      const row = rowMatch[0];
      if (/class\s*=\s*"[^"]*\bblank-row\b/i.test(row)) continue;
      const cells = cellsOf(row);
      if (!cells.length || cells.every((cell) => !cell.text)) continue;

      if (kind === 'place' || kind === 'bounty') {
        if (cells.length === 1 && cells[0].kind === 'th') {
          if (/^Rotation\s+/i.test(cells[0].text)) { rotation = cells[0].text; stage = null; }
          else { currentPlace = cells[0].text; rotation = null; stage = null; sectionPlaces.add(currentPlace); }
          continue;
        }
        if (cells.length === 2 && cells[0].kind === 'th' && cells[1].kind === 'td' && !cells[1].text && cells[0].text) {
          header(cells[0].text);
          continue;
        }
        if (cells.length === 2 && cells[0].kind === 'td' && !cells[0].text && cells[1].kind === 'th' && cells[1].text) {
          header(cells[1].text);
          continue;
        }
        if (cells.length === 2 && cells.every((cell) => cell.kind === 'td') && currentPlace) {
          const parsed = probability(cells[1].text, section, row);
          out.push({ place: currentPlace, rotation, ...(stage ? { stage } : {}), item: cells[0].text, ...parsed });
          continue;
        }
        if (cells.length === 3 && cells[0].kind === 'td' && !cells[0].text && cells[1].kind === 'td' && cells[2].kind === 'td' && currentPlace) {
          const parsed = probability(cells[2].text, section, row);
          out.push({ place: currentPlace, rotation, ...(stage ? { stage } : {}), item: cells[1].text, ...parsed });
          continue;
        }
        formatError(section, row);
      } else if (kind === 'source') {
        if (cells.length === 2 && cells.every((cell) => cell.kind === 'th') && /Drop Chance:\s*\d+(?:\.\d+)?%$/i.test(cells[1].text)) {
          const match = cells[1].text.match(/Drop Chance:\s*(\d+(?:\.\d+)?)%$/i);
          currentPlace = cells[0].text;
          sectionPlaces.add(currentPlace);
          currentItem = { source: currentPlace, sourceChance: Number(match[1]) / 100 };
          continue;
        }
        if (cells.length === 3 && cells[0].kind === 'td' && !cells[0].text && cells[1].kind === 'td' && cells[2].kind === 'td' && currentItem) {
          const parsed = probability(cells[2].text, section, row);
          out.push({ ...currentItem, item: cells[1].text, ...parsed });
          continue;
        }
        formatError(section, row);
      } else {
        if (cells.length === 1 && cells[0].kind === 'th') {
          currentItem = cells[0].text;
          continue;
        }
        if (cells.length === 3 && cells.every((cell) => cell.kind === 'th') && cells[0].text === 'Source') continue;
        if (cells.length === 3 && cells.every((cell) => cell.kind === 'td') && currentItem) {
          const parsed = probability(cells[2].text, section, row);
          out.push({ item: currentItem, source: cells[0].text, ...parsed });
          sectionPlaces.add(cells[0].text);
          continue;
        }
        formatError(section, row);
      }
    }
    }
  }
  stats.places = places.size;
  return { sections, stats, newSections, unreadSections };
}

export function realDropRows(rows) {
  return rows.filter((row) => !row.underReview);
}

export function validateDropTables(parsed, previous) {
  const errors = [];
  const warnings = [];
  const underReviewRows = Object.values(parsed.sections).flat().filter((row) => row.underReview);
  if (underReviewRows.length) warnings.push(`${underReviewRows.length} under-review placeholder rows ignored`);
  for (const [section, rows] of Object.entries(parsed.sections)) {
    for (const row of realDropRows(rows)) {
      if (!(row.chance > 0 && row.chance <= 1)) errors.push(`chance out of range in ${section}: ${row.item}`);
    }
  }
  const groups = new Map();
  for (const row of realDropRows(parsed.sections.missionRewards)) {
    const key = `${row.place}\u0000${row.rotation ?? ''}`;
    groups.set(key, (groups.get(key) ?? 0) + row.chance);
  }
  for (const [key, total] of groups) {
    if (Math.abs(total - 1) > 0.0015) warnings.push(`mission rotation ${key.replace('\u0000', ' / ')} sums to ${(total * 100).toFixed(2)}%`);
  }
  if (previous?.stats && parsed.stats.rows < previous.stats.rows * 0.8) {
    errors.push(`row count dropped from ${previous.stats.rows} to ${parsed.stats.rows}`);
  }
  return { ok: errors.length === 0, errors, warnings };
}
