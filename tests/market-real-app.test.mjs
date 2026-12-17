// Opt-in check for an already rebuilt Preview executable. It never compiles.
// Run in a private network namespace with only loopback enabled; the check
// refuses an internet-capable namespace and always uses its own hidden screen.
// KO_MARKET_REAL_APP=/absolute/path/to/rebuilt-preview selects the executable.
// The existing scripts/headless/real-app-check.sh is intentionally unchanged:
// this job only permits changes under src/, tests/ and src-tauri/src/.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { createPretendMarket, TEST_TOKEN } from './helpers/pretend-market.mjs';

const app = process.env.KO_MARKET_REAL_APP;

test('real Rust commands post, list, update, close and delete against a recorded pretend market', {
  skip: app ? false : 'Requires a rebuilt Preview executable; this job forbids builds and app launches.',
  timeout: 150000,
}, async (t) => {
  assert.equal(process.platform, 'linux', 'uses the existing Linux hidden-screen tools');
  assert.ok(path.isAbsolute(app) && fs.existsSync(app), 'rebuilt Preview executable must exist');
  const external = Object.values(os.networkInterfaces()).flat().filter(entry => !entry.internal);
  assert.equal(external.length, 0, 'refusing to start: use a private network namespace with only loopback');

  const cache = new URL('./.cache/', import.meta.url);
  fs.mkdirSync(cache, { recursive: true });
  const output = fs.mkdtempSync(path.join(fileURLToPath(cache), 'market-real-app-'));
  const fake = createPretendMarket();
  const evidence = { status: 'running', app, requests: [] };
  let driver, driverError, session, driverLog = '';
  const server = createServer(async (request, response) => {
    try {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const answer = fake.reply(request.method, request.url, request.headers, raw ? JSON.parse(raw) : null);
      response.writeHead(answer.status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(answer.body));
    } catch {
      response.writeHead(400);
      response.end('{}');
    }
  });
  const driverBase = 'http://127.0.0.1:4444';
  const call = async (method, route, body) => {
    const response = await fetch(driverBase + route, {
      method, headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000),
    });
    const result = await response.json();
    assert.ok(response.ok && !result.value?.error, `driver request failed: ${JSON.stringify(result)}`);
    return result.value;
  };
  t.after(async () => {
    if (session) await call('DELETE', `/session/${session}`).catch(error => { evidence.cleanupError = error.message; });
    if (driver?.pid) {
      try { process.kill(-driver.pid, 'SIGTERM'); } catch { /* already exited */ }
    }
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    fs.writeFileSync(path.join(output, 'requests.json'), JSON.stringify(evidence, null, 2) + '\n');
    fs.writeFileSync(path.join(output, 'driver.log'), driverLog);
    t.diagnostic(`Evidence: ${output}`);
  });

  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const marketBase = `http://127.0.0.1:${server.address().port}`;
    evidence.marketBase = marketBase;
    const env = { ...process.env, KO_MARKET_BASE_URL: marketBase + '/',
      XDG_DATA_HOME: path.join(output, 'data'), XDG_CONFIG_HOME: path.join(output, 'config'),
      XDG_CACHE_HOME: path.join(output, 'cache'), XDG_RUNTIME_DIR: path.join(output, 'runtime'),
      TMPDIR: path.join(output, 'tmp'),
      XDG_SESSION_TYPE: 'x11', GDK_BACKEND: 'x11', APPIMAGE_EXTRACT_AND_RUN: '1',
    };
    // No real profile or real account is copied. Do not connect to the desktop.
    delete env.DISPLAY;
    delete env.WAYLAND_DISPLAY;
    delete env.DBUS_SESSION_BUS_ADDRESS;
    for (const folder of [env.XDG_DATA_HOME, env.XDG_CONFIG_HOME, env.XDG_CACHE_HOME, env.XDG_RUNTIME_DIR, env.TMPDIR]) {
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    }
    driver = spawn('nice', ['-n', '19', 'xvfb-run', '-a', '-s', '-screen 0 1400x1000x24',
      process.env.TAURI_DRIVER || 'tauri-driver', '--port', '4444', '--native-driver', '/usr/bin/WebKitWebDriver'],
    { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    driver.on('error', error => { driverError = error; });
    const record = chunk => { driverLog = (driverLog + chunk).slice(-128000); };
    driver.stdout.on('data', record);
    driver.stderr.on('data', record);
    let ready = false;
    for (let attempt = 0; attempt < 40; attempt++) {
      if (driverError) throw driverError;
      assert.equal(driver.exitCode, null, 'hidden driver exited before it was ready');
      try { await call('GET', '/status'); ready = true; break; } catch { await sleep(250); }
    }
    assert.ok(ready, 'hidden driver did not become ready');
    session = (await call('POST', '/session', {
      capabilities: { alwaysMatch: { 'tauri:options': { application: app } } },
    })).sessionId;
    assert.ok(session, 'driver did not return a real app session');
    let commandsReady = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      commandsReady = await call('POST', `/session/${session}/execute/sync`, {
        script: 'return typeof window.__TAURI_INTERNALS__?.invoke === "function";', args: [],
      });
      if (commandsReady) break;
      await sleep(500);
    }
    assert.ok(commandsReady, 'real app commands did not become available');
    const invoke = async (command, args = {}) => {
      const result = await call('POST', `/session/${session}/execute/async`, {
        script: `const done = arguments[arguments.length - 1];
          window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1])
            .then(value => done({ ok: true, value }), error => done({ ok: false, error: String(error) }));`,
        args: [command, { token: TEST_TOKEN, ...args }],
      });
      assert.equal(result?.ok, true, `${command}: ${result?.error}`);
      return result.value;
    };
    const list = async () => JSON.parse(await invoke('get_my_market_orders')).data.sell;
    const posted = { itemId: 'test-item', type: 'sell', platinum: 25, quantity: 2, visible: true, rank: 0 };
    const updated = { platinum: 30, quantity: 3, visible: false };
    await invoke('post_market_order', { itemId: 'test-item', platPrice: 25, quantity: 2, rank: 0 });
    assert.deepEqual(await list(), [{ ...posted, id: 'test-order' }]);
    await invoke('update_market_order', { orderId: ' test-order ', ...updated });
    assert.deepEqual(await list(), [{ ...posted, ...updated, id: 'test-order' }]);
    await invoke('close_market_order', { orderId: ' test-order ', quantity: 1 });
    assert.deepEqual(await list(), [{ ...posted, ...updated, quantity: 2, id: 'test-order' }]);
    await invoke('delete_market_order', { orderId: ' test-order ' });
    assert.deepEqual(await list(), []);

    const journal = await fetch(marketBase + '/__admin/requests', { signal: AbortSignal.timeout(3000) });
    assert.equal(journal.status, 200);
    evidence.requests = await journal.json();
    assert.deepEqual(evidence.requests.map(({ method, path, body }) => [method, path, body]), [
      ['POST', '/v2/order', posted], ['GET', '/v2/orders/my', null],
      ['PATCH', '/v2/order/test-order', updated], ['GET', '/v2/orders/my', null],
      ['POST', '/v2/order/test-order/close', { quantity: 1 }], ['GET', '/v2/orders/my', null],
      ['DELETE', '/v2/order/test-order', null], ['GET', '/v2/orders/my', null],
    ]);
    for (const request of evidence.requests) {
      assert.equal(request.status, 200);
      assert.ok(request.testAuthorization && request.testCookie);
      assert.equal(request.platform, 'pc');
      assert.equal(request.language, 'en');
      assert.equal(request.crossplay, 'true');
      assert.equal(request.userAgent, 'KiedasOrbiter/1.3.3');
    }
    evidence.status = 'passed';
  } catch (error) {
    evidence.status = 'failed';
    evidence.error = error.message;
    evidence.requests = fake.reply('GET', '/__admin/requests', {}).body;
    throw error;
  }
});
