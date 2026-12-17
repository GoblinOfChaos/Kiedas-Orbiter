// Task-146Q: the job-limits guard must not split commands at ;, &, | or newline
// marks that sit INSIDE quotes. Quoted text naming delegate-run is only text,
// not a launch. Real launches without '< /dev/null' must stay blocked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = 'scripts/job-limits-guard.py';

// The shapes that are REAL job launches and must stay blocked without < /dev/null.
export const LAUNCH_SHAPES = [
  'delegate-run X',
  'bgjob NAME -- delegate-run X',
  'nice -n 19 delegate-run X',
  'FOO=1 delegate-run X',
  'bash -c "delegate-run X"',
  'a && delegate-run X',
  'a | delegate-run X',
  'echo "a|b" ; delegate-run X',
  `echo "it's" && delegate-run X`,
  'grep "a|b" f | delegate-run X',
];

// Harmless commands whose quoted text names the launcher or holds ;, &, | — must pass.
export const QUOTED_TEXT = [
  'ps aux | grep -E "vibe|run_job|delegate-run codex" | head',
  'pgrep -fa "vibe|delegate-run"',
  "grep -E 'run_job|delegate-run' file",
  'ls x; cat scratchpad/duel2/run_job.sh; pgrep -fa "delegate-run|vibe"',
  'echo "delegate-run && x"',
  'cat .claude/bin/delegate-run',
  "printf '%s\\n' 'todo: delegate-run | plan ; later' >> backlog.md",
];

function run(command) {
  const r = spawnSync('python3', [SCRIPT], {
    cwd: ROOT,
    input: JSON.stringify({ tool_input: { command } }),
    encoding: 'utf8',
  });
  return r.status;
}

test('job-limits guard: quoted pipes and quoted launcher names are allowed', () => {
  for (const command of QUOTED_TEXT) {
    const code = run(command);
    assert.equal(code, 0, `must ALLOW (exit ${code}): ${command}`);
  }
});

test('job-limits guard: real launches without < /dev/null stay blocked', () => {
  for (const command of LAUNCH_SHAPES) {
    const code = run(command);
    assert.equal(code, 2, `must BLOCK (exit ${code}): ${command}`);
  }
});

test('job-limits guard: the same launches pass when < /dev/null is present', () => {
  for (const command of LAUNCH_SHAPES) {
    const code = run(`${command} < /dev/null`);
    assert.equal(code, 0, `must ALLOW with stdin redirect (exit ${code}): ${command}`);
  }
});
