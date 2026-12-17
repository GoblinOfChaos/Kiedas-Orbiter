import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
  DEFAULT_PAGES_FILE,
  DEFAULT_REPORT_FILE,
  checkQuoteAgainstPage,
  loadXmlWiki,
  resolveWikiPage,
  verifyGroup,
} from '../../scripts/verify-verified-routes-xml.mjs';
import { isParkedQuote, loadParkedQuoteSet, needsRereadPath } from '../../scripts/lib/needs-reread.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scope = JSON.parse(fs.readFileSync(path.join(root, 'docs/agent-context/briefs-2026-10-03/data/zero-cosmetics.json')));
const routes = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/data/assets/data/verified-routes.cosmetics.json')));
const unresolved = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/data/assets/data/verified-routes.cosmetics.unresolved.json')));
const scopeByKey = new Map(scope.map((entry) => [entry.uniqueName, entry]));
const allowedKinds = new Set(['drop', 'vendor', 'market', 'quest', 'event', 'crafting', 'reward', 'not_obtainable']);
const history = /\b(?:originally|formerly|first available|returned|previously)\b|\bupdate\s+\d+\b|\b(?:19|20)\d{2}\b/i;
const notObtainableProof = /\b(?:not obtainable|no longer|no way to obtain|unavailable|discontinued|retired|previously obtainable|remain exclusive)\b/i;

test('cosmetics outputs cover each scope entry exactly once', () => {
  const routeKeys = new Set(Object.keys(routes));
  const unresolvedKeys = new Set(Object.keys(unresolved));
  const overlap = [...routeKeys].filter((key) => unresolvedKeys.has(key));
  const actual = new Set([...routeKeys, ...unresolvedKeys]);
  const missing = [...scopeByKey.keys()].filter((key) => !actual.has(key));
  const extra = [...actual].filter((key) => !scopeByKey.has(key));
  assert.equal(overlap.length + missing.length + extra.length, 0, `scope mismatch: overlap=${overlap.slice(0, 5).join(', ')} missing=${missing.slice(0, 5).join(', ')} extra=${extra.slice(0, 5).join(', ')}`);
});

test('cosmetics route schema has current, short text and archive evidence', () => {
  for (const [key, entry] of Object.entries(routes)) {
    assert.equal(entry.name, scopeByKey.get(key).name);
    assert.ok(Array.isArray(entry.routes) && entry.routes.length > 0);
    for (const route of entry.routes) {
      assert.ok(allowedKinds.has(route.kind));
      assert.ok(typeof route.text === 'string' && route.text.length > 0 && route.text.length <= 200);
      assert.equal(history.test(route.text), false, `${entry.name}: ${route.text}`);
      assert.equal(route.text.includes('='), false);
      assert.equal(route.text.includes('{{'), false);
      assert.equal(route.text.includes('|'), false);
      assert.ok(typeof route.place === 'string' && route.place.length > 0);
      assert.ok(['wiki_store', 'wiki_store_text', 'wiki_pdf_archive'].includes(route.source.archive), `${key}: ${route.source.archive}`);
      assert.ok(typeof route.source.page === 'string' && route.source.page.length > 0);
      assert.ok(typeof route.source.quote === 'string' && route.source.quote.length > 0);
      if (route.kind === 'not_obtainable') assert.ok(notObtainableProof.test(route.source.quote) || /^Nightwave\//i.test(route.source.page), `${key}: unproven not_obtainable route`);
      assert.ok(Array.isArray(entry.routes));
    }
  }
  for (const [key, entry] of Object.entries(unresolved)) {
    assert.equal(entry.name, scopeByKey.get(key).name);
    assert.ok(typeof entry.reason === 'string' && entry.reason.length > 0);
    assert.ok(Array.isArray(entry.pagesChecked));
  }
});

test('XML wiki verifier confirms wiki_store quotes and unsupported report', (t) => {
  if (!fs.existsSync(DEFAULT_PAGES_FILE)) {
    t.skip('wiki_store/pages.jsonl is not present');
    return;
  }
  const wiki = loadXmlWiki();
  const wikiRoot = process.env.WIKI_ROOT || path.resolve(root, '..', '..');
  const parked = loadParkedQuoteSet(process.env.NEEDS_REREAD_FILE || needsRereadPath(wikiRoot));
  const bad = [];
  for (const [uniqueName, entry] of Object.entries(routes)) {
    for (const route of entry.routes) {
      if (!String(route.source.archive).startsWith('wiki_store')) continue;
      if (isParkedQuote(parked, uniqueName, route.source.page, route.source.quote)) continue;
      const { page } = resolveWikiPage(wiki, route.source.page);
      const check = checkQuoteAgainstPage(route.source.quote, page);
      if (!check.supported) bad.push({ uniqueName, page: route.source.page, reason: check.reason });
    }
  }
  assert.equal(bad.length, 0, `first 5 unsupported wiki_store routes: ${JSON.stringify(bad.slice(0, 5))}`);

  const pdfCheck = verifyGroup('cosmetics', { wiki });
  assert.equal(pdfCheck.supportedCount, 0, 'no supported wiki_pdf_archive routes should remain');
  if (fs.existsSync(DEFAULT_REPORT_FILE)) {
    const report = JSON.parse(fs.readFileSync(DEFAULT_REPORT_FILE, 'utf8'));
    const reportedKeys = new Set(report.map((item) => item.uniqueName));
    const missingFromReport = pdfCheck.notFoundExamples.filter((ex) => !reportedKeys.has(ex.uniqueName));
    assert.equal(missingFromReport.length, 0, `first 5 missing from report: ${JSON.stringify(missingFromReport.slice(0, 5))}`);
  }
});
