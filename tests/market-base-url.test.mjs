import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createPretendMarket, TEST_TOKEN } from './helpers/pretend-market.mjs';

const market = fs.readFileSync(new URL('../src-tauri/src/market.rs', import.meta.url), 'utf8');
const main = fs.readFileSync(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');

test('Market address is read once, with the unchanged real address as fallback', () => {
  assert.match(market, /OnceLock<String>/);
  assert.match(market, /get_or_init\(/);
  assert.match(market, /std::env::var\("KO_MARKET_BASE_URL"\)/);
  assert.equal((market.match(/https:\/\/api\.warframe\.market/g) || []).length, 1);
  assert.match(market, /trim_end_matches\('\/'\)/);
  assert.match(market, /filter\(\|[^|]+\| ![^)]+\.is_empty\(\)\)/);
});

test('all five Market actions use the shared address and preserve their routes', () => {
  const routes = {
    post_market_order: '/v2/order',
    get_my_market_orders: '/v2/orders/my',
    delete_market_order: '/v2/order/{}',
    update_market_order: '/v2/order/{}',
    close_market_order: '/v2/order/{}/close',
  };
  for (const [name, route] of Object.entries(routes)) {
    const body = market.split(`pub async fn ${name}(`)[1]?.split('\npub async fn ')[0];
    assert.ok(body, name);
    assert.ok(body.includes(`format!("{}${route}", market_base_url()`), `${name} must use the override`);
    assert.ok(!body.includes('https://api.warframe.market'), `${name} must not bypass the override`);
  }
});

test('the Market address is captured during startup before the app is built', () => {
  const startup = main.slice(main.indexOf('fn main() {'));
  const initialize = startup.indexOf('market::initialize();');
  assert.ok(initialize >= 0, 'startup must capture the Market address');
  assert.ok(initialize < startup.indexOf('tauri::Builder::default()'));
});

test('pretend market records the complete order lifecycle and rejects unknown requests', () => {
  const fake = createPretendMarket();
  const headers = { authorization: `Bearer ${TEST_TOKEN}`, cookie: `JWT=${TEST_TOKEN}` };
  const send = (method, path, body) => fake.reply(method, path, headers, body);
  const order = { itemId: 'test-item', type: 'sell', platinum: 25, quantity: 2, visible: true, rank: 0 };
  assert.equal(send('POST', '/v2/order', order).status, 200);
  assert.deepEqual(send('GET', '/v2/orders/my').body.data.sell, [{ ...order, id: 'test-order' }]);
  assert.equal(send('PATCH', '/v2/order/test-order', { platinum: 30, quantity: 3, visible: false }).status, 200);
  assert.equal(send('POST', '/v2/order/test-order/close', { quantity: 1 }).status, 200);
  assert.equal(send('GET', '/v2/orders/my').body.data.sell[0].quantity, 2);
  assert.equal(send('DELETE', '/v2/order/test-order').status, 200);
  assert.deepEqual(send('GET', '/v2/orders/my').body.data.sell, []);
  assert.equal(send('PUT', '/v2/order/test-order', {}).status, 404);
  const journal = fake.reply('GET', '/__admin/requests', {}).body;
  assert.equal(journal.length, 8);
  assert.deepEqual(journal[0].body, order);
  assert.equal(journal[3].path, '/v2/order/test-order/close');
  assert.equal(journal[7].status, 404);
});

test('pretend market refuses every login except the made-up test login', () => {
  const fake = createPretendMarket();
  for (const headers of [{}, { authorization: 'Bearer real-token' }]) {
    assert.equal(fake.reply('POST', '/v2/order', headers, {}).status, 401);
  }
  assert.deepEqual(fake.reply('GET', '/v2/orders/my', { authorization: `Bearer ${TEST_TOKEN}`, cookie: `JWT=${TEST_TOKEN}` }).body.data.sell, []);
});
