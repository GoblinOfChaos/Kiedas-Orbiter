import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register(
  'data:text/javascript,export%20function%20resolve(specifier,context,next){if((specifier.startsWith(%22./%22)||specifier.startsWith(%22../%22))&&!/\\.[cm]?js$/.test(specifier)){return%20next(specifier%2B%22.js%22,context);}return%20next(specifier,context);}',
  import.meta.url
);
const { redact, event } = await import('../src/lib/logging/logger.js');

test('paths in the middle of a message are hidden', () => {
  assert.equal(redact('Could not open /home/alice/secret/file.json here'), 'Could not open [REDACTED] here');
  assert.equal(redact('Read C:\\Users\\alice\\data.json failed'), 'Read [REDACTED] failed');
  assert.equal(redact('/some/path'), '[REDACTED]');
  assert.equal(redact('ratio 1/2 application/json'), 'ratio 1/2 application/json');
});

test('every web address is hidden under any key', () => {
  assert.equal(redact('https://example.invalid/orders/my', 'url'), '[REDACTED]');
  assert.equal(redact('https://example.invalid/orders/my', 'message'), '[REDACTED]');
  const fake = 'https://example.invalid/inventory?accountId=FAKEACCOUNT123&nonce=FAKENONCE456&sessionId=FAKESESSION789';
  assert.equal(redact(`Fetch failed: ${fake} next`, 'message'), 'Fetch failed: [REDACTED] next');
  assert.equal(redact('http://example.invalid/status ok', 'arbitrary'), '[REDACTED] ok');
});

test('logged error messages and payloads hide paths, web addresses, and login details', () => {
  const record = event(
    'task219.test',
    { status: 'Failed at /home/alice/app.log via https://example.invalid/api?accountId=FAKEACCOUNT123' },
    { error: new Error('Cannot read C:\\Users\\alice\\EE.log from https://example.invalid/login?nonce=FAKENONCE456') }
  );
  const text = JSON.stringify(record);
  for (const secret of ['/home/alice', 'C:\\\\Users\\\\alice', 'https://example.invalid', 'FAKEACCOUNT123', 'FAKENONCE456']) {
    assert.equal(text.includes(secret), false, `secret leaked in log record: ${secret}`);
  }
});
