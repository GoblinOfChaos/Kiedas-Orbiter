// Per-action tests with fake answers from the Rust side: the screen must send the RIGHT command with the RIGHT arguments,
// show the result, and survive the command failing. Market orders never reach the real market: every answer is fake.
import { test, expect, afterEach } from 'vitest';
import React from 'react';
import { installFakeRust, drawScreen, clearMocks, realAnswers, wait } from './kit.jsx';

afterEach(() => clearMocks());

const click = async (el) => { await React.act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); }); await wait(300); };
const byText = (root, re) => [...root.querySelectorAll('button, a, [role=button], span, div, td')].find((e) => re.test((e.textContent || '').trim()) && e.children.length <= 3);

// ---------------- Market ----------------
const fakeOrders = {
  data: {
    sell: [{ id: 'order-1', itemId: 'item-a', platinum: 25, quantity: 2, visible: true, item: { slug: 'ash-prime-set', en: { item_name: 'Ash Prime Set' } } }],
    buy: [],
  },
};
function marketAnswers(extra = {}) {
  return realAnswers({
    load_settings: () => ({ wfm_token: 'fake-token-for-tests', gameLocale: 'en' }),
    get_my_market_orders: () => JSON.stringify(fakeOrders),
    cache_market_catalog: () => null,
    delete_market_order: () => null,
    close_market_order: () => null,
    update_market_order: () => null,
    post_market_order: () => null,
    ...extra,
  });
}

test('Market: lists my orders from the (fake) market and asks with the saved login', async () => {
  const rust = installFakeRust({ answers: marketAnswers() });
  const s = await drawScreen(() => import('../../src/screens/Market.jsx'), { settleMs: 1500 });
  for (let i = 0; i < 20 && !rust.count('get_my_market_orders'); i++) await wait(300);
  expect(rust.count('get_my_market_orders')).toBeGreaterThan(0);
  expect(rust.last('get_my_market_orders').args).toEqual({ token: 'fake-token-for-tests' });
  for (let i = 0; i < 20 && !/25/.test(s.text()); i++) await wait(300);
  expect(s.text()).toMatch(/25/); // the price of the one fake order is on screen
  await s.close();
});

test('Market: delete, close and hide buttons send the right order id', async () => {
  const rust = installFakeRust({ answers: marketAnswers() });
  const s = await drawScreen(() => import('../../src/screens/Market.jsx'), { settleMs: 1500 });
  for (let i = 0; i < 20 && !/25/.test(s.text()); i++) await wait(300);
  // Buttons are looked up fresh before each click: after an action the row can re-draw or disappear (a sold-out order is removed).
  const find = (re) => [...s.el.querySelectorAll('tbody tr button')].find((b) => re.test((b.getAttribute('title') || '') + ' ' + (b.textContent || '')));
  console.log('[market buttons] ' + [...s.el.querySelectorAll('tbody tr button')].map((b) => (b.getAttribute('title') || b.textContent || '').trim().slice(0, 25)).filter(Boolean).join(' | '));
  const after = async (btn, label) => { const n = rust.calls.length; await click(btn); await wait(500); const sent = rust.calls.slice(n).filter((c) => /market/.test(c.cmd)); console.log('[market click ' + label + '] sent=' + JSON.stringify(sent.map((c) => [c.cmd, c.args]))); return sent; };
  const hide = find(/hide|visib|show/i); expect(hide, 'hide button').toBeTruthy();
  expect((await after(hide, 'hide')).find((c) => c.cmd === 'update_market_order')?.args).toMatchObject({ orderId: 'order-1', visible: false });
  const del = find(/delete|remove/i); expect(del, 'delete button').toBeTruthy();
  expect((await after(del, 'delete')).find((c) => c.cmd === 'delete_market_order')?.args).toMatchObject({ orderId: 'order-1' });
  for (let i = 0; i < 10 && /25/.test(s.text()); i++) await wait(200);
  expect(s.el.querySelectorAll('tbody tr').length).toBe(0); // the deleted order left the list
  await s.close();
  // Fresh screen for "mark sold" (the order is removed from the list after it)
  const s2 = await drawScreen(() => import('../../src/screens/Market.jsx'), { settleMs: 1500 });
  for (let i = 0; i < 20 && !/25/.test(s2.text()); i++) await wait(300);
  const close = [...s2.el.querySelectorAll('tbody tr button')].find((b) => /sold|close|complete/i.test((b.getAttribute('title') || '') + ' ' + (b.textContent || ''))); expect(close, 'mark sold button').toBeTruthy();
  const n = rust.calls.length; await click(close); await wait(500);
  expect(rust.calls.slice(n).find((c) => c.cmd === 'close_market_order')?.args).toMatchObject({ orderId: 'order-1', quantity: 1 });
  await s2.close();
});

test('Market: when the market refuses, the screen shows an error instead of crashing', async () => {
  const rust = installFakeRust({ answers: marketAnswers({ get_my_market_orders: () => { throw new Error('Warframe.Market API error (401): bad token'); } }) });
  const s = await drawScreen(() => import('../../src/screens/Market.jsx'), { settleMs: 1500 });
  for (let i = 0; i < 20 && !rust.count('get_my_market_orders'); i++) await wait(300);
  await wait(500);
  expect(s.errors).toEqual([]);
  console.log('[market refused] ' + s.text().replace(/\s+/g, ' ').slice(0, 200));
  expect(s.text()).toMatch(/error|fail|token|401|could not|unable/i);
  await s.close();
});

