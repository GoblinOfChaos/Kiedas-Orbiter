import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source checks only: this job forbids building or starting the Rust app.
const reader = readFileSync(new URL('../../src-tauri/src/mem_reader.rs', import.meta.url), 'utf8');
const linuxReader = reader.split('#[cfg(target_os = "linux")]')[1]
  .split('#[cfg(target_os = "windows")]')[0];
const watcher = readFileSync(new URL('../../src-tauri/src/log_scanner.rs', import.meta.url), 'utf8');
const logger = readFileSync(new URL('../../src-tauri/src/logger.rs', import.meta.url), 'utf8');

test('Linux memory open failure saves the original OS error and process path before returning its usual reason', () => {
  assert.match(linuxReader, /let path = format!\("\/proc\/\{pid\}\/mem"\)/);
  const failure = linuxReader.match(/fs::File::open\(&path\)\.map_err\(\|([a-zA-Z_]\w*)\|\s*\{([\s\S]*?)\}\)\?/);
  assert.ok(failure, 'the failed open must keep its error instead of discarding it');
  const [, errorName, body] = failure;
  assert.notEqual(errorName, '_', 'the original OS error must be available');
  assert.match(body, new RegExp(
    'crate::logger::log_message\\(&format!\\(\\s*"\\[MEMORY WATCHER\\] open_mem_failed pid=\\{pid\\} path=\\{path\\}: \\{' + errorName + '\\}"\\s*\\)\\);'
  ), 'the saved message must contain the failed process number, path, and OS explanation');
  assert.match(body, /"open_mem_failed"\s*$/, 'keep the existing failure reason for recovery');
  assert.match(logger, /pub fn log_message\(message: &str\)[\s\S]*?writeln!\(file, "\{line\}"\)/,
    'the diagnostic must use the existing disk logger');
});

test('the existing read-failure recovery still logs, forgets the process, and retries', () => {
  const recovery = watcher.match(/if let Err\(e\) = crate::mem_reader::read_ring_buffer\(pid, &offsets, &mut raw\) \{([\s\S]*?)\n            \}/)?.[1];
  assert.ok(recovery);
  assert.match(recovery, /crate::logger::log_to_disk\(&app_inner, &format!\(\s*"\[MEMORY WATCHER\] Read error \(\{:\?\}\), retrying\.\.\.", e/);
  for (const reset of [
    'validated = false;',
    'ever_hooked = false;',
    'discovery_attempts = 0;',
    'seen_lines.clear();',
    'crate::overlay_utils::stop_focus_watcher();',
    'clear_pid_cache();',
    'std::thread::sleep(std::time::Duration::from_millis(500));',
    'continue;',
  ]) assert.ok(recovery.includes(reset), `recovery still contains ${reset}`);
});
