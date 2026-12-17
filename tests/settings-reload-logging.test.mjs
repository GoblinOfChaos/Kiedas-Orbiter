import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

// src/ files use bundler-style extensionless relative imports; teach Node's
// ESM resolver to add .js so the real settings.js module graph can load here.
register(
  'data:text/javascript,export%20function%20resolve(specifier,context,next){if((specifier.startsWith(%22./%22)||specifier.startsWith(%22../%22))&&!/\\.[cm]?js$/.test(specifier)){return%20next(specifier%2B%22.js%22,context);}return%20next(specifier,context);}',
  import.meta.url
);

// Behavioral check: with a faked Tauri backend, a failing load_settings inside
// the settings-changed listener must reach the structured logger instead of
// being swallowed by an empty catch.
test('a failed settings reload reaches the logger as settings.reload.failed', async () => {
  const calls = [];
  globalThis.window = globalThis;
  globalThis.__TAURI_INTERNALS__ = {
    transformCallback: (callback) => callback,
    invoke: async (cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === 'load_settings') throw new Error('load_settings failed');
      return null;
    },
  };
  await import('../src/lib/settings.js');
  // Let the module-level listen('settings-changed', ...) registration settle.
  await new Promise((resolve) => setTimeout(resolve, 20));
  const registration = calls.find((c) => c.cmd === 'plugin:event|listen' && c.args?.event === 'settings-changed');
  assert.ok(registration, 'settings-changed listener was not registered');
  const handler = registration.args.handler;
  assert.equal(typeof handler, 'function', 'expected transformCallback to hand back the handler function');
  await handler();
  // Flush the logger's queue explicitly: non-error events are only batched.
  const logger = await import('../src/lib/logging/logger.js');
  await logger.flush();
  await new Promise((resolve) => setTimeout(resolve, 50));
  const batches = calls.filter((c) => c.cmd === 'structured_log_batch');
  const names = batches.flatMap((b) => (b.args?.events || []).map((e) => e.event));
  assert.ok(
    names.includes('settings.reload.failed'),
    'missing settings.reload.failed event; commands seen: ' + calls.map((c) => c.cmd).join(',') + '; logged events: ' + names.slice(0, 10).join(',')
  );
});

test('no console.log remains in RelicRewardOverlay.jsx or MonitoringContext.jsx', () => {
  for (const path of ['../src/components/overlays/RelicRewardOverlay.jsx', '../src/contexts/MonitoringContext.jsx']) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    const count = (source.match(/console\.log\(/g) || []).length;
    assert.equal(count, 0, 'console.log remains ' + count + ' times in ' + path);
  }
});
