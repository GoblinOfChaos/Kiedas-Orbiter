// Headless UI server: starts the app's screens (Vite, Preview mode) and wraps them with a
// stand-in for the Rust layer. Open http://127.0.0.1:1431 in any browser.
// Read-only on the real data folder. Internet is OFF unless HEADLESS_ONLINE=1 (then GET-only, allow-listed hosts).
// Usage: [HEADLESS_ONLINE=1] nice -n 19 node scripts/headless/serve.mjs   (stop with SIGTERM)
// Logs: ~/.cache/claude-tmp/headless-ui.log (stubbed/refused/unknown requests), headless-events.jsonl (app log events)
// Side effects the Rust side would perform (overlays, sound, hotkeys, notifications, scanner) are RECORDED: GET /__calls
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '../..');
const PORT = Number(process.env.HEADLESS_PORT || 1431);
const VITE_PORT = Number(process.env.HEADLESS_VITE_PORT || 1432);
const DATA = process.env.HEADLESS_DATA_ROOT || path.join(os.homedir(), '.local/share/kiedas-orbiter-preview');
const ONLINE = process.env.HEADLESS_ONLINE === '1';
const TMP = path.join(os.homedir(), '.cache/claude-tmp');
const LOG = path.join(TMP, 'headless-ui.log');
const IMAGE_CACHE = path.join(TMP, 'headless-image-cache'); // our own cache: the real image_cache is never written
fs.mkdirSync(TMP, { recursive: true });
const log = (m) => fs.appendFileSync(LOG, new Date().toISOString() + ' ' + m + '\n');
// Hosts the app itself talks to for read-only data and pictures.
const ALLOWED_HOSTS = new Set(['api.warframe.com', 'content.warframe.com', 'browse.wf', 'oracle.browse.wf', 'relics.run']);
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const inside = (rel) => {
  const p = path.resolve(DATA, rel);
  if (p !== DATA && !p.startsWith(DATA + path.sep)) throw new Error('path escapes data root: ' + rel);
  return p;
};
const readJson = (rel, fallback) => { try { return JSON.parse(fs.readFileSync(inside(rel), 'utf8')); } catch { return fallback; } };

// ---- pretend Rust-side state and the record of side effects ----
const memorySettings = {};
const rust = { monitoringActive: false, scannerRunning: false };
const calls = []; // side effects the real app would have performed
const record = (cmd, args) => { calls.push({ t: new Date().toISOString(), cmd, args }); if (calls.length > 2000) calls.shift(); };