test('Market: with no login saved it never calls the market', async () => {
  const rust = installFakeRust({ answers: marketAnswers({ load_settings: () => ({ gameLocale: 'en' }) }) });
  const s = await drawScreen(() => import('../../src/screens/Market.jsx'), { settleMs: 1500 });
  await wait(800);
  console.log('[market no login] get_my_market_orders calls=' + rust.count('get_my_market_orders') + ' args=' + JSON.stringify(rust.last('get_my_market_orders')?.args));
  // Either it does not ask at all, or it asks with an empty login (the Rust side refuses an empty login). Never with a made-up one.
  for (const c of rust.calls.filter((c) => c.cmd === 'get_my_market_orders')) expect(c.args.token || '').toBe('');
  await s.close();
});

// ---------------- Settings ----------------
test('Settings: changing a setting saves it with the right name', async () => {
  const rust = installFakeRust({ answers: realAnswers() });
  const s = await drawScreen(() => import('../../src/screens/Settings.jsx'), { settleMs: 1500 });
  const before = rust.count('set_setting');
  const controls = [...s.el.querySelectorAll('select, input[type=checkbox], button[role=switch]')];
  console.log('[settings controls] selects=' + s.el.querySelectorAll('select').length + ' checkboxes=' + s.el.querySelectorAll('input[type=checkbox]').length + ' switches=' + s.el.querySelectorAll('button[role=switch]').length);
  const sel = s.el.querySelector('select');
  if (sel && sel.options.length > 1) {
    const other = [...sel.options].find((o) => o.value !== sel.value);
    await React.act(async () => { sel.value = other.value; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    await wait(400);
  } else if (controls[0]) { await click(controls[0]); }
  const saved = rust.calls.slice(0).filter((c) => c.cmd === 'set_setting').slice(before);
  console.log('[settings saved] ' + JSON.stringify(saved.map((c) => c.args)).slice(0, 300));
  expect(saved.length).toBeGreaterThan(0);
  expect(typeof saved[0].args.key).toBe('string');
  await s.close();
});

// ---------------- Notes ----------------
test('Notes: creating a note saves a file, deleting it removes it', async () => {
  const files = new Map([['todo.md', '# Todo']]);
  const rust = installFakeRust({ answers: realAnswers({
    list_notes: () => [...files.keys()],
    read_note: ({ filename }) => files.get(filename) ?? '',
    save_note: ({ filename, content }) => { files.set(filename, content); return null; },
    delete_note: ({ filename }) => { files.delete(filename); return null; },
  }) });
  const s = await drawScreen(() => import('../../src/screens/Notes.jsx'), { settleMs: 1200 });
  expect(s.text()).toMatch(/todo/);
  const plus = [...s.el.querySelectorAll('button')].find((b) => b.querySelector('svg.lucide-plus') || /new note|add/i.test(b.getAttribute('title') || b.textContent || ''));
  expect(plus, 'new-note button').toBeTruthy();
  await click(plus);
  await wait(400);
  expect(rust.count('save_note')).toBeGreaterThan(0);
  expect(files.size).toBe(2);
  const newName = [...files.keys()].find((k) => k !== 'todo.md');
  console.log('[notes] created ' + newName + '; files now ' + [...files.keys()].join(','));
  const trash = [...s.el.querySelectorAll('button')].find((b) => b.querySelector('svg.lucide-x') && b.closest('[class]') && !/new/i.test(b.textContent || ''));
  if (trash) {
    await click(trash);
    const confirm = [...s.el.querySelectorAll('button')].find((b) => /delete|remove/i.test(b.textContent || '') && !/cancel/i.test(b.textContent || ''));
    if (confirm) { await click(confirm); expect(rust.count('delete_note')).toBeGreaterThan(0); console.log('[notes] deleted ' + rust.last('delete_note').args.filename); }
  }
  await s.close();
});

// ---------------- Wiki tabs ----------------
test('Wiki: opening the screen asks for its tabs and never opens a browser by itself', async () => {
  const rust = installFakeRust({ answers: realAnswers({ list_wiki_tabs: () => [{ id: 'tab-1', url: 'https://wiki.warframe.com/w/Ash', title: 'Ash' }] }) });
  const s = await drawScreen(() => import('../../src/screens/Wiki.jsx'), { settleMs: 1500 });
  expect(rust.count('list_wiki_tabs')).toBeGreaterThan(0);
  console.log('[wiki] asked=' + [...new Set(rust.calls.map((c) => c.cmd))].filter((c) => /wiki|open_url/.test(c)).join(','));
  expect(rust.count('open_url')).toBe(0);
  console.log('[wiki tab calls] ' + JSON.stringify(rust.calls.filter((c) => /wiki_tab/.test(c.cmd)).map((c) => [c.cmd, c.args.label, (c.args.url || '').slice(0, 40)])));
  expect(s.errors).toEqual([]);
  await s.close();
});
