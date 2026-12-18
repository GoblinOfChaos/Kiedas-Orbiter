// Drive the REAL app (deployed AppImage) through tauri-driver and run named checks.
// Run only through real-app-check.sh. Usage (via the wrapper): real-app-check.sh sweep end-key farming widths resize-all short-window rivens-probe relics-probe history-probe scroll-speed market-tabs crash-boundary hotkey memory-read sidebar
// Every check prints plain facts (numbers, texts, screenshot paths); judging pass/fail is left to the reader.
import { spawn, execSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const APP = process.env.REAL_APP || path.join(os.homedir(), 'AppImages/kiedas_orbiter_preview.appimage');
const OUT = process.env.REAL_APP_OUT || path.join(os.homedir(), '.cache/claude-tmp/real-app-test/out');
fs.mkdirSync(OUT, { recursive: true });
const wanted = process.argv.slice(2);
const PORT = 4444;
const base = 'http://127.0.0.1:' + PORT;
const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const driver = spawn(process.env.TAURI_DRIVER || 'tauri-driver', ['--port', String(PORT), '--native-driver', '/usr/bin/WebKitWebDriver'], { stdio: ['ignore', 'pipe', 'pipe'] });
let driverLog = '';
// The driver's notes are written as they arrive, so they survive when the check is stopped from outside.
const driverLogFile = path.join(OUT, 'driver.log');
fs.writeFileSync(driverLogFile, '');
const onDriverText = (d) => { driverLog += d; try { fs.appendFileSync(driverLogFile, d); } catch { /* ignore */ } };
driver.stdout.on('data', onDriverText);
driver.stderr.on('data', onDriverText);
let driverExited = false;
driver.on('exit', () => { driverExited = true; });
let sid = null;
const stuckHint = () => /listen|address already in use|in use/i.test(driverLog) ? ' The helper program could not take its connection number (4444 or 4445): an earlier test run is still holding it. Driver notes: ' + driverLog.trim().split('\n').slice(-3).join(' | ') : '';
const call = async (method, p, body) => {
  let r;
  try { r = await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(p.endsWith('/screenshot') ? 25000 : 90000) }); }
  catch (e) { throw new Error(method + ' ' + p + ' got no answer in time (' + e.name + ').' + stuckHint()); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(method + ' ' + p + ' -> ' + r.status + ' ' + JSON.stringify(j).slice(0, 300));
  return j.value;
};
// Stop within 20 s, in plain words, if the helper program never starts answering (instead of a vague 90 s timeout later).
for (let t = 0; ; t++) {
  if (driverExited || t >= 40) {
    console.log('STOP: the test helper program did not start.' + (stuckHint() || ' Driver notes: ' + driverLog.trim().split('\n').slice(-3).join(' | ')));
    driver.kill(); process.exit(3);
  }
  try { await fetch(base + '/status', { signal: AbortSignal.timeout(1000) }); break; } catch { await sleep(500); }
}
const exec = (script, args = []) => call('POST', '/session/' + sid + '/execute/sync', { script, args });
const execAsync = (script, args = []) => call('POST', '/session/' + sid + '/execute/async', { script, args });
const shot = async (name) => { const f = path.join(OUT, name + '.png'); for (let t = 0; t < 3; t++) { try { fs.writeFileSync(f, Buffer.from(await call('GET', '/session/' + sid + '/screenshot'), 'base64')); return f; } catch (e) { await sleep(1500); } } const fb = path.join(process.env.T || '', 'fb/Xvfb_screen0'); try { const x = f.replace(/\.png$/, '.xwd'); fs.copyFileSync(fb, x); return x + ' (taken from the hidden screen itself; convert with ImageMagick)'; } catch { return f + ' (screenshot failed)'; } };
async function finish(code) {
  try { if (sid) await call('DELETE', '/session/' + sid); } catch { /* ignore */ }
  driver.kill();
  process.exit(code);
}
const checkTimeoutSeconds = !wanted.length || wanted.includes('duplicate-rewards') || wanted.includes('citrine-rewards') ? 840 : 480;
setTimeout(() => { console.log('CHECK TIMEOUT (' + checkTimeoutSeconds + ' s)'); finish(1); }, checkTimeoutSeconds * 1000);

// ---- helpers ----
const sideItem = (text) => exec('const want = arguments[0]; const area = (e) => { const r = e.getBoundingClientRect(); return r.width * r.height; }; const els = [...document.querySelectorAll("body *")].filter((e) => (e.innerText || "").trim() === want && e.getClientRects().length && e.getBoundingClientRect().x < 248); els.sort((a, b) => area(a) - area(b)); return els[0] || null;', [text]);
let lastNavMs = null;
async function go(text) {
  const el = await sideItem(text);
  if (!el) return false;
  await exec('arguments[0].scrollIntoView({ block: "center" });', [el]);
  await sleep(300);
  const before = (await pageInfo()).h;
  const t0 = Date.now();
  await call('POST', '/session/' + sid + '/element/' + el[ELEMENT] + '/click', {});
  // wait until the heading changes (or 30 s), then 1 s more so the screen can settle
  let changed = false;
  while (Date.now() - t0 < 30000) { await sleep(150); if ((await pageInfo()).h !== before) { changed = true; break; } }
  lastNavMs = changed ? Date.now() - t0 : null;
  await sleep(1000);
  return true;
}
const pageInfo = () => exec('const t = document.body.innerText; return { h: (document.querySelector("h1,h2") || {}).innerText, crash: /SOMETHING WENT WRONG|is not a function/i.test(t), len: t.length };');
const pressKey = (code) => call('POST', '/session/' + sid + '/actions', { actions: [{ type: 'key', id: 'kb', actions: [{ type: 'keyDown', value: code }, { type: 'keyUp', value: code }] }] });
const KEYS = { End: '\uE010', Home: '\uE011', PageDown: '\uE00F', PageUp: '\uE00E' };
const setSize = (w, h) => call('POST', '/session/' + sid + '/window/rect', { width: w, height: h });

