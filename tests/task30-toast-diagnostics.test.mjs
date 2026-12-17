import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// TASK-30 Part 2 - diagnostic logging for "one click, two notification cards".
//
// Source check only: the app cannot be launched here, so this test proves
// the logging exists in the source, not the on-screen behaviour. The logging
// is there so the owner's NEXT real click answers, from the saved log:
//   - 'toast.received'  : every overlay window that received the broadcast
//                         'new-notification' event, the position the message
//                         was addressed to, and the Rust-side request id.
//   - 'toast.listed'    : each card a window actually draws, with its toast id
//                         and the same request id.
// One click on one card should give three 'toast.received' lines (an overlay
// window exists for each of the three positions) but exactly ONE
// 'toast.listed'. Anything else localises the duplication:
//   two 'toast.listed' with different labels -> two windows showing it;
//   two with the same label                  -> the window drew it twice
//                                               (or two app copies run);
//   two 'toast.received' with two request ids-> the Rust command ran twice.
const overlay = readFileSync(new URL('../src/components/overlays/ToastOverlay.jsx', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
const router = readFileSync(new URL('../src/components/overlays/OverlayRouter.jsx', import.meta.url), 'utf8');

function section(source, start, end) {
  const from = source.indexOf(start);
  assert.ok(from !== -1, `start marker not found: ${start}`);
  const to = source.indexOf(end, from);
  assert.ok(to > from, `end marker not found: ${end}`);
  return source.slice(from, to);
}

test('ToastOverlay logs every new-notification receipt, before the position filter', () => {
  assert.match(overlay, /import \{ event \} from '[./]+lib\/logging\/logger'/,
    'ToastOverlay must use the capped structured logger');

  const handler = section(
    overlay,
    "subs.push(listen('new-notification', (e) => {",
    "subs.push(listen('expire-notification'"
  );
  const received = handler.indexOf("event('toast.received'");
  const filter = handler.indexOf('if (notifPos !== position) return;');
  assert.ok(received !== -1, "missing the toast.received log line");
  assert.ok(filter > received, 'toast.received must be logged BEFORE the position filter, so ignored broadcasts are visible too');

  const line = handler.slice(received, handler.indexOf("}, { source: 'frontend' });", received));
  const logged = ['label', 'position', 'to', 'request_id'];
  for (const key of logged) {
    assert.ok(line.includes(key), `toast.received payload must include ${key}`);
  }
});

test('ToastOverlay logs each card it actually displays, with the request id', () => {
  const promote = section(
    overlay,
    "const next = queue[0];",
    "}, [visibleToasts.length, queue]);"
  );
  const line = section(promote, "event('toast.listed'", "}, { source: 'frontend' });");
  for (const key of ['label', 'position', 'toast_id', 'request_id']) {
    assert.ok(line.includes(key), `toast.listed payload must include ${key}`);
  }
  // The received request id must survive onto the queued toast so both log
  // lines can be matched against each other.
  const queued = section(overlay, 'const newNotif = {', 'createdAt: Date.now()');
  assert.match(queued, /requestId:\s*e\.payload\?\.id/);
});

test('the Rust backend still emits new-notification exactly once per command', () => {
  assert.equal((main.match(/emit\("new-notification"/g) || []).length, 1,
    'main.rs must contain exactly one new-notification emit (one Rust command run = one broadcast)');
  const notify = section(main, 'async fn show_notification(', 'fn get_platform_info');
  assert.match(notify, /from_millis\(150\)/);
});

test('only the overlay windows render notification cards (route table)', () => {
  const table = section(router, 'const LABEL_TO_POS = {', '\n}');
  for (const label of ["'overlay-tr'", "'overlay-tl'", "'overlay-tc'"]) {
    assert.ok(table.includes(label), `route table must map ${label}`);
  }
  assert.match(router, /if \(LABEL_TO_POS\[label\]\) \{\s*\n\s*return <ToastOverlay position=\{LABEL_TO_POS\[label\]\} \/>/);
});
