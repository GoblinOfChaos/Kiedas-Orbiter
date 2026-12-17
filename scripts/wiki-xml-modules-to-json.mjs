#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// The wiki folders sit two levels above the app folder (override with WIKI_ROOT).
const WIKI_ROOT = process.env.WIKI_ROOT || path.resolve(process.cwd(), '..', '..');
export const DEFAULT_INPUT = path.join(WIKI_ROOT, 'wiki_store', 'pages.jsonl');
export const DEFAULT_OUTPUT = path.join(WIKI_ROOT, 'wiki_xml_export', 'module-json');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LUA_RUNNER = path.join(__dirname, 'lua_module_to_json.lua');
const LUAJIT_BIN = '/usr/bin/luajit';

export function titleToFileName(title) {
  return `${title.replace(/[:/\s]+/g, '_')}.json`;
}

function normalizeTitleKey(title) {
  return title.replace(/_/g, ' ').trim().toLowerCase();
}

function isDocPage(title) {
  return /\/doc($|\/)/i.test(title);
}

function isDataPage(title) {
  return /\/data($|\/)/i.test(title);
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Empty Lua tables `{}` have no distinction between object and array.
 * Rule: if other entries in the same module use a field key as a non-empty array
 * (and never as a non-empty object), convert `{}` under that key to `[]`.
 */
export function normalizeEmptyTables(root) {
  const hasArray = new Set();
  const hasObject = new Set();

  function scan(node, parentKey) {
    if (Array.isArray(node)) {
      if (parentKey && node.length > 0) hasArray.add(parentKey);
      for (const item of node) scan(item, null);
    } else if (isPlainObject(node)) {
      const keys = Object.keys(node);
      if (parentKey && keys.length > 0) hasObject.add(parentKey);
      for (const k of keys) scan(node[k], k);
    }
  }

  function transform(node, parentKey) {
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        node[i] = transform(node[i], null);
      }
      return node;
    }
    if (isPlainObject(node)) {
      const keys = Object.keys(node);
      if (keys.length === 0 && parentKey && hasArray.has(parentKey) && !hasObject.has(parentKey)) {
        return [];
      }
      for (const k of keys) {
        node[k] = transform(node[k], k);
      }
      return node;
    }
    return node;
  }

  scan(root, null);
  return transform(root, null);
}

async function loadModulePages(inputPath) {
  const modules = new Map();
  let totalLines = 0;
  let totalModulePages = 0;
  let skippedDocPages = 0;

  const rl = readline.createInterface({
    input: fs.createReadStream(inputPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    totalLines++;
    const trimmed = line.trim();
    if (!trimmed) continue;
    let rec;
    try {
      rec = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const title = rec?.title;
    if (typeof title !== 'string' || !title.startsWith('Module:')) continue;
    totalModulePages++;
    if (isDocPage(title)) {
      skippedDocPages++;
      continue;
    }
    const wikitext = typeof rec.wikitext === 'string' ? rec.wikitext.replace(/^\uFEFF/, '') : '';
    modules.set(normalizeTitleKey(title), { title, wikitext });
  }

  return { totalLines, totalModulePages, skippedDocPages, modules };
}

export async function convertModules({
  inputPath = DEFAULT_INPUT,
  outputDir = DEFAULT_OUTPUT,
} = {}) {
  const resolvedInput = path.resolve(inputPath);
  const resolvedOutput = path.resolve(outputDir);
  fs.mkdirSync(resolvedOutput, { recursive: true });

  const { totalLines, totalModulePages, skippedDocPages, modules } = await loadModulePages(resolvedInput);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-lua-'));
  const succeeded = [];
  const failed = [];

  try {
    const indexLines = ['return {'];
    let idx = 0;
    for (const [normKey, mod] of modules.entries()) {
      const modFile = path.join(tempDir, `m_${idx++}.lua`);
      fs.writeFileSync(modFile, mod.wikitext, 'utf8');
      const escapedKey = normKey.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const escapedPath = modFile.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      indexLines.push(`  ["${escapedKey}"] = "${escapedPath}",`);
    }
    indexLines.push('}');
    fs.writeFileSync(path.join(tempDir, 'module_index.lua'), indexLines.join('\n'), 'utf8');

    const dataPages = [...modules.values()].filter((m) => isDataPage(m.title));

    for (const mod of dataPages) {
      const fileName = titleToFileName(mod.title);
      try {
        const stdout = execFileSync(LUAJIT_BIN, [LUA_RUNNER, mod.title, tempDir], {
          encoding: 'utf8',
          timeout: 15000,
          maxBuffer: 64 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        const parsed = JSON.parse(stdout);
        const normalized = normalizeEmptyTables(parsed);
        const outObj = {
          _attribution: {
            source: 'Warframe Wiki',
            module: mod.title,
            source_url: `https://wiki.warframe.com/w/${mod.title.replace(/ /g, '_')}`,
            license: 'CC BY-NC-SA 3.0',
            license_url: 'https://creativecommons.org/licenses/by-nc-sa/3.0/',
            converted_at: new Date().toISOString(),
          },
          ...(Array.isArray(normalized) ? { data: normalized } : normalized),
        };
        fs.writeFileSync(path.join(resolvedOutput, fileName), JSON.stringify(outObj, null, 2), 'utf8');
        succeeded.push({ title: mod.title, fileName });
      } catch (err) {
        const stderr = err?.stderr ? String(err.stderr).trim() : '';
        const reason = stderr || err?.message || 'unknown error';
        failed.push({ title: mod.title, fileName, reason });
      }
    }

    return {
      totalLines,
      totalModulePages,
      skippedDocPages,
      dataPagesAttempted: dataPages.length,
      succeeded,
      failed,
    };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const inputPath = process.argv[2] || DEFAULT_INPUT;
  const outputDir = process.argv[3] || DEFAULT_OUTPUT;
  convertModules({ inputPath, outputDir })
    .then((summary) => {
      console.log(
        JSON.stringify(
          {
            totalLines: summary.totalLines,
            totalModulePages: summary.totalModulePages,
            skippedDocPages: summary.skippedDocPages,
            dataPagesAttempted: summary.dataPagesAttempted,
            succeededCount: summary.succeeded.length,
            failedCount: summary.failed.length,
            failed: summary.failed,
          },
          null,
          2,
        ),
      );
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
