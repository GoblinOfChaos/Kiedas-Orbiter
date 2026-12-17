// This is a hidden, real-data wiring/style check. jsdom cannot paint WebKitGTK
// scrollbars, so a pass does NOT prove that the visible bar is continuous.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCss } from '../ui/_flatCss.mjs';
import { test, expect, afterEach, vi } from 'vitest';
import { mockWindows, mockIPC } from '@tauri-apps/api/mocks';

// This repair belongs to Preview. The supplied command otherwise uses Vitest's
// "test" mode, which selects the standard edition and omits this row entirely.
vi.mock('../../src/lib/buildProfile', () => ({ IS_PREVIEW: true, BUILD_ID: 'verify-task-14' }));

// Settings starts listening as soon as the kit loads. Install the fake desktop
// first so that this check never needs a real desktop connection.
mockWindows('main');
mockIPC(() => null, { shouldMockEvents: true });
const { DATA, installFakeRust, drawScreen, clearMocks, realAnswers, wait } = await import('./kit.jsx');

afterEach(() => clearMocks());

const selector = '.inventory-currency-scrollbar';
const cssPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/index.css');
const css = loadCss(new URL('file://' + cssPath));

function checkScrollbar(row, stylesheet) {
  expect(row, 'the real currency row must opt into the fix').toBeTruthy();
  for (const name of ['inventory-currency-scrollbar', 'custom-scrollbar', 'overflow-x-auto', 'overflow-y-hidden']) {
    expect(row.classList.contains(name), name).toBe(true);
  }
  expect(row.style.scrollbarWidth).toBeFalsy();
  expect(row.style.scrollbarColor).toBeFalsy();
  expect(row.querySelectorAll('.overflow-x-auto, .overflow-x-scroll, .inventory-currency-scrollbar').length,
    'currency badges must not each get their own scrollbar').toBe(0);

  const parts = {
    ':horizontal': { height: '8px' },
    '-track:horizontal': { background: 'var(--color-panel)', 'border-radius': '10px' },
    '-track-piece:horizontal': { background: 'transparent', border: '0' },
    '-button:horizontal': { display: 'none', width: '0' },
    '-thumb:horizontal': { background: 'rgba(var(--color-accent-rgb), 0.35)', 'min-width': '32px' },
    '-thumb:horizontal:hover': { background: 'rgba(var(--color-accent-rgb), 0.7)' },
  };
  for (const [part, required] of Object.entries(parts)) {
    const declarations = {};
    stylesheet.walkRules(`${selector}::-webkit-scrollbar${part}`, rule => {
      rule.walkDecls(decl => { declarations[decl.prop] = decl.value; });
    });
    expect(declarations, `currency scrollbar ${part}`).toMatchObject(required);
  }
}

test('TASK-14: saved currencies share the row with the continuous-track styling', async () => {
  // Read the owner's actual file, without fallbacks or fixed ownership counts.
  const saved = JSON.parse(fs.readFileSync(path.join(DATA, 'data/user/inventory.json'), 'utf8'));
  const answers = realAnswers();
  const savedSettings = answers.load_settings;
  const rust = installFakeRust({ answers: {
    ...answers,
    load_settings: () => ({ ...savedSettings(), uiLocale: 'en', gameLocale: 'en', autoStart: false }),
  } });
  const screen = await drawScreen(() => import('../../src/screens/Inventory.jsx'), { settleMs: 1000 });
  try {
    // Wait for actual saved inventory processing, not just the screen shell.
    for (let attempt = 0; attempt < 80 && !screen.el.querySelector(selector); attempt++) await wait(250);
    expect(rust.count('load_cached_inventory')).toBeGreaterThan(0);
    expect(screen.errors).toEqual([]);
    expect(screen.el.querySelectorAll(selector).length).toBe(1);
    const row = screen.el.querySelector(selector);
    for (const [label, field] of [['Credits', 'RegularCredits'], ['Platinum', 'PremiumCredits'], ['Endo', 'FusionPoints']]) {
      expect(Number.isFinite(saved[field]), `saved ${field} must be available`).toBe(true);
      const caption = [...row.querySelectorAll('span')].find(span => span.textContent.trim().toLowerCase() === label.toLowerCase());
      expect(caption, `${label} belongs inside the shared scrollbar`).toBeTruthy();
      expect(caption.nextElementSibling.textContent).toBe(new Intl.NumberFormat('en').format(saved[field]));
    }
    checkScrollbar(row, css);

    // Demonstrate failure sensitivity without changing any app files. These
    // copies simulate removal of each half of the existing fix.
    const withoutClass = row.cloneNode(true);
    withoutClass.classList.remove('inventory-currency-scrollbar');
    expect(() => checkScrollbar(withoutClass, css)).toThrow();
    const withoutRules = css.clone();
    withoutRules.walkRules(rule => {
      if (rule.selector.includes(selector)) rule.remove();
    });
    expect(() => checkScrollbar(row, withoutRules)).toThrow();
    console.log('TASK-14: real saved currencies share one styled row; removing its class or scrollbar rules is rejected. Visible WebKitGTK painting remains unproven.');
  } finally {
    await screen.close();
  }
});
