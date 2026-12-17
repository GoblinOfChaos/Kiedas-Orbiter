// Draws every screen twice with fake answers from the Rust side:
//  1. normal answers (real saved data, read only): the screen must draw something and not throw.
//  2. every command failing: the screen must still draw something and not throw (no blank crash).
// Prints which commands each screen asked for (so "what does this screen need from Rust" is on record).
import { test, expect, afterEach } from 'vitest';
import { installFakeRust, drawScreen, clearMocks, realAnswers, wait } from './kit.jsx';

// Screens that live off the internet (world state, market): they legitimately say "Loading" with the network off.
const NEEDS_NETWORK = ['Dashboard', 'Market', 'Wiki', 'PrimeResurgence'];

const SCREENS = {
  Dashboard: () => import('../../src/screens/Dashboard'),
  Inventory: () => import('../../src/screens/Inventory'),
  Foundry: () => import('../../src/screens/Foundry'),
  Mastery: () => import('../../src/screens/Mastery'),
  History: () => import('../../src/screens/History'),
  Notes: () => import('../../src/screens/Notes'),
  Maps: () => import('../../src/screens/Maps'),
  Checklist: () => import('../../src/screens/Checklist'),
  Settings: () => import('../../src/screens/Settings'),
  About: () => import('../../src/screens/About'),
  Rivens: () => import('../../src/screens/Rivens'),
  Relics: () => import('../../src/screens/Relics'),
  RelicPlanner: () => import('../../src/screens/RelicPlanner'),
  FarmingTargets: () => import('../../src/screens/FarmingTargets'),
  Mods: () => import('../../src/screens/Mods'),
  Collectibles: () => import('../../src/screens/Collectibles'),
  Cosmetics: () => import('../../src/screens/Cosmetics'),
  PrimeResurgence: () => import('../../src/screens/PrimeResurgence'),
  Wiki: () => import('../../src/screens/Wiki'),
  Market: () => import('../../src/screens/Market'),
  Adversaries: () => import('../../src/screens/Adversaries'),
};
const only = process.env.SCREENS ? process.env.SCREENS.split(',') : Object.keys(SCREENS);

afterEach(() => clearMocks());

for (const name of only) {
  test(name + ': draws with normal answers', async () => {
    const rust = installFakeRust({ answers: realAnswers() });
    const s = await drawScreen(SCREENS[name], { settleMs: 800 });
    // With real saved data the screen must leave its empty/loading state (loading the big game file can take seconds).
    const emptyState = /No inventory data|Loading|loading/;
    if (!NEEDS_NETWORK.includes(name)) {
      for (let i = 0; i < Number(process.env.MAXWAIT || 60) && emptyState.test(s.text()); i++) await wait(500);
    }
    const text = s.text();
    console.log('[' + name + ' ok] chars=' + text.length + ' asked=' + [...new Set(rust.calls.map((c) => c.cmd))].join(',') + ' unanswered=' + [...rust.unanswered].join(','));
    expect(s.errors).toEqual([]);
    expect(text.length).toBeGreaterThan(0);
    if (!NEEDS_NETWORK.includes(name)) expect(text).not.toMatch(emptyState);
    await s.close();
  });
  test(name + ': still draws when every command fails', async () => {
    const rust = installFakeRust({ answers: realAnswers(), mode: 'fail', failOnly: null });
    const s = await drawScreen(SCREENS[name], { settleMs: 800 });
    const text = s.text();
    console.log('[' + name + ' fail] chars=' + text.length + ' first=' + JSON.stringify(text.slice(0, 80)));
    expect(s.errors).toEqual([]);
    expect(text.length).toBeGreaterThan(0);
    await s.close();
  });
}
