import { createReadStream, createWriteStream } from 'node:fs';
import { access, mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { join, resolve } from 'node:path';

function decode(value) {
  return value.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g, entity => {
    const named = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
    if (named[entity]) return named[entity];
    const number = entity[2] === 'x' ? parseInt(entity.slice(3, -1), 16) : parseInt(entity.slice(2, -1), 10);
    if (number > 0x10ffff || number === 0 || (number >= 0xd800 && number <= 0xdfff)) throw new Error(`Invalid XML character: ${entity}`);
    return String.fromCodePoint(number);
  });
}

async function* pages(file) {
  let buffer = ''; let inside = false;
  for await (const chunk of createReadStream(file, { encoding: 'utf8' })) {
    buffer += chunk;
    while (true) {
      if (!inside) {
        const start = buffer.indexOf('<page>');
        if (start < 0) { buffer = buffer.slice(-5); break; }
        buffer = buffer.slice(start); inside = true;
      }
      const end = buffer.indexOf('</page>');
      if (end < 0) break;
      yield buffer.slice(0, end + 7);
      buffer = buffer.slice(end + 7); inside = false;
    }
  }
  if (inside) throw new Error(`Incomplete page in ${file}`);
}

function parsePage(xml) {
  const title = xml.match(/<title>([\s\S]*?)<\/title>/);
  const ns = xml.match(/<ns>([\s\S]*?)<\/ns>/);
  const timestamp = xml.match(/<revision\b[\s\S]*?<timestamp>([\s\S]*?)<\/timestamp>/);
  const content = xml.match(/<text\b[^>]*?(?:\/\s*>|>([\s\S]*?)<\/text\s*>)/);
  if (!title || !ns || !timestamp || !content) throw new Error('Page is missing title, namespace, timestamp, or text');
  const text = decode(content[1] ?? '');
  const tag = xml.match(/<redirect\b[^>]*\btitle\s*=\s*(["'])([\s\S]*?)\1[^>]*\/?\s*>/);
  const textRedirect = text.match(/^#REDIRECT\s*:?\s*\[\[([^\]]+)\]\]/i);
  return { title: decode(title[1]), ns: Number(ns[1]), timestamp: timestamp[1], wikitext: text, redirect: tag ? decode(tag[2]) : textRedirect?.[1] };
}

async function main() {
  const args = process.argv.slice(2); let xmlDir; let outDir; let force = false; let complete = false;
  const skip = new Set(['WARFRAME.xml']);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (['--xml-dir', '--out-dir', '--skip'].includes(arg)) {
      const value = args[++i]; if (!value || value.startsWith('--')) throw new Error(`${arg} needs a value`);
      if (arg === '--xml-dir') xmlDir = resolve(value); else if (arg === '--out-dir') outDir = resolve(value); else skip.add(value);
    } else if (arg === '--force') force = true;
    else if (arg === '--redirects-complete') complete = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!xmlDir || !outDir) throw new Error('--xml-dir and --out-dir are required');
  if (!force) {
    try { await access(join(outDir, 'pages.jsonl')); throw new Error('Output already contains pages.jsonl; use --force to replace it'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const files = (await readdir(xmlDir, { withFileTypes: true })).filter(e => e.isFile() && /\.xml$/i.test(e.name) && !skip.has(e.name)).map(e => e.name).sort();
  if (!files.length) throw new Error('No XML files found');
  const inputs = []; const winners = new Map(); let ordinal = 0;
  for (const name of files) {
    inputs.push({ name, size: (await stat(join(xmlDir, name))).size });
    for await (const xml of pages(join(xmlDir, name))) {
      const page = parsePage(xml); const hash = createHash('sha256').update(JSON.stringify([page.ns, page.wikitext, page.redirect ?? null])).digest('hex');
      const previous = winners.get(page.title); ordinal++;
      if (!previous) winners.set(page.title, { name, timestamp: page.timestamp, ordinal, firstHash: hash, duplicate: false, different: false });
      else {
        previous.duplicate = true; if (hash !== previous.firstHash) previous.different = true;
        if (page.timestamp >= previous.timestamp) Object.assign(previous, { name, timestamp: page.timestamp, ordinal });
      }
    }
  }
  await mkdir(outDir, { recursive: true });
  const output = createWriteStream(join(outDir, 'pages.jsonl')); const redirects = Object.create(null); const empty = []; const namespaces = Object.create(null);
  let count = 0; ordinal = 0;
  try {
    for (const name of files) for await (const xml of pages(join(xmlDir, name))) {
      const page = parsePage(xml); ordinal++;
      if (winners.get(page.title).ordinal !== ordinal) continue;
      namespaces[page.ns] = (namespaces[page.ns] ?? 0) + 1;
      if (page.redirect !== undefined) redirects[page.title] = page.redirect;
      else if (!page.wikitext.trim()) empty.push({ title: page.title, reason: 'empty-wikitext' });
      else {
        const { redirect, ...record } = page;
        if (!output.write(`${JSON.stringify(record)}\n`)) await once(output, 'drain');
        count++;
      }
    }
    output.end(); await once(output, 'finish');
  } catch (error) { output.destroy(); throw error; }
  const json = (name, value) => writeFile(join(outDir, name), `${JSON.stringify(value, null, 2)}\n`);
  const duplicate = [...winners.values()].filter(entry => entry.duplicate);
  const different = duplicate.filter(entry => entry.different).length;
  await json('redirects.json', redirects);
  await json('redirects.unresolved.json', []);
  await json('empty.json', empty);
  await json('state.json', { version: 1, pages: { complete: true }, redirects: { complete, listComplete: complete, titles: [], resolveOffset: 0 } });
  await json('manifest.json', { fetchedAt: new Date().toISOString(), counts: { pages: count, redirects: Object.keys(redirects).length, empty: empty.length }, inputs, license: 'CC BY-NC-SA 3.0', attribution: 'Article wikitext retrieved from the official Warframe Wiki (wiki.warframe.com).' });
  console.log(`Files: ${files.length}; pages: ${count}; redirects: ${Object.keys(redirects).length}; duplicate titles: ${duplicate.length} (${duplicate.length - different} same, ${different} different); namespaces: ${JSON.stringify(namespaces)}`);
}

main().catch(error => { console.error(`wiki-xml-to-store: ${error.message}`); process.exitCode = 1; });
