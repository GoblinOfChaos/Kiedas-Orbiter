// Shared kit for the fake-answer screen tests (see HEADLESS_COVERAGE.md, "Trial 1").
// Read-only on the real data folder. Never writes there. Never touches the network.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { mockIPC, mockWindows, clearMocks } from '@tauri-apps/api/mocks';
import { ThemeProvider } from '../../src/contexts/ThemeContext';
import { UiProvider } from '../../src/contexts/UiContext';
import { MonitoringProvider } from '../../src/contexts/MonitoringContext';
import { UpdateProvider } from '../../src/contexts/UpdateContext';
import { WikiNavigationProvider } from '../../src/contexts/WikiNavigationContext';

export const DATA = process.env.HEADLESS_DATA_ROOT || path.join(os.homedir(), '.local/share/kiedas-orbiter-preview');
const inside = (rel) => {
  const p = path.resolve(DATA, rel);
  if (p !== DATA && !p.startsWith(DATA + path.sep)) throw new Error('path escapes data root: ' + rel);
  return p;
};
const readJson = (rel, fallback) => { try { return JSON.parse(fs.readFileSync(inside(rel), 'utf8')); } catch { return fallback; } };

// Real data, read only. Anything not listed answers "nothing" (null) and is counted as "unanswered".
export function realAnswers(overrides = {}) {
  const mem = {};
  const base = {
    read_file_bytes: ({ relative }) => [...fs.readFileSync(inside(relative))],
    resolve_asset_path: ({ relative }) => inside(relative),
    get_ui_path: () => inside('data/assets/ui'),
    get_icons_path: () => inside('data/assets/ui'),
    get_mod_frames_path: () => inside('data/assets/mod-frames'),
    get_data_root_path: () => DATA,
    get_cdn_base_url: () => 'https://browse.wf',
    get_build_profile: () => true,
    get_maps_path: () => inside('data/assets/maps'),
    get_mastery_icons_path: () => inside('data/assets/mastery-icons'),
    load_settings: () => ({ ...readJson('data/user/settings.json', {}), ...mem }),
    set_setting: ({ key, value }) => { mem[key] = value; return null; },
    load_all_exports: () => 'data/export/combined_export_cache.json',
    load_txt_file: ({ name }) => { try { return fs.readFileSync(inside('data/export/' + name), 'utf8'); } catch { return ''; } },
    load_cached_inventory: () => {
      const p = inside('data/user/inventory.json');
      return fs.existsSync(p) ? [JSON.parse(fs.readFileSync(p, 'utf8')), Math.round(fs.statSync(p).mtimeMs)] : null;
    },
    load_inventory_history: () => [],
    list_notes: () => [],
    list_map_configs: () => [],
    list_wiki_tabs: () => [],
    get_monitoring_active: () => false,
    is_scanning: () => false,
    get_available_monitors: () => [],
    detect_ee_log_paths: () => [],
    ee_log_status: () => ({ exists: false, readable: false, modifiedAgoSecs: null }),
    get_platform_info: () => ({ is_appimage: false, os: 'linux', arch: 'x86_64' }),
    check_exports: () => 'skipped', check_media_assets: () => 'skipped', check_pricer_models: () => 'skipped',
    refresh_vault_trader: () => false,
    structured_log_batch: () => ({ ok: null }),
  };
  return { ...base, ...overrides };
}

// Install fake answers. mode 'ok' = answer from `answers`; mode 'fail' = every command fails (disk full, offline...).
export function installFakeRust({ answers = realAnswers(), mode = 'ok', failOnly = null } = {}) {
  mockWindows('main');
  const calls = [];
  const unanswered = new Set();
  mockIPC(async (cmd, args) => {
    if (cmd.startsWith('plugin:event|')) return null;
    calls.push({ cmd, args });
    if (mode === 'fail' && (!failOnly || failOnly.includes(cmd))) throw new Error('fake failure for ' + cmd);
    if (cmd in answers) { const a = answers[cmd]; return typeof a === 'function' ? a(args) : a; }
    unanswered.add(cmd);
    return null;
  }, { shouldMockEvents: true });
  // File addresses: the app "fetches" local files (game data, pictures) by address. Serve them from disk, read only.
  window.__TAURI_INTERNALS__.convertFileSrc = (p) => 'kofile://' + p;
  globalThis.__koFetchImpl = async (input) => {
    const u = typeof input === 'string' ? input : input?.url || String(input);
    if (u.startsWith('kofile://')) {
      if (mode === 'fail') throw new Error('fake failure reading ' + u);
      try { return new Response(fs.readFileSync(u.slice('kofile://'.length))); } catch { return new Response('not found', { status: 404 }); }
    }
    throw new Error('network is off in these tests: ' + u);
  };
  return { calls, unanswered, count: (cmd) => calls.filter((c) => c.cmd === cmd).length, last: (cmd) => calls.filter((c) => c.cmd === cmd).at(-1) };
}

export const wait = (ms) => React.act(async () => { await new Promise((r) => setTimeout(r, ms)); });

export async function drawScreen(importer, { settleMs = 400 } = {}) {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  window.matchMedia ??= () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  Element.prototype.scrollTo ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  const Screen = (await importer()).default;
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  const errors = [];
  const onErr = (e) => errors.push(String(e.error || e.message || e));
  window.addEventListener('error', onErr);
  await React.act(async () => {
    root.render(
      <ThemeProvider><UiProvider><MonitoringProvider><UpdateProvider>
        <WikiNavigationProvider onNavigate={() => {}} currentScreen="x"><Screen /></WikiNavigationProvider>
      </UpdateProvider></MonitoringProvider></UiProvider></ThemeProvider>
    );
  });
  await wait(settleMs);
  return {
    el, errors, text: () => el.textContent || '',
    async close() { window.removeEventListener('error', onErr); await React.act(async () => { root.unmount(); }); el.remove(); },
  };
}

export { clearMocks };
