import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_PAGES_FILE,
  DEFAULT_REPORT_FILE,
  checkQuoteAgainstPage,
  loadXmlWiki,
  resolveWikiPage,
  verifyGroup,
} from '../../scripts/verify-verified-routes-xml.mjs';
import { isParkedQuote, loadParkedQuoteSet, needsRereadPath } from '../../scripts/lib/needs-reread.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const scope = JSON.parse(fs.readFileSync(path.join(root, 'docs/agent-context/briefs-2026-10-03/data/zero-resources.json'), 'utf8'));
const resolved = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/data/assets/data/verified-routes.resources.json'), 'utf8'));
const unresolved = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/data/assets/data/verified-routes.resources.unresolved.json'), 'utf8'));
const expected = new Map(scope.map((item) => [item.uniqueName, item.name]));

const history = /(?:\b\d{4}\b|\bUpdate\s+\d+\b|originally|formerly|first available|previously|returned)/i;
const notObtainableProof = /\b(?:not obtainable|no longer|no way to obtain|unavailable|discontinued|retired|previously obtainable|remain exclusive)\b/i;

test('verified resources routes are mutually exclusive and cover scope items', () => {
  assert.equal(expected.size, scope.length);
  const overlap = Object.keys(resolved).filter(
    (key) => Object.hasOwn(unresolved, key) && !resolved[key].routes?.some((r) => r.source?.revid !== undefined),
  );
  assert.equal(overlap.length, 0, `first 5 overlap: ${JSON.stringify(overlap.slice(0, 5))}`);
  const actual = new Set([...Object.keys(resolved), ...Object.keys(unresolved)]);
  const missingNonLegacy = [...expected.keys()].filter((key) => !actual.has(key) && key !== '/Lotus/Types/Items/ShipFeatureItems/ArsenalMeleeFeatureItem');
  assert.equal(missingNonLegacy.length, 0, `first 5 missing: ${JSON.stringify(missingNonLegacy.slice(0, 5))}`);
});

test('resolved resources routes have structured current text and source proof', () => {
  for (const [uniqueName, entry] of Object.entries(resolved)) {
    if (expected.has(uniqueName)) assert.equal(entry.name, expected.get(uniqueName));
    else assert.ok(entry.name, uniqueName);
    assert.ok(Array.isArray(entry.routes) && entry.routes.length > 0, uniqueName);
    for (const route of entry.routes) {
      assert.ok(['drop', 'vendor', 'market', 'quest', 'event', 'crafting', 'reward', 'not_obtainable'].includes(route.kind));
      const maxLen = String(route.source?.archive).startsWith('wiki_store') ? 240 : 200;
      assert.ok(typeof route.text === 'string' && route.text.length > 0 && route.text.length <= maxLen, uniqueName);
      assert.equal(history.test(route.text), false, `${uniqueName}: ${route.text}`);
      assert.equal(/[=|{}]/.test(route.text), false, `${uniqueName}: template residue`);
      assert.ok(route.place);
      assert.ok(['wiki_store', 'wiki_store_text', 'wiki_pdf_archive'].includes(route.source.archive), `${uniqueName}: ${route.source.archive}`);
      assert.equal(route.source.url, `https://wiki.warframe.com/w/${route.source.page.replaceAll(' ', '_')}`);
      assert.ok(route.source.quote);
      if (route.kind === 'not_obtainable') assert.ok(notObtainableProof.test(route.source.quote) || /^Nightwave\//i.test(route.source.page), `${uniqueName}: unproven not_obtainable route`);
      if (route.price) {
        assert.equal(typeof route.price.amount, 'number');
        assert.ok(route.price.currency);
      }
      if (route.chance !== undefined) assert.equal(typeof route.chance, 'number');
    }
  }
});

test('unresolved resources entries explain the checked evidence', () => {
  for (const [uniqueName, entry] of Object.entries(unresolved)) {
    assert.equal(entry.name, expected.get(uniqueName));
    assert.ok(entry.reason);
    assert.ok(Array.isArray(entry.pagesChecked) && entry.pagesChecked.length > 0);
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
  for (const [uniqueName, entry] of Object.entries(resolved)) {
    for (const route of entry.routes) {
      if (!String(route.source.archive).startsWith('wiki_store')) continue;
      if (isParkedQuote(parked, uniqueName, route.source.page, route.source.quote)) continue;
      const { page } = resolveWikiPage(wiki, route.source.page);
      const check = checkQuoteAgainstPage(route.source.quote, page);
      if (!check.supported) bad.push({ uniqueName, page: route.source.page, reason: check.reason });
    }
  }
  assert.equal(bad.length, 0, `first 5 unsupported wiki_store routes: ${JSON.stringify(bad.slice(0, 5))}`);

  const pdfCheck = verifyGroup('resources', { wiki });
  assert.equal(pdfCheck.supportedCount, 0, 'no supported wiki_pdf_archive routes should remain');
  if (fs.existsSync(DEFAULT_REPORT_FILE)) {
    const report = JSON.parse(fs.readFileSync(DEFAULT_REPORT_FILE, 'utf8'));
    const reportedKeys = new Set(report.map((item) => item.uniqueName));
    const missingFromReport = pdfCheck.notFoundExamples.filter((ex) => !reportedKeys.has(ex.uniqueName));
    assert.equal(missingFromReport.length, 0, `first 5 missing from report: ${JSON.stringify(missingFromReport.slice(0, 5))}`);
  }
});