// ---- read-only internet (only when HEADLESS_ONLINE=1) ----
function checkOnline(urlStr, method = 'GET') {
  if (!ONLINE) throw new Error('offline (headless mode; set HEADLESS_ONLINE=1)');
  const u = new URL(urlStr);
  if (method.toUpperCase() !== 'GET') throw new Error('headless mode only allows GET, refused ' + method);
  if (u.protocol !== 'https:' || !ALLOWED_HOSTS.has(u.hostname)) throw new Error('host not allowed in headless mode: ' + u.hostname);
  return u;
}
function httpGet(urlStr, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const req = https.get(urlStr, { headers: { 'user-agent': UA }, timeout: timeoutMs }, (r) => {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: Buffer.concat(chunks) }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}
const bodies = new Map(); // plugin:http request id -> pending response
let nextRid = 1;

// ---- commands answered with real data (read only) ----
const real = {
  read_file_bytes: ({ relative }) => [...fs.readFileSync(inside(relative))],
  resolve_asset_path: ({ relative }) => {
    const p = inside(relative);
    if (!fs.existsSync(p)) throw new Error('File not found: ' + relative);
    return p;
  },
  get_ui_path: () => inside('data/assets/ui'),
  get_icons_path: () => inside('data/assets/ui'),
  get_mod_frames_path: () => inside('data/assets/mod-frames'),
  get_data_root_path: () => DATA,
  get_cdn_base_url: () => 'https://browse.wf',
  get_build_profile: () => true,
  // Settings changes live in memory only: the real settings file is never written.
  load_settings: () => ({ ...readJson('data/user/settings.json', {}), ...memorySettings }),
  set_setting: ({ key, value }) => { memorySettings[key] = value; return { emits: [{ event: 'settings-changed', payload: null }] }; },
  // Game data: the app's own saved combined copy (the real command rebuilds it; we never write).
  load_all_exports: () => {
    if (!fs.existsSync(inside('data/export/combined_export_cache.json'))) throw new Error('combined_export_cache.json missing: run the real app once');
    return 'data/export/combined_export_cache.json';
  },
  // stage 4 age alarm: same file list as SOURCE_AGE_FILES in export_refresh.rs; HL_SOURCE_AGES (JSON) overrides for tests
  data_source_ages: () => {
    if (process.env.HL_SOURCE_AGES) return JSON.parse(process.env.HL_SOURCE_AGES);
    const groups = { 'official-data': ['data/export/de/ExportWarframes_en.json', 'data/export/de/ExportWeapons_en.json', 'data/export/de/ExportRecipes_en.json'], 'export-plus': ['data/export/ExportWeapons.json', 'data/export/ExportWarframes.json'], 'fan-drops': ['data/export/DropsAll.json'], 'fan-items': ['data/export/WFCD_Mods.json', 'data/assets/wfcd/wfcd-combined.provenance.json'], varzia: ['data/export/VaultTrader.json'], 'browse-wf': ['data/export/arbys.txt', 'data/export/sp-incursions.txt', 'data/assets/data/browse-wf-glyphs.json', 'data/export/supp-dict.json'] };
    return Object.fromEntries(Object.entries(groups).map(([id, files]) => {
      const ages = files.map((f) => inside(f)).filter((f) => fs.existsSync(f)).map((f) => Math.round((Date.now() - fs.statSync(f).mtimeMs) / 1000));
      return [id, ages.length ? Math.max(...ages) : null];
    }));
  },
  load_txt_file: ({ name }) => { try { return fs.readFileSync(inside('data/export/' + name), 'utf8'); } catch { return ''; } },
  load_cached_inventory: () => {
    const p = inside('data/user/inventory.json');
    return fs.existsSync(p) ? [JSON.parse(fs.readFileSync(p, 'utf8')), Math.round(fs.statSync(p).mtimeMs)] : null;
  },
  // task 165: what the in-game side panel asks for at start (same saved files the main window uses)
  sidebar_load_data: () => {
    const inv = real.load_cached_inventory();
    return { exports: JSON.parse(fs.readFileSync(inside('data/export/combined_export_cache.json'), 'utf8')), inventory: inv ? inv[0] : null, inventoryTimestamp: inv ? inv[1] : 0 };
  },
  sidebar_load_inventory: () => { const inv = real.load_cached_inventory(); return { inventory: inv ? inv[0] : null, inventoryTimestamp: inv ? inv[1] : 0 }; },
  get_card_images_path: () => inside('data/assets/card-images'),
  // Inventory refresh: the real command reads the game's memory for a login token. Pretend version replays the saved inventory.
  call_api_helper: () => { record('call_api_helper (replayed saved inventory)', {}); return JSON.parse(fs.readFileSync(inside('data/user/inventory.json'), 'utf8')); },
  get_maps_path: () => inside('data/assets/maps'),
  get_mastery_icons_path: () => inside('data/assets/mastery-icons'),
  list_map_configs: () => { try { return fs.readdirSync(inside('data/user/map-configs')).filter((f) => f.endsWith('.json')).sort(); } catch { return []; } },
  list_wiki_tabs: () => [],
  read_map_config: ({ filename }) => fs.readFileSync(inside('data/user/map-configs/' + filename), 'utf8'),
  write_map_config: (a) => { record('write_map_config (refused, not written)', { filename: a.filename }); return null; },
  show_wiki_tab: (a) => { record('show_wiki_tab', a); return null; },
  hide_wiki_tab: (a) => { record('hide_wiki_tab', a); return null; },
  // Same filtering as the Rust command (range cutoff, filter, search), newest first.
  load_inventory_history: ({ range, filter, search }) => {
    const history = readJson('data/user/inventory_history.json', []);
    const f = filter || 'all';
    const q = (search || '').toLowerCase();
    const day = 86400000;
    const cutoff = { '1d': Date.now() - day, '1m': Date.now() - 30 * day, '1y': Date.now() - 365 * day, all: 0 }[range || '1d'] ?? Date.now() - day;
    const has = (d, k) => d && d[k] !== undefined && d[k] !== null;
    const out = history.filter((e) => {
      if (typeof e.timestamp === 'number' && e.timestamp < cutoff) return false;
      if (f === 'all' && !q) return true;
      const diff = e.diff;
      if (!diff) return true;
      if (f !== 'all') {
        const inc = diff.increases || {}, dec = diff.decreases || {};
        let ok = true;
        if (['credits', 'plat', 'endo', 'scalars'].includes(f)) ok = has(diff, 'scalars');
        else if (f === 'mods') ok = has(inc, 'Upgrades') || has(dec, 'Upgrades');
        else if (f === 'items') ok = ['MiscItems', 'Resources', 'Consumables'].some((k) => has(inc, k) || has(dec, k));
        if (!ok) return false;
      }
      return !q || JSON.stringify(diff).toLowerCase().includes(q);
    });
    return out.reverse();
  },
  load_preview_checklist: () => readJson('data/user/preview-checklist-import.json', null),
  get_platform_info: () => ({ is_appimage: false, os: 'linux', arch: 'x86_64' }),
  // Downloads are skipped: headless mode never rewrites the data folder.
  check_exports: () => 'headless: download skipped',
  check_media_assets: () => 'headless: download skipped',
  check_pricer_models: () => 'headless: download skipped',
  refresh_vault_trader: () => false,
  // ---- pretend scanner / monitoring / notifications (state kept here, effects recorded) ----
  get_monitoring_active: () => rust.monitoringActive,
  set_monitoring_active: (a) => {
    rust.monitoringActive = !!a.active; record('set_monitoring_active', a);
    return { emits: [{ event: 'monitoring-active-changed', payload: { active: !!a.active, result: a.result ?? null, statusText: a.statusText ?? null } }] };
  },
  start_log_scanner: () => { rust.scannerRunning = true; record('start_log_scanner', {}); return null; },
  stop_log_scanner: () => { rust.scannerRunning = false; record('stop_log_scanner', {}); return null; },
  is_scanning: () => rust.scannerRunning,
  show_notification: (a) => {
    record('show_notification', a);
    return { emits: [{ event: 'new-notification', payload: { id: a.id || 'notif-' + Date.now(), title: a.title, message: a.message, image: a.image || '', position: a.position || 'top-right', persistent: !!a.persistent } }] };
  },
};
// Commands that would touch windows, sound, hotkeys or the game: recorded, harmless answer.
const recorded = {
  hide_overlay_window: null, show_overlay_window: null, resize_overlay_window: null, play_notification_sound: null,
  set_notification_sound: null, set_sidebar_width: null, set_fissure_ui_scale: null, set_target_monitor: null, set_hotkeys: null,
  set_sidebar_hide_on_focus_loss: null, sidebar_ungrab: null, start_notif_autoclose_timer: null, open_url: null,
  sync_wiki_tab: null, reflow_wiki_tab: null,
};
// Quiet stubs (no useful side effect to record).
const quiet = {
  get_scanner_status: null, relay_event: null, log_terminal: null, get_available_monitors: [], detect_ee_log_paths: [],
  detect_warframe_cache: null, ensure_card_images: null, list_notes: [],
  ee_log_status: { exists: false, readable: false, modifiedAgoSecs: null }, // same shape as the Rust answer when no game log exists
  'plugin:app|version': '0.0.0-headless', 'plugin:app|name': 'kiedas-orbiter-preview',
};

const seen = new Map();
const EVENTS = path.join(TMP, 'headless-events.jsonl');
function recordEvents(events = []) {
  if (fs.existsSync(EVENTS) && fs.statSync(EVENTS).size > 20 * 1024 * 1024) return;
  fs.appendFileSync(EVENTS, events.map((e) => JSON.stringify({ t: e.timestamp_utc, level: e.level, event: e.event, screen: e.screen, payload: e.payload })).join('\n') + '\n');
}

async function handle(cmd, args = {}) {
  if (cmd === 'structured_log_batch') { recordEvents(args.events); return { ok: null }; }
  // Never allowed: writing market orders to the real service.
  if (cmd === 'post_market_order' || cmd === 'update_market_order') { record(cmd + ' (refused)', args); log('refused ' + cmd); throw new Error('market writes are refused in headless mode'); }
  if (cmd === 'fetch_url') {
    const u = checkOnline(args.url);
    const r = await httpGet(u.href);
    if (r.status >= 400) throw new Error('HTTP ' + r.status);
    return { ok: r.body.toString('utf8') };
  }
  if (cmd === 'plugin:http|fetch') {
    const c = args.clientConfig || {};
    const u = checkOnline(c.url, c.method || 'GET');
    const rid = nextRid++;
    bodies.set(rid, { promise: httpGet(u.href), sent: false });
    return { ok: rid };
  }
  if (cmd === 'plugin:http|fetch_send') {
    const b = bodies.get(args.rid);
    const r = await b.promise;
    b.res = r;
    return { ok: { status: r.status, statusText: '', url: '', headers: Object.entries(r.headers).map(([k, v]) => [k, String(v)]), rid: args.rid } };
  }
  if (cmd === 'plugin:http|fetch_read_body') {
    const b = bodies.get(args.rid);
    if (!b.sent) { b.sent = true; return { ok: [...b.res.body, 0] }; }
    bodies.delete(args.rid);
    return { ok: [1] };
  }
  if (cmd === 'plugin:http|fetch_cancel' || cmd === 'plugin:http|fetch_cancel_body') { bodies.delete(args.rid); return { ok: null }; }

  const n = (seen.get(cmd) || 0) + 1;
  seen.set(cmd, n);
  if (real[cmd]) {
    const out = real[cmd](args);
    return out && typeof out === 'object' && Array.isArray(out.emits) ? { ok: null, emits: out.emits } : { ok: out };
  }
  if (cmd in recorded) { record(cmd, args); if (n <= 5) log('recorded ' + cmd); return { ok: recorded[cmd] }; }
  if (cmd in quiet) { if (n <= 5) log('stubbed ' + cmd); return { ok: quiet[cmd] }; }
  if (cmd.startsWith('plugin:window|') || cmd.startsWith('plugin:webview|')) { if (n <= 5) log('stubbed ' + cmd); return { ok: null }; }
  log('UNANSWERED ' + cmd + ' ' + JSON.stringify(args).slice(0, 200));
  return { ok: null };
}

// asset-cache://host/path pictures: same lookup order as the Rust handler (card-images, ui, cache, network).
async function serveAssetCache(reqPath, res) {
  let full = decodeURIComponent(reqPath.replace(/^\/__asset-cache\//, ''));
  const iContent = full.indexOf('content.warframe.com');
  const iBrowse = full.indexOf('browse.wf');
  if (iContent >= 0) full = full.slice(iContent); else if (iBrowse >= 0) full = full.slice(iBrowse);
  const rawRel = full.replace(/^\/+/, '').replace('browse.wf/', '').replace('content.warframe.com/PublicExport/', '');
  const targetUrl = full.includes('content.warframe.com') ? 'https://' + full.replace(/^\/+/, '') : 'https://content.warframe.com/PublicExport/' + rawRel;
  const safe = full.replace(/^\/+/, '').replaceAll('..', '').replaceAll(':', '_').replaceAll('\\', '_');
  const send = (buf, name) => {
    const ext = path.extname(name).toLowerCase();
    res.setHeader('content-type', ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : ext === '.svg' ? 'image/svg+xml' : 'application/octet-stream');
    res.end(buf);
  };
  for (const file of [path.join(DATA, 'data/assets/card-images', rawRel), path.join(DATA, 'data/assets/ui', rawRel), path.join(DATA, 'image_cache', safe), path.join(IMAGE_CACHE, safe)]) {
    if (file.startsWith(DATA) || file.startsWith(IMAGE_CACHE)) { try { if (fs.statSync(file).isFile()) return send(fs.readFileSync(file), file); } catch { /* next */ } }
  }
  if (ONLINE) {
    try {
      const u = checkOnline(targetUrl);
      const r = await httpGet(u.href, 10000);
      if (r.status < 400) {
        const out = path.join(IMAGE_CACHE, safe);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, r.body);
        return send(r.body, safe);
      }
    } catch (e) { log('picture fetch failed ' + targetUrl + ' ' + e.message); }
  }
  res.statusCode = 404; res.end();
}

const standIn = fs.readFileSync(path.join(here, 'stand-in-browser.js'), 'utf8');
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/__stand-in.js') { res.setHeader('content-type', 'text/javascript'); return res.end(standIn); }
    if (url.pathname === '/__calls') {
      if (url.searchParams.get('clear')) calls.length = 0;
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ online: ONLINE, scannerRunning: rust.scannerRunning, monitoringActive: rust.monitoringActive, calls }));
    }
    if (url.pathname === '/__invoke' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => (body += c));
      return req.on('end', async () => {
        const { cmd, args } = JSON.parse(body || '{}');
        let out;
        try { out = await handle(cmd, args); } catch (e) { log('ERROR ' + cmd + ': ' + e.message); out = { error: String(e.message) }; }
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(out));
      });
    }
    if (url.pathname.startsWith('/__asset-cache/')) return void serveAssetCache(url.pathname, res);
    if (url.pathname === '/__asset') {
      const p = inside(path.relative(DATA, url.searchParams.get('path') || ''));
      return fs.createReadStream(p).on('error', () => { res.statusCode = 404; res.end(); }).pipe(res);
    }
  } catch (e) { res.statusCode = 400; return res.end(String(e.message)); }
  // Everything else comes from Vite; index.html gets the stand-in script first.
  const up = http.request({ host: '127.0.0.1', port: VITE_PORT, path: req.url, method: req.method, headers: { ...req.headers, 'accept-encoding': 'identity' } }, (ur) => {
    const isHtml = (ur.headers['content-type'] || '').includes('text/html');
    const headers = { ...ur.headers };
    if (isHtml) delete headers['content-length'];
    res.writeHead(ur.statusCode, headers);
    if (!isHtml) return ur.pipe(res);
    let html = '';
    ur.on('data', (c) => (html += c));
    ur.on('end', () => res.end(html.replace(/<head[^>]*>/i, (m) => m + '<script src="/__stand-in.js"></script>')));
  });
  up.on('error', () => { res.statusCode = 502; res.end('vite not ready'); });
  req.pipe(up);
});

const vite = spawn(process.execPath, [path.join(appRoot, 'node_modules/vite/bin/vite.js'), '--mode', 'preview', '--port', String(VITE_PORT), '--host', '127.0.0.1'], { cwd: appRoot, stdio: ['ignore', 'ignore', 'inherit'] });
const stop = () => { vite.kill(); server.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
server.listen(PORT, '127.0.0.1', () => console.log('headless UI on http://127.0.0.1:' + PORT + (ONLINE ? '  [ONLINE read-only]' : '  [offline]') + '  (log: ' + LOG + ')'));
