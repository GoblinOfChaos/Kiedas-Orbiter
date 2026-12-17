import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

test('converts exports, selects newest copies, and protects output', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wiki-xml-test-'));
  try {
    const input = join(root, 'in'); const output = join(root, 'out'); const second = join(root, 'second');
    await mkdir(input);
    const page = (title, text, time = '2020-01-01T00:00:00Z', extra = '') => `<page><title>${title}</title><ns>0</ns>${extra}<revision><timestamp>${time}</timestamp><text xml:space="preserve">${text}</text></revision></page>`;
    await writeFile(join(input, 'a.xml'), `<mediawiki>${page('Normal', 'plain')}${page('A &amp; B', ' &lt;tag&gt; &amp; &#65; &#x42;\n')}${page('Text redirect', '#redirect: [[A &amp; B#Part]]')}${page('Tag redirect', 'ignored', undefined, '<redirect title="Normal#Part"/>')}${page('Duplicate', 'old')}${page('Empty', '')}</mediawiki>`);
    await writeFile(join(input, 'b.xml'), `<mediawiki>${page('Duplicate', 'new', '2021-01-01T00:00:00Z')}${page('Tie', 'first')}${page('Tie', 'last')}</mediawiki>`);
    await writeFile(join(input, 'WARFRAME.xml'), `<mediawiki>${page('Skipped', 'skip')}</mediawiki>`);
    const run = (...args) => spawnSync(process.execPath, [resolve('scripts/wiki-xml-to-store.mjs'), '--xml-dir', input, '--out-dir', output, ...args], { encoding: 'utf8' });
    let result = run(); assert.equal(result.status, 0, result.stderr);
    const pages = (await readFile(join(output, 'pages.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(pages.length, 4);
    assert.equal(pages.find(p => p.title === 'A & B').wikitext, ' <tag> & A B\n');
    assert.equal(pages.find(p => p.title === 'Duplicate').wikitext, 'new');
    const redirects = JSON.parse(await readFile(join(output, 'redirects.json')));
    assert.equal(redirects['Text redirect'], 'A & B#Part'); assert.equal(redirects['Tag redirect'], 'Normal#Part');
    assert.equal(JSON.parse(await readFile(join(output, 'empty.json')))[0].title, 'Empty');
    let state = JSON.parse(await readFile(join(output, 'state.json'))); assert.equal(state.pages.complete, true); assert.equal(state.redirects.complete, false); assert.equal(state.redirects.listComplete, false);
    result = run(); assert.notEqual(result.status, 0);
    result = spawnSync(process.execPath, [resolve('scripts/wiki-xml-to-store.mjs'), '--xml-dir', input, '--out-dir', second, '--redirects-complete'], { encoding: 'utf8' }); assert.equal(result.status, 0, result.stderr);
    state = JSON.parse(await readFile(join(second, 'state.json'))); assert.equal(state.redirects.complete, true); assert.equal(state.redirects.listComplete, true);
  } finally { await rm(root, { recursive: true, force: true }); }
});
