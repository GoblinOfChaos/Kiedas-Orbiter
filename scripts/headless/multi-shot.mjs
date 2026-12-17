// Many pictures in ONE pass: starts the headless UI server and hidden Chrome once, then for each width opens the
// in-game side panel (or the main window) and walks through the screens, saving a picture and a cut-off count for each.
// About 2 seconds a picture (the old shot.mjs restarts everything per picture, about 30 seconds).
// Usage: nice -n 19 node scripts/headless/multi-shot.mjs --out DIR [--mode overlay|main] [--widths 380,480,640,800]
//        [--screens dashboard,inventory,...] [--side left|right]
// Screen names are the data-nav ids. Writes DIR/<screen>-<width>.png and prints one line per picture.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const APP = path.resolve(HERE, '../..');
const argv = process.argv.slice(2);
const opt = { out: '', mode: 'overlay', widths: '380,480,640,800', screens: 'dashboard,inventory,mods,rivens,relics,relic-planner,mastery,notes,maps,collectibles,cosmetics,checklist,adversaries,wiki,settings,about', side: 'left', height: '900' };
for (let i = 0; i < argv.length; i += 2) opt[argv[i].replace(/^--/, '')] = argv[i + 1];
if (!opt.out) { console.error('usage: multi-shot.mjs --out DIR [--mode overlay|main] [--widths ..] [--screens ..] [--side left|right]'); process.exit(2); }
fs.mkdirSync(opt.out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('node', [path.join(HERE, 'serve.mjs')], { cwd: APP, stdio: 'ignore', env: { ...process.env, HEADLESS_ONLINE: '1' } });
const chromeRoot = path.join(os.homedir(), '.cache/puppeteer/chrome');
const ver = fs.readdirSync(chromeRoot).sort().reverse().find((d) => fs.existsSync(path.join(chromeRoot, d, 'chrome-linux64/chrome')));
if (!ver) throw new Error('No Chrome found in ' + chromeRoot);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ko-multi-'));
const port = 9334;
const chrome = spawn(path.join(chromeRoot, ver, 'chrome-linux64/chrome'), ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
const finish = (code) => { try { chrome.kill(); } catch { /* gone */ } try { server.kill(); } catch { /* gone */ } fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); process.exit(code); };
setTimeout(() => { console.error('multi-shot.mjs: overall 400s limit hit'); finish(1); }, 400000);

for (let i = 0; i < 60; i++) { try { if ((await fetch('http://127.0.0.1:1431/__calls')).ok) break; } catch { /* not up */ } await sleep(250); }
let targets;
for (let i = 0; i < 50; i++) { try { targets = await (await fetch('http://127.0.0.1:' + port + '/json')).json(); if (targets.some((t) => t.type === 'page')) break; } catch { /* not up */ } await sleep(200); }
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
await send('Runtime.enable'); await send('Page.enable');

// Counts what sticks out past the right edge of the window and is not inside a box that scrolls sideways.
const MEASURE = `(() => { const W = window.innerWidth; const sc = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll') return true; } return false; };
const hid = (e, r) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { if (getComputedStyle(p).overflowX === 'hidden' && r.right > p.getBoundingClientRect().right + 1 && p.getBoundingClientRect().right <= W + 1) return true; } return false; };
let past = 0, cut = 0; const ex = [];
document.querySelectorAll('body *').forEach((e) => { const r = e.getBoundingClientRect(); if (!r.width || !r.height) return; if (r.right > W + 1 && !sc(e)) past++; else if (hid(e, r) && !sc(e)) { cut++; if (ex.length < 3) ex.push((e.innerText || e.tagName).trim().slice(0, 18).replace(/\\n/g, ' ')); } });
return JSON.stringify({ past, cut, ex }); })()`;

const url = opt.mode === 'overlay' ? 'http://127.0.0.1:1431/?overlay=true&label=overlay-sidebar' : 'http://127.0.0.1:1431/';
for (const w of opt.widths.split(',').map(Number)) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: Number(opt.height), deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  for (let k = 0; k < 60 && !(await evalJs("!!document.querySelector('[data-nav]')")); k++) await sleep(500);
  await sleep(1500);
  if (opt.mode === 'overlay') { await evalJs(`window.__KO_HEADLESS__.emit('sidebar-side-changed', { side: '${opt.side}', width: ${w} })`); await sleep(500); }
  for (const s of opt.screens.split(',')) {
    const ok = await evalJs(`(() => { const b = document.querySelector('[data-nav="${s}"]'); if (!b) return false; b.click(); return true; })()`);
    if (!ok) { console.log(w + ' ' + s + ' NO NAV BUTTON'); continue; }
    await sleep(1200);
    for (let k = 0; k < 24 && (await evalJs("(!document.querySelector('h1,h2')) || !!document.querySelector('.animate-spin') || /LOADING|PROCESSING/i.test(document.body.innerText)")); k++) await sleep(500);
    const m = await evalJs(MEASURE);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(opt.out, s + '-' + w + '.png'), Buffer.from(shot.result.data, 'base64'));
    console.log(w + ' ' + s + ' ' + m);
    if (opt.focus) {
      const f = await evalJs(`(() => { const want = ${JSON.stringify(opt.focus)}.toLowerCase(); const el = [...document.querySelectorAll('body *')].filter((e) => e.children.length === 0 && (e.innerText || '').toLowerCase().includes(want))[0]; if (!el) return 'not found'; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return Math.round(r.left) + '-' + Math.round(r.right) + ' sw=' + el.scrollWidth + ' cw=' + el.clientWidth; })()`);
      await sleep(400);
      const sh2 = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(opt.out, s + '-' + w + '-focus.png'), Buffer.from(sh2.result.data, 'base64'));
      console.log('   focus: ' + f);
    }
    if (opt.detail === '1') console.log('   ' + (await evalJs(`(() => { const W = window.innerWidth; const sc = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll') return true; } return false; }; const out = []; document.querySelectorAll('body *').forEach((e) => { const r = e.getBoundingClientRect(); if (r.width && r.height && r.right > W + 1 && !sc(e) && out.length < 14) out.push(e.tagName + '.' + String(e.className).slice(0, 70) + ' [' + Math.round(r.left) + '-' + Math.round(r.right) + '] ' + (e.innerText || '').trim().slice(0, 30).replace(/\\n/g, ' ')); }); return out.join('\\n   '); })()`)));
  }
}
finish(0);
