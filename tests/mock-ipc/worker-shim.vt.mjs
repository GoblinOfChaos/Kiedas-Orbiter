import { test, expect } from 'vitest';
import * as Comlink from 'comlink';
import Inline from './inline-worker.js';
test('inline helper answers a call', async () => {
  const api = Comlink.wrap(new Inline());
  const keys = await Promise.race([api.buildDropIndex ? Promise.resolve('has buildDropIndex') : Promise.resolve('no such method'), new Promise((r) => setTimeout(() => r('timeout'), 5000))]);
  console.log('probe:', keys);
  const r = await Promise.race([api.parseInventory ? api.parseInventory({}, {}, {}) : Promise.resolve('none'), new Promise((r) => setTimeout(() => r('TIMEOUT waiting for helper'), 8000))]);
  console.log('result:', typeof r === 'string' ? r : Object.keys(r || {}).slice(0, 5));
});