const checks = {
  // Searches the real app for item names (env FIND_ITEMS, names separated by |) on Inventory and on the Cosmetics screen and prints
  // what the cards say. Read only: it types into the search box and reads the screen text, nothing is saved.
  async 'find-items'() {
    const names = (process.env.FIND_ITEMS || '').split('|').map((s) => s.trim()).filter(Boolean);
    const script = 'const done = arguments[arguments.length - 1]; const q = arguments[0]; const ph = arguments[1]; const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); (async () => { const inp = [...document.querySelectorAll("input")].find((i) => new RegExp(ph, "i").test(i.placeholder || "") && !/screens/i.test(i.placeholder || "")); if (!inp) return done("NO SEARCH BOX"); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(inp, q); inp.dispatchEvent(new Event("input", { bubbles: true })); await sleep(1200); const t = document.body.innerText; const k = Math.max(t.indexOf("UNMASTERED"), t.indexOf("OWNED -")); done(t.slice(k, k + 420).replace(/\\n+/g, " | ")); })();';
    for (const [screen, ph] of [['Inventory', 'Search All'], ['Cosmetics, Decorations, Emotes', 'Search cosmetics'], ['Relics', 'Search relics']]) {
      if (!(await go(screen))) { console.log('  ' + screen + ': sidebar item not found'); continue; }
      await sleep(4000);
      for (const q of names) console.log('  [' + screen + '] ' + q + ' => ' + (await execAsync(script, [q, ph])));
    }
  },
  // task 257: like find-items, but then opens each item's ACQUISITION panel and prints the text the panel shows (env FIND_ITEMS, names separated by |).
  // Read only: it types into the search box, clicks the panel button and reads the screen text.
  async 'find-acq'() {
    const { judgePanelText, readNamesFile } = await import('../lib/acquisition-panel-verdict.mjs');
    const defaultNewItemsPath = new URL('../../../../wiki_xml_export/update-home/game-coverage/new-items.txt', import.meta.url).pathname;
    let names;
    if (process.env.FIND_FILE) {
      names = readNamesFile(process.env.FIND_FILE);
    } else if (process.env.FIND_ITEMS) {
      names = process.env.FIND_ITEMS.split('|').map((s) => s.trim()).filter(Boolean);
    } else {
      names = fs.existsSync(defaultNewItemsPath) ? readNamesFile(defaultNewItemsPath) : [];
    }
    if (names.length === 0) {
      console.log('find-acq: no new items to check');
      return;
    }
    const verdicts = [];
    const script = 'const done = arguments[arguments.length - 1]; const q = arguments[0]; const ph = arguments[1]; const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); (async () => { const inp = [...document.querySelectorAll("input")].find((i) => new RegExp(ph, "i").test(i.placeholder || "") && !/screens/i.test(i.placeholder || "")); if (!inp) return done("NO SEARCH BOX"); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(inp, q); inp.dispatchEvent(new Event("input", { bubbles: true })); await sleep(1200); const before = document.body.innerText; const b = [...document.querySelectorAll("button,[role=button],div,span")].filter((e) => e.children.length === 0 && /^acquisition$/i.test((e.innerText || "").trim()))[0]; if (b) b.click(); else { const c = [...document.querySelectorAll("*")].filter((e) => e.children.length === 0 && (e.innerText || "").trim().toLowerCase() === q.toLowerCase())[0]; if (!c) return done("NO ACQUISITION BUTTON"); c.click(); } await sleep(1500); const after = document.body.innerText; const h = [...document.querySelectorAll("*")].filter((e) => e.children.length === 0 && /^how to obtain$/i.test((e.innerText || "").trim()))[0]; let n = h; for (let i = 0; n && i < 3; i++) n = n.parentElement; const add = n ? n.innerText.replace(/\\n+/g, " | ") : after.split("\\n").filter((l) => l.trim() && !before.includes(l)).join(" | "); done(add.slice(0, 700) || "PANEL TEXT NOT FOUND"); })();';
    for (const [screen, ph] of [['Inventory', 'Search All'], ['Cosmetics, Decorations, Emotes', 'Search cosmetics'], ['Relics', 'Search relics']]) {
      if (!(await go(screen))) { console.log('  ' + screen + ': sidebar item not found'); continue; }
      await sleep(4000);
      for (const q of names) {
        const text = await execAsync(script, [q, ph]);
        const v = judgePanelText(text);
        verdicts.push({ screen, q, ok: v.ok });
        console.log('  [' + screen + '] ' + q + ' => ' + (v.ok ? 'OK   ' : 'FAIL ') + v.reason + ' | ' + String(text).slice(0, 300));
      }
    }
    // An item only has to show a real way-to-get on ONE of the two screens (Inventory or Cosmetics).
    const bad = names.filter((q) => !verdicts.some((v) => v.q === q && v.ok));
    console.log('  find-acq result: ' + (names.length - bad.length) + ' of ' + names.length + ' items show a real way-to-get' + (bad.length ? '; NONE FOUND FOR: ' + bad.join(', ') : ' (PASS)'));
  },
  // task 156: the picture-loading permission must allow files inside the app's data folder and refuse every other file.
  // Asks the real app (real Rust, real asset address) for each file; only the status number is printed, never file contents.
  // task 156: after the permission was narrowed, pictures must still load on these screens (counts loaded and broken pictures)
  async 'pictures-load'() {
    const count = 'const imgs = [...document.querySelectorAll("img")].filter((i) => i.getClientRects().length); const broken = imgs.filter((i) => i.complete && i.naturalWidth === 0); return { shown: imgs.length, loaded: imgs.filter((i) => i.complete && i.naturalWidth > 0).length, broken: broken.length, brokenSample: broken.slice(0, 3).map((i) => (i.currentSrc || i.src || "").slice(0, 260)) };';
    for (const screen of ['Dashboard', 'Inventory', 'Mods', 'Relics', 'Maps']) {
      if (!(await go(screen))) { console.log('  ' + screen + ': sidebar item not found'); continue; }
      await sleep(5000);
      console.log('  ' + screen + ': ' + JSON.stringify(await exec(count)) + ' crash=' + (await pageInfo()).crash);
      console.log('  screenshot: ' + await shot('pictures-' + screen));
    }
  },
  async 'asset-scope'() {
    await sleep(3000);
    const root = await execAsync('const done = arguments[arguments.length - 1]; window.__TAURI_INTERNALS__.invoke("get_data_root_path").then(done, (e) => done("ERR " + e));');
    console.log('  data folder: ' + root);
    const probe = 'const done = arguments[arguments.length - 1]; const url = window.__TAURI_INTERNALS__.convertFileSrc(arguments[0], "asset"); fetch(url).then(async (r) => { const b = await r.arrayBuffer(); done({ status: r.status, bytes: b.byteLength }); }, (e) => done({ error: String(e).slice(0, 80) }));';
    const cases = [
      { label: 'INSIDE data folder (settings file)', path: root + '/data/user/settings.json', expect: 'allowed' },
      { label: 'INSIDE data folder (an app picture)', path: root + '/data/assets/ui/CursorDefault.png', expect: 'allowed' },
      { label: 'OUTSIDE (/etc/hostname)', path: '/etc/hostname', expect: 'refused' },
      { label: 'OUTSIDE (/etc/passwd)', path: '/etc/passwd', expect: 'refused' },
      { label: 'OUTSIDE (/etc/os-release)', path: '/etc/os-release', expect: 'refused' },
      { label: 'OUTSIDE (climb out with ..)', path: root + '/../../../../../../etc/hostname', expect: 'refused' },
    ];
    let bad = 0;
    for (const c of cases) {
      const r = await execAsync(probe, [c.path]);
      const got = r && r.status === 200 && r.bytes > 0 ? 'allowed' : 'refused';
      const ok = got === c.expect;
      if (!ok) bad++;
      console.log('  ' + (ok ? 'OK   ' : 'WRONG') + ' ' + c.label + ': expected ' + c.expect + ', got ' + got + ' ' + JSON.stringify(r));
    }
    console.log('  asset-scope result: ' + (bad ? bad + ' WRONG' : 'all ' + cases.length + ' as expected'));
  },
  // task 155: the REAL open-link command (real Rust, installed app) must refuse every bad link. Only bad links are sent:
  // a good link would really try to open a browser. The accepted side is covered by the Rust tests (open_url_tests).
  async 'open-url'() {
    await sleep(4000);
    const bad = ['file:///etc/hosts', 'http://warframe.com/', 'https://example.com/', 'https://evilwarframe.com/', 'https://warframe.com.evil.io/', 'https://warframe.com@evil.io/', 'https://user:pass@warframe.com/', 'javascript:alert(1)', 'ftp://warframe.com/', ''];
    let refused = 0;
    for (const url of bad) {
      const r = await execAsync('const done = arguments[arguments.length - 1]; window.__TAURI_INTERNALS__.invoke("open_url", { url: arguments[0] }).then(() => done({ ok: true }), (e) => done({ ok: false, err: String(e) }));', [url]);
      const good = r && r.ok === false && /^Blocked link:/.test(r.err);
      if (good) refused++;
      console.log('  ' + (good ? 'REFUSED ' : 'NOT REFUSED ') + JSON.stringify(url) + ' -> ' + JSON.stringify(r));
    }
    console.log('  open-url: ' + refused + ' of ' + bad.length + ' bad links refused by the real app' + (refused === bad.length ? ' (PASS)' : ' (FAIL)'));
  },
  async 'language-reload'() {
    const evidenceFile = path.join(OUT, 'language-reload.json');
    const evidence = { status: 'running', reloads: [] };
    const logDir = path.join(process.env.T || '', 'xdg/kiedas-orbiter-preview/data/user/logs');
    const logFiles = () => fs.readdirSync(logDir).filter(name => /^app-.*\.log$|^session-.*\.jsonl$/.test(name))
      .map(name => path.join(logDir, name));
    const offsets = new Map();
    const save = () => fs.writeFileSync(evidenceFile, JSON.stringify(evidence, null, 2) + '\n');
    const waitFor = async (description, probe, limit = 50000) => {
      const started = Date.now();
      do {
        const value = await probe();
        if (value) return value;
        await sleep(500);
      } while (Date.now() - started < limit);
      throw new Error(description + ' not observed within ' + limit + ' ms');
    };
    const uiState = () => exec(`
      const overlays = [...document.querySelectorAll('.fixed.inset-0')].filter(e => {
        const r = e.getBoundingClientRect(), s = getComputedStyle(e);
        return r.width > innerWidth * .9 && r.height > innerHeight * .9 && s.display !== 'none' && s.visibility !== 'hidden';
      });
      return {
        heading: document.querySelector('main h1, main h2')?.textContent || null,
        crash: /something went wrong/i.test(document.body.innerText),
        loadingOverlay: overlays.some(e => e.querySelector('.animate-spin')),
        blockingOverlay: overlays.length > 0,
        settingsReady: Boolean(document.querySelector('#preview-settings-language button')),
        token: window.__task12ReloadToken || null,
      };
    `);
    const clickElement = async (element, description) => {
      if (!element) throw new Error(description + ' missing');
      await exec('arguments[0].scrollIntoView({ block: "center" });', [element]);
      await call('POST', '/session/' + sid + '/element/' + element[ELEMENT] + '/click', {});
    };
    const settings = async () => {
      if (!(await uiState()).settingsReady) {
        await clickElement(await exec('return document.querySelector("[data-nav=settings]") || document.querySelector("#nav-settings");'), 'Settings navigation');
      }
      return waitFor('usable Settings language picker', async () => {
        const state = await uiState();
        return state.settingsReady && !state.crash && !state.blockingOverlay ? state : null;
      }, 15000);
    };
    const observeReload = async (round, action, button, prepare = '') => {
      const token = 'task12-' + round + '-' + action;
      // The affirmative answer is supplied only in this throwaway document.
      // The actual Settings handler, safeReload, IPC and navigation stay real.
      await exec(`
        window.__task12ReloadToken = arguments[0];
        ${prepare}
      `, [token]);
      const started = Date.now();
      const result = { round, action, status: 'running' };
      evidence.reloads.push(result);
      save();
      try {
        await clickElement(button, action + ' button');
        await waitFor(action + ' document reload and cleared loading screen', async () => {
          let state;
          try { state = await uiState(); } catch { return null; } // old document disappears during reload
          result.lastState = state;
          if (state.crash) throw new Error(action + ' shows a crash screen');
          return state.token !== token && state.heading && !state.blockingOverlay ? state : null;
        // The language data check can take 30-120 s (the app waits at most 120 s before reloading anyway).
        }, action === 'language' ? 140000 : 50000);
        // A second real click proves navigation works after the new document loads.
        result.recovered = await settings();
        result.waitedMs = Date.now() - started;
        result.status = 'passed';
        console.log('  PASS: round=' + round + ' action=' + action + ' waitedMs=' + result.waitedMs
          + ' documentReloaded=true loadingOverlay=false SettingsUsable=true');
      } catch (error) {
        result.waitedMs = Date.now() - started;
        result.status = 'failed';
        result.error = error.message;
        console.log('  FAIL: round=' + round + ' action=' + action + ' waitedMs=' + result.waitedMs
          + ' lastState=' + JSON.stringify(result.lastState) + ' error=' + error.message);
        throw error;
      } finally { save(); }
    };
    try {
      evidence.sourceHead = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();
      evidence.build = await exec('return document.querySelector("[title=\\"Build id\\"]")?.textContent || (document.body.innerText.match(/Build [0-9a-f]+ [0-9-]+ [0-9:]+/) || [null])[0];');
      const buildHash = evidence.build?.match(/Build ([0-9a-f]+)/)?.[1];
      evidence.buildMatchesHead = buildHash ? evidence.sourceHead.startsWith(buildHash) : null;
      console.log('  build=' + JSON.stringify(evidence.build) + ' sourceHead=' + evidence.sourceHead
        + ' buildMatchesHead=' + evidence.buildMatchesHead);
      for (const file of logFiles()) offsets.set(file, fs.statSync(file).size);
      if (!offsets.size) throw new Error('no app logs found for callback search');
      await settings();
      for (let round = 1; round <= 3; round++) {
        const language = await exec(`
          const buttons = [...document.querySelectorAll('#preview-settings-language button')];
          const selected = buttons.find(e => e.className.includes('bg-kronos-accent/10'))?.textContent.trim();
          const target = selected === 'Deutsch' ? 'English' : 'Deutsch';
          return buttons.find(e => e.textContent.trim() === target) || null;
        `);
        const languageName = language && await exec('return arguments[0].textContent.trim();', [language]);
        console.log('  round=' + round + ' change game language to=' + languageName);
        await observeReload(round, 'language', language);
        // This icon is unique to Reload UI within the existing Help section,
        // so changing the game/UI language does not invalidate the selector.
        const reload = await exec('return [...document.querySelectorAll("#preview-settings-help button")].find(e => e.querySelector("svg.lucide-refresh-cw")) || null;');
        await observeReload(round, 'Reload UI', reload, `
          window.__task12ConfirmCalls = 0;
          window.confirm = () => { window.__task12ConfirmCalls++; return true; };
        `);
      }
      evidence.status = 'passed';
    } catch (error) {
      evidence.status = 'failed';
      evidence.error = error.message;
      console.log('  FAIL: language-reload: ' + error.message);
      throw error;
    } finally {
      evidence.callbackMatches = [];
      try {
        for (const file of logFiles()) {
          const end = fs.statSync(file).size, start = offsets.get(file) || 0;
          if (end < start) throw new Error('app log shortened during check: ' + file);
          const data = Buffer.alloc(end - start), fd = fs.openSync(file, 'r');
          try { fs.readSync(fd, data, 0, data.length, start); } finally { fs.closeSync(fd); }
          for (const line of data.toString('utf8').split('\n').filter(line => /callback id/i.test(line))) {
            evidence.callbackMatches.push({ file, line });
          }
        }
        evidence.driverCallbackMatches = driverLog.split('\n').filter(line => /callback id/i.test(line));
        evidence.callbackSearch = 'completed';
        console.log('  callback id search: appLogMatches=' + evidence.callbackMatches.length
          + ' driverLogMatches=' + evidence.driverCallbackMatches.length);
        for (const match of evidence.callbackMatches) console.log('  callback id: ' + match.line);
        for (const line of evidence.driverCallbackMatches) console.log('  callback id driver: ' + line);
      } catch (error) {
        evidence.callbackSearch = 'failed';
        evidence.callbackSearchError = error.message;
        console.log('  FAIL: callback id log search: ' + error.message);
      }
      // A callback-id notice is harmless when the app itself logged (reload.pending) that a request was
      // still unanswered at reload time: the late answer to that request is dropped. Notices beyond the
      // number of such pending requests are unexplained and still fail the check.
      const explained = (driverLog.match(/reload\.pending (\{.*\})/g) || []).reduce((sum, line) => {
        try { return sum + (JSON.parse(line.slice('reload.pending '.length)).pending || []).length; } catch { return sum; }
      }, 0);
      const unexplained = Math.max(0, (evidence.driverCallbackMatches?.length || 0) - explained);
      evidence.callbackExplainedByPendingRequest = Math.min(explained, evidence.driverCallbackMatches?.length || 0);
      evidence.callbackUnexplained = unexplained;
      console.log('  callback id notices explained by a pending request at reload=' + evidence.callbackExplainedByPendingRequest + ' unexplained=' + unexplained);
      if (unexplained || (evidence.callbackMatches.length && !explained) || evidence.callbackSearch !== 'completed') evidence.status = 'failed';
      save();
      console.log('  ' + (evidence.status === 'passed' ? 'PASS' : 'FAIL') + ': language-reload '
        + evidence.reloads.filter(result => result.status === 'passed').length + '/6 reloads recovered');
      console.log('  language-reload evidence: ' + evidenceFile);
      if (evidence.status !== 'passed') throw new Error(evidence.error || 'language-reload log check failed');
    }
  },
  // task 44: duplicate OCR readings and an unreadable control, with whole-screen evidence
  async 'duplicate-rewards'() {
    const startedAt = Date.now();
    const elapsed = (stage) => console.log('  elapsed seconds=' + ((Date.now() - startedAt) / 1000).toFixed(1) + ' after ' + stage);
    const saved = new Set();
    const note = (step, e) => console.log('  NOT DETERMINED: ' + step + ': ' + e.message);
    const attempt = async (step, fn) => { try { return await fn(); } catch (e) { note(step, e); } };
    const root = process.env.T;
    const citrine = process.env.REAL_APP_CITRINE === '1';
    const main = await call('GET', '/session/' + sid + '/window');
    // Bound the entire request, including reading its body, to the window's remaining time.
    const windowCall = async (method, suffix, body, deadline, limit = 9500) => {
      const remaining = Math.min(limit, deadline - Date.now());
      if (remaining <= 0) throw new Error('window time budget exhausted');
      const response = await fetch(base + '/session/' + sid + suffix, {
        method, headers: { 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(remaining),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(method + ' ' + suffix + ' -> ' + response.status + ' ' + JSON.stringify(data).slice(0, 300));
      return data.value;
    };
    const runImageTool = (command, args) => new Promise((resolve, reject) => {
      // Keep ImageMagick to one worker and below interactive processes in priority.
      const child = spawn('nice', ['-n', '19', command, '-limit', 'thread', '1', ...args], {
        stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, MAGICK_THREAD_LIMIT: '1' },
      });
      let stderr = '';
      const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
      child.stderr.on('data', (data) => { stderr += data; });
      child.on('error', (e) => { clearTimeout(timer); reject(e); });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(command + ' exit=' + code + ' ' + stderr));
      });
    });
    const converter = ['magick', 'convert'].map((name) =>
      (process.env.PATH || '').split(path.delimiter).map((dir) => path.join(dir, name)).find((file) => {
        try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; }
      })
    ).find(Boolean);
    const screen = (name, origin) => {
      if (!root) throw new Error('T is not set; hidden screen location is unknown');
      const file = path.join(OUT, name + '.xwd');
      fs.copyFileSync(path.join(root, 'fb/Xvfb_screen0'), file);
      saved.add(file);
      console.log('  whole hidden screen: ' + file + (origin == null ? ' (before card event)' : ' (elapsedMs=' + (Date.now() - origin) + ')'));
      return file;
    };
    const textWindows = new Set();
    let handles = [];
    const windows = async (prefix, control) => {
      const selected = handles.filter((handle) => !control || textWindows.has(handle));
      console.log('  ' + prefix + ' windows to inspect: ' + selected.length + ' ' + JSON.stringify(selected));
      try {
        for (const [index, handle] of handles.entries()) {
          if (!selected.includes(handle)) continue;
          const deadline = Date.now() + 9500;
          try {
            await windowCall('POST', '/window', { handle }, deadline);
            const exec = (script) => windowCall('POST', '/execute/sync', { script, args: [] }, deadline);
            const text = await exec('return document.body.innerText;');
            console.log('  visible window text (' + handle + '):\n' + text);
            if (!control && text.trim()) textWindows.add(handle);
            try {
              // One attempt only; hidden windows must never enter shot's retry loop.
              const png = await windowCall('GET', '/screenshot', undefined, deadline, 8000);
              const file = path.join(OUT, prefix + '-window-' + (index + 1) + '.png');
              fs.writeFileSync(file, Buffer.from(png, 'base64'));
              saved.add(file);
              console.log('  picture: ' + file);
            } catch (e) {
              if (!text.trim()) console.log('  handle=' + JSON.stringify(handle) + ' skipped: window not visible');
              note('window screenshot ' + handle, e);
            }
          } catch (e) { note('window ' + handle, e); }
          finally { elapsed(prefix + ' window ' + handle); }
        }
      } finally {
        await windowCall('POST', '/window', { handle: main }, Date.now() + 9500);
        elapsed(prefix + ' return to main window');
      }
    };
    const logDir = root && path.join(root, 'xdg/kiedas-orbiter-preview/data/user/logs');
    const logFiles = () => {
      if (!logDir) throw new Error('T is not set; app log location is unknown');
      return fs.readdirSync(logDir).filter((file) => /^app-.*\.log$/.test(file))
        .map((file) => ({ file: path.join(logDir, file), stat: fs.statSync(path.join(logDir, file)) }))
        .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
    };
    const logStart = () => {
      const files = logFiles();
      if (!files.length) throw new Error('no app-*.log found');
      console.log('  newest app log: ' + files[0].file + ' bytes before first event=' + files[0].stat.size);
      // Include all existing sizes so a midnight rollover also contains only new bytes.
      return new Map(files.map(({ file, stat }) => [file, stat.size]));
    };
    const logs = (prefix, offsets) => {
      if (!offsets) throw new Error('app log starting sizes were not recorded');
      const relay = [], summaries = [], errors = [];
      for (const { file, stat } of logFiles()) {
        const start = offsets.get(file) || 0;
        if (stat.size < start) { console.log('  NOT DETERMINED: log was shortened: ' + file); continue; }
        const bytes = Buffer.alloc(stat.size - start);
        const fd = fs.openSync(file, 'r');
        try { fs.readSync(fd, bytes, 0, bytes.length, start); } finally { fs.closeSync(fd); }
        for (const line of bytes.toString('utf8').split('\n').filter(Boolean)) {
          if (line.includes('[RELAY EVENT]')) {
            relay.push(line);
            console.log(line);
            if (line.includes('Event: overlay-update-ocr, Payload: ')) {
              try {
                const data = JSON.parse(line.slice(line.indexOf('Payload: ') + 'Payload: '.length));
                const summary = 'slot ' + data.slot + ': ' + (data.unmatched
                  ? 'UNMATCHED raw_text=' + data.raw_text
                  : data.confirmed_reward || 'NOT DETERMINED: confirmed reward name missing');
                summaries.push(summary);
              } catch (e) { note('reading overlay-update-ocr log entry', e); }
            }
          }
          if (/ERROR|panic|failed/i.test(line)) { errors.push(line); console.log(line); }
        }
        offsets.set(file, stat.size);
      }
      console.log('  ' + prefix + ' relay lines=' + relay.length + ' OCR summaries=' + summaries.length + ' error lines=' + errors.length);
      for (const summary of summaries) console.log('  ' + summary);
      const file = path.join(OUT, prefix + '-app-log.txt');
      fs.writeFileSync(file, [...relay, ...summaries, ...errors].join('\n') + '\n');
      saved.add(file);
      console.log('  collected app log: ' + file);
    };
    const emit = async (event, payload) => {
      const result = await execAsync(`
        const done = arguments[arguments.length - 1];
        window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: arguments[0], payload: arguments[1] })
          .then(() => done({ emitted: true }), (error) => done({ error: String(error) }));
      `, [event, payload]);
      if (!result?.emitted) throw new Error(event + ': ' + JSON.stringify(result));
      console.log('  sent ' + event + ': ' + JSON.stringify(payload));
    };
    let squad, readable;
    await attempt('real relic rewards and squad payload', async () => {
      if (!root) throw new Error('T is not set; copied export location is unknown');
      const dir = path.join(root, 'xdg/kiedas-orbiter-preview/data/export');
      const read = (file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      const targets = [
        '/Lotus/StoreItems/Types/Recipes/WarframeRecipes/YareliPrimeChassisBlueprint',
        '/Lotus/StoreItems/Types/Recipes/Weapons/AkbroncoPrimeBlueprint',
      ];
      const official = read('de/ExportRelicArcane_en.json').ExportRelicArcane;
      const relics = read('ExportRelics.json');
      const rewards = read('ExportRewards.json');
      if (citrine) {
        // task 17: the four Citrine Prime parts, each from the real official Intact relic that holds it; one squad member per relic.
        const parts = [
          ['CitrinePrimeBlueprint', 'Citrine Prime Blueprint'], ['CitrinePrimeHelmetBlueprint', 'Citrine Prime Neuroptics Blueprint'],
          ['CitrinePrimeChassisBlueprint', 'Citrine Prime Chassis Blueprint'], ['CitrinePrimeSystemsBlueprint', 'Citrine Prime Systems Blueprint'],
        ];
        squad = []; readable = [];
        for (const [file, name] of parts) {
          const reward = '/Lotus/StoreItems/Types/Recipes/WarframeRecipes/' + file;
          const hit = official.find((r) => r.uniqueName.endsWith('Bronze') && relics[r.uniqueName] && r.relicRewards?.some((x) => x.rewardName === reward));
          if (!hit) throw new Error('no official Intact relic holding ' + file);
          const e = relics[hit.uniqueName];
          const pool = e.relicRewards || rewards[e.rewardManifest]?.flat() || [];
          if (!pool.some((x) => (x.rewardName || x.type) === reward)) throw new Error('copied app reward pool lacks ' + file + ' in ' + hit.name);
          const era = hit.name.split(' ')[0]; // the app's list has no era field for these; the official name starts with it (e.g. "Meso C11 Relic")
          squad.push({ unique_name: hit.uniqueName, tier: era, era, refinement: 'Intact' });
          readable.push(name);
          console.log('  ' + name + ' <- ' + hit.name + ' ' + hit.uniqueName + ' official entry: ' + JSON.stringify(hit.relicRewards.find((x) => x.rewardName === reward)));
        }
        return;
      }
      const relic = official.find((r) => r.uniqueName.endsWith('Bronze') && relics[r.uniqueName]?.era &&
        targets.every((target) => r.relicRewards?.some((reward) => reward.rewardName === target)));
      if (!relic) throw new Error('no official Intact relic containing both requested rewards in the copied app catalog');
      const entry = relics[relic.uniqueName];
      const pool = entry.relicRewards || rewards[entry.rewardManifest]?.flat() || [];
      if (!targets.every((target) => pool.some((reward) => (reward.rewardName || reward.type) === target))) {
        throw new Error('copied app reward pool does not contain both official rewards');
      }
      // Like relicParser.resolveDisplayName: recipe result name plus the English blueprint suffix.
      const recipes = read('de/ExportRecipes_en.json').ExportRecipes;
      const deWeaponsEn = read('de/ExportWeapons_en.json');
      const items = [...read('de/ExportResources_en.json').ExportResources, ...deWeaponsEn.ExportWeapons, ...(deWeaponsEn.ExportRailjackWeapons ?? [])];
      readable = targets.map((target) => {
        const recipe = recipes.find((r) => r.uniqueName === target.replace('/StoreItems/', '/'));
        const item = items.find((r) => r.uniqueName === recipe?.resultType);
        if (!item?.name || item.name.startsWith('/Lotus/')) throw new Error('official English recipe result name missing for ' + target);
        return item.name + ' Blueprint';
      });
      squad = Array.from({ length: 4 }, () => ({ unique_name: relic.uniqueName, tier: entry.era, era: entry.era, refinement: 'Intact' }));
      console.log('  copied official relic: ' + relic.name + ' ' + relic.uniqueName);
      for (const reward of relic.relicRewards) console.log('  official reward entry: ' + JSON.stringify(reward));
      console.log('  readable control names: ' + JSON.stringify(readable));
    });
    elapsed('read copied reward data');
    const open = async (session) => {
      if (!squad) throw new Error('squad payload could not be determined from the copied export');
      await emit('scanner-relic-phase-start', { squad_size: 4, session_id: session });
      await sleep(250);
      await emit('fissure-relic-phase', { event_type: 'relic_phase_start', squad_relics: squad, local_reward: null, squad_size: 4, void_tier: null });
      // A local reward would override slot 1, masking the nonsense control reading.
      await sleep(750);
    };
    // Keep one cursor through both passes, including time spent saving pictures.
    const offsets = await attempt('record app log sizes before first event', async () => logStart());
    elapsed('record app log sizes');
    const convertFrames = async (frames) => {
      if (!converter) console.log('  PNG conversion unavailable: neither magick nor convert exists');
      for (const file of converter ? frames : []) {
        await attempt('PNG conversion for ' + file, async () => {
          const png = file.replace(/\.xwd$/, '.png');
          await runImageTool(converter, [file, png]);
          saved.add(png);
          console.log('  whole hidden screen PNG: ' + png);
        });
      }
    };
    const pass = async (prefix, session, texts, closeFirst) => {
      console.log('  ' + prefix + (closeFirst ? ' control: slot 1 input is nonsense; inspect its UNMATCHED log entry' : ' duplicate readings'));
      const frames = [];
      const before = await attempt(prefix + ' screen before events', async () => screen(prefix + '-before'));
      await convertFrames(before ? [before] : []);
      elapsed(prefix + ' before whole-screen pictures');
      try {
        if (closeFirst) {
          await attempt('close previous reward session', () => emit('fissure-reward-closed', {}));
          await sleep(250);
          elapsed(prefix + ' close previous session');
        }
        const opened = await attempt('open ' + prefix + ' session', async () => { await open(session); return true; });
        elapsed(prefix + ' session-opening events');
        if (opened && texts) await attempt(prefix + ' card event', () => emit('fissure-ocr-band', {
          text: texts.join(' | '), slot_results: texts.map((text, i) => ({ slot: i + 1, text })), is_debug: true,
        }));
        else console.log('  NOT DETERMINED: ' + prefix + ' card event needs verified squad and readable reward data');
        const sentAt = Date.now();
        elapsed(prefix + ' card event');
        for (const seconds of [3, 8]) {
          await sleep(Math.max(0, sentAt + seconds * 1000 - Date.now()));
          const file = await attempt(prefix + ' screen after ' + seconds + ' seconds', async () => screen(prefix + '-after-' + seconds + 's', sentAt));
          if (file) frames.push(file);
          elapsed(prefix + ' whole-screen picture at ' + seconds + ' seconds');
        }
      } finally {
        await attempt(prefix + ' added app log lines', async () => logs(prefix, offsets));
        elapsed(prefix + ' log summary');
        // Convert after the timed captures, so conversion cannot delay those pictures.
        await convertFrames(frames);
        elapsed(prefix + ' whole-screen PNG conversion');
      }
      await attempt(prefix + ' window handles and visible text', () => windows(prefix, closeFirst));
      elapsed(prefix + ' per-window pass');
    };
    try {
      await attempt('initial window handles', async () => {
        handles = await call('GET', '/session/' + sid + '/window/handles');
        console.log('  initial window handles: ' + handles.length + ' ' + JSON.stringify(handles));
      });
      elapsed('list initial window handles');
      const session = Date.now();
      if (citrine) await pass('citrine', session, readable, false);
      else await pass('dup', session, ['Yareli-Prime Chassis Blueprint', 'Yareli-Prime Chassis Blueprint', 'AkbrOnco Prime Blueprint', 'AkbrOnco Prime Blueprint'], false);
      if (!citrine) await pass('dup-control', session + 1, readable && ['Zzxq Qqpl Blorp', readable[0], readable[1], readable[1]], true);
    } finally {
      await attempt('remaining app log lines', async () => logs('dup-final', offsets));
      elapsed('remaining app log lines');
      console.log('  Files saved by duplicate-rewards:');
      for (const file of saved) console.log('  ' + file);
      if (!saved.size) console.log('  (none)');
      elapsed('saved-file list');
    }
  },
  // task 17: the four Citrine Prime parts through the real reward screen (same machinery as duplicate-rewards)
  // task 94: a long relic list in an item drawer must open and close and show Axi A2 rows
  async 'relic-group'() {
    const clickText = async (text, sideOnly = false) => {
      const el = await exec('const want = arguments[0]; const side = arguments[1]; const area = (e) => { const r = e.getBoundingClientRect(); return r.width * r.height; }; const els = [...document.querySelectorAll("body *")].filter((e) => (e.innerText || "").trim().startsWith(want) && e.getClientRects().length && (!side || e.getBoundingClientRect().x < 248)); els.sort((a, b) => area(a) - area(b)); return els[0] || null;', [text, sideOnly]);
      if (!el) return false;
      await exec('arguments[0].scrollIntoView({ block: "center" });', [el]);
      await call('POST', '/session/' + sid + '/element/' + el[ELEMENT] + '/click', {});
      await sleep(1500);
      return true;
    };
    const state = () => exec('const t = document.querySelector(".preview-acq-disclosure-toggle"); return { toggle: t ? t.innerText : null, expanded: t ? t.getAttribute("aria-expanded") : null, rows: [...document.querySelectorAll(".preview-acq-alt-rows .preview-acq-alt-row")].map((r) => r.innerText), crash: /SOMETHING WENT WRONG|is not a function/i.test(document.body.innerText) };');
    console.log('== relic-group (task 94)');
    console.log('  open Inventory: ' + (await go('Inventory')));
    await exec('const i = [...document.querySelectorAll("input")].find((x) => x.placeholder === "Search All..."); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, "Lex Prime Barrel"); i.dispatchEvent(new Event("input", { bubbles: true }));');
    await sleep(2500);
    console.log('  click SOURCES: ' + (await clickText('SOURCES')));
    const closed = await state();
    console.log('  drawer closed: toggle="' + closed.toggle + '" expanded=' + closed.expanded + ' rows=' + closed.rows.length);
    console.log('  click toggle: ' + (closed.toggle ? await clickText(closed.toggle.trim()) : false));
    const open = await state();
    console.log('  drawer open: expanded=' + open.expanded + ' rows=' + open.rows.length + ' axiA2=' + JSON.stringify(open.rows.filter((r) => /Axi A2/.test(r))) + ' crash=' + open.crash);
    console.log('  click toggle again: ' + (closed.toggle ? await clickText(closed.toggle.trim()) : false));
    const shut = await state();
    console.log('  drawer closed again: expanded=' + shut.expanded + ' rows=' + shut.rows.length);
    console.log('  screenshot: ' + await shot('relic-group'));
    const ok = closed.expanded === 'false' && open.expanded === 'true' && open.rows.some((r) => /Axi A2 \(Common\)/.test(r)) && shut.rows.length === 0 && !open.crash;
    console.log('  RESULT: ' + (ok ? 'PASS' : 'FAIL'));
  },
  // task 126: print what the Foundry screen really shows in the built app, and take a picture
  async 'foundry-look'() {
    console.log('== foundry-look');
    console.log('  open Collectibles first: ' + (await go('Collectibles')));
    console.log('  open Foundry: ' + (await go('Foundry')));
    const first = await pageInfo();
    console.log('  right after: heading=' + JSON.stringify(first.h) + ' textLen=' + first.len);
    const tStart = Date.now();
    while (Date.now() - tStart < 15000 && (await pageInfo()).h !== 'FOUNDRY') await sleep(100);
    console.log('  Foundry heading appeared ' + (Date.now() - tStart) + ' ms after the 1 s settle (limit 15000)');
    await sleep(500);
    const later = await pageInfo();
    console.log('  6 s later: heading=' + JSON.stringify(later.h) + ' textLen=' + later.len);
    const text = await exec('return document.body.innerText;');
    console.log('  page text: ' + JSON.stringify(String(text).slice(0, 900)));
    console.log('  headings: ' + JSON.stringify(await exec('return [...document.querySelectorAll("h1,h2,h3")].map((e) => e.innerText).slice(0, 8);')));
    console.log('  screenshot: ' + await shot('foundry-look'));
  },
  async 'citrine-rewards'() { process.env.REAL_APP_CITRINE = '1'; return checks['duplicate-rewards'](); },
  // tasks 55, 32: every sidebar screen opens without the crash message
  async sweep() {
    const labels = ['Dashboard', 'Inventory', 'Mastery', 'Mods', 'Cosmetics, Decorations, Emotes', 'Collectibles', 'Foundry', 'Relics', 'Relic Planner', 'Prime Resurgence', 'Farming Targets', 'Market', 'Rivens', 'History', 'Adversaries', 'Maps', 'Wiki', 'Notes', 'Checklist', 'Settings', 'About'];
    for (const l of labels) {
      const ok = await go(l);
      const i = ok ? await pageInfo() : null;
      console.log('  ' + l.padEnd(32) + (ok ? 'heading=' + JSON.stringify(i.h) + ' crash=' + i.crash + ' textLen=' + i.len + ' openedAfterMs=' + lastNavMs : 'NOT FOUND'));
    }
  },
  // task 115: every Inventory side-list category shows its own picture, and each picture really loaded
  async 'category-icons'() {
    await setSize(1400, 900);
    if (!(await go('Inventory'))) { console.log('  Inventory NOT FOUND'); return; }
    await sleep(2500);
    const rows = await exec('return [...document.querySelectorAll("nav[aria-label] button, nav[aria-label] a")].map(b => { const i = b.querySelector("img"); return { label: (b.innerText || "").trim(), src: i ? i.currentSrc || i.src : null, ok: i ? (i.complete && i.naturalWidth > 0) : false }; }).filter(r => r.label);');
    const seen = new Map(); let bad = 0;
    for (const r of rows) {
      const key = r.src ? r.src.replace(/^.*\//, '').replace(/[?!#].*$/, '') : '(none)';
      const dup = seen.has(key) && key !== '(none)' ? ' DUPLICATE of ' + seen.get(key) : '';
      if (!seen.has(key)) seen.set(key, r.label);
      if (!r.ok || dup) bad++;
      console.log('  ' + r.label.padEnd(22) + key.padEnd(34) + 'loaded=' + r.ok + dup);
    }
    console.log('  CATEGORY-ICONS rows=' + rows.length + ' problems=' + bad);
    await shot('category-icons');
  },
  // task 6: frame timing while every screen is resized in six directions (no screenshots)
  async 'resize-all'() {
    const labels = ['Dashboard', 'Inventory', 'Mastery', 'Mods', 'Cosmetics, Decorations, Emotes', 'Collectibles', 'Foundry', 'Relics', 'Relic Planner', 'Prime Resurgence', 'Farming Targets', 'Market', 'Rivens', 'History', 'Adversaries', 'Maps', 'Wiki', 'Notes', 'Checklist', 'Settings', 'About'];
    const directions = [
      { name: 'narrower', start: [1400, 900], end: [1100, 900] },
      { name: 'wider', start: [1100, 900], end: [1400, 900] },
      { name: 'shorter', start: [1400, 900], end: [1400, 600] },
      { name: 'taller', start: [1400, 600], end: [1400, 900] },
      { name: 'diagonal shrink', start: [1400, 900], end: [1100, 600] },
      { name: 'diagonal grow', start: [1100, 600], end: [1400, 900] },
    ];
    const results = [];
    const settleText = async () => {
      let prior = null, stableSince = Date.now();
      const started = Date.now();
      while (Date.now() - started < 20000) {
        const current = await exec('return document.body.innerText');
        if (current !== prior) { prior = current; stableSince = Date.now(); }
        else if (Date.now() - stableSince >= 1500) break;
        await sleep(200);
      }
    };
    for (const label of labels) {
      await setSize(1400, 900);
      const opened = await go(label);
      if (!opened) { console.log('  ' + label.padEnd(32) + 'NOT FOUND'); continue; }
      const info = await pageInfo();
      if (info.crash) { console.log('  ' + label.padEnd(32) + 'CRASH'); continue; }
      if (label === 'Inventory' || label === 'Farming Targets') await settleText();
      else await sleep(3000);
      for (const direction of directions) {
        const [sw, sh] = direction.start, [ew, eh] = direction.end;
        if (sw !== 1400 || sh !== 900) { await setSize(sw, sh); await sleep(800); }
        await exec('window.__rs = { gaps: [], last: performance.now(), on: true, longCount: 0, longMs: 0, observer: null }; const r = window.__rs; r.tick = function() { if (!r.on) return; const now = performance.now(); r.gaps.push(now - r.last); r.last = now; requestAnimationFrame(r.tick); }; requestAnimationFrame(r.tick); if (window.PerformanceObserver) { try { r.observer = new PerformanceObserver((list) => { for (const e of list.getEntries()) { r.longCount++; r.longMs += e.duration; } }); r.observer.observe({ type: "longtask", buffered: true }); } catch {} }');
        for (let step = 1; step <= 12; step++) {
          await setSize(Math.round(sw + (ew - sw) * step / 12), Math.round(sh + (eh - sh) * step / 12));
          await sleep(60);
        }
        await sleep(300);
        const sample = await exec('const r = window.__rs; if (!r) return null; r.on = false; if (r.observer) r.observer.disconnect(); const n = r.gaps.length, sum = r.gaps.reduce((a, b) => a + b, 0), worst = n ? Math.max(...r.gaps) : 0; return { frames: n, avgMs: n ? sum / n : 0, worstMs: worst, over50: r.gaps.filter((g) => g > 50).length, longCount: r.longCount, longMs: r.longMs };');
        if (!sample) { console.log('  ' + label.padEnd(32) + direction.name.padEnd(16) + 'NO DATA'); continue; }
        const rounded = { ...sample, avgMs: Math.round(sample.avgMs * 10) / 10, worstMs: Math.round(sample.worstMs * 10) / 10, longMs: Math.round(sample.longMs) };
        results.push({ label, direction: direction.name, ...rounded });
        console.log('  ' + label.padEnd(32) + direction.name.padEnd(16) + 'frames=' + rounded.frames + ' avgMs=' + rounded.avgMs + ' worstMs=' + rounded.worstMs + ' over50=' + rounded.over50 + ' longTasks=' + rounded.longCount + '/' + rounded.longMs + 'ms');
        await setSize(1400, 900); await sleep(800);
      }
    }
    results.sort((a, b) => b.over50 - a.over50 || b.worstMs - a.worstMs);
    console.log('  Worst resize directions:');
    for (const r of results.slice(0, 5)) console.log('  ' + r.label + ' / ' + r.direction + ' over50=' + r.over50 + ' worstMs=' + r.worstMs);
    await setSize(1400, 900);
  },
  async 'short-window'() {
    const labels = process.env.SHORT_WINDOW_SCREENS ? process.env.SHORT_WINDOW_SCREENS.split(',') : ['Inventory', 'Relics', 'Foundry', 'Rivens', 'Mods', 'Mastery'];
    // At a small window the sidebar turns into an icon rail whose buttons carry the screen name as aria-label;
    // go() only finds the text labels of the full sidebar, so try the rail first and fall back to go().
    const openScreen = async (name) => {
      const clicked = await exec('const name = arguments[0]; const els = [...document.querySelectorAll("nav.preview-nav--rail [aria-label]")].filter((e) => (e.getAttribute("aria-label") || "").trim() === name && e.getClientRects().length); if (!els.length) return false; els[0].click(); return true;', [name]);
      if (clicked) { await sleep(1500); return true; }
      return go(name);
    };
    const print = async (label, size) => {
      // Heavy screens (Inventory: about 3800 items) draw their page frame late: wait for it, up to 20 s.
      for (let i = 0; i < 40; i++) {
        if (await exec('return !!document.querySelector("[data-filter-panel-collapsed]")')) break;
        await sleep(500);
      }
      const data = await exec(`
        const area = document.querySelector('[data-filter-panel-collapsed]');
        if (!area) throw new Error('scroll area not found');
        const panel = [...area.children].find(child => child.classList.contains('sticky'));
        const panelHeight = panel ? Math.round(panel.getBoundingClientRect().height) : 0;
        const strip = area.querySelector('[data-pinned-strip]');
        const stripRect = strip ? strip.getBoundingClientRect() : null;
        const areaRect = area.getBoundingClientRect();
        const stripShown = !!stripRect && stripRect.height > 0 && stripRect.bottom > areaRect.top && stripRect.top < areaRect.bottom;
        return { collapsed: area.getAttribute('data-filter-panel-collapsed'), scrollArea: area.clientHeight, panelHeight, freeForList: Math.max(0, area.clientHeight - panelHeight), stripExists: !!strip, stripShown };
      `);
      console.log('  ' + label + '  ' + size + '  collapsed=' + data.collapsed + ' scrollArea=' + data.scrollArea + 'px panelHeight=' + data.panelHeight + 'px freeForList=' + data.freeForList + 'px currencyRow=' + (data.stripExists ? (data.stripShown ? 'visible' : 'HIDDEN') : 'none'));
    };
    try {
      for (const label of labels) {
        try {
          await setSize(900, 560);
          if (!await openScreen('Dashboard') || !await openScreen(label)) throw new Error('screen not found');
          await sleep(3000);
          if ((await pageInfo()).crash) throw new Error('screen crashed');
          await print(label, '@900x560');
          const tapped = await exec('const area = document.querySelector("[data-filter-panel-collapsed]"); const button = area && area.parentElement ? area.parentElement.querySelector("button[aria-expanded]") : null; if (!button) return false; button.click(); return true;');
          if (!tapped) console.log('  ' + label + '  no Filters button on this screen (it has no filter panel)');
          await sleep(600);
          await print(label, '@900x560 after-tap');
          await setSize(1400, 900);
          if (!await openScreen('Dashboard') || !await openScreen(label)) throw new Error('screen not found');
          await sleep(3000);
          if ((await pageInfo()).crash) throw new Error('screen crashed');
          await print(label, '@1400x900');
        } catch (error) {
          console.log('  ' + label + ' ERROR: ' + error.message.slice(0, 160));
          try { console.log('    page now: ' + JSON.stringify(await exec('const t = document.body.innerText; return { heading: (document.querySelector("h1,h2") || {}).innerText, textLen: t.length, hasPageFrame: !!document.querySelector("[data-log-scroll-id]"), frames: [...document.querySelectorAll("[data-log-scroll-id]")].map((e) => e.getAttribute("data-log-scroll-id")), innerH: innerHeight, innerW: innerWidth, head: t.slice(0, 120) };'))); } catch (e2) { console.log('    page now: unreadable ' + String(e2.message).slice(0, 80)); }
        }
      }
    } finally { await setSize(1400, 900); }
  },
  // Compare Rivens resize timings with individual visual features disabled.
  async 'rivens-probe'() {
    const variants = [
      { name: 'baseline-first', css: '' },
      { name: 'no-images', css: '[data-preview-riven-card] img { display: none !important; }' },
      { name: 'no-filters', css: '[data-preview-riven-card], [data-preview-riven-card] * { filter: none !important; backdrop-filter: none !important; }' },
      { name: 'no-shadows', css: '[data-preview-riven-card], [data-preview-riven-card] * { box-shadow: none !important; text-shadow: none !important; }' },
      { name: 'no-container-type', css: '[data-preview-rivens-layout] { container-type: normal !important; container-name: none !important; }' },
      { name: 'fixed-gap', css: '[data-preview-rivens-grid] { gap: 2rem !important; }' },
      { name: 'no-transitions', css: '* { transition: none !important; animation: none !important; }' },
      { name: 'card-contents-hidden', css: '[data-preview-riven-card] > * { display: none !important; }' },
      { name: 'cards-hidden', css: '[data-preview-riven-card] { display: none !important; }' },
      { name: 'grid-hidden', css: '[data-preview-rivens-grid] { display: none !important; }' },
      { name: 'baseline-last', css: '' },
    ];
    const directions = [
      { name: 'narrower', end: [1100, 900] },
      { name: 'diagonal shrink', end: [1100, 600] },
    ];
    const results = [];
    try {
      await setSize(1400, 900);
      if (!await go('Rivens')) throw new Error('Rivens not found');
      await sleep(4000);
      const info = await pageInfo();
      if (info.crash) throw new Error('Rivens screen crashed');
      const counts = await exec('const cards = [...document.querySelectorAll("[data-preview-riven-card]")]; const layout = document.querySelector("[data-preview-rivens-layout]"); return { cards: cards.length, images: cards.reduce((n, card) => n + card.querySelectorAll("img").length, 0), containerType: layout ? getComputedStyle(layout).containerType : "layout not found" };');
      console.log('  cards=' + counts.cards + ' images=' + counts.images + ' containerType=' + counts.containerType + ' inline-size=' + (counts.containerType === 'inline-size'));
      for (const variant of variants) {
        try {
          await exec('document.getElementById("rivens-probe")?.remove(); if (arguments[0]) { const style = document.createElement("style"); style.id = "rivens-probe"; style.textContent = arguments[0]; document.head.appendChild(style); }', [variant.css]);
          await sleep(600);
          const samples = [];
          for (const direction of directions) {
            try {
              await setSize(1400, 900);
              await sleep(800);
              await exec('window.__rivensProbe = { gaps: [], last: performance.now(), on: true }; const r = window.__rivensProbe; r.tick = function() { if (!r.on) return; const now = performance.now(); r.gaps.push(now - r.last); r.last = now; requestAnimationFrame(r.tick); }; requestAnimationFrame(r.tick);');
              for (let step = 1; step <= 12; step++) {
                await setSize(Math.round(1400 + (direction.end[0] - 1400) * step / 12), Math.round(900 + (direction.end[1] - 900) * step / 12));
                await sleep(60);
              }
              await sleep(300);
              const sample = await exec('const r = window.__rivensProbe; if (!r) return null; r.on = false; const n = r.gaps.length, sum = r.gaps.reduce((a, b) => a + b, 0); return { frames: n, avgMs: n ? sum / n : 0, worstMs: n ? Math.max(...r.gaps) : 0, over50: r.gaps.filter((g) => g > 50).length };');
              if (!sample || !sample.frames) throw new Error('no frame data');
              samples.push(sample.avgMs);
              console.log('  ' + variant.name.padEnd(22) + direction.name.padEnd(17) + 'frames=' + sample.frames + ' avgMs=' + (Math.round(sample.avgMs * 10) / 10) + ' worstMs=' + (Math.round(sample.worstMs * 10) / 10) + ' over50=' + sample.over50);
            } catch (error) {
              console.log('  ' + variant.name + ' / ' + direction.name + ' ERROR: ' + error.message);
              try { await exec('if (window.__rivensProbe) window.__rivensProbe.on = false;'); } catch (cleanupError) { console.log('  timer cleanup ERROR: ' + cleanupError.message); }
            }
          }
          if (samples.length === directions.length) results.push({ name: variant.name, avgMs: (samples[0] + samples[1]) / 2 });
        } catch (error) {
          console.log('  ' + variant.name + ' ERROR: ' + error.message);
        }
      }
      results.sort((a, b) => a.avgMs - b.avgMs);
      console.log('  Ranking by mean avgMs (smoothest first):');
      for (const result of results) console.log('  ' + result.name + ' avgMs=' + (Math.round(result.avgMs * 10) / 10));
    } finally {
      try { await exec('document.getElementById("rivens-probe")?.remove(); if (window.__rivensProbe) window.__rivensProbe.on = false;'); } catch (error) { console.log('  style cleanup ERROR: ' + error.message); }
      try { await setSize(1400, 900); } catch (error) { console.log('  size reset ERROR: ' + error.message); }
    }
  },
  // Compare Relics resize timings with individual visual features disabled.
  async 'varzia-relics'() {
    const names = ['Axi B10', 'Axi N14', 'Lith S20', 'Meso E8', 'Neo H5', 'Neo N25'];
    if (!await go('Relics')) { console.log('  Relics not found'); return; }
    await sleep(3000);
    const box = await exec('const i = document.querySelector("[data-preview-relics-search] input"); return i ? { ph: i.placeholder } : null;');
    console.log('  search box: ' + (box ? 'found (' + box.ph + ')' : 'NOT FOUND, reading whole screen text'));
    for (const name of names) {
      const r = await exec('const n = arguments[0]; const i = document.querySelector("[data-preview-relics-search] input"); if (i) { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, n); i.dispatchEvent(new Event("input", { bubbles: true })); } return true;', [name]);
      await sleep(1200);
      const opened = await exec('const n = arguments[0].toLowerCase(); const cards = [...document.querySelectorAll("[data-preview-relic-card]")].filter(c => c.innerText.toLowerCase().includes(n)); if (cards[0]) cards[0].click(); return { cards: cards.length, clicked: !!cards[0] };', [name]);
      await sleep(1500);
      const found = await exec('const n = arguments[0].toLowerCase(); const t = document.body.innerText; const low = t.toLowerCase(); const i = low.indexOf("varzia"); return { opened: !!document.querySelector("[data-preview-relic-open]"), varzia: i >= 0, around: i >= 0 ? t.slice(Math.max(0, i - 60), i + 60).replace(/\\s+/g, " ") : "", textLen: t.length };', [name]);
      console.log('  ' + name.padEnd(10) + 'cards=' + opened.cards + ' clicked=' + opened.clicked + ' panelOpen=' + found.opened + ' varziaInDetails=' + found.varzia + (found.around ? ' | ' + found.around : ''));
      await pressKey('\uE00C'); await sleep(600);
    }
  },
  // task 195: search one item in Inventory and report where its card sits (no click), to find out why the card can look blank.
  // BLANK_ITEM=<name> picks the item (default Melee Upgrade Segment).
  async 'blank-card'() {
    if (!await go('Inventory')) { console.log('  FAIL cannot open Inventory'); return; }
    await sleep(3500);
    const word = process.env.BLANK_ITEM || 'Melee Upgrade Segment';
    const scrollOf = 'const root = document.querySelector("[data-inventory-list-root]"); let sc = root && root.parentElement; while (sc && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement; return sc ? { scrollTop: sc.scrollTop, scrollHeight: sc.scrollHeight, clientHeight: sc.clientHeight } : null;';
    console.log('  scroll before typing: ' + JSON.stringify(await exec(scrollOf)));
    await exec('const t = arguments[0]; const i = [...document.querySelectorAll("input")].find((x) => /search|add an item|farm/i.test(x.placeholder || "") && x.getClientRects().length && x.getBoundingClientRect().top > 100); if (!i) return false; const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; s.call(i, t); i.dispatchEvent(new Event("input", { bubbles: true })); return true;', [word]);
    await sleep(300);
    console.log('  scroll 0.3 s after typing: ' + JSON.stringify(await exec(scrollOf)));
    await sleep(2700);
    console.log('  scroll 3 s after typing: ' + JSON.stringify(await exec(scrollOf)));
    const probe = `const n = arguments[0].toLowerCase(); const root = document.querySelector("[data-inventory-list-root]"); if (!root) return { noRoot: true };
      let sc = root.parentElement; while (sc && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement;
      const r = (e) => { const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; };
      const hits = [...root.querySelectorAll("*")].filter((e) => e.children.length < 6 && (e.innerText || "").toLowerCase().includes(n)).slice(0, 3).map((e) => ({ tag: e.tagName, rect: r(e), op: getComputedStyle(e).opacity, vis: getComputedStyle(e).visibility, text: (e.innerText || "").slice(0, 60) }));
      return { rootRect: r(root), rootStyleHeight: root.style.height, rootKids: root.children.length, scroller: sc ? { rect: r(sc), scrollTop: sc.scrollTop, scrollHeight: sc.scrollHeight, clientHeight: sc.clientHeight } : null, hits, viewport: [innerWidth, innerHeight] };`;
    console.log('  before reset: ' + JSON.stringify(await exec(probe, [word])));
    console.log('  screenshot: ' + await shot('blank-card-before'));
    const moved = await exec('const root = document.querySelector("[data-inventory-list-root]"); let sc = root && root.parentElement; while (sc && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement; if (!sc || !sc.scrollTop) return false; sc.scrollTop = 0; return true;');
    if (moved) {
      await sleep(1500);
      console.log('  after scrolling to top: ' + JSON.stringify(await exec(probe, [word])));
      console.log('  screenshot: ' + await shot('blank-card-after-top'));
    } else console.log('  scroll position was already at the top');
  },
  // task 196: scroll the page down, type a search that leaves few results, and report whether the results sit under the
  // fixed header block. Logs every scroll move with a short call trail. SCROLL_SCREENS=Inventory,Mods,... SCROLL_WORD=<search>
  async 'scroll-search'() {
    const screens = (process.env.SCROLL_SCREENS || 'Inventory|Mods|Cosmetics, Decorations, Emotes|Relics').split('|');
    const word = process.env.SCROLL_WORD || 'Melee Upgrade Segment';
    let failed = false;
    for (const name of screens) {
      console.log('  -- ' + name);
      if (!await go(name)) { console.log('  FAIL cannot open ' + name); failed = true; continue; }
      await sleep(3500);
      const measure = 'const sc = (document.querySelector("[data-log-scroll-id=\\"page.content\\"]") || [...document.querySelectorAll("div.overflow-y-auto")].filter((e) => e.clientWidth > 600 && e.clientHeight > 300).sort((x, y) => y.scrollHeight - x.scrollHeight)[0]); if (!sc) return { noScroller: true }; const st = sc.querySelector(".sticky"); const body = sc.querySelector(".relative.min-h-full"); const r = (e) => e ? Math.round(e.getBoundingClientRect().top) + "-" + Math.round(e.getBoundingClientRect().bottom) : null; return { scrollTop: Math.round(sc.scrollTop), scrollHeight: sc.scrollHeight, clientHeight: sc.clientHeight, stickyTopBottom: r(st), bodyTopBottom: r(body), bodyTop: body ? Math.round(body.getBoundingClientRect().top) : null, stickyBottom: st ? Math.round(st.getBoundingClientRect().bottom) : null };';
      const patch = 'if (!window.__scrollLog) { window.__scrollLog = []; const sc = (document.querySelector("[data-log-scroll-id=\\"page.content\\"]") || [...document.querySelectorAll("div.overflow-y-auto")].filter((e) => e.clientWidth > 600 && e.clientHeight > 300).sort((x, y) => y.scrollHeight - x.scrollHeight)[0]); const note = (kind, v) => window.__scrollLog.push(kind + " " + JSON.stringify(v) + " @" + Math.round(performance.now()) + " | " + (new Error().stack || "").split("\\n").slice(2, 6).map((l) => l.trim().slice(0, 90)).join(" < ")); for (const k of ["scrollTo", "scroll", "scrollBy", "scrollIntoView"]) { const o = Element.prototype[k]; Element.prototype[k] = function () { if (this === sc || k === "scrollIntoView") note(k, [].slice.call(arguments)); return o.apply(this, arguments); }; } const d = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop"); Object.defineProperty(sc, "scrollTop", { get() { return d.get.call(this); }, set(v) { note("scrollTop=", v); d.set.call(this, v); } }); } window.__scrollLog.length = 0; return true;';
      await exec(patch);
      const down = await exec('const sc = (document.querySelector("[data-log-scroll-id=\\"page.content\\"]") || [...document.querySelectorAll("div.overflow-y-auto")].filter((e) => e.clientWidth > 600 && e.clientHeight > 300).sort((x, y) => y.scrollHeight - x.scrollHeight)[0]); if (!sc) return false; sc.scrollTop = 210; return Math.round(sc.scrollTop);');
      console.log('  scrolled down to: ' + down);
      await sleep(800);
      console.log('  before typing: ' + JSON.stringify(await exec(measure)));
      await exec('window.__scrollLog.length = 0;');
      const typed = await exec('const t = arguments[0]; const sc = (document.querySelector("[data-log-scroll-id=\\"page.content\\"]") || [...document.querySelectorAll("div.overflow-y-auto")].filter((e) => e.clientWidth > 600 && e.clientHeight > 300).sort((x, y) => y.scrollHeight - x.scrollHeight)[0]); const i = [...document.querySelectorAll("input")].find((x) => !x.type || x.type === "text" || x.type === "search" ? x.getClientRects().length && x.getBoundingClientRect().top > 100 : false); if (!i) return false; const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; s.call(i, t); i.dispatchEvent(new Event("input", { bubbles: true })); return i.placeholder || "input";', [word]);
      if (!typed) { console.log('  FAIL no search box found'); failed = true; continue; }
      await sleep(3000);
      const after = await exec(measure);
      console.log('  after typing: ' + JSON.stringify(after));
      console.log('  scroll moves: ' + JSON.stringify(await exec('return window.__scrollLog;')));
      const hidden = after && after.bodyTop !== null && after.stickyBottom !== null && after.bodyTop < after.stickyBottom - 1;
      console.log('  ' + (hidden ? 'HIDDEN: results start above the bottom of the fixed block' : 'ok: results start below the fixed block'));
      if (hidden) failed = true;
      console.log('  screenshot: ' + await shot('scroll-search-' + name));
    }
    console.log(failed ? '  scroll-search: FAIL' : '  scroll-search: PASS');
  },
  // task 196 (acceptance 3): scroll a long Inventory list far down, open an item, close its panel, and report whether the
  // person's place was kept (within 150 px; the app already drifts 112 px here, measured before the task-196 fix). Run it on the old and new build: it must pass on both.
  async 'keep-place'() {
    if (!await go('Inventory')) { console.log('  FAIL cannot open Inventory'); return; }
    await sleep(3500);
    const pos = 'const root = document.querySelector("[data-inventory-list-root]"); let sc = root && root.parentElement; while (sc && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement; return sc ? Math.round(sc.scrollTop) : null;';
    await exec('const root = document.querySelector("[data-inventory-list-root]"); let sc = root && root.parentElement; while (sc && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement; sc.scrollTop = 30000;');
    await sleep(2000);
    const before = await exec(pos);
    console.log('  scrolled far down: ' + before);
    const clicked = await exec('const root = document.querySelector("[data-inventory-list-root]"); const cards = [...root.querySelectorAll("*")].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 150 && b.height > 100 && b.top > 380 && b.bottom < innerHeight - 20 && e.children.length > 2; }); const c = cards[0]; if (!c) return null; c.click(); return (c.innerText || "").slice(0, 40).replace(/\\n/g, " ");');
    console.log('  clicked card: ' + clicked);
    await sleep(2000);
    console.log('  with panel open: ' + await exec(pos));
    await pressKey('\uE00C');
    await sleep(2000);
    const after = await exec(pos);
    console.log('  after closing panel: ' + after);
    const kept = before !== null && after !== null && Math.abs(after - before) <= 150 && before > 1000;
    console.log('  ' + (kept ? 'keep-place: PASS (place kept)' : 'keep-place: FAIL (place lost or never scrolled down)'));
    console.log('  screenshot: ' + await shot('keep-place'));
  },
  // task 166: open each fixed item in the Inventory list (search by name, click the card) and read its side panel.
  // Each item must show every "need" phrase and none of the "ban" phrases. Fails the run when any item fails.
  async 'task166-items'() {
    const items = [
      { name: 'Enkaus Barrel', need: ['Aspirant Zorba (any Relay)'], ban: ['Fortuna'] },
      { name: 'Enkaus Receiver', need: ['Aspirant Zorba (any Relay)'], ban: ['Fortuna'] },
      { name: 'Enkaus Stock', need: ['Aspirant Zorba (any Relay)'], ban: ['Fortuna'] },
      { name: 'Maim', need: ['Sold by Baro'], ban: ['Dropped by Sold by', 'Dropped by Purchased'] },
      { name: 'Butcher\'s Revelry', need: ['Hok'], ban: ['Dropped by Purchased', 'Dropped by or '] },
      { name: 'Sun & Moon', need: ['Duviri Paradox'], ban: ['Not currently obtainable'] },
      { name: 'Apoc', need: ['Dry Dock'], ban: ['Apoc Mk Apoc Mk'] },
      { name: 'Laith', need: ['Dry Dock'], ban: ['Laith Mk Laith Mk'] },
      { name: 'Lua Madurai Lens', need: ['Disruption'], ban: ['Focus tree'] },
      { name: 'Passionate Void Offering', need: ['100,000'], ban: ['purchased for from', 'Found at The'] },
      { name: 'Dorrclave Blade', need: ['construction'], ban: ['room\'s cons.'] },
      { name: 'Primed Sure Footed', need: ['900'], ban: [] },
      { name: 'Secondary Arcane Adapter', need: ['Steel Essence'], ban: ['The Descendia Can be purchased'] },
      { name: 'Sporulate Sac', need: ['Requiem Obelisks'], ban: ['Requiem Obelisks Sporulate'] },
      { name: 'Void-Signal', need: ['25,000 Credits'], ban: [] },
      { name: 'Aviator', need: ['Dropped by Nox'], ban: [] },
      { name: 'Melee Guidance', need: ['3.5% chance'], ban: ['Rotation C'] },
      { name: 'Umbra Forma', need: ['150 Steel Essence'], ban: [] },
      { name: 'Quellor', need: ['Kasio'], ban: ['Galleon Commander'] },
      { name: 'Pennant', need: ['Kasio'], ban: ['Galleon Commander'] },
      { name: 'Skaut', need: ['210 Platinum'], ban: [] },
      { name: 'Vasca Kavat', need: ['To breed a Vasca Kavat'], ban: ['Found at To breed'] },
      { name: 'Serration', need: ['Teacher Quest'], ban: [] },
      { name: 'Streamline', need: ['Mars Junction'], ban: [] },
      { name: 'Heat Sword', need: ['Nightwave Offerings for 50'], ban: [] },
      { name: 'Arcane Intention', need: ['The Circuit (Steel Path)', 'Undercroft'], ban: [] },
      { name: 'Arcane Strike', need: ['Rotation C of Orphix'], ban: [] },
      { name: 'Arcane Fury', need: ['Descendia'], ban: [] },
      { name: 'Aksondol Link', need: ['Entropic Kuva'], ban: [] },
      { name: 'Pride', need: ['Pontis Tower'], ban: [] },
      { name: 'Recharge Barrier', need: ['Nightwave Cred Offerings for 20'], ban: [] },
      { name: 'Vitrica', need: ['Oubliette'], ban: [] },
      { name: 'Caliban', need: ['50,000'], ban: ['35,000'] },
      { name: 'Lesion', need: ['25,000'], ban: ['20,000 Credits'] },
      { name: 'Tipedo', need: ['20,000'], ban: ['25,000 Credits'] },
      { name: 'Garmr Core', need: [], ban: ['Purchasable from the Market'] },
      { name: 'Cull the Weak', need: ['Teasonai'], ban: ['Simaris', 'Included with Companion'] },
      { name: 'Repair Kit', need: ['Domestik'], ban: ['Simaris'] },
      { name: 'Prey of Dynar', need: ['Red Veil'], ban: ['Included with Companion', 'Simaris'] },
      { name: 'Afterburner', need: ['Archwing'], ban: ['Simaris', 'Included with'] },
      { name: 'Energy Field', need: ['Archwing'], ban: ['Simaris', 'Included with'] },
      { name: 'Cold Snap', need: ['Archwing'], ban: ['Simaris', 'Included with'] },
      { name: 'Neutralize', screen: 'Mods', need: ['Chesa Kubrow'], ban: ['Simaris', 'Included with'] },
      { name: 'Bellow Voca', need: ['95-100, C'], ban: [] },
      { name: 'Echo Voca', need: ['115-120, C'], ban: [] },
      { name: 'Necracoil', need: ['75-80, C'], ban: [] },
      { name: 'Entrati Obols', need: ['65-70, C'], ban: [] },
      { name: 'Stela', need: ['95-100, C'], ban: [] },
      { name: 'Slap', need: ['Rude Zuud'], ban: ['Promo Code'] },
      { name: 'Shrill Voca', need: ['Bounty 55-60, C'], ban: ['Bounty 55-60, A'] },
      { name: 'Narmer Isoplast', need: ['Bounty'], ban: [] },
      { name: 'Travoride', need: ['Red Mining Veins'], ban: ['Profit-Taker'] },
      { name: 'Axidite', need: ['Red Mining Veins'], ban: ['Profit-Taker'] },
      { name: 'Hesperon', need: ['Red Mining Veins'], ban: ['Profit-Taker'] },
      { name: 'Venerol', need: ['Red Mining Veins'], ban: ['Profit-Taker'] },
      { name: 'Shock-Camo', need: ['260 Platinum'], ban: [] },
      { name: 'Saggen Pearl', need: ['Duviri'], ban: ['Owl Puzzle', 'Zariman Tablet'] },
      { name: 'Kavasa Prime Kubrow Collar', need: ['Lith'], ban: ['Fully-built'] },
      { name: 'GREEDY MILK', need: ["Ventkids' Bash Lab"], ban: ['K-Drive Launcher'] },
    ];
    if (process.env.PRESENCE_ITEMS) { items.length = 0; for (const n of process.env.PRESENCE_ITEMS.split('|')) items.push({ name: n, need: [], ban: [] }); }
    const only = process.env.TASK166_ONLY ? process.env.TASK166_ONLY.split('|') : null;
    const screens = [
      { label: 'Inventory', card: '[data-inventory-list-root] .cursor-pointer, [data-inventory-list-root] [role=button]' },
      { label: 'Mods', card: '[data-preview-mod-card]' },
      { label: 'Cosmetics, Decorations, Emotes', card: '[data-preview-cosmetic-card]' },
    ];
    let failed = 0; let tested = 0;
    for (const it of items) {
      if (only && !only.includes(it.name)) continue;
      tested++;
      let clicked = { cards: 0 }; let usedScreen = '';
      for (const sc of screens) {
        if (it.screen && sc.label !== it.screen) continue;
        if (!await go(sc.label)) continue;
        await sleep(3500);
        await exec('const t = arguments[0]; const i = [...document.querySelectorAll("input")].find((x) => /search|add an item|farm/i.test(x.placeholder || "") && x.getClientRects().length && x.getBoundingClientRect().top > 100); if (!i) return false; const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; s.call(i, t); i.dispatchEvent(new Event("input", { bubbles: true })); return true;', [it.name]);
        await sleep(3000);
        clicked = await exec('const n = arguments[0].toLowerCase(); const cards = [...document.querySelectorAll(arguments[1])].filter((c) => c.getClientRects().length && c.innerText.toLowerCase().includes(n)); const exact = (c) => c.innerText.split("\\n").map((x) => x.trim().toLowerCase()).includes(n) ? 0 : 1; cards.sort((a, b) => exact(a) - exact(b) || a.innerText.length - b.innerText.length); if (!cards[0]) return { cards: 0 }; cards[0].click(); return { cards: cards.length };', [it.name, sc.card]);
        if (clicked && clicked.cards) { usedScreen = sc.label; break; }
      }
      await sleep(2000);
      await exec('const p = document.querySelector(".preview-acq-drawer, div.absolute.inset-y-0.right-0.z-40"); if (!p) return false; const b = [...p.querySelectorAll("button, summary, [role=button]")].find((e) => /other acquisition sources/i.test(e.innerText || "")); if (b) b.click(); return !!b;');
      await sleep(1500);
      const text = await exec('const p = document.querySelector(".preview-acq-drawer, div.absolute.inset-y-0.right-0.z-40"); return p ? p.innerText.replace(/\\s+/g, " ") : null;');
      const missing = text ? it.need.filter((n) => !text.includes(n)) : it.need;
      const present = text ? it.ban.filter((b) => text.includes(b)) : [];
      const ok = !!text && !missing.length && !present.length;
      if (!ok) failed++;
      console.log('  ' + (ok ? 'PASS ' : 'FAIL ') + it.name + ' screen=' + usedScreen + ' cards=' + (clicked && clicked.cards) + ' panel=' + (text ? 'open' : 'NOT OPEN') + (missing.length ? ' missing=' + JSON.stringify(missing) : '') + (present.length ? ' banned-present=' + JSON.stringify(present) : ''));
      if (text) console.log('       panel text: ' + text.slice(0, 1400));
      if (process.env.TASK166_SHOT) console.log('       screenshot: ' + await shot('task166-' + it.name.replace(/\W+/g, '_')));
      await pressKey('\uE00C'); await sleep(600);
    }
    console.log('  task166-items: ' + (tested - failed) + ' of ' + tested + ' passed');
    if (failed) throw new Error('task166-items: ' + failed + ' item(s) failed');
  },
  // task 164: the two Arsenal config-slot purchases must not be listed in Inventory. Searches the Inventory list for them
  // and for a control word (forma), so "found nothing" cannot be a screen that failed to draw.
  async 'task164-slot-items'() {
    if (!await go('Inventory')) { console.log('  Inventory not found'); return; }
    await sleep(5000);
    const search = async (term) => {
      const set = await exec('const t = arguments[0]; const i = [...document.querySelectorAll("input")].find((x) => /search|add an item|farm/i.test(x.placeholder || "") && x.getClientRects().length && x.getBoundingClientRect().top > 150); if (!i) return false; const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; s.call(i, t); i.dispatchEvent(new Event("input", { bubbles: true })); return true;', [term]);
      await sleep(3000);
      const text = await exec('const r = document.querySelector("[data-inventory-list-root]"); return r ? r.innerText.toLowerCase() : null;');
      return { box: set, text };
    };
    const slot = await search('config slot');
    const count = (t, w) => (t ? t.split(w).length - 1 : -1);
    console.log('  search box found: ' + slot.box + ', list found: ' + (slot.text !== null));
    console.log('  "config slot for this item" in list after searching "config slot": ' + count(slot.text, 'config slot for this item') + ' (0 = hidden)');
    console.log('  text of list (first 160 chars): ' + JSON.stringify((slot.text || '').slice(0, 160)));
    console.log('  screenshot after searching "config slot": ' + await shot('task164-slot-search'));
    console.log('  counter text: ' + JSON.stringify(await exec('const m = document.body.innerText.match(/DISPLAYING[^\\n]*/i); return m ? m[0] : null;')));
    const ctl = await search('forma');
    console.log('  control, "forma" in list after searching "forma": ' + count(ctl.text, 'forma') + ' (must be above 0)');
    console.log('  screenshot: ' + await shot('task164-slot-items'));
  },
  // task 164 follow-up: what the Inventory search returns for words typed by the owner (env SEARCH_TERMS, "|" separated)
  // Scroll every card list from top to bottom and save every line of text on every card, so the game's item
  // tables can be compared against what each screen really shows (TASK-181 audit). Output: names-<screen>.json.
  async 'dump-names'() {
    const screens = [
      { label: 'Inventory', card: '[data-inventory-list-root] .cursor-pointer, [data-inventory-list-root] [role=button]' },
      { label: 'Mods', card: '[data-preview-mod-card]' },
      { label: 'Cosmetics, Decorations, Emotes', card: '[data-preview-cosmetic-card]' },
    ];
    const want = process.env.DUMP_SCREENS ? process.env.DUMP_SCREENS.split('|') : screens.map((s) => s.label);
    for (const sc of screens) {
      if (!want.includes(sc.label)) continue;
      if (!await go(sc.label)) { console.log('  ' + sc.label + ': not found'); continue; }
      await sleep(4000);
      const names = new Set(); let stuck = 0; let last = -1; let steps = 0;
      while (steps++ < 900 && stuck < 4) {
        const r = await exec('const cards = [...document.querySelectorAll(arguments[0])].filter((c) => c.getClientRects().length); const out = []; for (const c of cards) for (const l of c.innerText.split("\\n")) { const t = l.trim(); if (t) out.push(t); } let sc = null; if (cards[0]) { let e = cards[0].parentElement; while (e && !(e.scrollHeight > e.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(e).overflowY))) e = e.parentElement; sc = e; } if (sc) { sc.scrollTop = sc.scrollTop + Math.max(200, sc.clientHeight * 0.8); } return { out, top: sc ? Math.round(sc.scrollTop) : -1, hasScroller: !!sc, cards: cards.length };', [sc.card]);
        if (!r) break;
        for (const t of r.out) names.add(t);
        if (r.top === last) stuck++; else stuck = 0;
        last = r.top;
        if (!r.hasScroller && steps > 2) break;
        await sleep(220);
      }
      const file = path.join(OUT, 'names-' + sc.label.replace(/\W+/g, '_') + '.json');
      fs.writeFileSync(file, JSON.stringify([...names]));
      console.log('  ' + sc.label + ': ' + names.size + ' distinct text lines, ' + steps + ' scroll steps -> ' + file);
    }
  },
  async 'task164-search'() {
    if (!await go('Inventory')) { console.log('  Inventory not found'); return; }
    await sleep(5000);
    for (const term of (process.env.SEARCH_TERMS || 'test').split('|')) {
      await exec('const t = arguments[0]; const i = [...document.querySelectorAll("input")].find((x) => /search|add an item|farm/i.test(x.placeholder || "") && x.getClientRects().length && x.getBoundingClientRect().top > 150); if (!i) return false; const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; s.call(i, t); i.dispatchEvent(new Event("input", { bubbles: true })); return true;', [term]);
      await sleep(3500);
      const r = await exec('const m = document.body.innerText.match(/DISPLAYING[^\\n]*/i); const root = document.querySelector("[data-inventory-list-root]"); const names = root ? [...root.querySelectorAll("h3,h4,[class*=uppercase]")].map((e) => e.innerText.trim()).filter(Boolean).slice(0, 12) : null; return { counter: m ? m[0] : null, empty: /No items found/i.test(document.body.innerText), names };');
      console.log('  search "' + term + '": ' + JSON.stringify(r));
      await exec('const r = document.querySelector("[data-inventory-list-root]"); if (r) r.scrollIntoView({ block: "center" }); for (const e of document.querySelectorAll("*")) { if (e.scrollHeight > e.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = e.scrollHeight; } return 1;'); await sleep(1500);
      console.log('  screenshot: ' + await shot('task164-search-' + term.replace(/\W+/g, '_')));
    }
  },
  // task 164 follow-up: type a word into the search box of other screens. SEARCHES="Screen:word|Screen:word"
  // Prints how much text the screen shows with an empty box, with the word, and with nonsense: the filter works when the word's length is smaller than the empty-box length and the nonsense length is the smallest.
  async 'task164-screens'() {
    const setBox = (t) => exec('const t = arguments[0]; const i = [...document.querySelectorAll("input")].find((x) => /search|add an item|farm/i.test(x.placeholder || "") && x.getClientRects().length && x.getBoundingClientRect().top > 100); if (!i) return null; const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; s.call(i, t); i.dispatchEvent(new Event("input", { bubbles: true })); return i.placeholder;', [t]);
    const size = () => exec('const t = document.body.innerText.replace(/\\s+/g, " "); const k = t.indexOf("Inventory Sync"); return t.length - k;');
    for (const pair of (process.env.SEARCHES || 'Cosmetics, Decorations, Emotes:skin').split('|')) {
      const [screen, term] = pair.split(':');
      if (!await go(screen)) { console.log('  ' + screen + ' not found'); continue; }
      await sleep(4000);
      const box = await setBox('');
      if (box === null) { console.log('  [' + screen + '] search box not found'); continue; }
      await sleep(4000); const empty = await size();
      await setBox(term); await sleep(5000); const word = await size();
      const after = await exec('const t = document.body.innerText.replace(/\\s+/g, " "); const k = t.indexOf("Inventory Sync"); return t.slice(k + 14, k + 14 + 330);');
      await setBox('zzqqxx'); await sleep(5000); const none = await size();
      console.log('  [' + screen + '] box "' + box + '" text size: empty box=' + empty + ', "' + term + '"=' + word + ', nonsense=' + none + ' -> ' + (word < empty && none < word ? 'FILTER WORKS' : (none < empty ? 'filter works but the word kept everything' : 'NO FILTERING SEEN')));
      console.log('    first text with "' + term + '": ' + JSON.stringify(after));
    }
  },
  // task 164 follow-up: per Inventory tab, what an owner can SEE for a word (scrolling, no search) versus what the search returns
  async 'task164-tabs'() {
    const word = (process.env.SEARCH_WORD || 'test').toLowerCase();
    if (!await go('Inventory')) { console.log('  Inventory not found'); return; }
    await sleep(5000);
    const tabs = await exec('return [...document.querySelectorAll("button, [role=tab], a, div")].filter((e) => e.getClientRects().length && e.children.length <= 3 && e.getBoundingClientRect().x > 240 && e.getBoundingClientRect().x < 450 && e.getBoundingClientRect().y > 60 && e.getBoundingClientRect().height < 50).map((e) => (e.innerText || "").trim()).filter((t, i, a) => t && t.length < 30 && a.indexOf(t) === i);');
    console.log('  tabs found: ' + JSON.stringify(tabs));
    const setBox = (t) => exec('const t = arguments[0]; const i = [...document.querySelectorAll("input")].find((x) => /search|add an item|farm/i.test(x.placeholder || "") && x.getClientRects().length && x.getBoundingClientRect().top > 150); if (!i) return false; const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; s.call(i, t); i.dispatchEvent(new Event("input", { bubbles: true })); return true;', [t]);
    for (const tab of tabs) {
      const clicked = await exec('const want = arguments[0]; const els = [...document.querySelectorAll("button, [role=tab], a, div")].filter((e) => e.getClientRects().length && (e.innerText || "").trim() === want && e.getBoundingClientRect().x > 240 && e.getBoundingClientRect().x < 450); if (!els.length) return false; els[0].click(); return true;', [tab]);
      if (!clicked) continue;
      await setBox(''); await sleep(2500);
      const seen = await exec('const w = arguments[0]; const r = document.querySelector("[data-inventory-list-root]"); if (!r) return null; const t = r.innerText.toLowerCase(); const out = []; let i = -1; while ((i = t.indexOf(w, i + 1)) >= 0 && out.length < 6) out.push(t.slice(Math.max(0, i - 40), i + 40).replace(/\\s+/g, " ")); return { count: t.split(w).length - 1, len: t.length, samples: out };', [word]);
      await setBox(word); await sleep(2500);
      const found = await exec('const m = document.body.innerText.match(/DISPLAYING[^\\n]*/i); return m ? m[0] : null;');
      console.log('  [' + tab + '] visible-without-search: ' + JSON.stringify(seen) + ' | search "' + word + '": ' + found);
    }
  },
  async 'relics-probe'() {
    const variants = [
      { name: 'baseline-first', css: '' },
      { name: 'no-container-type', css: '[data-preview-relics-layout] { container-type: normal !important; container-name: none !important; }' },
      { name: 'no-images', css: '[data-preview-relics-layout] img { display: none !important; }' },
      { name: 'no-filters', css: '[data-preview-relics-layout], [data-preview-relics-layout] * { filter: none !important; backdrop-filter: none !important; }' },
      { name: 'no-shadows', css: '[data-preview-relics-layout], [data-preview-relics-layout] * { box-shadow: none !important; text-shadow: none !important; }' },
      { name: 'no-transitions', css: '* { transition: none !important; animation: none !important; }' },
      { name: 'content-hidden', css: '[data-relic-card-batch] > * { display: none !important; }' },
      { name: 'baseline-last', css: '' },
    ];
    const directions = [
      { name: 'narrower', end: [1100, 900] },
      { name: 'diagonal shrink', end: [1100, 600] },
    ];
    const results = [];
    try {
      await setSize(1400, 900);
      if (!await go('Relics')) throw new Error('Relics not found');
      await sleep(4000);
      const info = await pageInfo();
      if (info.crash) throw new Error('Relics screen crashed');
      const counts = await exec('const layout = document.querySelector("[data-preview-relics-layout]"); return { cards: layout?.querySelectorAll("[data-preview-relic-card]").length || 0, images: layout?.querySelectorAll("img").length || 0, containerType: layout ? getComputedStyle(layout).containerType : "layout not found" };');
      console.log('  cards=' + counts.cards + ' images=' + counts.images + ' containerType=' + counts.containerType + ' inline-size=' + (counts.containerType === 'inline-size'));
      console.log('  fixed-gap SKIPPED: the relic card grid uses a fixed gap (gap-3).');
      for (const variant of variants) {
        try {
          await exec('document.getElementById("relics-probe")?.remove(); if (arguments[0]) { const style = document.createElement("style"); style.id = "relics-probe"; style.textContent = arguments[0]; document.head.appendChild(style); }', [variant.css]);
          await sleep(600);
          const samples = [];
          for (const direction of directions) {
            try {
              await setSize(1400, 900);
              await sleep(800);
              await exec('window.__relicsProbe = { gaps: [], last: performance.now(), on: true }; const r = window.__relicsProbe; r.tick = function() { if (!r.on) return; const now = performance.now(); r.gaps.push(now - r.last); r.last = now; requestAnimationFrame(r.tick); }; requestAnimationFrame(r.tick);');
              for (let step = 1; step <= 12; step++) {
                await setSize(Math.round(1400 + (direction.end[0] - 1400) * step / 12), Math.round(900 + (direction.end[1] - 900) * step / 12));
                await sleep(60);
              }
              await sleep(300);
              const sample = await exec('const r = window.__relicsProbe; if (!r) return null; r.on = false; const n = r.gaps.length, sum = r.gaps.reduce((a, b) => a + b, 0); return { frames: n, avgMs: n ? sum / n : 0, worstMs: n ? Math.max(...r.gaps) : 0, over50: r.gaps.filter((g) => g > 50).length };');
              if (!sample || !sample.frames) throw new Error('no frame data');
              samples.push(sample.avgMs);
              console.log('  ' + variant.name.padEnd(22) + direction.name.padEnd(17) + 'frames=' + sample.frames + ' avgMs=' + (Math.round(sample.avgMs * 10) / 10) + ' worstMs=' + (Math.round(sample.worstMs * 10) / 10) + ' over50=' + sample.over50);
            } catch (error) {
              console.log('  ' + variant.name + ' / ' + direction.name + ' ERROR: ' + error.message);
              try { await exec('if (window.__relicsProbe) window.__relicsProbe.on = false;'); } catch (cleanupError) { console.log('  timer cleanup ERROR: ' + cleanupError.message); }
            }
          }
          if (samples.length === directions.length) results.push({ name: variant.name, avgMs: (samples[0] + samples[1]) / 2 });
        } catch (error) {
          console.log('  ' + variant.name + ' ERROR: ' + error.message);
        }
      }
      results.sort((a, b) => a.avgMs - b.avgMs);
      console.log('  Ranking by mean avgMs (smoothest first):');
      for (const result of results) console.log('  ' + result.name + ' avgMs=' + (Math.round(result.avgMs * 10) / 10));
    } finally {
      try { await exec('document.getElementById("relics-probe")?.remove(); if (window.__relicsProbe) window.__relicsProbe.on = false;'); } catch (error) { console.log('  style cleanup ERROR: ' + error.message); }
      try { await setSize(1400, 900); } catch (error) { console.log('  size reset ERROR: ' + error.message); }
    }
  },
  // Compare History resize timings with individual visual features disabled.
  async 'history-probe'() {
    const variants = [
      { name: 'baseline-first', css: '' },
      { name: 'chart-hidden', css: '.recharts-responsive-container, .recharts-wrapper { display: none !important; }' },
      { name: 'rangebar-hidden', css: '[data-history-probe-content] .w-full.select-none.flex.items-center.gap-2 { display: none !important; }' },
      { name: 'no-container-type', css: '[data-history-probe-container] { container-type: normal !important; container-name: none !important; }', needsContainer: true },
      { name: 'no-transitions', css: '* { transition: none !important; animation: none !important; }' },
      { name: 'no-shadows', css: '[data-history-probe-content], [data-history-probe-content] * { box-shadow: none !important; text-shadow: none !important; }' },
      { name: 'no-filters', css: '[data-history-probe-content], [data-history-probe-content] * { filter: none !important; backdrop-filter: none !important; }' },
      { name: 'content-hidden', css: '[data-history-probe-content] > * { display: none !important; }' },
      { name: 'baseline-last', css: '' },
    ];
    const directions = [
      { name: 'narrower', end: [1100, 900] },
      { name: 'diagonal shrink', end: [1100, 600] },
    ];
    const results = [];
    try {
      await setSize(1400, 900);
      if (!await go('History')) throw new Error('History not found');
      await sleep(4000);
      const info = await pageInfo();
      if (info.crash) throw new Error('History screen crashed');
      const counts = await exec('const heading = document.querySelector("h1"); const page = heading?.closest(".h-full.flex.flex-col"); const content = page?.querySelector("[data-log-scroll-id]"); if (!page || !content) throw new Error("History page content not found"); content.setAttribute("data-history-probe-content", ""); let containers = 0, inlineContainers = 0; for (let el = content; el; el = el.parentElement) { const type = getComputedStyle(el).containerType; if (type && type !== "normal") { el.setAttribute("data-history-probe-container", ""); containers++; if (type.includes("inline-size")) inlineContainers++; } } return { inlineContainers, charts: content.querySelectorAll(".recharts-responsive-container, .recharts-wrapper, .recharts-surface").length, elements: page.querySelectorAll("*").length, containers, rangebars: content.querySelectorAll(".w-full.select-none.flex.items-center.gap-2").length };');
      console.log('  chartElements=' + counts.charts + ' elements=' + counts.elements + ' inline-size ancestors=' + counts.inlineContainers + ' container ancestors=' + counts.containers + ' rangebars=' + counts.rangebars);
      for (const variant of variants) {
        if (variant.needsContainer && !counts.containers) { console.log('  no-container-type SKIPPED: no container ancestor found'); continue; }
        try {
          await exec('document.getElementById("history-probe")?.remove(); if (arguments[0]) { const style = document.createElement("style"); style.id = "history-probe"; style.textContent = arguments[0]; document.head.appendChild(style); }', [variant.css]);
          await sleep(600);
          const samples = [];
          for (const direction of directions) {
            try {
              await setSize(1400, 900);
              await sleep(800);
              await exec('window.__historyProbe = { gaps: [], last: performance.now(), on: true }; const r = window.__historyProbe; r.tick = function() { if (!r.on) return; const now = performance.now(); r.gaps.push(now - r.last); r.last = now; requestAnimationFrame(r.tick); }; requestAnimationFrame(r.tick);');
              for (let step = 1; step <= 12; step++) {
                await setSize(Math.round(1400 + (direction.end[0] - 1400) * step / 12), Math.round(900 + (direction.end[1] - 900) * step / 12));
                await sleep(60);
              }
              await sleep(300);
              const sample = await exec('const r = window.__historyProbe; if (!r) return null; r.on = false; const n = r.gaps.length, sum = r.gaps.reduce((a, b) => a + b, 0); return { frames: n, avgMs: n ? sum / n : 0, worstMs: n ? Math.max(...r.gaps) : 0, over50: r.gaps.filter((g) => g > 50).length };');
              if (!sample || !sample.frames) throw new Error('no frame data');
              samples.push(sample.avgMs);
              console.log('  ' + variant.name.padEnd(22) + direction.name.padEnd(17) + 'frames=' + sample.frames + ' avgMs=' + (Math.round(sample.avgMs * 10) / 10) + ' worstMs=' + (Math.round(sample.worstMs * 10) / 10) + ' over50=' + sample.over50);
            } catch (error) {
              console.log('  ' + variant.name + ' / ' + direction.name + ' ERROR: ' + error.message);
              try { await exec('if (window.__historyProbe) window.__historyProbe.on = false;'); } catch (cleanupError) { console.log('  timer cleanup ERROR: ' + cleanupError.message); }
            }
          }
          if (samples.length === directions.length) results.push({ name: variant.name, avgMs: (samples[0] + samples[1]) / 2 });
        } catch (error) {
          console.log('  ' + variant.name + ' ERROR: ' + error.message);
        }
      }
      results.sort((a, b) => a.avgMs - b.avgMs);
      console.log('  Ranking by mean avgMs (smoothest first):');
      for (const result of results) console.log('  ' + result.name + ' avgMs=' + (Math.round(result.avgMs * 10) / 10));
    } finally {
      try { await exec('document.getElementById("history-probe")?.remove(); if (window.__historyProbe) window.__historyProbe.on = false; document.querySelectorAll("[data-history-probe-content], [data-history-probe-container]").forEach(el => { el.removeAttribute("data-history-probe-content"); el.removeAttribute("data-history-probe-container"); });'); } catch (error) { console.log('  style cleanup ERROR: ' + error.message); }
      try { await setSize(1400, 900); } catch (error) { console.log('  size reset ERROR: ' + error.message); }
    }
  },
  // task 2: Prime Resurgence cards list the game's own part names (prints every card and its part names)
  async 'prime-resurgence'() {
    await go('Prime Resurgence'); await sleep(6000);
    const text = await exec('return [...document.querySelectorAll("h3")].map((h) => { const c = h.closest("div.overflow-hidden") || h.parentElement.parentElement.parentElement.parentElement; return h.textContent + ": " + [...c.querySelectorAll("p.truncate")].map((p) => p.textContent).join(" | "); }).join("\\n");');
    console.log(text.split('\n').map((l) => '  ' + l).join('\n'));
    console.log('  picture: ' + await shot('prime-resurgence'));
    await exec('const h = [...document.querySelectorAll("h3")].find((e) => e.textContent.trim() === "Spira Prime"); if (h) h.scrollIntoView({ block: "start" });');
    await sleep(1500);
    console.log('  picture (Spira Prime card): ' + await shot('prime-resurgence-spira'));
  },
  // task 47: End key reaches the last row of the Inventory list
  async 'end-key'() {
    await go('Inventory'); await sleep(5000);
    const f = await exec('const r = document.querySelector("[data-inventory-list-root]"); if (!r) return "no list"; const c = r.closest(".overflow-y-auto"); c.focus({ preventScroll: true }); return document.activeElement === c ? "focused" : "not focused";');
    console.log('  list focus: ' + f);
    await pressKey(KEYS.End); await sleep(12000);
    const r = await exec('const c = document.querySelector("[data-inventory-list-root]").closest(".overflow-y-auto"); return { top: Math.round(c.scrollTop), height: c.scrollHeight, client: c.clientHeight, gapBelow: Math.round(c.scrollHeight - c.scrollTop - c.clientHeight), tail: document.body.innerText.slice(-90) };');
    console.log('  after End: ' + JSON.stringify(r));
    await pressKey(KEYS.Home); await sleep(6000);
    console.log('  after Home: scrollTop=' + await exec('return Math.round(document.querySelector("[data-inventory-list-root]").closest(".overflow-y-auto").scrollTop)'));
  },
  // task 53: time from click to a settled Farming Targets screen
  async farming() {
    const t0 = Date.now(); await go('Farming Targets');
    let last = -1, since = Date.now(), n = 0;
    while (Date.now() - t0 < 60000) { n = await exec('return document.body.innerText.length'); if (n !== last) { last = n; since = Date.now(); } else if (Date.now() - since > 1500) break; await sleep(200); }
    console.log('  clicked -> screen stopped changing after ' + (since - t0) + ' ms (textLen=' + n + '), heading=' + (await pageInfo()).h);
    console.log('  screenshot: ' + await shot('farming'));
  },
  // task 141: every Ayatan Sculpture count in the Inventory list and in the Endo planner must equal the sum of its saved rows
  async ayatan() {
    const saved = JSON.parse(fs.readFileSync(path.join(process.env.HOME, '.local/share/kiedas-orbiter-preview/data/user/inventory.json'), 'utf8'));
    const names = { OroFusexA: 'Sah', OroFusexB: 'Ayr', OroFusexC: 'Orta', OroFusexD: 'Vaya', OroFusexE: 'Piv', OroFusexF: 'Anasa', OroFusexG: 'Valana', OroFusexH: 'Zambuka', OroFusexI: 'Chattraka' };
    const want = {};
    for (const r of saved.FusionTreasures ?? []) { const n = names[(r.ItemType || '').split('/').pop()]; if (n) want[n] = (want[n] ?? 0) + (r.ItemCount ?? 1); }
    await go('Inventory'); await sleep(3000);
    const tab = (label) => exec('const b = [...document.querySelectorAll("button")].find((e) => e.getClientRects().length && (e.innerText || "").trim().toLowerCase() === arguments[0].toLowerCase()); if (!b) return false; b.click(); return true;', [label]);
    console.log('  Ayatan tab clicked: ' + await tab('Ayatan')); await sleep(3000);
    const planner = await exec('const out = {}; for (const n of arguments[0]) { const leaf = [...document.querySelectorAll("*")].find((e) => e.children.length === 0 && e.innerText && e.innerText.trim().toLowerCase() === n.toLowerCase()); const c = leaf && [...leaf.parentElement.children].find((e) => /^\\u00d7\\d+$/.test((e.innerText || "").trim())); out[n] = c ? Number(c.innerText.trim().slice(1)) : 0; } return out;', [Object.keys(want)]);
    console.log('  All tab clicked: ' + await tab('All')); await sleep(3000);
    await exec('const i = [...document.querySelectorAll("input")].find((e) => /^search all/i.test(e.placeholder)); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, "Ayatan"); i.dispatchEvent(new Event("input", { bubbles: true }));');
    await sleep(4000);
    const text = (await exec('return document.body.innerText')).replace(/\s+/g, ' ');
    let bad = 0;
    for (const [n, w] of Object.entries(want)) {
      const m = text.match(new RegExp('Ayatan ' + n + ' Sculpture(?:(?!Ayatan [a-z]+ Sculpture)[^\\u00d7]){0,260}\\u00d7(\\d+)', 'i'));
      const list = m ? Number(m[1]) : 0;
      const ok = list === w && planner[n] === w; if (!ok) bad++;
      console.log('  ' + n.padEnd(10) + ' saved ' + w + '  list ' + list + '  planner ' + planner[n] + (ok ? '  OK' : '  MISMATCH'));
    }
    console.log('  AYATAN RESULT: ' + (bad ? bad + ' mismatches' : 'all ' + Object.keys(want).length + ' match'));
    console.log('  screenshot: ' + await shot('ayatan'));
  },
  // task 151: Baro Ki'Teer items must show credits and ducats in the real item drawer (mods on Mods, the rest on Cosmetics)
  async baro() {
    const cases = [
      ['Mods', 'Primed Flow', /110,000 Credits and 350 Ducats|350 Ducats and 110,000 Credits/, '[data-preview-mod-card]'],
      ['Mods', 'Primed Chamber', /1,000,000 Credits and 2,?995 Ducats|2,?995 Ducats and 1,000,000 Credits/, '[data-preview-mod-card]'],
      ['Mods', 'Combo Fury', /115,000 Credits and 300 Ducats|300 Ducats and 115,000 Credits/, '[data-preview-mod-card]'],
      ['Mods', 'Split Flights', /200,000 Credits and 300 Ducats|300 Ducats and 200,000 Credits/, '[data-preview-mod-card]'],
      ['Mods', 'Primed Bane of Corpus', /140,000 Credits and 400 Ducats/, '[data-preview-mod-card]'],
      ['Cosmetics, Decorations, Emotes', "Ki'Teer Syandana", /500,000 Credits and 500 Ducats/, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Prisma Avia Chest Plate', /220,000 Credits and 250 Ducats/, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', "Ki'Teer Presence", /1,000,000 Credits/, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', "Prisma Naberus", /140,000 Credits and 220 Ducats|220 Ducats and 140,000 Credits/, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', "1999 Drippy Glyph", /for 1 Credit/, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', "Lunar Renewal Horse Emblem", /for 1 Credit/, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', "Community Clem Comic Glyph", /for 1 Credit/, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', "Excalibur Umbra Glyph - Bright", /10 Platinum/, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', "Excalibur Umbra Glyph - Dark", /10 Platinum/, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', "Albrecht's Treasures Glyph", /Sanctum Supporter Pack/, '[data-preview-cosmetic-card]'],
    ];
    let bad = 0; let lastScreen = '';
    for (const [screen, name, want, card] of cases) {
      if (screen !== lastScreen) { await go(screen); await sleep(1200); lastScreen = screen; }
      if (screen === 'Mods') await exec('const b = [...document.querySelectorAll("button")].find((e) => e.getClientRects().length && (e.innerText || "").trim() === "Unowned"); if (b) b.click();'); await sleep(300);
      await exec('const i = [...document.querySelectorAll("input")].find((e) => e.getClientRects().length && /search/i.test(e.placeholder) && !/screens/i.test(e.placeholder)); if (!i) return false; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, arguments[0]); i.dispatchEvent(new Event("input", { bubbles: true })); return true;', [name]);
      await sleep(700);
      const clicked = await exec('const c = [...document.querySelectorAll(arguments[0])].find((e) => e.innerText.toLowerCase().includes(arguments[1].toLowerCase())); if (!c) return false; const btn = [...c.querySelectorAll("button")].find((e) => /acquisition/i.test(e.innerText)); (btn || c).click(); return true;', [card, name]);
      await sleep(900);
      const text = (await exec('return document.body.innerText')).replace(/\s+/g, ' ');
      const at = text.search(/How to obtain/i);
      const drawer = at >= 0 ? text.slice(at, at + 400) : '(no drawer)';
      const ok = clicked && want.test(drawer); if (!ok) bad++;
      console.log('  ' + name.padEnd(26) + (ok ? 'OK  ' : 'FAIL') + ' card clicked: ' + clicked + ' | ' + drawer.slice(0, 330));
    }
    console.log('  BARO RESULT: ' + (bad ? bad + ' of ' + cases.length + ' failed' : 'all ' + cases.length + ' drawers show the price'));
    console.log('  screenshot: ' + await shot('baro'));
  },
  // task 172: the six relics Varzia sells must show "Sold by Varzia" in the Relics panel; a vaulted relic nobody sells must still say so
  async 'relic-varzia'() {
    console.log('== relic-varzia (task 172)');
    console.log('  open Relics: ' + (await go('Relics')));
    await sleep(4000);
    const cases = [['Axi B10', /Sold by Varzia/], ['Axi N14', /Sold by Varzia/], ['Lith S20', /Sold by Varzia/], ['Meso E8', /Sold by Varzia/], ['Neo H5', /Sold by Varzia/], ['Neo N25', /Sold by Varzia/], ['Lith A1', /0 sources/], ['Lith A13', /Dropped by/]];
    let bad = 0;
    for (const [name, want] of cases) {
      await exec('const i = [...document.querySelectorAll("input")].find((e) => e.getClientRects().length && /search relics/i.test(e.placeholder)); if (!i) return false; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, arguments[0]); i.dispatchEvent(new Event("input", { bubbles: true })); return true;', [name]);
      await sleep(2500);
      const clicked = await exec('const want = arguments[0].toLowerCase(); const c = [...document.querySelectorAll("[class*=cursor-pointer]")].find((e) => e.innerText.replace(/\\s+/g, " ").trim().toLowerCase().startsWith(want)); if (!c) return false; c.click(); return true;', [name]);
      await sleep(2500);
      const text = (await exec('return document.body.innerText')).replace(/\s+/g, ' ');
      const at = text.indexOf('Where to start');
      const panel = at >= 0 ? text.slice(at, at + 200) : '(no panel)';
      const ok = clicked && want.test(panel); if (!ok) bad++;
      console.log('  ' + name.padEnd(10) + (ok ? 'OK  ' : 'FAIL') + ' card clicked: ' + clicked + ' | ' + panel);
    }
    console.log('  RELIC-VARZIA RESULT: ' + (bad ? bad + ' of ' + cases.length + ' failed' : 'all ' + cases.length + ' as expected'));
    console.log('  screenshot: ' + await shot('relic-varzia'));
  },
  async 'community-note'() {
    // Entries the community lists have but the official game data lacks must say so in their drawer (rule of 2026-12-17).
    const cases = [
      ['Mods', 'Metamorphic Magazine', /community items list but not in the official game data/, '[data-preview-mod-card]'],
      ['Cosmetics, Decorations, Emotes', 'Aumen Chamfron', /community items list but not in the official game data/, '[data-preview-cosmetic-card]'],
      ['Mods', 'Primed Flow', /^(?!.*community items list but not in the official game data)/, '[data-preview-mod-card]'],
    ];
    await sleep(20000); // the data file is downloaded in the first seconds after launch
    let bad = 0; let lastScreen = '';
    for (const [screen, name, want, card] of cases) {
      if (screen !== lastScreen) { await go(screen); await sleep(1200); lastScreen = screen; }
      if (screen === 'Mods') await exec('const b = [...document.querySelectorAll("button")].find((e) => e.getClientRects().length && (e.innerText || "").trim() === "Unowned"); if (b) b.click();'); await sleep(300);
      await exec('const i = [...document.querySelectorAll("input")].find((e) => e.getClientRects().length && /search/i.test(e.placeholder) && !/screens/i.test(e.placeholder)); if (!i) return false; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, arguments[0]); i.dispatchEvent(new Event("input", { bubbles: true })); return true;', [name]);
      await sleep(700);
      const clicked = await exec('const c = [...document.querySelectorAll(arguments[0])].find((e) => e.innerText.toLowerCase().includes(arguments[1].toLowerCase())); if (!c) return false; const btn = [...c.querySelectorAll("button")].find((e) => /acquisition/i.test(e.innerText)); (btn || c).click(); return true;', [card, name]);
      await sleep(900);
      const text = (await exec('return document.body.innerText')).replace(/\s+/g, ' ');
      const at = text.search(/How to obtain/i);
      const drawer = at >= 0 ? text.slice(at, at + 1500) : '(no drawer)';
      const ok = clicked && want.test(drawer); if (!ok) bad++;
      console.log('  ' + name.padEnd(26) + (ok ? 'OK  ' : 'FAIL') + ' card clicked: ' + clicked + ' | ' + drawer.slice(0, 330));
    }
    console.log('  NOTE RESULT: ' + (bad ? bad + ' of ' + cases.length + ' failed' : 'all ' + cases.length + ' drawers behave as expected (two show the note, an ordinary item does not)'));
    console.log('  screenshot: ' + await shot('community-note'));
  },
  async baroTimed() {
    const cases = [
      ["Mods", "Primed Flow", /[\d,]+\s*Credit/, "[data-preview-mod-card]"],
      ["Mods", "Combo Fury", /[\d,]+\s*Credit/, "[data-preview-mod-card]"],
      ['Cosmetics, Decorations, Emotes', "Ki'Teer Syandana", /[\d,]+\s*Credit/, '[data-preview-cosmetic-card]'],
    ];
    let bad = 0;
    for (const [screen, name, want, card] of cases) {
      const T = []; let t0 = Date.now(); const lap = (l) => { T.push(l + ' ' + (Date.now() - t0) + 'ms'); t0 = Date.now(); };
      await go(screen); lap('open-screen'); await sleep(2500); lap('wait1(2500)');
      if (screen === 'Mods') await exec('const b = [...document.querySelectorAll("button")].find((e) => e.getClientRects().length && (e.innerText || "").trim() === "Unowned"); if (b) b.click();'); await sleep(300);
      await exec('const i = [...document.querySelectorAll("input")].find((e) => e.getClientRects().length && /search/i.test(e.placeholder) && !/screens/i.test(e.placeholder)); if (!i) return false; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, arguments[0]); i.dispatchEvent(new Event("input", { bubbles: true })); return true;', [name]);
      await sleep(2500);
      lap('unowned+search+wait(1500+2500)');
      const clicked = await exec('const c = [...document.querySelectorAll(arguments[0])].find((e) => e.innerText.toLowerCase().includes(arguments[1].toLowerCase())); if (!c) return false; const btn = [...c.querySelectorAll("button")].find((e) => /acquisition/i.test(e.innerText)); (btn || c).click(); return true;', [card, name]);
      lap('find+click'); await sleep(3000); lap('wait(3000)');
      const text = (await exec('return document.body.innerText')).replace(/\s+/g, ' ');
      lap('read-page');
      console.log('  TIMING ' + name + ': ' + T.join(' | '));
      const at = text.search(/How to obtain/i);
      const drawer = at >= 0 ? text.slice(at, at + 400) : '(no drawer)';
      const ok = clicked && want.test(drawer); if (!ok) bad++;
      console.log('  ' + name.padEnd(26) + (ok ? 'OK  ' : 'FAIL') + ' card clicked: ' + clicked + ' | ' + drawer.slice(0, 330));
    }
    console.log('  BARO TIMED RESULT: ' + (bad ? bad + ' of ' + cases.length + ' failed' : 'all ' + cases.length + ' drawers show the price'));
    console.log('  screenshot: ' + await shot('baro-timed'));
  },
  // task 151: the 20 glyphs that wrongly said Baro sells them; each must show its true source
  async baroGlyphs() {
    const cases = [
      ['Cosmetics, Decorations, Emotes', 'Nava Glyph', /Starter Pack/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Kumuda Glyph', /Starter Pack/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Railjack In Action Glyph', /Empyrean Supporter Pack/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Gauss In Action Glyph', /15 Steel Essence/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Grendel In Action Glyph', /15 Steel Essence/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Protea in Action Glyph', /(?=.*15 Steel Essence)(?=.*Debt-Bond)/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Xaku in Action Glyph', /(?=.*15 Steel Essence)(?=.*Debt-Bond)/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Grineer Queens Glyph', /War Within/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Kuria Glyph', /75% of Kuria/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Umbra In Action Glyph', /20 Platinum/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Inktober Glyph', /Tennotober/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Citrine in Action Glyph', /(?=.*100 Rania)(?!.*Not currently obtainable)/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Ten Year Glyph', /Art Showcase/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Vor Recall Glyph', /Ten-Zero/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Factions Recall Glyph', /Ten-Zero/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Nihil Recall Glyph', /Ten-Zero/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', "Jack O'Naut Recall Glyph", /Ten-Zero/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Regor Recall Glyph', /Ten-Zero/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'TennoGen Decennial Glyph', /inbox/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Digital Extremes Glyph', /(?=.*employees)(?!.*\bMarket\b)/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', "Albrecht's Treasures Glyph", /Sanctum Supporter Pack/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Excalibur Umbra Glyph - Bright', /10 Platinum/i, '[data-preview-cosmetic-card]'],
      ['Cosmetics, Decorations, Emotes', 'Excalibur Umbra Glyph - Dark', /10 Platinum/i, '[data-preview-cosmetic-card]'],
    ];
    let bad = 0; let lastScreen = '';
    for (const [screen, name, want, card] of cases) {
      if (screen !== lastScreen) { await go(screen); await sleep(1200); lastScreen = screen; }
      if (screen === 'Mods') await exec('const b = [...document.querySelectorAll("button")].find((e) => e.getClientRects().length && (e.innerText || "").trim() === "Unowned"); if (b) b.click();'); await sleep(300);
      await exec('const i = [...document.querySelectorAll("input")].find((e) => e.getClientRects().length && /search/i.test(e.placeholder) && !/screens/i.test(e.placeholder)); if (!i) return false; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, arguments[0]); i.dispatchEvent(new Event("input", { bubbles: true })); return true;', [name]);
      await sleep(700);
      const clicked = await exec('const c = [...document.querySelectorAll(arguments[0])].find((e) => e.innerText.toLowerCase().includes(arguments[1].toLowerCase())); if (!c) return false; const btn = [...c.querySelectorAll("button")].find((e) => /acquisition/i.test(e.innerText)); (btn || c).click(); return true;', [card, name]);
      await sleep(900);
      await exec('const b = [...document.querySelectorAll("button")].find((e) => /other acquisition sources/i.test(e.innerText)); if (b) b.click();'); await sleep(500);
      const text = (await exec('return document.body.innerText')).replace(/\s+/g, ' ');
      const at = text.search(/How to obtain/i);
      const drawer = at >= 0 ? text.slice(at, at + 600) : '(no drawer)';
      const ok = clicked && want.test(drawer); if (!ok) bad++;
      console.log('  ' + name.padEnd(26) + (ok ? 'OK  ' : 'FAIL') + ' card clicked: ' + clicked + ' | ' + drawer.slice(0, 420));
    }
    console.log('  GLYPH RESULT: ' + (bad ? bad + ' of ' + cases.length + ' failed' : 'all ' + cases.length + ' drawers show the price'));
    console.log('  screenshot: ' + await shot('glyphs'));
  },
  async baroTimed() {
    const cases = [
      ["Mods", "Primed Flow", /[\d,]+\s*Credit/, "[data-preview-mod-card]"],
      ["Mods", "Combo Fury", /[\d,]+\s*Credit/, "[data-preview-mod-card]"],
      ['Cosmetics, Decorations, Emotes', "Ki'Teer Syandana", /[\d,]+\s*Credit/, '[data-preview-cosmetic-card]'],
    ];
    let bad = 0;
    for (const [screen, name, want, card] of cases) {
      const T = []; let t0 = Date.now(); const lap = (l) => { T.push(l + ' ' + (Date.now() - t0) + 'ms'); t0 = Date.now(); };
      await go(screen); lap('open-screen'); await sleep(2500); lap('wait1(2500)');
      if (screen === 'Mods') await exec('const b = [...document.querySelectorAll("button")].find((e) => e.getClientRects().length && (e.innerText || "").trim() === "Unowned"); if (b) b.click();'); await sleep(300);
      await exec('const i = [...document.querySelectorAll("input")].find((e) => e.getClientRects().length && /search/i.test(e.placeholder) && !/screens/i.test(e.placeholder)); if (!i) return false; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, arguments[0]); i.dispatchEvent(new Event("input", { bubbles: true })); return true;', [name]);
      await sleep(2500);
      lap('unowned+search+wait(1500+2500)');
      const clicked = await exec('const c = [...document.querySelectorAll(arguments[0])].find((e) => e.innerText.toLowerCase().includes(arguments[1].toLowerCase())); if (!c) return false; const btn = [...c.querySelectorAll("button")].find((e) => /acquisition/i.test(e.innerText)); (btn || c).click(); return true;', [card, name]);
      lap('find+click'); await sleep(3000); lap('wait(3000)');
      const text = (await exec('return document.body.innerText')).replace(/\s+/g, ' ');
      lap('read-page');
      console.log('  TIMING ' + name + ': ' + T.join(' | '));
      const at = text.search(/How to obtain/i);
      const drawer = at >= 0 ? text.slice(at, at + 600) : '(no drawer)';
      const ok = clicked && want.test(drawer); if (!ok) bad++;
      console.log('  ' + name.padEnd(26) + (ok ? 'OK  ' : 'FAIL') + ' card clicked: ' + clicked + ' | ' + drawer.slice(0, 420));
    }
    console.log('  BARO TIMED RESULT: ' + (bad ? bad + ' of ' + cases.length + ' failed' : 'all ' + cases.length + ' drawers show the price'));
    console.log('  screenshot: ' + await shot('baro-timed'));
  },
  // task 151: Basmu, Ceti Lacera, Nightwave blueprints and Riven Mods in the Inventory drawers, and the hidden Prisma Vor Sigil
  async openItems() {
    const cases = [
      ['Basmu', /not currently available(?=.*Nights of Naberus)(?=.*125 Mother Tokens)/i, /Has no purchase limit|Price listed in the export/i],
      ['Ceti Lacera', /not currently available(?=.*Nights of Naberus)(?=.*125 Mother Tokens)/i, /Has no purchase limit|Price listed in the export/i],
      ['Heat Dagger Blueprint', /Sold by Nightwave for 50 Nora's Mix Vol\. 6 Cred/i, /rotating|Vol\.\s+Other acquisition/i],
      ['Glaive Blueprint', /Sold by Nightwave for 50 Nora's Mix Vol\. 6 Cred/i, /rotating|Vol\.\s+Other acquisition/i],
      ['Rifle Riven Mod', /(?=.*Nihil's Oubliette)(?=.*60 Nightwave Credits)/i, /^$/],
      ['Archgun Riven Mod', /Arbitration Honors/i, /^$/],
      ['Companion Weapon Riven Mod', /Simaris/i, /^$/],
    ];
    let bad = 0;
    await go('Inventory'); await sleep(2000);
    for (const [name, want, banned] of cases) {
      await exec('const i = [...document.querySelectorAll("input")].find((e) => e.getClientRects().length && /^search all/i.test(e.placeholder)); if (!i) return false; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, arguments[0]); i.dispatchEvent(new Event("input", { bubbles: true })); return true;', [name]);
      await sleep(800);
      const clicked = await exec('const c = [...document.querySelectorAll("[data-preview-inventory-card]")].find((e) => e.innerText.toLowerCase().includes(arguments[0].toLowerCase())); if (!c) return false; c.click(); return true;', [name]);
      await sleep(1200);
      await exec('const b = [...document.querySelectorAll("button")].find((e) => /other acquisition sources/i.test(e.innerText)); if (b) b.click();'); await sleep(400);
      const text = (await exec('return document.body.innerText')).replace(/\s+/g, ' ');
      const at = text.search(/How to obtain/i);
      const drawer = at >= 0 ? text.slice(at, at + 900) : '(no drawer)';
      const ok = clicked && want.test(drawer) && !banned.test(drawer); if (!ok) bad++;
      console.log('  ' + name.padEnd(28) + (ok ? 'OK  ' : 'FAIL') + ' card clicked: ' + clicked + ' | ' + drawer.slice(0, 520));
    }
    await go('Inventory'); await sleep(1500);
    await exec('const i = [...document.querySelectorAll("input")].find((e) => e.getClientRects().length && /^search all/i.test(e.placeholder)); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, "Riven"); i.dispatchEvent(new Event("input", { bubbles: true }));');
    await sleep(1200);
    console.log('  PROBE Inventory search "Riven" cards: ' + JSON.stringify(await exec('return [...document.querySelectorAll("[data-preview-inventory-card]")].slice(0, 14).map((e) => e.innerText.replace(/\\s+/g, " ").slice(0, 50))')));
    await go('Cosmetics, Decorations, Emotes'); await sleep(2000);
    await exec('const i = [...document.querySelectorAll("input")].find((e) => e.getClientRects().length && /search/i.test(e.placeholder) && !/screens/i.test(e.placeholder)); if (!i) return false; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, "Prisma Vor"); i.dispatchEvent(new Event("input", { bubbles: true })); return true;');
    await sleep(1000);
    const found = await exec('return [...document.querySelectorAll("[data-preview-cosmetic-card]")].some((e) => /prisma vor/i.test(e.innerText))');
    const other = await exec('return [...document.querySelectorAll("[data-preview-cosmetic-card]")].some((e) => /prisma lotus sigil|prisma sigil/i.test(e.innerText))');
    console.log('  Prisma Vor Sigil hidden from Cosmetics: ' + (!found ? 'OK' : 'FAIL (still listed)'));
    if (found) bad++;
    console.log('  OPEN ITEMS RESULT: ' + (bad ? bad + ' failed' : 'all checks passed'));
    console.log('  screenshot: ' + await shot('open-items'));
  },
  // task 153: the items fixed by the catalog audit, opened from the Inventory screen of the real app
  async task153Items() {
    const junk = /Category:|Es:Splat|\[\[|\{\{|<!--|===/;
    const cases = [
      ['Cycron Solstice Skin', /Nightwave Cred Offerings/i],
      ['Splat', /Rude Zuud/i],
      ['Squad Health Restore', /./],
      ['Protosomid Shoulder Guard', /Operational Supply/i],
      ['Red Veil Sigil', /Red Veil/i],
      ['Orokin Catalyst', /Nightwave/i],
      ['Sheev Blade', /Invasions/i],
      ['Striped Fur Pattern', /natural coat patterns/i],
      ['Disciple Sigil', /Founders Program/i],
      ['Catena Prime Ephemera', /Gara Prime Access/i],
      ['Dax Lustratus Shoulder Plates', /event reward/i],
      // routes corrected by the 173-quote re-check
      ['Ivara Obsidian Helmet', /Ultimate Obsidian Collection/i],
      ['Okina Emblem', /PlayStation Plus Booster Pack VII/i],
      ['Jade Axa Leg Plate', /Prestige Pack X/i],
      ['Tammpet Sugatra', /Amir/i],
      ['Nexus Kavat Fur Pattern', /Nexus bundle/i],
      ['Cephalite Resonance', /Not currently obtainable/i],
      ['Devourer', /Praghasa/i],
    ];
    let bad = 0; let lastScreen = '';
    const set = 'const i = [...document.querySelectorAll("input")].find((e) => e.getClientRects().length && /search/i.test(e.placeholder) && !/screens/i.test(e.placeholder)); if (!i) return false; const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; s.call(i, arguments[0]); i.dispatchEvent(new Event("input", { bubbles: true })); return true;';
    const click = 'const c = [...document.querySelectorAll("[data-preview-inventory-card],[data-preview-cosmetic-card]")].find((e) => e.innerText.toLowerCase().includes(arguments[0].toLowerCase())); if (!c) return false; const btn = [...c.querySelectorAll("button")].find((e) => /acquisition/i.test(e.innerText)); (btn || c).click(); return true;';
    for (const [name, want] of cases) {
      let clicked = false;
      for (const screen of ['Inventory', 'Cosmetics, Decorations, Emotes']) {
        if (screen !== lastScreen) { await go(screen); await sleep(1800); lastScreen = screen; }
        await exec(set, [name]); await sleep(900);
        clicked = await exec(click, [name]);
        if (clicked) break;
      }
      await sleep(1300);
      await exec('const b = [...document.querySelectorAll("button")].find((e) => /other acquisition sources/i.test(e.innerText)); if (b) b.click();'); await sleep(400);
      const text = (await exec('return document.body.innerText')).replace(/\s+/g, ' ');
      const at = text.search(/How to obtain/i);
      const drawer = at >= 0 ? text.slice(at, at + 900) : '(no drawer)';
      const ok = clicked && want.test(drawer) && !junk.test(drawer); if (!ok) bad++;
      console.log('  ' + name.padEnd(30) + (ok ? 'OK  ' : 'FAIL') + ' screen: ' + lastScreen + ' | ' + drawer.slice(0, 420));
    }
    console.log('  TASK153 RESULT: ' + (bad ? bad + ' of ' + cases.length + ' failed' : 'all ' + cases.length + ' drawers fine'));
    console.log('  screenshot: ' + await shot('task153-items'));
  },
  // task 151: the generic (veiled) Riven cards on the Rivens screen: what do their drawers say?
  async rivenVeiled() {
    await go('Rivens'); await sleep(3000);
    const names = await exec('return [...document.querySelectorAll("[data-preview-riven-card]")].map((e) => (e.getAttribute("aria-label") || e.innerText).replace(/\\s+/g, " ").slice(0, 40))');
    console.log('  RIVEN CARDS total ' + names.length + '; veiled ones: ' + JSON.stringify(names.filter((n) => /veiled/i.test(n)).slice(0, 12)));
    for (const label of ['Veiled Rifle Riven', 'Veiled Archgun Riven', 'Veiled Melee Riven']) {
      const clicked = await exec('const c = [...document.querySelectorAll("[data-preview-riven-card]")].find((e) => (e.getAttribute("aria-label") || e.innerText).toLowerCase().includes(arguments[0].toLowerCase())); if (!c) return false; c.click(); return true;', [label]);
      await sleep(1500);
      await exec('const b = [...document.querySelectorAll("button")].find((e) => /other acquisition sources/i.test(e.innerText)); if (b) b.click();'); await sleep(500);
      const text = (await exec('return document.body.innerText')).replace(/\s+/g, ' ');
      const at = text.search(/How to obtain/i);
      console.log('  ' + label + ' clicked: ' + clicked + ' | ' + (at >= 0 ? text.slice(at, at + 1100) : '(no "How to obtain" drawer)'));
    }
    console.log('  screenshot: ' + await shot('riven-veiled'));
  },
  // task 151: where do the generic Riven Mod items show? Probe Mods, Inventory and Mastery by name
  async rivenWhere() {
    for (const screen of ['Mods', 'Mastery', 'Foundry', 'Collectibles']) {
      await go(screen); await sleep(2500);
      if (screen === 'Mods') await exec('const b = [...document.querySelectorAll("button")].find((e) => e.getClientRects().length && (e.innerText || "").trim() === "Unowned"); if (b) b.click();');
      await sleep(800);
      await exec('const i = [...document.querySelectorAll("input")].find((e) => e.getClientRects().length && /search/i.test(e.placeholder) && !/screens/i.test(e.placeholder)); if (!i) return false; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, "Riven"); i.dispatchEvent(new Event("input", { bubbles: true })); return true;');
      await sleep(1500);
      const info = await exec('const all = [...document.querySelectorAll("[data-preview-mod-card],[data-preview-inventory-card],[data-preview-cosmetic-card],[role=button]")].filter((e) => /riven/i.test(e.innerText)).slice(0, 10).map((e) => e.innerText.replace(/\\s+/g, " ").slice(0, 60)); return { hits: all, tabs: [...document.querySelectorAll("button")].filter((e) => e.getClientRects().length).map((e) => e.innerText.trim()).filter((s) => s && s.length < 24).slice(0, 40) };');
      console.log('  ' + screen + ' search "Riven": ' + JSON.stringify(info.hits) + ' | buttons: ' + JSON.stringify(info.tabs));
    }
  },
  // task 151: the Nightwave "Recovered Artifacts (Always Available)" items must say so first and keep their other rows
  async nightwaveItems() {
    const cases = [
      ['Nitain Extract', /Always available from the Nightwave shop \(5 for 15 Nightwave Creds\)/i, /Nora's Mix Vol|Amir's Shockwave/i],
      ['Kuva', /Always available from the Nightwave shop \(10,000 for 50 Nightwave Creds\)(?=.*Kuva Siphon)/i, /Nora's Mix Vol|Amir's Shockwave/i],
      ['Orokin Catalyst', /Always available from the Nightwave shop for 75 Nightwave Creds/i, /Nora's Mix Vol|Amir's Shockwave/i],
      ['Orokin Reactor', /Always available from the Nightwave shop for 75 Nightwave Creds/i, /Nora's Mix Vol|Amir's Shockwave/i],
      ['Vauban Chassis', /always available from the Nightwave shop for 25 Nightwave Creds/i, /Nora's Mix Vol|Amir's Shockwave/i],
      ['Vauban Neuroptics', /always available from the Nightwave shop for 25 Nightwave Creds/i, /Nora's Mix Vol|Amir's Shockwave/i],
      ['Vauban Systems', /always available from the Nightwave shop for 25 Nightwave Creds/i, /Nora's Mix Vol|Amir's Shockwave/i],
      ['Nightwave Avionics', /always available from the Nightwave shop for 35 Nightwave Creds/i, /Nora's Mix Vol|Amir's Shockwave/i],
      ['Nightwave Engines', /always available from the Nightwave shop for 35 Nightwave Creds/i, /Nora's Mix Vol|Amir's Shockwave/i],
      ['Nightwave Fuselage', /always available from the Nightwave shop for 35 Nightwave Creds/i, /Nora's Mix Vol|Amir's Shockwave/i],
      ['Nightwave', /always available from the Nightwave shop for 35 Nightwave Creds/i, /Nora's Mix Vol|Amir's Shockwave/i],
    ];
    let bad = 0;
    await go('Inventory'); await sleep(2000);
    for (const [name, want, banned] of cases) {
      await exec('const i = [...document.querySelectorAll("input")].find((e) => e.getClientRects().length && /^search all/i.test(e.placeholder)); if (!i) return false; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, arguments[0]); i.dispatchEvent(new Event("input", { bubbles: true })); return true;', [name]);
      await sleep(700);
      const clicked = await exec('const c = [...document.querySelectorAll("[data-preview-inventory-card]")].find((e) => e.innerText.toLowerCase().includes(arguments[0].toLowerCase()) && !/entropic/i.test(e.innerText) && !(arguments[0] === "Nightwave" && /avionics|engines|fuselage|skin|ayatan|nightwave (blueprint|credits)/i.test(e.innerText))); if (!c) return false; c.click(); return true;', [name]);
      await sleep(1000);
      await exec('const b = [...document.querySelectorAll("button")].find((e) => /other acquisition sources/i.test(e.innerText)); if (b) b.click();'); await sleep(400);
      const text = (await exec('return document.body.innerText')).replace(/\s+/g, ' ');
      const at = text.search(/How to obtain/i);
      const drawer = at >= 0 ? text.slice(at, at + 1400) : '(no drawer)';
      const ok = clicked && want.test(drawer) && !banned.test(drawer); if (!ok) bad++;
      console.log('  ' + name.padEnd(20) + (ok ? 'OK  ' : 'FAIL') + ' card clicked: ' + clicked + ' | ' + drawer.slice(0, 420));
    }
    console.log('  NIGHTWAVE RESULT: ' + (bad ? bad + ' of ' + cases.length + ' failed' : 'all ' + cases.length + ' drawers show the always-available line'));
    console.log('  screenshot: ' + await shot('nightwave'));
  },
  // Data feed (updater stage 7): Settings must show the delivered data version and the go-back button, and the Inventory
  // "Unsorted new items" tab must list the delivered items. Read only: nothing is clicked except the tab.
  async 'data-feed'() {
    await go('Settings');
    await sleep(3000);
    const block = await exec('const v = document.querySelector("[data-testid=data-feed-version]"); const b = document.querySelector("[data-testid=data-feed-go-back]"); if (!v || !b) return null; b.scrollIntoView({ block: "center" }); return { version: v.innerText, button: b.innerText, buttonDisabled: b.disabled, row: (b.parentElement.parentElement.innerText || "").slice(0, 400) };');
    console.log('  Settings data block: ' + JSON.stringify(block));
    console.log('  screenshot: ' + await shot('data-feed-settings'));
    await go('Inventory');
    await sleep(3000);
    const clicked = await exec('const b = [...document.querySelectorAll("button,[role=tab]")].find((e) => /unsorted new items/i.test((e.innerText || "").trim())); if (!b) return false; b.click(); return true;');
    console.log('  Unsorted tab clicked: ' + clicked);
    await sleep(2500);
    const text = await exec('return document.body.innerText;');
    console.log('  Unsorted tab text length: ' + text.length + '; first lines: ' + JSON.stringify(text.split('\n').filter(Boolean).slice(0, 12)));
    console.log('  screenshot: ' + await shot('data-feed-unsorted'));
  },
  // feed-go-back: the "Go back to yesterday's data" button, pressed by this check. Two saved versions are seeded by real-app-check.sh
  // (older = 3 items, no notice; newer = 5 items, one live notice and one expired notice). Expected: newer shown first, the live notice
  // shows and the expired one does not; after the press the older version is live (3 items, notice gone), the button is disabled with
  // the "waiting for a newer version" text, and a second press cannot happen.
  async 'feed-go-back'() {
    const banner = () => exec('const b = document.querySelector("[data-testid=reading-banner]"); return b ? b.innerText.replace(/\\s+/g, " ").trim() : null;');
    const settings = () => exec('const v = document.querySelector("[data-testid=data-feed-version]"); const b = document.querySelector("[data-testid=data-feed-go-back]"); if (!v || !b) return null; b.scrollIntoView({ block: "center" }); return { version: v.innerText.replace(/\\s+/g, " "), button: b.innerText, disabled: b.disabled, note: (b.parentElement ? b.parentElement.innerText : "").replace(/\\s+/g, " ").slice(0, 400) };');
    const unsorted = async () => {
      await go('Inventory'); await sleep(3000);
      await exec('const b = [...document.querySelectorAll("button,[role=tab]")].find((e) => /unsorted new items/i.test((e.innerText || "").trim())); if (b) b.click(); return !!b;');
      await sleep(2500);
      return exec('const m = document.body.innerText.match(/DISPLAYING\\s+[\\d,]+\\s*\\/\\s*[\\d,]+\\s+ITEMS/i); return m ? m[0] : "(count not found)";');
    };
    await sleep(20000); // first notice reading and the early re-reads after launch
    console.log('  BEFORE  banner: ' + JSON.stringify(await banner()));
    await go('Settings'); await sleep(2500);
    console.log('  BEFORE  settings: ' + JSON.stringify(await settings()));
    console.log('  BEFORE  unsorted tab: ' + await unsorted());
    await go('Settings'); await sleep(1500);
    const pressed = await exec('const b = document.querySelector("[data-testid=data-feed-go-back]"); if (!b || b.disabled) return false; b.click(); return true;');
    console.log('  BUTTON pressed: ' + pressed);
    await sleep(3000);
    console.log('  AFTER   settings: ' + JSON.stringify(await settings()));
    console.log('  AFTER   unsorted tab: ' + await unsorted());
    await sleep(35000); // the notice list is re-read on a 30 s timer
    console.log('  AFTER   banner (35 s later): ' + JSON.stringify(await banner()));
    await go('Settings'); await sleep(1500);
    console.log('  screenshot: ' + await shot('feed-go-back'));
  },

  // task 123: the Cosmetics Glyph tab must list hidden and newly added glyphs and none of the non-glyphs
  async glyphs() {
    await go('Cosmetics, Decorations, Emotes');
    await sleep(3000);
    const clickTab = await exec('const b = [...document.querySelectorAll("button,[role=tab]")].find((e) => (e.innerText || "").trim() === "Glyph"); if (!b) return false; b.click(); return true;');
    console.log('  Glyph tab clicked: ' + clickTab);
    await sleep(2500);
    const search = (term) => exec('const i = [...document.querySelectorAll("input")].find((e) => /^Search cosmetics/i.test(e.placeholder || "")); if (!i) return "no search box"; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, arguments[0]); i.dispatchEvent(new Event("input", { bubbles: true })); return "ok";', [term]);
    const has = (term) => exec('return document.body.innerText.toLowerCase().includes(arguments[0].toLowerCase());', [term]);
    for (const term of ['Aztecross', 'Ironmouse', 'Community Citrine', 'Narin Glyph - Bright', 'Qorvex Basilica', 'Zioa Vessel', 'Follie Coulrophobia', 'Carry The Fire', 'Last Laugh']) {
      await search(term); await sleep(1200);
      console.log('  present? ' + term + ' -> ' + await has(term));
    }
    for (const term of ['Glyph Prism', 'PH_GLYPH', 'Glyphed Sigil', 'Glyphed Clan Sigil']) {
      await search(term); await sleep(1200);
      console.log('  must be absent: ' + term + ' -> shown=' + await has(term));
    }
    await search('Community'); await sleep(2500);
    console.log('  search "Community": images on screen=' + await exec('return document.querySelectorAll("img").length') + ', text starts: ' + JSON.stringify((await exec('return document.body.innerText.slice(0, 260)')).replace(/\n+/g, ' | ')));
    console.log('  screenshot: ' + await shot('glyphs-community'));
    await search('Aztecross'); await sleep(2500);
    console.log('  screenshot: ' + await shot('glyphs-aztecross'));
  },
  // tasks 84, 85: measured layout at several window widths (no screenshots: they hang on heavy screens)
  async widths() {
    const rivensProbe = 'const hdr = document.querySelector("[data-preview-rivens-header]"); if (!hdr) return { error: "no rivens header" }; const stacked = []; let buttons = 0; for (const b of hdr.querySelectorAll("button")) { const svg = b.querySelector("svg"); const label = (b.innerText || "").trim(); if (!svg || !label) continue; buttons++; const sr = svg.getBoundingClientRect(); const range = document.createRange(); const tn = [...b.querySelectorAll("*")].find((e) => e.children.length === 0 && (e.innerText || "").trim()); if (!tn) continue; const tr = tn.getBoundingClientRect(); if (sr.bottom <= tr.top + 1) stacked.push(label.slice(0, 20)); } const tops = new Set([...hdr.querySelectorAll("button")].map((b) => Math.round(b.getBoundingClientRect().top / 4))); return { innerWidth: innerWidth, buttonsWithIconAndLabel: buttons, iconAboveLabel: stacked, rowsOfButtons: tops.size, headerHeight: Math.round(hdr.getBoundingClientRect().height) };'
    const clipProbe = 'const root = document.querySelector("[data-inventory-list-root]") || document.body; const clipped = []; let cards = 0; for (const e of root.querySelectorAll("*")) { if (e.children.length) continue; const t = (e.innerText || "").trim(); if (!t) continue; const r = e.getBoundingClientRect(); if (!r.width) continue; cards++; let a = e.parentElement; while (a && a !== root) { const o = getComputedStyle(a).overflowX; if (o === "hidden" || o === "clip") { const ar = a.getBoundingClientRect(); if (r.right > ar.right + 1 || r.left < ar.left - 1) clipped.push(t.slice(0, 24)); break; } a = a.parentElement; } } return { innerWidth: innerWidth, textPiecesChecked: cards, clippedCount: clipped.length, clippedSample: clipped.slice(0, 4), pageHScroll: document.documentElement.scrollWidth > innerWidth + 1 };'
    for (const w of [1400, 1100, 900, 700]) {
      await setSize(w, 800); await sleep(2000);
      await go('Rivens'); await sleep(3000);
      console.log('  Rivens @' + w + ': ' + JSON.stringify(await exec(rivensProbe)));
      await go('Inventory'); await sleep(2500);
      const tab = await exec('const want = "PRIME SETS"; const els = [...document.querySelectorAll("body *")].filter((e) => (e.innerText || "").trim() === want && e.getClientRects().length); return els[0] || null;');
      if (tab) { await call('POST', '/session/' + sid + '/element/' + tab[ELEMENT] + '/click', {}); await sleep(3500); }
      console.log('  Prime Sets @' + w + ': ' + (tab ? JSON.stringify(await exec(clipProbe)) : 'tab not found'));
    }
    await setSize(1400, 900);
  },
  // task 165: the Filters button must stay inside the real window on every screen at the narrowest sizes the real window allows (it will not go below 900 wide;
  // 380 to 800 are measured in the stand-in browser instead). Uses the same sidebar helper as the other checks.
  // task 165: why did Foundry show a "Collectibles" heading in the sweep? Opens Foundry (after Collectibles, then straight from
  // Dashboard) and prints heading, which menu item is highlighted, the first text on the page, and saves a picture.
  async 'foundry-probe'() {
    const dump = 'const nav = [...document.querySelectorAll("[data-nav]")].filter((e) => e.getAttribute("aria-current") || /active|bg-kronos-accent/.test(String(e.className))).map((e) => e.getAttribute("data-nav")); return { h: [...document.querySelectorAll("h1,h2")].map((e) => e.innerText).slice(0, 4), nav, len: document.body.innerText.length, main: (document.querySelector("main")||{}).innerText ? document.querySelector("main").innerText.replace(/\\s+/g, " ").slice(0, 160) : "(no main)", spin: !!document.querySelector(".animate-spin"), url: location.href.slice(0, 80) };';
    for (const [name, order] of [['sweep-order', ['Dashboard', 'Inventory', 'Mastery', 'Mods', 'Cosmetics, Decorations, Emotes', 'Collectibles', 'Foundry']]]) {
      for (const l of order.slice(0, -1)) await go(l);
      const tFoundry = Date.now();
      await go(order[order.length - 1]);
      let fullAfter = null;
      for (let k = 0; k < 80; k++) { const q = await exec('const m = document.querySelector("main"); return { len: m ? m.innerText.length : 0, spin: !!document.querySelector(".animate-spin") };'); if (q.len > 1000 && !q.spin) { fullAfter = Date.now() - tFoundry; break; } await sleep(250); }
      console.log('  ' + name + ': time until Foundry content is fully shown (includes go() wait of about 1 s): ' + fullAfter + ' ms');
      console.log('  ' + name + ': ' + JSON.stringify(await exec(dump)));
      await sleep(4000);
      console.log('  ' + name + ' (4 s later): ' + JSON.stringify(await exec(dump)));
      console.log('  picture: ' + await shot('foundry-probe-' + name));
    }
  },
  async 'header-edge'() {
    const probe = 'const f = [...document.querySelectorAll("button")].find((b) => /^\\s*filters\\s*$/i.test(b.innerText)); const r = f && f.getBoundingClientRect(); return JSON.stringify({ h: (document.querySelector("h1") || {}).innerText || "", w: innerWidth, filters: r ? [Math.round(r.left), Math.round(r.right)] : null });';
    const labels = ['Dashboard', 'Inventory', 'Mastery', 'Mods', 'Cosmetics, Decorations, Emotes', 'Collectibles', 'Foundry', 'Relics', 'Relic Planner', 'Prime Resurgence', 'Farming Targets', 'Market', 'Rivens', 'History', 'Adversaries', 'Maps', 'Wiki', 'Notes', 'Checklist', 'Settings', 'About'];
    let bad = 0, measured = 0, withButton = 0;
    for (const w of [1100]) { // at 900 the real app hides the sidebar behind a menu this check does not open
      await setSize(w, 800); await sleep(2000);
      for (const label of labels) {
        if (!(await go(label))) { console.log('  @' + w + ' ' + label + ': sidebar item not found'); bad++; continue; }
        await sleep(2000);
        const res = JSON.parse(String(await exec(probe)));
        measured++;
        const out = res.filters && res.filters[1] > res.w;
        if (res.filters) withButton++;
        if (out) bad++;
        console.log('  @' + res.w + ' ' + label + ': Filters button ' + JSON.stringify(res.filters) + (out ? '   <-- PAST THE EDGE' : ''));
      }
    }
    await setSize(1400, 900);
    console.log('  screens measured: ' + measured + ', with a Filters button: ' + withButton);
    console.log(bad || !withButton ? '  FAIL: ' + bad + ' problem(s), ' + withButton + ' Filters buttons measured' : '  PASS: every Filters button stays inside the window');
  },
  // task 163: every scrolling box in the main window must draw the slim themed bar (8 px, 12 px inside the main area), never the plain default one (about 15 px).
  // Measured in the real app (real WebKit) at 1100 px wide, where the Inventory Resources filter row and the Farming Targets panel scroll sideways.
  async scrollbars() {
    const scan = 'return ' + fs.readFileSync(new URL('./scroll-scan.js', import.meta.url), 'utf8').trim().replace(/;$/, '') + ';';
    const clickTab = async (label) => {
      const tab = await exec('const want = arguments[0]; const els = [...document.querySelectorAll("body *")].filter((e) => (e.innerText || "").trim() === want && e.getClientRects().length); return els[0] || null;', [label]);
      if (tab) { await call('POST', '/session/' + sid + '/element/' + tab[ELEMENT] + '/click', {}); await sleep(3500); }
      return !!tab;
    };
    await setSize(1100, 800); await sleep(2000);
    let thick = 0;
    for (const screen of ['Dashboard', 'Inventory>RESOURCES', 'Inventory>RAILJACK', 'Mastery', 'Mods', 'Foundry', 'Relics', 'Relic Planner', 'Farming Targets', 'Market', 'Rivens', 'History', 'Settings']) {
      const [side, tab] = screen.split('>');
      if (!(await go(side))) { console.log('  ' + screen + ': sidebar item not found'); continue; }
      await sleep(2500);
      if (tab && !(await clickTab(tab))) { console.log('  ' + screen + ': tab not found'); continue; }
      const rows = String(await exec(scan));
      const bad = rows.split(' | ').filter((r) => /(hbar|vbar)=(1[3-9]|[2-9]\d)/.test(r));
      thick += bad.length;
      if (process.env.SCROLL_PICS && ['Inventory>RESOURCES', 'Farming Targets'].includes(screen)) console.log('  picture: ' + await shot('scrollbars-' + process.env.SCROLL_PICS + '-' + screen.replace(/\W+/g, '-')));
      console.log('  ' + screen + ': ' + rows.slice(0, 420) + (bad.length ? '   <-- PLAIN BAR: ' + bad.join(' ; ') : ''));
    }
    await setSize(1400, 900);
    console.log(thick ? '  FAIL: ' + thick + ' scrolling box(es) draw the plain default bar' : '  PASS: no scrolling box draws the plain default bar');
  },
  // task 157: a failed settings reload must reach the app's saved log (session-*.jsonl). In the THROWAWAY copy only, the settings file is swapped for a
  // folder while the "settings changed" message is sent, so reading it fails; the file is put back afterwards. Also checks the market login text never appears in the logs.
  async 'settings-reload-log'() {
    const user = path.join(process.env.T || '', 'xdg/kiedas-orbiter-preview/data/user');
    const logDir = path.join(user, 'logs');
    const file = path.join(user, 'settings.json');
    const held = file + '.held';
    const logText = () => fs.readdirSync(logDir).filter((f) => /^session-[0-9a-f-]{36}\.jsonl$/.test(f)).map((f) => fs.readFileSync(path.join(logDir, f), 'utf8')).join('\n');
    const lines = (name) => logText().split('\n').filter((l) => l.includes('"event":"' + name + '"'));
    const fire = () => execAsync('const done = arguments[arguments.length - 1]; window.__TAURI_INTERNALS__.invoke("plugin:event|emit", { event: "settings-changed", payload: null }).then(() => done("emitted"), (e) => done("ERR " + e));');
    let token = '';
    try { token = String(JSON.parse(fs.readFileSync(file, 'utf8')).wfm_token || ''); } catch { /* no readable settings: nothing to look for */ }
    const base = lines('settings.reload.failed').length;
    console.log('  healthy reload: ' + await fire());
    await sleep(3500);
    console.log('  failure lines after a healthy reload: ' + (lines('settings.reload.failed').length - base) + ' new (must be 0)');
    fs.renameSync(file, held);
    fs.mkdirSync(file);
    let sent = '';
    try { sent = await fire(); await sleep(4000); } finally { fs.rmdirSync(file); fs.renameSync(held, file); }
    const fresh = lines('settings.reload.failed').slice(base);
    console.log('  broken reload: ' + sent + '; new "settings.reload.failed" lines in the saved log: ' + fresh.length + ' (must be at least 1)');
    if (fresh[0]) console.log('  first line: ' + fresh[0].slice(0, 420));
    console.log('  market login text in the saved logs: ' + (token.length > 5 ? (logText().includes(token) ? 'FOUND (bad)' : 'not found (good)') : 'cannot check (throwaway copy has no login)'));
  },
  // task 67: a failed optional refresh step must be reported as partial, not success (run via real-app-check.sh: it backdates the Warframes file and cuts the internet)
  async 'refresh-partial'() {
    const dir = path.join(process.env.T || '', 'xdg/kiedas-orbiter-preview/data/user/logs');
    const day = new Date(); const ymd = day.getFullYear() + '-' + String(day.getMonth() + 1).padStart(2, '0') + '-' + String(day.getDate()).padStart(2, '0');
    await sleep(15000);
    const lines = fs.readFileSync(path.join(dir, 'app-' + ymd + '.log'), 'utf8').split('\n');
    const fin = lines.filter((l) => l.includes('Data refresh finished')).pop() || 'NO "Data refresh finished" LINE';
    const warn = lines.filter((l) => l.includes('could not refresh')).slice(-3);
    console.log('  last refresh line: ' + fin);
    for (const w of warn) console.log('  warning: ' + w);
    const sessions = fs.readdirSync(dir).filter((f) => /^session-[0-9a-f-]{36}\.jsonl$/.test(f)).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
    const ev = sessions.length ? fs.readFileSync(path.join(dir, sessions[0].f), 'utf8').split('\n').filter((l) => l.includes('ipc:check_exports') || (l.includes('"command":"check_exports"') && l.includes('ipc.invoke.completed'))).filter((l) => l.includes('ipc.invoke.completed')).pop() : '';
    const m = ev && ev.match(/"outcome":"([a-z]+)"/);
    console.log('  activity record outcome: ' + (m ? m[1] : 'NOT FOUND') + '  (expected: partial)');
  },
  // task 72: real-engine scroll speed on the Prime Sets list (numbers only; no old baseline exists)
  async 'scroll-speed'() {
    await go('Inventory'); await sleep(3000);
    const tab = await exec('const want = "PRIME SETS"; const els = [...document.querySelectorAll("body *")].filter((e) => (e.innerText || "").trim() === want && e.getClientRects().length); return els[0] || null;');
    if (!tab) { console.log('  Prime Sets tab not found'); return; }
    await call('POST', '/session/' + sid + '/element/' + tab[ELEMENT] + '/click', {}); await sleep(4000);
    const script = 'const done = arguments[arguments.length - 1]; const sc = () => { const els = [...document.querySelectorAll("*")].filter((e) => e.scrollHeight > e.clientHeight + 500 && /(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.clientHeight > 300); els.sort((a, b) => b.scrollHeight - a.scrollHeight); return els[0]; }; const c = sc(); if (!c) { done({ error: "no scroll container" }); return; } const dir = arguments[0]; const steps = 120, stepPx = 160; let i = 0, worst = 0, last = performance.now(); const start = last; if (dir < 0) c.scrollTop = steps * stepPx; const tick = () => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; c.scrollTop += dir * stepPx; if (++i < steps) requestAnimationFrame(tick); else done({ direction: dir > 0 ? "down" : "up", totalMs: Math.round(now - start), avgFrameMs: Math.round((now - start) / steps * 10) / 10, worstFrameMs: Math.round(worst), steps }); }; requestAnimationFrame(tick);';
    for (const dir of [1, -1]) console.log('  ' + JSON.stringify(await execAsync(script, [dir])));
  },
  // task 119 (run via real-app-check.sh: this check needs a window): Market > Tradeable Stock,
  // per filter pill (All, Sell for Plat, Best for Ducats, Duplicates, Mastered): switch to the pill,
  // wait for prices to settle, scroll the biggest scroll area down and up, print avg/worst frame
  // time per filter, and save a picture of the (whole) scrollbar area per filter.
  async 'market-tabs'() {
    await go('Market'); await sleep(2000);
    const stockTab = await exec('const want = "Tradeable Stock"; const els = [...document.querySelectorAll("button,[role=tab]")].filter((e) => (e.innerText || "").trim().startsWith(want) && e.getClientRects().length); return els[0] || null;');
    if (!stockTab) { console.log('  Tradeable Stock tab not found'); return; }
    await call('POST', '/session/' + sid + '/element/' + stockTab[ELEMENT] + '/click', {}); await sleep(2500);
    const pills = { all: 'All', sell_plat: 'Sell for Plat', ducats: 'Best for Ducats', duplicates: 'Duplicates', mastered: 'Mastered' };
    const scrollScript = 'const done = arguments[arguments.length - 1]; const sc = () => { const els = [...document.querySelectorAll("*")].filter((e) => e.scrollHeight > e.clientHeight + 500 && /(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.clientHeight > 300); els.sort((a, b) => b.scrollHeight - a.scrollHeight); return els[0]; }; const c = sc(); if (!c) { done({ error: "no scroll container" }); return; } const dir = arguments[0]; const steps = 120, stepPx = 160; let i = 0, worst = 0, last = performance.now(); const start = last; if (dir < 0) c.scrollTop = c.scrollHeight; const tick = () => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; c.scrollTop += dir * stepPx; if (++i < steps) requestAnimationFrame(tick); else done({ totalMs: Math.round(now - start), avgFrameMs: Math.round((now - start) / steps * 10) / 10, worstFrameMs: Math.round(worst) }); }; requestAnimationFrame(tick);';
    for (const [key, word] of Object.entries(pills)) {
      const pill = await exec('const want = arguments[0]; const els = [...document.querySelectorAll("button")].filter((e) => ((e.innerText || "").trim().startsWith(want)) && e.getClientRects().length && !e.disabled); return els[0] || null;', [word]);
      if (!pill) { console.log('  ' + key + ': pill ' + word + ' not found'); continue; }
      await call('POST', '/session/' + sid + '/element/' + pill[ELEMENT] + '/click', {});
      for (let t = 0; t < 20; t++) { const loading = await exec('return !!document.querySelector("[data-screen-loading]")'); if (!loading) break; await sleep(1000); }
      await sleep(2500);
      console.log('  ' + key + ' down: ' + JSON.stringify(await execAsync(scrollScript, [1])));
      console.log('  ' + key + ' up:   ' + JSON.stringify(await execAsync(scrollScript, [-1])));
      console.log('  ' + key + ' picture: ' + await shot('market-tabs-' + key));
    }
  },
  // task 119: click Best for Ducats / Sell for Plat the moment the tab opens (before prices arrive) and
  // print the pill labels every 3 s for a minute, to show whether the list stays at 0.
  async 'market-early-filter'() {
    for (const word of ['Best for Ducats', 'Sell for Plat']) {
      await go('Market'); await sleep(1500);
      const stockTab = await exec('const want = "Tradeable Stock"; const els = [...document.querySelectorAll("button,[role=tab]")].filter((e) => (e.innerText || "").trim().startsWith(want) && e.getClientRects().length); return els[0] || null;');
      if (!stockTab) { console.log('  Tradeable Stock tab not found'); return; }
      await call('POST', '/session/' + sid + '/element/' + stockTab[ELEMENT] + '/click', {});
      await sleep(300);
      const pill = await exec('const want = arguments[0]; const els = [...document.querySelectorAll("button")].filter((e) => ((e.innerText || "").trim().startsWith(want)) && e.getClientRects().length && !e.disabled); return els[0] || null;', [word]);
      if (!pill) { console.log('  pill ' + word + ' not found'); continue; }
      await call('POST', '/session/' + sid + '/element/' + pill[ELEMENT] + '/click', {});
      for (let t = 0; t < 20; t++) {
        const label = await exec('const want = arguments[0]; const b = [...document.querySelectorAll("button")].find((e) => (e.innerText || "").trim().startsWith(want) && e.getClientRects().length); return b ? b.innerText.replace(/\\s+/g, " ").trim() : null;', [word]);
        console.log('  ' + word + ' +' + (t * 3) + 's: ' + label);
        await sleep(3000);
      }
      console.log('  ' + word + ' picture: ' + await shot('market-early-' + word.split(' ')[0].toLowerCase()));
    }
  },
  // task 32: crash a real page, require live monitoring replies, then use Reload.

  // notification-cards (TASK-30): press Settings > Test notification ONCE, then count the cards inside every app window,
  // list the windows on the hidden screen and take whole-screen pictures right after the click and later.
  // Proves: how many cards exist in the page, how many windows exist, whether a second picture is on screen. Needs no game log.
  async 'notification-cards'() {
    const T = process.env.T;
    const logDir = path.join(T, 'xdg/kiedas-orbiter-preview/data/user/logs');
    const windows = () => {
      try {
        return execSync('xwininfo -root -tree', { encoding: 'utf8' }).split('\n')
          .map((l) => l.match(/^\s+(0x[0-9a-f]+) ("[^"]*"|\(has no name\)):\s+\(([^)]*)\)\s+(\d+x\d+[+-]\d+[+-]\d+)/))
          .filter((m) => m && m[2] !== '(has no name)' && !/WebKitWebProcess/.test(m[2]))
          .map((m) => { let state = '?'; try { state = (execSync('xwininfo -id ' + m[1], { encoding: 'utf8' }).match(/Map State: (\w+)/) || [])[1]; } catch { /* window gone */ } return m[2] + ' ' + m[4] + ' ' + state; });
      } catch (e) { return ['xwininfo failed: ' + e.message]; }
    };
    const shotRoot = (name) => { try { execSync('import -window root ' + JSON.stringify(path.join(OUT, name + '.png'))); return path.join(OUT, name + '.png'); } catch (e) { return 'screenshot failed: ' + e.message.slice(0, 100); } };
    const cardCounts = async () => {
      const out = [];
      const handles = await call('GET', '/session/' + sid + '/window/handles');
      const mainHandle = await call('GET', '/session/' + sid + '/window');
      for (const h of handles) {
        await call('POST', '/session/' + sid + '/window', { handle: h });
        const info = await exec('return { cards: [...document.querySelectorAll("*")].filter((e) => e.children.length === 0 && e.textContent.trim() === "Foundry Complete").length, url: location.href.slice(0, 60) };');
        out.push((h === mainHandle ? 'main ' : 'other ') + JSON.stringify(info));
      }
      await call('POST', '/session/' + sid + '/window', { handle: mainHandle });
      return out;
    };
    const sessionCount = (re) => { try { return fs.readdirSync(logDir).filter((f) => /^session-.*\.jsonl$/.test(f)).reduce((n, f) => n + (fs.readFileSync(path.join(logDir, f), 'utf8').match(re) || []).length, 0); } catch { return -1; } };
    const appLogCount = (re) => { try { return fs.readdirSync(logDir).filter((f) => /^app-.*\.log$/.test(f)).reduce((n, f) => n + (fs.readFileSync(path.join(logDir, f), 'utf8').match(re) || []).length, 0); } catch { return -1; } };
    await go('Settings'); await sleep(2000);
    const btn = await exec('const want = "test notification"; return [...document.querySelectorAll("button")].find((b) => (b.innerText || "").trim().toLowerCase() === want) || null;');
    if (!btn) { console.log('  Test notification button not found'); return; }
    console.log('  before click: windows ' + JSON.stringify(windows()));
    console.log('  before click: ' + JSON.stringify(await cardCounts()));
    const base = { emit: appLogCount(/step=request\.emit thread=\S+ name=\S+ phase=begin/g), recv: sessionCount(/toast\.received/g), listed: sessionCount(/toast\.listed/g) };
    const t0 = Date.now();
    await call('POST', '/session/' + sid + '/element/' + btn[ELEMENT] + '/click', {});
    for (const [ms, name] of [[150, 'notif-1-after-0150ms'], [400, 'notif-2-after-0400ms'], [1000, 'notif-3-after-1000ms']]) {
      const wait = t0 + ms - Date.now(); if (wait > 0) await sleep(wait);
      const f = shotRoot(name);
      console.log('  +' + (Date.now() - t0) + ' ms: picture ' + f + ' | windows ' + JSON.stringify(windows()));
    }
    console.log('  +1 s cards per window: ' + JSON.stringify(await cardCounts()));
    await sleep(5000);
    console.log('  +6 s: picture ' + shotRoot('notif-4-after-6000ms') + ' | windows ' + JSON.stringify(windows()));
    console.log('  +6 s cards per window: ' + JSON.stringify(await cardCounts()));
    console.log('  this click: Rust emit lines ' + (appLogCount(/step=request\.emit thread=\S+ name=\S+ phase=begin/g) - base.emit) + ', toast.received ' + (sessionCount(/toast\.received/g) - base.recv) + ', toast.listed ' + (sessionCount(/toast\.listed/g) - base.listed));
  },
  // overlay-log: the real app watches a FAKE game log (verbatim lines from a real session). Facts printed: what the app logged,
  // which windows exist on the hidden screen before/after each step, and screenshots of the whole hidden screen.
  async 'overlay-log'() {
    const T = process.env.T;
    const G = path.join(T, 'fake-game');
    const logDir = path.join(T, 'xdg/kiedas-orbiter-preview/data/user/logs');
    const latestLog = () => { try { return path.join(logDir, fs.readdirSync(logDir).filter((f) => /^app-.*\.log$/.test(f)).sort().at(-1)); } catch { return logDir + '/(none)'; } };
    const windows = () => {
      try {
        return execSync('xwininfo -root -tree', { encoding: 'utf8' }).split('\n')
          .map((l) => l.match(/^\s+(0x[0-9a-f]+) ("[^"]*"|\(has no name\)):\s+\(([^)]*)\)\s+(\d+x\d+[+-]\d+[+-]\d+)/))
          .filter((m) => m && m[2] !== '(has no name)' && !/WebKitWebProcess|kiedas-orbiter-preview"/.test(m[2]))
          .map((m) => { let state = '?'; try { state = (execSync('xwininfo -id ' + m[1], { encoding: 'utf8' }).match(/Map State: (\w+)/) || [])[1]; } catch { /* window gone */ } return m[2] + ' ' + m[4] + ' ' + state; });
      } catch (e) { return ['xwininfo failed: ' + e.message]; }
    };
    const logLines = (re) => { try { return fs.readFileSync(latestLog(), 'utf8').split('\n').filter((l) => re.test(l)); } catch { return ['(no app log in ' + logDir + ')']; } };
    const shotRoot = (name) => { try { execSync('import -window root ' + JSON.stringify(path.join(OUT, name + '.png'))); console.log('  screenshot: ' + path.join(OUT, name + '.png')); } catch (e) { console.log('  screenshot failed: ' + e.message); } };
    const shotWindow = (nameRe, name) => {
      try {
        const id = execSync('xwininfo -root -tree', { encoding: 'utf8' }).split('\n').map((l) => l.match(/^\s+(0x[0-9a-f]+) "([^"]*)"/)).find((m) => m && nameRe.test(m[2]));
        if (!id) { console.log('  window screenshot: no window matching ' + nameRe); return; }
        execSync('import -window ' + id[1] + ' ' + JSON.stringify(path.join(OUT, name + '.png')));
        console.log('  window screenshot (' + id[2] + '): ' + path.join(OUT, name + '.png'));
      } catch (e) { console.log('  window screenshot failed: ' + e.message.slice(0, 120)); }
    };
    const append = (file) => fs.appendFileSync(path.join(G, 'EE.log'), fs.readFileSync(path.join(G, file)));
    const step = async (title, file, waitMs) => {
      if (file) append(file);
      await sleep(waitMs);
      console.log('  -- ' + title);
      console.log('     windows: ' + JSON.stringify(windows()));
      console.log('     app log: ' + JSON.stringify(logLines(/LOG SCANNER|FILE WATCHER|OVERLAY|overlay/).slice(-4).map((l) => l.slice(0, 150))));
    };
    console.log('  fake game log: ' + path.join(G, 'EE.log'));
    // The scanner starts when the screen loads; give it time to open the file, then check the watcher says so.
    for (let i = 0; i < 30 && !logLines(/FILE WATCHER\] Opened/).length; i++) await sleep(1000);
    console.log('  watcher opened the fake log: ' + (logLines(/FILE WATCHER\] Opened/).length > 0));
    await step('before anything (baseline)', null, 500);
    shotRoot('overlay-log-0-baseline');
    fs.appendFileSync(path.join(G, 'EE.log'), '0.001 Sys [Info]: this is not a relic line\n');
    await step('control: an unrelated line must open nothing', null, 2500);
    // Timing: how long from the game's picker lines to the pop-up window being visible on screen.
    const tPick = Date.now();
    append('picker.txt');
    let shownMs = null;
    for (let i = 0; i < 80 && shownMs === null; i++) {
      await sleep(100);
      if (windows().some((w) => /Overlay/.test(w) && /IsViewable/.test(w))) shownMs = Date.now() - tPick;
    }
    console.log('  picker timing: pop-up visible after ' + (shownMs === null ? 'NOT within 8 s' : shownMs + ' ms'));
    console.log('     app log: ' + JSON.stringify(logLines(/RELIC PICKER OPENED|relic/).slice(-2).map((l) => l.slice(0, 150))));
    await sleep(3000);
    shotRoot('overlay-log-1-picker');
    shotWindow(/Overlay$/, 'overlay-log-1-picker-window');
    // Read what each app window (main + pop-ups) actually contains, through the test driver.
    try {
      const handles = await call('GET', '/session/' + sid + '/window/handles');
      const mainHandle = await call('GET', '/session/' + sid + '/window');
      for (const h of handles) {
        await call('POST', '/session/' + sid + '/window', { handle: h });
        const info = await exec('return { url: location.href.slice(0, 120), title: document.title, text: (document.body.innerText || "").replace(/\\s+/g, " ").slice(0, 300), childCount: document.body.children.length };');
        console.log('  window contents' + (h === mainHandle ? ' (main)' : '') + ': ' + JSON.stringify(info));
        // Layout measurement: is each era row inside the visible window, or pushed past its bottom edge?
        const geo = await exec('const eras = ["Lith","Meso","Neo","Axi","Requiem"]; const rows = [...document.querySelectorAll("span,div")].filter((e) => e.children.length === 0 && eras.includes(e.textContent.trim())).map((e) => ({ era: e.textContent.trim(), bottom: Math.round(e.getBoundingClientRect().bottom) })); const maxBottom = Math.round(Math.max(0, ...[...document.querySelectorAll("*")].map((e) => e.getBoundingClientRect().bottom))); return { windowHeight: window.innerHeight, windowWidth: window.innerWidth, contentBottom: maxBottom, eraRows: rows };');
        console.log('  window layout' + (h === mainHandle ? ' (main)' : '') + ': ' + JSON.stringify(geo));
      }
      await call('POST', '/session/' + sid + '/window', { handle: mainHandle });
    } catch (e) { console.log('  reading window contents failed: ' + e.message.slice(0, 200)); }
    // Reward scan timing: a reward-screen picture (made from the app's own rarity icons, 4 slots) is shown on the
    // hidden screen; the game's reward line is then sent and the app's icon scan is timed from its own log lines.
    // The hidden screen size comes from REAL_APP_SCREEN (default 1400x1000). Use 1920x1080 so the app's icon scale is exactly 1.
    const [W, H] = (process.env.REAL_APP_SCREEN || '1400x1000').split('x').map(Number);
    const sx = W / 1920, sy = H / 1080;
    const iconDir = new URL('../../src-tauri/data/assets/ocr/', import.meta.url).pathname;
    const fixture = path.join(T, 'reward-fixture.png');
    const slots = [[595, 'rarity_common.png'], [838, 'rarity_uncommon.png'], [1080, 'rarity_rare.png'], [1323, 'rarity_common.png']];
    try {
      // Start from a plain dark screen, then place each icon on top of the previous result, one at a time.
      execFileSync('convert', ['-size', W + 'x' + H, 'xc:#1e1e1e', fixture]);
      for (const [cx, file] of slots) {
        const icon = path.join(T, 'icon-tmp.png');
        execFileSync('convert', [path.join(iconDir, file), icon]); // full size: the app matches icons at their native size
        execFileSync('convert', [fixture, icon, '-gravity', 'center', '-geometry', '+' + Math.round(cx * sx - W / 2) + '+' + Math.round(478 * sy - H / 2), '-composite', fixture]);
      }
      console.log('  reward fixture: ' + execFileSync('identify', ['-format', '%wx%h', fixture]).toString());
    } catch (e) { console.log('  reward fixture failed: ' + e.message.slice(0, 160)); }
    const shower = spawn('display', ['-geometry', '+0+0', '-title', 'reward-fixture', fixture], { stdio: 'ignore' });
    await sleep(4000);
    const tRew = Date.now();
    append('rewards.txt');
    let verdict = null;
    for (let i = 0; i < 120 && !verdict; i++) {
      await sleep(500);
      verdict = logLines(/Icon scan (SUCCESS|: flag cleared|timed out)/).pop() || null;
    }
    const seen = logLines(/REWARD SCREEN DETECTED|Icon scan|\[OCR\]/).slice(-6).map((l) => l.slice(0, 170));
    console.log('  reward scan: ' + (verdict ? 'finished' : 'NO RESULT within 60 s') + ', wall clock ' + (Date.now() - tRew) + ' ms');
    console.log('     last scan lines: ' + JSON.stringify(seen));
    console.log('     result line: ' + JSON.stringify(verdict ? verdict.slice(0, 200) : null));
    shower.kill();
    await sleep(1000);
    shotRoot('overlay-log-2-rewards');
    await step('reward screen closed', 'close.txt', 3000);
    shotRoot('overlay-log-3-closed');
  },

  // hotkey: real key presses (fake keyboard on the hidden screen) must reach the app's global hotkeys.
  // Facts printed: the app's own "[Hotkeys] Triggered" lines, and the side bar pop-up window before/after each press.
  async 'hotkey'() {
    const windows = () => {
      try {
        return execSync('xwininfo -root -tree', { encoding: 'utf8' }).split('\n')
          .map((l) => l.match(/^\s+(0x[0-9a-f]+) ("[^"]*"|\(has no name\)):\s+\(([^)]*)\)\s+(\d+x\d+[+-]\d+[+-]\d+)/))
          .filter((m) => m && m[2] !== '(has no name)' && !/WebKitWebProcess|kiedas-orbiter-preview"/.test(m[2]))
          .map((m) => { let state = '?'; try { state = (execSync('xwininfo -id ' + m[1], { encoding: 'utf8' }).match(/Map State: (\w+)/) || [])[1]; } catch { /* gone */ } return m[2] + ' ' + m[4] + ' ' + state; });
      } catch (e) { return ['xwininfo failed: ' + e.message]; }
    };
    const triggered = () => driverLog.split('\n').filter((l) => /\[Hotkeys\]/.test(l)).map((l) => l.trim().slice(0, 140));
    const press = (keys) => execSync('xdotool key --clearmodifiers ' + keys, { encoding: 'utf8' });
    const step = async (title, keys) => {
      const before = triggered().length;
      if (keys) press(keys);
      await sleep(2500);
      console.log('  -- ' + title + (keys ? ' [' + keys + ']' : ''));
      console.log('     new hotkey lines: ' + JSON.stringify(triggered().slice(before)));
      console.log('     windows: ' + JSON.stringify(windows()));
    };
    console.log('  settings hotkeys (throwaway copy): ' + JSON.stringify(JSON.parse(fs.readFileSync(path.join(process.env.T, 'xdg/kiedas-orbiter-preview/data/user/settings.json'), 'utf8')).hotkeys));
    await step('baseline', null);
    await step('control: a key nobody registered', 'shift+q');
    await step('Shift+Z = toggle side bar (1st press)', 'shift+z');
    await step('Shift+Z = toggle side bar (2nd press)', 'shift+z');
    await step('Shift+C = grade rivens (does nothing outside the Riven screen)', 'shift+c');
  },

  async 'sidebar'() {
    const T = process.env.T;
    const logDir = path.join(T, 'xdg/kiedas-orbiter-preview/data/user/logs');
    const logLines = (re) => fs.readdirSync(logDir).filter((f) => /^app-.*\.log$/.test(f))
      .flatMap((f) => fs.readFileSync(path.join(logDir, f), 'utf8').split('\n').filter((l) => re.test(l)));
    const xdo = (...args) => execFileSync('xdotool', args, { encoding: 'utf8' }).trim();
    const press = () => xdo('key', '--clearmodifiers', 'shift+z');
    const screenWidth = Number(execSync('xwininfo -root', { encoding: 'utf8' }).match(/Width:\s*(\d+)/)[1]);
    const panels = () => execSync('xwininfo -root -tree', { encoding: 'utf8' }).split('\n')
      .map((l) => l.match(/^\s*(0x[0-9a-f]+) "Kieda's Orbiter Preview Overlay"/)).filter(Boolean).map((m) => {
        const info = execFileSync('xwininfo', ['-id', m[1]], { encoding: 'utf8' });
        const value = (re) => Number(info.match(re)?.[1]);
        return { id: m[1], name: "Kieda's Orbiter Preview Overlay", x: value(/Absolute upper-left X:\s*(-?\d+)/), width: value(/Width:\s*(\d+)/), height: value(/Height:\s*(\d+)/), map: info.match(/Map State:\s*(\w+)/)?.[1] };
      });
    let failed = false;
    const expect = (name, ok, seen) => { console.log('  ' + (ok ? 'PASS ' : 'FAIL ') + name + ' ' + JSON.stringify(seen)); if (!ok) failed = true; };
    const mainFingerprint = async () => {
      const matches = execSync('xwininfo -root -tree', { encoding: 'utf8' }).split('\n')
        .map((line) => line.match(/^\s*(0x[0-9a-f]+) "Kieda's Orbiter Preview":/)).filter(Boolean);
      if (matches.length !== 1) throw new Error('main window count ' + matches.length);
      const id = matches[0][1];
      const info = execFileSync('xwininfo', ['-id', id], { encoding: 'utf8' });
      const field = (re, name) => { const match = info.match(re); if (!match) throw new Error('missing ' + name); return match[1]; };
      const window = { id, x: field(/Absolute upper-left X:\s*(-?\d+)/, 'X'), y: field(/Absolute upper-left Y:\s*(-?\d+)/, 'Y'), width: field(/Width:\s*(\d+)/, 'width'), height: field(/Height:\s*(\d+)/, 'height'), map: field(/Map State:\s*(\w+)/, 'map state') };
      const previous = await call('GET', '/session/' + sid + '/window');
      let page = null;
      try {
        for (const handle of await call('GET', '/session/' + sid + '/window/handles')) {
          await call('POST', '/session/' + sid + '/window', { handle });
          const candidate = await exec(`
            if (window.__TAURI_INTERNALS__?.metadata?.currentWindow.label !== 'main') return null;
            const shell = document.querySelector('.preview-command-center') || document.querySelector('.flex.h-screen');
            if (!shell || !document.body) throw new Error('main page or shell missing');
            return { bodyClass: document.body.className, reversed: shell.classList.contains('flex-row-reverse'), mode: shell.getAttribute('data-sidebar-mode') };
          `);
          if (candidate) { if (page) throw new Error('multiple main pages'); page = candidate; }
        }
      } finally { await call('POST', '/session/' + sid + '/window', { handle: previous }); }
      if (!page) throw new Error('main page missing');
      return { window, page };
    };
    let baseline = null;
    const compareMain = async (step) => {
      try {
        const current = await mainFingerprint();
        if (!baseline) {
          if (step !== 'baseline') throw new Error('baseline unavailable');
          baseline = current;
        }
        const differences = Object.keys(current.window).filter((key) => current.window[key] !== baseline.window[key]);
        if (current.page.bodyClass !== baseline.page.bodyClass) differences.push('body class changed');
        if (current.page.bodyClass.split(/\s+/).includes('sidebar-mode')) differences.push('body sidebar-mode');
        if (current.page.reversed) differences.push('shell reversed');
        if (current.page.mode !== 'inactive') differences.push('sidebar mode ' + current.page.mode);
        if (differences.length) throw new Error(differences.join(', ') + ' ' + JSON.stringify(current));
        console.log('  PASS main window unchanged: ' + step + ' ' + JSON.stringify(current));
      } catch (e) { failed = true; console.log('  FAIL main window changed: ' + step + ' ' + e.message); }
    };
    const inspect = (name, count, width, side) => {
      const all = panels(); const mapped = all.filter((p) => p.map === 'IsViewable');
      console.log('  ' + name + ' windows=' + JSON.stringify(all));
      expect(name + ' mapped count', mapped.length === count, mapped.length);
      if (count === 1) {
        const p = mapped[0];
        expect(name + ' geometry', !!p && p.width === width && (side === 'left' ? p.x === 0 : p.x + p.width === screenWidth), p || null);
      }
      return mapped[0];
    };
    // Stand-in windows come from xeyes (a tiny window program that is in the box; the usual Python window toolkit is not). The first is a link named like the game so the app's focus watcher sees "the game".
    // The app only starts watching focus after it has "hooked" the game's memory, so the stand-in game is the same one memory-read uses
    // (a process named like the game, with log text in its memory). Its window is a tiny xeyes window whose owner-process property is set to that stand-in's process id.
    const G = path.join(T, 'fake-game');
    const startMark = new Date().toTimeString().slice(0, 8);
    const fake = spawn(path.join(G, 'Warframe.x64.exe'), [path.join(process.cwd(), 'fake-warframe.py'), G], { stdio: 'ignore' });
    const gameWindow = spawn('xeyes', ['-name', 'Warframe stand-in', '-title', 'Warframe stand-in', '-geometry', '900x700+200+100'], { stdio: 'ignore' });
    const other = spawn('xeyes', ['-name', 'Sidebar focus control', '-title', 'Sidebar focus control', '-geometry', '200x100+500+400'], { stdio: 'ignore' });
    const mainHandle = await call('GET', '/session/' + sid + '/window');
    let keeper = null;
    try {
      await sleep(2000);
      const game = xdo('search', '--name', '^Warframe stand-in$').split('\n')[0];
      execFileSync('xprop', ['-id', game, '-f', '_NET_WM_PID', '32c', '-set', '_NET_WM_PID', String(fake.pid)]);
      let hooked = false;
      for (let i = 0; i < 40 && !hooked; i++) {
        hooked = logLines(/MEMORY WATCHER|hooked/i).some((l) => l.slice(1, 9) >= startMark && /valid|hook|Hooked|Discovery|offset/i.test(l));
        if (!hooked) await sleep(1000);
      }
      expect('app hooked the stand-in game (needed for the focus watcher)', hooked, hooked);
      xdo('windowfocus', game);
      // The hidden screen's window manager takes focus off the game when the panel appears (the real desktop does not), which made the app hide the panel at once.
      // So keep the game in front, except during the tab-away steps below.
      let keepGame = true;
      keeper = setInterval(() => { if (keepGame) { try { xdo('windowfocus', game); } catch { /* window gone */ } } }, 50);
      await sleep(2500);
      await compareMain('baseline');
      press(); await sleep(2500);
      inspect('left opened', 1, Math.min(480, Math.floor(screenWidth * 0.9)), 'left');
      await compareMain('left opened');
      const resize = async (side) => {
        for (const [label, width] of [['S', 380], ['M', 480], ['L', 640], ['XL', 800]]) {
          const handles = await call('GET', '/session/' + sid + '/window/handles');
          let position = null;
          // Read the actual button rectangle from SidebarOverlay.jsx's labelled buttons, then click its centre on the hidden screen.
          for (const handle of handles) {
            if (handle === mainHandle) continue;
            await call('POST', '/session/' + sid + '/window', { handle });
            position = await exec('const b=[...document.querySelectorAll("button")].find(e => e.textContent.trim() === arguments[0]); if (!b) return null; const r=b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};', [label]);
            if (position) break;
          }
          const panel = panels().find((p) => p.map === 'IsViewable');
          if (!position || !panel) throw new Error('size button or panel missing: ' + label);
          xdo('mousemove', String(Math.round(panel.x + position.x)), String(Math.round(position.y)), 'click', '1');
          await sleep(1500);
          inspect(side + ' ' + label, 1, Math.min(width, Math.floor(screenWidth * 0.9)), side);
        }
      };
      await resize('left');
      await call('POST', '/session/' + sid + '/window', { handle: mainHandle });
      if (!await go('Settings')) throw new Error('Settings navigation missing');
      const right = await exec('return document.querySelector("[data-preview-settings-row=sidebar-side] button:nth-child(2)");');
      if (!right) throw new Error('right side setting missing');
      await call('POST', '/session/' + sid + '/element/' + right[ELEMENT] + '/click', {});
      xdo('windowfocus',game); await sleep(2500);
      await compareMain('side right');
      await resize('right');
      const expectedWidth = Math.min(800, Math.floor(screenWidth * 0.9));
      await call('POST', '/session/' + sid + '/window', { handle: mainHandle });
      const otherWindow = xdo('search', '--name', '^Sidebar focus control$').split('\n')[0];
      for (let cycle = 0; cycle < 3; cycle++) {
        keepGame = false; xdo('windowfocus',otherWindow); await sleep(2000);
        inspect('focus away ' + (cycle + 1), 0);
        await compareMain('focus away ' + (cycle + 1));
        xdo('windowfocus',game); keepGame = true; await sleep(2000);
        inspect('focus back ' + (cycle + 1), 0);
        await compareMain('focus back ' + (cycle + 1));
        press(); await sleep(2000);
        inspect('focus hotkey show ' + (cycle + 1), 1, expectedWidth, 'right');
      }
      press(); await sleep(2000); inspect('hotkey hide', 0);
      await compareMain('hotkey hide');
      press(); await sleep(2000); inspect('hotkey show', 1, expectedWidth, 'right');
      await compareMain('hotkey show');
    } catch (e) { failed = true; console.log('  FAIL sidebar check: ' + e.message); }
    finally {
      clearInterval(keeper);
      fake.kill();
      gameWindow.kill();
      other.kill();
      try { for (const line of logLines(/\[SIDEBAR\]|\[FOCUS_WATCHER\]/)) console.log('  ' + line); } catch (e) { failed = true; console.log('  FAIL app logs: ' + e.message); }
    }
    if (failed) throw new Error('sidebar expectations failed');
  },

  // memory-read: a stand-in "Warframe.x64.exe" process keeps real log lines in its memory; the app (memory mode) must find the
  // buffer by itself, read it, and react like it does to the real game. Same facts as overlay-log, plus the stand-in's own output.
  async 'memory-read'() {
    const T = process.env.T;
    const G = path.join(T, 'fake-game');
    const logDir = path.join(T, 'xdg/kiedas-orbiter-preview/data/user/logs');
    const latestLog = () => { try { return path.join(logDir, fs.readdirSync(logDir).filter((f) => /^app-.*\.log$/.test(f)).sort().at(-1)); } catch { return logDir + '/(none)'; } };
    const logLines = (re) => { try { return fs.readFileSync(latestLog(), 'utf8').split('\n').filter((l) => re.test(l)); } catch { return []; } };
    const windows = () => {
      try {
        return execSync('xwininfo -root -tree', { encoding: 'utf8' }).split('\n')
          .map((l) => l.match(/^\s+(0x[0-9a-f]+) ("[^"]*"|\(has no name\)):\s+\(([^)]*)\)\s+(\d+x\d+[+-]\d+[+-]\d+)/))
          .filter((m) => m && m[2] !== '(has no name)' && !/WebKitWebProcess|kiedas-orbiter-preview"/.test(m[2]))
          .map((m) => { let state = '?'; try { state = (execSync('xwininfo -id ' + m[1], { encoding: 'utf8' }).match(/Map State: (\w+)/) || [])[1]; } catch { /* gone */ } return m[2] + ' ' + m[4] + ' ' + state; });
      } catch (e) { return ['xwininfo failed: ' + e.message]; }
    };
    const startMark = new Date().toTimeString().slice(0, 8);
    const fake = spawn(path.join(G, 'Warframe.x64.exe'), [path.join(process.cwd(), 'fake-warframe.py'), G], { stdio: ['ignore', 'pipe', 'pipe'] });
    let fakeOut = '';
    fake.stdout.on('data', (d) => (fakeOut += d));
    fake.stderr.on('data', (d) => (fakeOut += d));
    const cmd = (names) => fs.writeFileSync(path.join(G, 'mem-cmd'), names);
    const recent = (re) => logLines(re).filter((l) => l.slice(1, 9) >= startMark).map((l) => l.slice(0, 170));
    try {
      await sleep(1500);
      console.log('  stand-in process says: ' + JSON.stringify(fakeOut.trim()));
      console.log('  stand-in process name (as the app sees it): ' + execSync('cat /proc/' + fake.pid + '/comm', { encoding: 'utf8' }).trim());
      for (let i = 0; i < 40 && !recent(/MEMORY WATCHER|hooked|HOOKED/i).some((l) => /valid|hook|Hooked|Discovery|offset/i.test(l)); i++) await sleep(1000);
      console.log('  watcher lines so far: ' + JSON.stringify(recent(/MEMORY WATCHER/)));
      await sleep(4000);
      const alive = () => { try { return execSync("pgrep -af 'kiedas-orbiter-preview|kiedas_orbiter_preview' | cut -c1-120", { encoding: 'utf8' }).trim().split('\n'); } catch { return ['(none running)']; } };
      console.log('  app processes: ' + JSON.stringify(alive()));
      console.log('  all windows incl. unnamed: ' + JSON.stringify(execSync('xwininfo -root -tree | head -25', { encoding: 'utf8' }).split('\n').filter((l) => /0x/.test(l)).map((l) => l.trim().slice(0, 90))));
      console.log('  windows at start: ' + JSON.stringify(windows()));
      cmd('noise.txt');
      await sleep(3000);
      console.log('  -- control: unrelated line must open nothing: windows ' + JSON.stringify(windows()) + ' scanner lines: ' + JSON.stringify(recent(/LOG SCANNER/)));
      cmd('noise.txt,picker.txt');
      await sleep(5000);
      console.log('  -- relic picker lines in the stand-in memory: windows ' + JSON.stringify(windows()));
      console.log('     scanner lines: ' + JSON.stringify(recent(/LOG SCANNER/)));
      cmd('noise.txt,picker.txt,rewards.txt');
      await sleep(5000);
      console.log('  -- reward screen lines: windows ' + JSON.stringify(windows()));
      console.log('     scanner lines: ' + JSON.stringify(recent(/LOG SCANNER/)));
      console.log('  stand-in process output: ' + JSON.stringify(fakeOut.trim()));
    } finally { fake.kill(); }
  },

  // reading-banner: a stand-in game runs, its log names a newer game version than the last good one, and no sign-in can be read.
  // After the 3-minute grace period the red banner must appear with the new version; closing the game must clear it.
  async 'reading-banner'() {
    const G = path.join(process.env.T, 'fake-game');
    const banner = () => exec('const b = document.querySelector("[data-testid=reading-banner]"); return b ? b.innerText.replace(/\\s+/g, " ").trim() : null;');
    // The watchdog only judges while syncing is on, so switch "start syncing automatically" on and reload, as a user would.
    await exec('localStorage.setItem("autoStartMonitoring", "true"); location.reload(); return true;');
    await sleep(8000);
    const fake = spawn(path.join(G, 'Warframe.x64.exe'), [path.join(process.cwd(), 'fake-warframe.py'), G], { stdio: 'ignore' });
    try {
      await sleep(40000);
      console.log('  after 40 s (inside the grace period): ' + JSON.stringify(await banner()));
      let text = null;
      for (let i = 0; i < 20 && !text; i++) { await sleep(10000); text = await banner(); }
      console.log('  banner after the grace period: ' + JSON.stringify(text));
      await shot('reading-banner');
      fake.kill();
      let gone = text;
      for (let i = 0; i < 6 && gone; i++) { await sleep(10000); gone = await banner(); }
      console.log('  banner after the game closed: ' + JSON.stringify(gone));
    } finally { try { fake.kill(); } catch { /* already gone */ } }
  },

  // reading-real: the REAL running game (no stand-in). Syncing is switched on; for about 4 minutes the banner must stay hidden while the
  // inventory reads fine, and the game version read from the real game log is printed. Part 2 (not signed in) is run separately.
  async 'reading-real'() {
    const inv = (cmd, args) => execAsync('const done = arguments[arguments.length - 1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then((r) => done({ ok: r === undefined ? null : r }), (e) => done({ error: String(e) }));', [cmd, args]);
    const banner = () => exec('const b = document.querySelector("[data-testid=reading-banner]"); return b ? b.innerText.replace(/\\s+/g, " ").trim() : null;');
    console.log('  reading_facts (empty path = auto-detect): ' + JSON.stringify(await inv('reading_facts', { eeLogPath: '' })));
    await exec('localStorage.setItem("autoStartMonitoring", "true"); location.reload(); return true;');
    await sleep(8000);
    for (let i = 0; i < 12; i++) {
      await sleep(20000);
      console.log('  t+' + ((i + 1) * 20 + 8) + ' s banner: ' + JSON.stringify(await banner()));
    }
    console.log('  reading_facts at the end: ' + JSON.stringify(await inv('reading_facts', { eeLogPath: '' })));
    console.log('  screenshot: ' + await shot('reading-real'));
  },

  // riven-ocr: the real app reads a real in-game Riven screenshot. Ground truth was read from the picture by eye (middle card).
  async 'riven-ocr'() {
    const sample = path.join(process.env.T, 'riven-sample.png');
    const truth = { name: 'Dread Manti-critatin', lines: ['+191.1% Critical Chance', 'x1.58 Damage to Corpus', '+59.7% Magazine Capacity', '-56.9% Fire Rate (x2 for Bows)'] };
    console.log('  sample: ' + sample + ' (' + fs.statSync(sample).size + ' bytes); expected middle card: ' + JSON.stringify(truth));
    try { console.log('  ocr models: ' + JSON.stringify(await execAsync('const done = arguments[arguments.length - 1]; window.__TAURI_INTERNALS__.invoke("check_ocr_models").then((r) => done({ ok: r }), (e) => done({ error: String(e) }));'))); } catch (e) { console.log('  ocr models check failed: ' + e.message.slice(0, 160)); }
    for (const position of ['Left', 'Middle', 'Right', 'Linked']) {
      const t0 = Date.now();
      let r;
      try { r = await execAsync('const done = arguments[arguments.length - 1]; window.__TAURI_INTERNALS__.invoke("ocr_riven_card_from_file", { path: arguments[0], position: arguments[1], saveCrop: false }).then((r) => done({ ok: r }), (e) => done({ error: String(e) }));', [sample, position]); } catch (e) { r = { threw: e.message.slice(0, 160) }; }
      console.log('  position ' + position + ' (' + (Date.now() - t0) + ' ms): ' + JSON.stringify(r).slice(0, 700));
    }
  },

  // notify-sound: the real app shows a corner notification pop-up and plays the notification sound. Facts: pop-up windows on the
  // hidden screen with shown state and contents, the app's log lines, and whether the sound command returned an error (no sound device here).
  async 'notify-sound'() {
    const windows = () => {
      try {
        return execSync('xwininfo -root -tree', { encoding: 'utf8' }).split('\n')
          .map((l) => l.match(/^\s+(0x[0-9a-f]+) ("[^"]*"|\(has no name\)):\s+\(([^)]*)\)\s+(\d+x\d+[+-]\d+[+-]\d+)/))
          .filter((m) => m && m[2] !== '(has no name)' && !/WebKitWebProcess|kiedas-orbiter-preview"/.test(m[2]))
          .map((m) => { let state = '?'; try { state = (execSync('xwininfo -id ' + m[1], { encoding: 'utf8' }).match(/Map State: (\w+)/) || [])[1]; } catch { /* gone */ } return m[2] + ' ' + m[4] + ' ' + state; });
      } catch (e) { return ['xwininfo failed: ' + e.message]; }
    };
    const inv = (cmd, args) => execAsync('const done = arguments[arguments.length - 1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then((r) => done({ ok: r === undefined ? null : r }), (e) => done({ error: String(e) }));', [cmd, args]);
    const contents = async () => {
      const out = [];
      const handles = await call('GET', '/session/' + sid + '/window/handles');
      const mainHandle = await call('GET', '/session/' + sid + '/window');
      for (const h of handles) {
        await call('POST', '/session/' + sid + '/window', { handle: h });
        const t = await exec('return (document.body.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 120);');
        if (t && h !== mainHandle) out.push(t);
      }
      await call('POST', '/session/' + sid + '/window', { handle: mainHandle });
      return out;
    };
    const focusNow = () => { try { return execSync('xdotool getwindowfocus getwindowname 2>&1; xprop -root _NET_ACTIVE_WINDOW 2>&1', { encoding: 'utf8' }).trim().replace(/\n/g, ' | '); } catch (e) { return 'focus lookup failed: ' + e.message.slice(0, 80); } };
    console.log('  windows before: ' + JSON.stringify(windows()));
    console.log('  focus before: ' + focusNow());
    const logBefore = driverLog.length;
    console.log('  set_notification_sound -> ' + JSON.stringify(await inv('set_notification_sound', { sound: 'notification2.wav' })));
    console.log('  play_notification_sound -> ' + JSON.stringify(await inv('play_notification_sound', { sound: 'notification2.wav' })));
    // Fire the command without waiting for its answer (the first run showed that waiting for it through the test driver never
    // returns while a new pop-up window is being created); the facts come from the window list and the pop-up's contents.
    await exec('window.__TAURI_INTERNALS__.invoke("show_notification", { title: "Headless test", message: "Notification check 1234", position: "top-left", silent: true' + (process.env.NOTIFY_NO_FOCUS === 'camel' ? ', noFocus: true' : process.env.NOTIFY_NO_FOCUS ? ', no_focus: true' : '') + ' }).then((r) => { window.__notifResult = { ok: r ?? null }; }, (e) => { window.__notifResult = { error: String(e) }; }); return true;');
    await sleep(4000);
    console.log('  show_notification answer so far: ' + JSON.stringify(await exec('return window.__notifResult || "still no answer";')));
    console.log('  windows after: ' + JSON.stringify(windows()));
    console.log('  focus after: ' + focusNow());
    console.log('  pop-up contents: ' + JSON.stringify(await contents()));
    console.log('  app output since: ' + JSON.stringify(driverLog.slice(logBefore).split('\n').filter((l) => /NOTIF|notif|SOUND|sound|audio|overlay-t/i.test(l)).slice(0, 8).map((l) => l.trim().slice(0, 150))));
    console.log('  expire_notification path (close) -> ' + JSON.stringify(await inv('hide_overlay_window', { label: 'overlay-tl' })));
    await sleep(1500);
    console.log('  windows after close: ' + JSON.stringify(windows()));
  },
  async 'crash-boundary'() {
    const evidenceFile = path.join(OUT, 'crash-boundary.json');
    const evidence = { status: 'running', confirmations: [] };
    const marker = 'TASK-32 deliberate Relics search render failure';
    const save = () => fs.writeFileSync(evidenceFile, JSON.stringify(evidence, null, 2) + '\n');
    const confirm = (name, details) => {
      evidence.confirmations.push({ name, details });
      save();
      console.log('  PASS: ' + name + ' ' + JSON.stringify(details));
    };
    const waitFor = async (description, probe, limit = 15000) => {
      const end = Date.now() + limit;
      do {
        const result = await probe();
        if (result) return result;
        await sleep(500);
      } while (Date.now() < end);
      throw new Error(description + ' not observed within ' + limit + ' ms');
    };
    const crashInfo = () => exec(`
      const heading = [...document.querySelectorAll('h2')].find(e => /something went wrong/i.test(e.textContent));
      const error = heading?.parentElement.querySelector('pre')?.textContent || '';
      return heading && error.includes(arguments[0]) ? { heading: heading.textContent, error } : null;
    `, [marker]);
    const reply = async (stage, event, payload, era) => {
      // Clear only our observer's inbox. Never replace monitoring's callbacks or invoke relay_event here.
      const sent = await execAsync(`
        const done = arguments[arguments.length - 1];
        const probe = window.__crashBoundaryProbe;
        if (!probe) { done({ error: 'reply observer missing' }); return; }
        probe.messages.length = 0;
        window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: arguments[0], payload: arguments[1] })
          .then(() => done({ emitted: true }), error => done({ error: String(error) }));
      `, [event, payload]);
      if (!sent?.emitted) throw new Error(event + ' emission failed: ' + JSON.stringify(sent));
      const response = await waitFor(stage + ' ' + event + ' monitoring reply', () => exec(`
        const message = window.__crashBoundaryProbe.messages.find(e =>
          e.event === 'relic-picker-data' && e.payload?.era === arguments[0] &&
          Array.isArray(e.payload.by_era));
        return message || null;
      `, [era]));
      if (stage === 'after crash' && !await crashInfo()) throw new Error('crash screen disappeared during monitoring probe');
      evidence.responses ||= [];
      evidence.responses.push({ stage, sent: { event, payload }, received: response });
      confirm(stage + ': ' + event + ' listener responds through real event channel', {
        sent: payload, received: response.event, era: response.payload.era,
        rows: response.payload.by_era.length,
      });
    };
    save();
    try {
      evidence.build = await exec('return (document.body.innerText.match(/Build [0-9a-f]+ [0-9-]+ [0-9:]+/) || [null])[0];');
      if (!await go('Relics')) throw new Error('Relics sidebar item not found');
      if ((await pageInfo()).crash) throw new Error('page already crashed before fault injection');
      const observer = await execAsync(`
        const done = arguments[arguments.length - 1];
        const api = window.__TAURI_INTERNALS__;
        if (!api?.invoke || !api.transformCallback) { done({ error: 'native event API unavailable' }); return; }
        const probe = window.__crashBoundaryProbe = { messages: [] };
        probe.handler = api.transformCallback(e => probe.messages.push(e));
        api.invoke('plugin:event|listen', { event: 'relic-picker-data', target: { kind: 'Any' }, handler: probe.handler })
          .then(id => { probe.listener = id; done({ listening: true }); }, error => done({ error: String(error) }));
      `);
      if (!observer?.listening) throw new Error('cannot observe real replies: ' + JSON.stringify(observer));
      // Payload shapes come from log_scanner.rs. No owned items or reward data are invented.
      await reply('before crash', 'relic-picker-opened', { void_tier: null, in_mission: false }, null);
      await reply('before crash', 'relic-picker-tier', { tier: 'Lith' }, 'Lith');
      const injected = await exec(`
        const input = document.querySelector('[data-preview-relics-search] input');
        const key = input && Object.keys(input).find(key => key.startsWith('__reactProps$'));
        const props = key && input[key];
        if (typeof props?.onChange !== 'function') return { error: 'Relics search handler unavailable' };
        // Exercise the existing page handler. Its next render calls searchQuery.toLowerCase().
        // This value exists only in this test window's React state and is discarded on Reload.
        const marker = arguments[0];
        props.onChange({ target: { value: { toLowerCase() { throw new Error(marker); } } } });
        return { injected: true, selector: '[data-preview-relics-search] input' };
      `, [marker]);
      if (!injected?.injected) throw new Error('cannot force a real render crash: ' + JSON.stringify(injected));
      evidence.injection = injected;
      confirm('page crash shows Something went wrong with the injected error', await waitFor('real crash screen', crashInfo));
      // Wait past React's effect cleanup before checking that both monitoring listeners survived.
      await sleep(1500);
      await reply('after crash', 'relic-picker-opened', { void_tier: null, in_mission: false }, null);
      await reply('after crash', 'relic-picker-tier', { tier: 'Lith' }, 'Lith');
      // A document-only marker proves the button really reloaded, rather than merely hiding the error.
      const reload = await exec(`
        window.__crashBoundaryReloadToken = arguments[0];
        const heading = [...document.querySelectorAll('h2')].find(e => /something went wrong/i.test(e.textContent));
        return [...(heading?.parentElement.querySelectorAll('button') || [])].find(e => /^reload$/i.test(e.textContent.trim())) || null;
      `, [marker]);
      if (!reload) throw new Error('crash screen Reload button missing');
      await call('POST', '/session/' + sid + '/element/' + reload[ELEMENT] + '/click', {});
      const recovered = await waitFor('normal app after Reload', async () => {
        try {
          return await exec(`
            const heading = document.querySelector('main h1,main h2');
            const crash = /something went wrong/i.test(document.body.innerText);
            return !window.__crashBoundaryReloadToken && heading && !crash
              ? { heading: heading.textContent, crash, documentReloaded: true } : null;
          `);
        } catch { return null; } // The old WebDriver document can disappear during a real reload.
      }, 60000);
      if (!await go('Relics')) throw new Error('Relics navigation unavailable after Reload');
      const search = await exec(`
        const input = document.querySelector('[data-preview-relics-search] input');
        return input ? { value: input.value } : null;
      `);
      if (!search || search.value !== '' || (await pageInfo()).crash) throw new Error('Relics did not recover with a clean search value');
      confirm('Reload restores a normal app and working Relics navigation', { ...recovered, search: search.value });
      evidence.status = 'passed';
    } catch (error) {
      evidence.status = 'failed';
      evidence.error = error.message;
      console.log('  FAIL: crash-boundary: ' + error.message);
      throw error;
    } finally {
      // Reload normally destroys the observer; on a failed check remove only our own listener.
      try {
        await execAsync(`
          const done = arguments[arguments.length - 1];
          const probe = window.__crashBoundaryProbe, api = window.__TAURI_INTERNALS__;
          if (!probe) { done(null); return; }
          Promise.resolve().then(async () => {
            if (probe.listener != null) {
              window.__TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener('relic-picker-data', probe.listener);
              await api.invoke('plugin:event|unlisten', { event: 'relic-picker-data', eventId: probe.listener });
            }
            api.unregisterCallback(probe.handler);
            delete window.__crashBoundaryProbe;
          }).then(() => done(null), error => done({ error: String(error) }));
        `);
      } catch (error) { evidence.observerCleanupError = error.message; }
      save();
      console.log('  crash-boundary evidence: ' + evidenceFile);
    }
  },

  // TASK-57: open named Inventory items in the installed app and read what their drawer says.
  async 'task57-drawers'() {
    await setSize(1400, 900);
    if (!await go('Inventory')) throw new Error('Inventory not found');
    await sleep(4000);
    console.log('  inputs: ' + JSON.stringify(await exec('return [...document.querySelectorAll("input")].map((e) => ({ t: e.type, p: e.placeholder, nav: !!e.closest("nav"), vis: e.getClientRects().length }))')));
    console.log('  picture: ' + await shot('task57-start'));
    const want = [['Praghasa Awakened Scene', /Eris Mortem/], ['Sunpoint Plasma Drill', /Smokefinger/], ['Melee Upgrade Segment', null]];
    let failed = false;
    for (const [name, must] of want) {
      await exec('const i = [...document.querySelectorAll("input")].find((e) => e.type === "text" && /^search/i.test(e.placeholder || "")); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, arguments[0]); i.dispatchEvent(new Event("input", { bubbles: true }));', [name]);
      await sleep(1500);
      const picked = await exec('const n = arguments[0].toLowerCase(); const c = [...document.querySelectorAll("[data-inventory-list-root] .cursor-pointer, [data-preview-inventory-card]")].find((e) => (e.innerText || "").toLowerCase().includes(n)); if (!c) return false; c.click(); return true;', [name]);
      if (!picked) { console.log('  ' + name + ' page text: ' + (await exec('return document.body.innerText.replace(/\\s+/g, " ").slice(0, 700)')) + ' | cards: ' + await exec('return document.querySelectorAll("[data-inventory-list-root] .cursor-pointer, [data-preview-inventory-card]").length')); console.log('  ' + name + ': no card on screen' + (must ? '  FAIL' : '  (not shown in Inventory: expected)')); if (must) failed = true; continue; }
      await sleep(3500);
      const text = await exec('const d = document.querySelector(".preview-acq-drawer, div.absolute.inset-y-0.right-0.z-40"); return d ? d.innerText.replace(/\\s+/g, " ").trim() : null');
      console.log('  ' + name + ': ' + (text ? text.slice(0, 300) : 'NO DRAWER'));
      console.log('  picture: ' + await shot('task57-' + name.replace(/[^A-Za-z0-9]+/g, '_')));
      if (!text || /has not been researched yet/i.test(text) || (must && !must.test(text))) { failed = true; console.log('  ' + name + ': FAIL'); }
      await exec('const x = document.querySelector(".preview-acq-close"); if (x) x.click();');
      await sleep(500);
    }
    if (failed) throw new Error('task57-drawers failed');
  },

  // TASK-131/132: the item panel on Mods, Relics, Collectibles (Cosmetics) and Foundry must sit beside the
  // list on a wide window (no card under it, no dark cover) and keep the clicked card visible; narrow window = old overlay.
  async 'item-panels'() {
    const screens = [
      { label: 'Mods', card: '[data-preview-mod-card]', open: '[data-preview-mod-open]' },
      { label: 'Relics', card: '[data-preview-relic-card]', open: '[data-preview-relic-open]' },
      { label: 'Cosmetics, Decorations, Emotes', card: '[data-preview-cosmetic-card]', open: '[data-preview-cosmetic-open]' },
      { label: 'Foundry', card: '.foundry-card', open: '.foundry-card[class*="ring-kronos-accent"]' },
      { label: 'Farming Targets', card: 'table button.text-kronos-accent, button[aria-label*="btain"]', open: '[data-probe-target]' },
      { name: 'Inventory / default tab', label: 'Inventory', card: '[data-inventory-list-root] .cursor-pointer', open: '[data-preview-inventory-open]' },
      { name: 'Inventory / Warframes', label: 'Inventory', tab: 'Warframes', card: '[data-inventory-list-root] .cursor-pointer', open: '[data-preview-inventory-open]' },
      { name: 'Inventory / Warframes list', label: 'Inventory', tab: 'Warframes', view: 'list', card: '[data-inventory-list-root] .cursor-pointer', open: '[data-preview-inventory-open]' },
      { name: 'Inventory / Arcanes', label: 'Inventory', tab: 'Arcanes', card: '[data-inventory-list-root] .cursor-pointer', open: '[data-preview-inventory-open]' },
      { name: 'Inventory / Prime Sets', label: 'Inventory', tab: 'Prime Sets', card: '[data-inventory-list-root] [role="button"]', open: '[data-preview-inventory-open]' },
      { name: 'Inventory / Ayatan', label: 'Inventory', tab: 'Ayatan', card: '[data-inventory-list-root] .cursor-pointer', open: '[data-preview-inventory-open]' },
    ];
    let itemPanelsFailed = false;
    const only = process.env.ITEM_PANEL_SCREENS ? process.env.ITEM_PANEL_SCREENS.split('|') : null;
    const openScreen = async (name) => {
      const clicked = await exec('const name = arguments[0]; const els = [...document.querySelectorAll("nav.preview-nav--rail [aria-label]")].filter((e) => (e.getAttribute("aria-label") || "").trim() === name && e.getClientRects().length); if (!els.length) return false; els[0].scrollIntoView({ block: "nearest" }); els[0].click(); return true;', [name]);
      if (clicked) { await sleep(1500); return true; }
      if (await go(name)) return true;
      // fall back to a sidebar entry whose text STARTS with the first word (the Cosmetics entry has a long label)
      const first = name.split(',')[0];
      const hit = await exec('const want = arguments[0]; const els = [...document.querySelectorAll("nav *")].filter((e) => (e.innerText || "").trim().startsWith(want) && e.getClientRects().length && e.getBoundingClientRect().x < 248 && e.children.length === 0); if (!els.length) return false; els[0].scrollIntoView({ block: "center" }); els[0].click(); return true;', [first]);
      if (hit) await sleep(1500);
      return hit;
    };
    for (const sc of screens) {
      const nm = sc.name || sc.label; if (only && !only.includes(nm)) continue;
      for (const [w, h] of [[1400, 900], [900, 560]]) {
        try {
          await setSize(w, h);
          if (!await openScreen('Dashboard') || !await openScreen(sc.label)) throw new Error(sc.label + ' not found');
          if (sc.tab) { const opened = await exec('const page = document.querySelector("[data-filter-panel-collapsed]"); if (page?.getAttribute("data-filter-panel-collapsed") !== "true") return false; const button = page.parentElement.querySelector("button[aria-expanded=false]"); if (!button) return false; button.click(); return true;'); if (opened) await sleep(500); const ok = await exec('const want = arguments[0]; const els = [...document.querySelectorAll("button, [role=tab]")].filter((e) => (e.innerText || "").trim().toLowerCase() === want.toLowerCase() && e.getClientRects().length); if (!els.length) return false; els[0].scrollIntoView({ block: "nearest", inline: "nearest" }); els[0].click(); return true;', [sc.tab]); if (!ok) throw new Error('tab ' + sc.tab + ' not found'); if (opened) await exec('document.querySelector("[data-filter-panel-collapsed]")?.parentElement.querySelector("button[aria-expanded=true]")?.click()'); await sleep(2500); }
          if (sc.view === 'list') { await exec('const b = [...document.querySelectorAll("button[aria-pressed]")]; if (b[1]) b[1].click();'); await sleep(2000); }
          for (let i = 0; i < 40; i++) { if (await exec('return document.querySelectorAll(arguments[0]).length > 0', [sc.card])) break; await sleep(500); }
          await sleep(2500);
          const picked = await exec('document.querySelectorAll("[data-probe-target]").forEach((e) => e.removeAttribute("data-probe-target")); const cards = [...document.querySelectorAll(arguments[0])]; const ok = cards.filter((c) => { const r = c.getBoundingClientRect(); return r.width > 20 && r.top > 120 && r.bottom < innerHeight - 10; }).sort((a, b) => b.getBoundingClientRect().left - a.getBoundingClientRect().left); const t = ok[0] || cards[0]; if (!t) return null; t.setAttribute("data-probe-target", ""); return cards.length;', [sc.card]);
          if (!picked) { console.log('  ' + nm + ' @' + w + 'x' + h + '  no cards on screen'); continue; }
          await exec('document.querySelector("[data-probe-target]").click();');
          await sleep(2200);
          const m = await exec(`
            const sel = arguments[0];
            const panel = document.querySelector('.preview-acq-drawer, div.absolute.inset-y-0.right-0.z-40');
            const pr = panel ? panel.getBoundingClientRect() : null;
            const open = document.querySelector(sel.open);
            const or = open ? open.getBoundingClientRect() : null;
            const R = (x) => x ? { l: Math.round(x.left), r: Math.round(x.right), t: Math.round(x.top), b: Math.round(x.bottom) } : null;
            let visible = 0, under = 0;
            if (pr) for (const c of document.querySelectorAll(sel.card)) { const r = c.getBoundingClientRect(); if (r.width > 20 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth) { visible++; if (r.right > pr.left + 1 && r.left < pr.right) under++; } }
            const openClear = !!(or && pr && or.right <= pr.left + 1 && or.left >= 0 && or.top >= 0 && or.bottom <= innerHeight);
            return { panel: R(pr), openCard: R(or), visibleCards: visible, cardsUnderPanel: under, openCardFullyVisibleAndClearOfPanel: openClear, darkCoverShown: !!document.querySelector('.preview-acq-backdrop'), window: innerWidth + 'x' + innerHeight };`, [sc]);
          console.log('  ' + nm + ' @' + w + 'x' + h + '  ' + JSON.stringify(m));
          console.log('  picture: ' + await shot('item-panel-' + nm.replace(/[^A-Za-z0-9]+/g, '_') + '-' + w));
          if (m.panel && w === 1400) {
            // switch: click another visible card, the panel must stay open
            const swapped = await exec('const open = document.querySelector(arguments[0].open); const cards = [...document.querySelectorAll(arguments[0].card)].filter((c) => c !== open && c.getBoundingClientRect().width > 20 && c.getBoundingClientRect().top > 100 && c.getBoundingClientRect().bottom < innerHeight); const n = cards[0]; if (!n) return "no other card"; n.click(); return "clicked another";', [sc]);
            await sleep(1200);
            console.log('  ' + nm + ' after clicking another card: ' + swapped + ', panel still open=' + await exec('return !!document.querySelector(".preview-acq-drawer, div.absolute.inset-y-0.right-0.z-40")'));
          }
          // No event found that reloads the acquisition lists; refresh while open cannot be triggered here.
          if (w === 1400 && ['Mods', 'Inventory / default tab', 'Inventory / Warframes'].includes(nm)) {
            if (!m.panel || m.darkCoverShown || m.cardsUnderPanel) throw new Error('closing rule: side-by-side panel not available');
            const panelSelector = '.preview-acq-drawer, div.absolute.inset-y-0.right-0.z-40';
            const empty = await exec(`
              const panel = document.querySelector(arguments[0].panel);
              const cards = arguments[0].card;
              const pr = panel.getBoundingClientRect();
              for (let y = 120; y < innerHeight - 20; y += 10) for (let x = 250; x < pr.left - 10; x += 10) {
                const target = document.elementFromPoint(x, y);
                if (!target || target.closest(cards) || target.closest(arguments[0].panel) || target.closest('input, textarea, select, button, a, [role="button"], [data-bug-reporter-modal]')) continue;
                target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y }));
                target.click();
                return true;
              }
              return false;`, [{ panel: panelSelector, card: sc.card }]);
            if (!empty) throw new Error('closing rule: no empty spot found');
            await sleep(300);
            if (await exec('return !!document.querySelector(arguments[0])', [panelSelector])) throw new Error('closing rule: empty click did not close');
            console.log('  closing rule: empty click closes: ok');
            const reopened = await exec('const card = [...document.querySelectorAll(arguments[0])].find((c) => { const r = c.getBoundingClientRect(); return r.width > 20 && r.top > 100 && r.bottom < innerHeight; }); if (!card) return false; card.click(); return true;', [sc.card]);
            if (!reopened) throw new Error('closing rule: no visible card to reopen');
            await sleep(1200);
            const clickedHeading = await exec('const heading = document.querySelector(arguments[0] + " h2"); if (!heading) return false; heading.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); heading.click(); return true;', [panelSelector.split(',')[0]]);
            if (!clickedHeading || !await exec('return !!document.querySelector(arguments[0])', [panelSelector])) throw new Error('closing rule: inside click closed panel or heading missing');
            console.log('  closing rule: inside click stays open: ok');
            const focused = await exec('const input = [...document.querySelectorAll("input")].find((e) => e.getClientRects().length && !e.closest(arguments[0])); if (!input) return false; input.focus(); return document.activeElement === input;', [panelSelector]);
            if (!focused) throw new Error('closing rule: search box not found');
            await pressKey('\uE00C');
            await sleep(300);
            if (!await exec('return !!document.querySelector(arguments[0])', [panelSelector])) throw new Error('closing rule: Escape in search box closed panel');
            console.log('  closing rule: Escape in search box stays open: ok');
            await exec('document.activeElement.blur()');
            await pressKey('\uE00C');
            await sleep(300);
            if (await exec('return !!document.querySelector(arguments[0])', [panelSelector])) throw new Error('closing rule: Escape after blur did not close panel');
            console.log('  closing rule: Escape after blur closes: ok');
            const restored = await exec('const card = [...document.querySelectorAll(arguments[0])].find((c) => { const r = c.getBoundingClientRect(); return r.width > 20 && r.top > 100 && r.bottom < innerHeight; }); if (!card) return false; card.click(); return true;', [sc.card]);
            if (!restored) throw new Error('closing rule: could not restore panel for scroll check');
            await sleep(1200);
          }
          if (w === 1400 && m.panel && (nm === 'Mods' || ['Inventory / default tab', 'Inventory / Warframes', 'Inventory / Warframes list', 'Inventory / Prime Sets'].includes(nm))) {
            const moved = await exec(`
              const open = document.querySelector(arguments[0].open);
              let area = open?.parentElement;
              while (area && !(area.scrollHeight > area.clientHeight + 10 && /(auto|scroll)/.test(getComputedStyle(area).overflowY))) area = area.parentElement;
              if (!area) return null;
              const max = area.scrollHeight - area.clientHeight;
              const before = area.scrollTop;
              area.scrollTop = before > max / 2 ? 0 : max;
              window.__itemPanelScrollArea = area;
              return { before, moved: area.scrollTop, max };`, [sc]);
            if (!moved || Math.abs(moved.moved - moved.before) < 10) throw new Error('Could not scroll away from the open item');
            await sleep(2000);
            const after = await exec('return window.__itemPanelScrollArea?.scrollTop ?? null');
            if (after === null || Math.abs(after - moved.before) < Math.abs(moved.moved - moved.before) / 2) throw new Error('List jumped after scrolling away: ' + JSON.stringify({ ...moved, after }));
            console.log('  ' + nm + ' scroll away stayed in place: ' + JSON.stringify({ ...moved, after }));
          }
          await pressKey('\uE00C');
          await sleep(800);
          console.log('  ' + nm + ' after Escape panel open=' + await exec('return !!document.querySelector(".preview-acq-drawer, div.absolute.inset-y-0.right-0.z-40")'));
        } catch (e) { itemPanelsFailed = true; console.log('  ' + nm + ' @' + w + 'x' + h + '  ERROR: ' + e.message); }
      }
    }
    if (itemPanelsFailed) throw new Error('item-panels check failed');
  },

  // TASK-130: the Rivens grade panel must not hide cards, and the clicked riven must stay visible.
  async 'riven-panel'() {
    const openScreen = async (name) => {
      const clicked = await exec('const name = arguments[0]; const els = [...document.querySelectorAll("nav.preview-nav--rail [aria-label]")].filter((e) => (e.getAttribute("aria-label") || "").trim() === name && e.getClientRects().length); if (!els.length) return false; els[0].click(); return true;', [name]);
      if (clicked) { await sleep(1500); return true; }
      return go(name);
    };
    for (const [w, h] of [[1400, 900], [900, 560]]) {
      try {
        await setSize(w, h);
        if (!await openScreen('Dashboard') || !await openScreen('Rivens')) throw new Error('Rivens not found');
        for (let i = 0; i < 40; i++) { if (await exec('return document.querySelectorAll("[data-preview-riven-card]").length > 0')) break; await sleep(500); }
        await sleep(2000);
        const picked = await exec('document.querySelectorAll("[data-probe-target]").forEach((e) => e.removeAttribute("data-probe-target")); const cards = [...document.querySelectorAll("[data-preview-riven-card]")]; const ok = cards.filter((c) => { const r = c.getBoundingClientRect(); return r.top > 120 && r.bottom < innerHeight - 10; }).sort((a, b) => b.getBoundingClientRect().left - a.getBoundingClientRect().left); const t = ok[0] || cards[cards.length - 1]; if (!t) return null; t.setAttribute("data-probe-target", ""); const r = t.getBoundingClientRect(); return { cards: cards.length, left: Math.round(r.left) };');
        if (!picked) { console.log('  @' + w + 'x' + h + '  no riven cards on screen'); continue; }
        await exec('document.querySelector("[data-probe-target]").click();');
        await sleep(1800);
        const measure = `
          const cards = [...document.querySelectorAll('[data-preview-riven-card]')];
          const panel = document.querySelector('[data-riven-grade-panel]');
          const open = document.querySelector('[data-preview-riven-open]');
          const R = (x) => x ? { l: Math.round(x.left), r: Math.round(x.right), t: Math.round(x.top), b: Math.round(x.bottom) } : null;
          const pr = panel ? panel.getBoundingClientRect() : null;
          const or = open ? open.getBoundingClientRect() : null;
          let visible = 0, under = 0;
          if (pr) for (const c of cards) { const r = c.getBoundingClientRect(); if (r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth) { visible++; if (r.right > pr.left + 1 && r.left < pr.right) under++; } }
          const openClear = !!(or && pr && or.right <= pr.left + 1 && or.left >= 0 && or.top >= 0 && or.bottom <= innerHeight);
          const ctl = [...document.querySelectorAll('[data-preview-rivens-state], [data-preview-rivens-sort], [data-preview-rivens-search]')]; const ctlUnder = pr ? ctl.filter((c) => c.getBoundingClientRect().right > pr.left + 1).length : 0;
          return { filterRowsUnderPanel: ctlUnder, cards: cards.length, panel: R(pr), openCard: R(or), visibleCards: visible, cardsUnderPanel: under, openCardFullyVisibleAndClearOfPanel: openClear, window: innerWidth + 'x' + innerHeight };`;
        const m = await exec(measure);
        console.log('  @' + w + 'x' + h + '  ' + JSON.stringify(m));
        console.log('  picture: ' + await shot('riven-panel-' + w));
        await pressKey('\uE00C'); // Escape
        await sleep(800);
        console.log('  after Escape panel open=' + await exec('return !!document.querySelector("[data-riven-grade-panel]")'));
      } catch (e) { console.log('  @' + w + 'x' + h + '  ERROR: ' + e.message); }
    }
  },
};

try {
  for (let i = 0; i < 40; i++) { try { await fetch(base + '/status'); break; } catch { await sleep(250); } }
  const s = await call('POST', '/session', { capabilities: { alwaysMatch: { 'tauri:options': { application: APP } } } });
  sid = s.sessionId;
  await setSize(1400, 900);
  await sleep(25000); // let the app load its data
  console.log('app ready: title=' + JSON.stringify(await call('GET', '/session/' + sid + '/title')) + ' build=' + JSON.stringify(await exec('return (document.body.innerText.match(/Build [0-9a-f]+ [0-9-]+ [0-9:]+/) || [null])[0]')));
  let crashBoundaryFailed = false;
  let languageReloadFailed = false;
  let itemPanelsFailed = false;
  let sidebarFailed = false;
  for (const name of wanted.length ? wanted : Object.keys(checks)) {
    if (!checks[name]) { console.log('== ' + name + ': unknown check'); continue; }
    console.log('== ' + name);
    try { await checks[name](); } catch (e) { console.log('  CHECK ERROR: ' + e.message); if (name === 'crash-boundary') crashBoundaryFailed = true; if (name === 'language-reload') languageReloadFailed = true; if (name === 'item-panels') itemPanelsFailed = true; if (name === 'sidebar') sidebarFailed = true; }
  }
  await finish(crashBoundaryFailed || languageReloadFailed || itemPanelsFailed || sidebarFailed ? 1 : 0);
} catch (e) {
  console.log('FAILED: ' + e.message);
  await finish(1);
}
