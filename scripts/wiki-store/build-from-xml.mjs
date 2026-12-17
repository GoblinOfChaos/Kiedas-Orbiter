import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';

const MODULE_PREFIX = 'Module:';

export function safeModuleName(title) {
  return title.replace(/[\\/:*?"<>|]/g, '_');
}

function titleFromFilename(fileName, titlesByFile) {
  const stem = fileName.replace(/\.json$/, '');
  const known = titlesByFile.get(stem);
  if (known) return known;
  const encoded = stem.startsWith('Module_') ? stem.slice('Module_'.length) : stem;
  const parts = encoded.split('_');
  if (parts.length === 1) return `${MODULE_PREFIX}${encoded}`;
  return `${MODULE_PREFIX}${parts.slice(0, -1).join('/')}/${parts.at(-1)}`;
}

async function readPagesJsonl(pagesJsonl) {
  const text = await readFile(pagesJsonl, 'utf8');
  const pages = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    pages.push(JSON.parse(trimmed));
  }
  return pages;
}

async function jsonFiles(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isFile() && !entry.name.startsWith('_') && extname(entry.name) === '.json')
    .map((entry) => join(directory, entry.name));
}

export async function buildWikiStoreFromXml({
  pagesJsonl,
  moduleJsonDir,
  outDir,
  snapshotDate = new Date().toISOString().slice(0, 10),
}) {
  const pages = await readPagesJsonl(pagesJsonl);
  const titlesByFile = new Map();
  const chosen = new Map();

  for (const page of pages) {
    const title = page.title;
    // Only the wiki's Module: pages go into the built-in copy (the saved wiki holds every page).
    if (typeof title !== 'string' || !title.startsWith(MODULE_PREFIX)) continue;
    const fileStem = safeModuleName(title);
    const previous = titlesByFile.get(fileStem);
    if (previous && previous !== title) {
      throw new Error(`Wiki module filename collision: ${previous} and ${title} both map to ${fileStem}`);
    }
    titlesByFile.set(fileStem, title);
    const underscoreStem = fileStem.replace(/\s+/g, '_');
    if (!titlesByFile.has(underscoreStem)) {
      titlesByFile.set(underscoreStem, title);
    }
    chosen.set(title, {
      kind: 'lua',
      raw: Buffer.from(typeof page.wikitext === 'string' ? page.wikitext : '', 'utf8'),
      timestamp: typeof page.timestamp === 'string' ? page.timestamp : null,
    });
  }

  for (const source of await jsonFiles(moduleJsonDir)) {
    const title = titleFromFilename(basename(source), titlesByFile);
    const existing = chosen.get(title);
    chosen.set(title, {
      kind: 'json',
      source,
      timestamp: existing?.timestamp ?? null,
    });
  }

  await rm(join(outDir, 'modules'), { recursive: true, force: true });
  await mkdir(join(outDir, 'modules'), { recursive: true });

  const modules = [];
  for (const title of [...chosen.keys()].sort((a, b) => a.localeCompare(b))) {
    const entry = chosen.get(title);
    const raw = entry.source ? await readFile(entry.source) : entry.raw;
    if (entry.kind === 'json') JSON.parse(raw.toString('utf8'));
    const compressed = gzipSync(raw, { level: 6 });
    const file = `${safeModuleName(title)}.${entry.kind}.gz`;
    await writeFile(join(outDir, 'modules', file), compressed);
    modules.push({
      title,
      file,
      kind: entry.kind,
      encoding: 'gzip',
      bytes: compressed.length,
      sha256: createHash('sha256').update(compressed).digest('hex'),
      revid: null,
      timestamp: entry.timestamp ?? null,
    });
  }

  const index = {
    formatVersion: 1,
    snapshotDate,
    generatedAt: new Date().toISOString(),
    modules,
  };
  await writeFile(join(outDir, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
  return index;
}

async function main() {
  const args = process.argv.slice(2);
  let snapshotDate;
  const positional = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--snapshot-date' && i + 1 < args.length) {
      snapshotDate = args[i + 1];
      i += 1;
    } else {
      positional.push(args[i]);
    }
  }
  if (positional.length < 3) {
    console.error('Usage: build-from-xml.mjs <pagesJsonl> <moduleJsonDir> <outDir> [--snapshot-date YYYY-MM-DD]');
    process.exit(1);
  }
  const [pagesJsonl, moduleJsonDir, outDir] = positional.map((p) => resolve(p));
  const index = await buildWikiStoreFromXml({
    pagesJsonl,
    moduleJsonDir,
    outDir,
    ...(snapshotDate ? { snapshotDate } : {}),
  });
  console.log(`Built ${index.modules.length} wiki modules in ${outDir}`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
