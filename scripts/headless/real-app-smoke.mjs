// Smoke test: drive the REAL app (deployed AppImage) through tauri-driver + WebKitWebDriver.
// Run it ONLY through real-app-smoke.sh (hidden screen, no network, throwaway data folder).
// Prints: session start, page title, a screenshot file, and the first screen text. Always shuts everything down.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const APP = process.env.REAL_APP || path.join(os.homedir(), 'AppImages/kiedas_orbiter_preview.appimage');
const OUT = process.env.REAL_APP_OUT || path.join(os.homedir(), '.cache/claude-tmp/real-app-test/out');
fs.mkdirSync(OUT, { recursive: true });
const PORT = 4444;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const driver = spawn(process.env.TAURI_DRIVER || 'tauri-driver', ['--port', String(PORT), '--native-driver', '/usr/bin/WebKitWebDriver'], { stdio: ['ignore', 'pipe', 'pipe'] });
let driverLog = '';
driver.stdout.on('data', (d) => (driverLog += d));
driver.stderr.on('data', (d) => (driverLog += d));
let sessionId = null;
const base = 'http://127.0.0.1:' + PORT;
const call = async (method, p, body) => {
  const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(method + ' ' + p + ' -> ' + r.status + ' ' + JSON.stringify(j).slice(0, 400));
  return j.value;
};
async function finish(code) {
  try { if (sessionId) await call('DELETE', '/session/' + sessionId); } catch { /* ignore */ }
  driver.kill();
  fs.writeFileSync(path.join(OUT, 'driver.log'), driverLog);
  process.exit(code);
}
setTimeout(() => { console.log('SMOKE TIMEOUT (150 s)'); finish(1); }, 150000);

try {
  for (let i = 0; i < 40; i++) { try { await fetch(base + '/status'); break; } catch { await sleep(250); } }
  const s = await call('POST', '/session', { capabilities: { alwaysMatch: { 'tauri:options': { application: APP } } } });
  sessionId = s.sessionId;
  console.log('session started: ' + sessionId);
  // give the app time to load its first screen (no network: data may be missing)
  await sleep(15000);
  const title = await call('GET', '/session/' + sessionId + '/title');
  console.log('window title: ' + JSON.stringify(title));
  const shot = await call('GET', '/session/' + sessionId + '/screenshot');
  fs.writeFileSync(path.join(OUT, 'real-app.png'), Buffer.from(shot, 'base64'));
  console.log('screenshot: ' + path.join(OUT, 'real-app.png'));
  const text = await call('POST', '/session/' + sessionId + '/execute/sync', { script: 'return document.body.innerText.slice(0, 600)', args: [] });
  console.log('first screen text: ' + JSON.stringify(text));
  const ua = await call('POST', '/session/' + sessionId + '/execute/sync', { script: 'return navigator.userAgent', args: [] });
  console.log('engine: ' + ua);
  await finish(0);
} catch (e) {
  console.log('SMOKE FAILED: ' + e.message);
  await finish(1);
}
