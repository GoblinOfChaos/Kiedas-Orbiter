// Test kit config: draws the app's real screens in a fake browser (jsdom) with fake answers from the Rust side.
// Run:  cd tests/mock-ipc && timeout 180 nice -n 19 npx vitest run <file>
import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export default defineConfig({
  root: appRoot,
  define: { __KIEDA_BUILD_ID__: JSON.stringify('mock-ipc-test') },
  esbuild: { jsx: 'automatic' },
  json: { stringify: false },
  // The app's background helper cannot start in a fake browser: run the same code inside the test instead.
  resolve: { alias: [{ find: /^.*dataProcessing\.worker\.js\?worker$/, replacement: path.join(appRoot, 'tests/mock-ipc/inline-worker.js') }] },
  test: {
    environment: 'jsdom',
    include: ['tests/mock-ipc/**/*.vt.{mjs,jsx}'],
    testTimeout: 120000,
    hookTimeout: 60000,
    css: false,
    setupFiles: ['tests/mock-ipc/setup.js'],
    pool: 'forks',
    maxWorkers: 1,
  },
  server: { fs: { strict: false } },
});
