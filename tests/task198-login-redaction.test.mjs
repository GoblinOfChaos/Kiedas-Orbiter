import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,export%20function%20resolve(specifier,context,next){if((specifier.startsWith(%22./%22)||specifier.startsWith(%22../%22))&&!/\\.[cm]?js$/.test(specifier)){return%20next(specifier%2B%22.js%22,context);}return%20next(specifier,context);}', import.meta.url);
const { redact, event } = await import('../src/lib/logging/logger.js');

const fake = 'https://example.invalid/inventory?accountId=FAKEACCOUNT123&nonce=FAKENONCE456&sessionId=FAKESESSION789';
const expected = '[REDACTED]';

test('login details are hidden in text under any ordinary key', () => {
  for (const key of ['', 'message', 'status', 'arbitrary']) {
    assert.equal(redact(`Fetch failed: ${fake} next`, key), `Fetch failed: ${expected} next`);
  }
  assert.equal(redact('nonce=FAKENONCE456'), 'nonce=[redacted]');
  assert.equal(redact('accountId=FAKEACCOUNT123&nonce=FAKENONCE456'), 'accountId=[redacted]&nonce=[redacted]');
  assert.equal(redact(fake, 'url'), '[REDACTED]');
  assert.equal(redact('/some/path'), '[REDACTED]');
});

test('recorded error messages and payload text contain no fake login details', () => {
  const record = event('task198.test', { status: fake }, { error: new Error(`Fetch failed: ${fake}`) });
  const text = JSON.stringify(record);
  for (const secret of ['FAKEACCOUNT123', 'FAKENONCE456', 'FAKESESSION789']) assert.equal(text.includes(secret), false);
  assert.equal(record.payload.status, expected);
});
