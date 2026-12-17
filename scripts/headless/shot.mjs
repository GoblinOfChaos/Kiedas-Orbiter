// Open the headless UI server in hidden Chrome, optionally click things, save a screenshot,
// and print page errors. No extra packages: talks to Chrome directly.
// Usage: nice -n 19 node scripts/headless/shot.mjs <out.png> [--wait 6000] [--click "text"]... [--url http://127.0.0.1:1431/]
//   --click "Inventory"  clicks the first visible element whose text is exactly that (repeatable, in order)
//   --eval "js"          runs JS in the page after clicks and prints the result
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const argv = process.argv.slice(2);
const out = argv[0];
if (!out) { console.error('usage: shot.mjs <out.png> [--wait ms] [--click text]... [--eval js] [--url u]'); process.exit(2); }
const opt = { wait: 6000, url: 'http://127.0.0.1:1431/', clicks: [], evals: [], emits: [], pre: [], keys: [], each: null, calls: false, width: 1400, height: 900 };
for (let i = 1; i < argv.length; i += 2) {
  const k = argv[i].replace(/^--/, ''), v = argv[i + 1];
  if (k === 'click') opt.clicks.push(v); else if (k === 'eval') opt.evals.push(v); else if (k === 'emit') opt.emits.push(v); else if (k === 'key') opt.keys.push(v); else if (k === 'pre') opt.pre.push(v); else if (k === 'each') opt.each = v; else if (k === 'calls') opt.calls = v === '1';
  else if (k === 'wait' || k === 'width' || k === 'height') opt[k] = Number(v); else opt[k] = v;
}

const chromeRoot = path.join(os.homedir(), '.cache/puppeteer/chrome');
const ver = fs.readdirSync(chromeRoot).sort().reverse().find((d) => fs.existsSync(path.join(chromeRoot, d, 'chrome-linux64/chrome')));
if (!ver) throw new Error('No Chrome found in ' + chromeRoot);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ko-headless-'));
const port = 9333;
const chrome = spawn(path.join(chromeRoot, ver, 'chrome-linux64/chrome'), [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + profile,
  '--window-size=' + opt.width + ',' + opt.height, 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const finish = (code) => { try { chrome.kill(); } catch { /* already gone */ } fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); process.exit(code); };
setTimeout(() => { console.error('shot.mjs: overall 90s limit hit'); finish(1); }, 90000);

let targets;
for (let i = 0; i < 50; i++) {
  try { targets = await (await fetch('http://127.0.0.1:' + port + '/json')).json(); if (targets.some((t) => t.type === 'page')) break; } catch { /* not up yet */ }
  await sleep(200);
}
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map(); const problems = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); return; }
  if (d.method === 'Runtime.exceptionThrown') problems.push('EXCEPTION ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text).split('\n')[0]);
  if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') problems.push('console.error ' + d.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300));
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); return r.result?.result?.value; };

await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: opt.width, height: opt.height, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: opt.url });
await sleep(opt.wait);
for (const text of opt.clicks) {
  // Find the smallest visible element whose text is exactly `text`, then press the mouse at its centre.
  const box = await evalJs('(() => { const raw = ' + JSON.stringify(text) + '; const sideOnly = raw.endsWith("@side"); const want = sideOnly ? raw.slice(0, -5) : raw; const els = [...document.querySelectorAll("body *")].filter((e) => (e.innerText || "").trim() === want && e.getClientRects().length && (!sideOnly || e.getBoundingClientRect().x < 248)); if (!els.length) return null; els.sort((a, b) => a.getClientRects()[0].width * a.getClientRects()[0].height - b.getClientRects()[0].width * b.getClientRects()[0].height); els[0].scrollIntoView({ block: "center" }); const r = els[0].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()');
  if (!box) { console.log('click "' + text + '": NOT FOUND'); continue; }
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
  console.log('click "' + text + '": ok at ' + Math.round(box.x) + ',' + Math.round(box.y));
  await sleep(3000);
  if (opt.each) console.log('   each => ' + JSON.stringify(await evalJs(opt.each)));
}
for (const js of opt.pre) console.log('pre =>', JSON.stringify(await evalJs(js)));
for (const key of opt.keys) {
  for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: { End: 35, Home: 36, PageDown: 34, PageUp: 33, ArrowDown: 40, ArrowUp: 38 }[key] || 0 });
  console.log('key ' + key);
  await sleep(1500);
}
for (const e of opt.emits) {
  // --emit 'event-name={"json":"payload"}' : play a game event as if the Rust side had sent it
  const i = e.indexOf('=');
  const name = i < 0 ? e : e.slice(0, i);
  const payload = i < 0 ? null : JSON.parse(e.slice(i + 1));
  await evalJs('window.__KO_HEADLESS__.emit(' + JSON.stringify(name) + ', ' + JSON.stringify(payload) + ')');
  console.log('emitted ' + name);
  await sleep(2000);
}
for (const js of opt.evals) console.log('eval =>', JSON.stringify(await evalJs(js)));
if (opt.calls) {
  const rec = await (await fetch(new URL('/__calls', opt.url))).json();
  console.log('pretend Rust side: online=' + rec.online + ' scanner=' + rec.scannerRunning + ' monitoring=' + rec.monitoringActive);
  for (const c of rec.calls.slice(-30)) console.log('  ' + c.cmd + ' ' + JSON.stringify(c.args).slice(0, 140));
}
const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
console.log('saved ' + out + ' (' + fs.statSync(out).size + ' bytes)');
console.log('page problems: ' + (problems.length ? '\n  ' + [...new Set(problems)].slice(0, 15).join('\n  ') : 'none'));
finish(0);
