#!/usr/bin/env bash
# Run the app's Rust tests inside the dedicated kiedas-orbiter build box, gently (4 CPUs max, lowest priority).
# Uses its own build folder (src-tauri/target-box) so leftovers built on the host (newer glibc) can never break it.
#
# Usage:
#   scripts/headless/rust-tests.sh --warm         # one-time slow build, no tests run (do this when away from the machine)
#   scripts/headless/rust-tests.sh [test-name]    # run all Rust tests, or only tests whose name contains test-name
# Log: ~/.cache/claude-tmp/rust-tests.log  (read it before claiming anything passed or failed)
# Launch from an agent with: nohup scripts/headless/rust-tests.sh ... < /dev/null > /dev/null 2>&1 &
set -u

# Keep job scratch files on disk and refuse to add work when RAM-backed /tmp is full.
if [ "${ALLOW_BIG_TMP:-}" != 1 ]; then
  job_tmp_limit_mb=${JOB_TMP_LIMIT_MB:-4096}
  if ! [[ "$job_tmp_limit_mb" =~ ^[0-9]+$ ]]; then
    echo "rust-tests.sh: JOB_TMP_LIMIT_MB must be a whole number of MB." >&2
    exit 3
  fi
  # Count only this user's files; unreadable system folders do not invalidate the total.
  if ! job_tmp_usage=$(timeout 20 bash -c '
    (find /tmp -xdev -user "$(id -un)" -type f -printf "%s\n" 2>/dev/null || :) |
      awk "{s+=\$1} END {print int(s/1048576)}"
  '); then
    echo "rust-tests.sh: could not measure /tmp within 20 seconds; stopping before starting work." >&2
    exit 3
  fi
  read -r job_tmp_size_mb _ <<< "$job_tmp_usage"
  if ! [[ "$job_tmp_size_mb" =~ ^[0-9]+$ ]]; then
    echo "rust-tests.sh: could not read the size of /tmp; stopping before starting work." >&2
    exit 3
  fi
  if (( 10#$job_tmp_size_mb > 10#$job_tmp_limit_mb )); then
    echo "rust-tests.sh: /tmp is $job_tmp_size_mb MB, above the $job_tmp_limit_mb MB limit. Stopping to protect memory. ALLOW_BIG_TMP=1 skips this check." >&2
    exit 3
  fi
fi

job_tmp_created=""
case "$(realpath -m -- "${TMPDIR:-/tmp}")" in
  /tmp|/tmp/*|/dev/shm|/dev/shm/*)
    TMPDIR="$HOME/.cache/claude-tmp/jobtmp/rust-tests.sh-$$"
    mkdir -p -- "$TMPDIR" || exit 1
    job_tmp_created=$TMPDIR
    ;;
esac
export TMPDIR
cleanup_job_tmp() {
  if [ -n "$job_tmp_created" ] && [ "${KEEP_JOB_TMP:-}" != 1 ]; then
    rm -rf -- "$job_tmp_created"
  fi
}
trap cleanup_job_tmp EXIT
LOG="$HOME/.cache/claude-tmp/rust-tests.log"
mkdir -p "$(dirname "$LOG")"
APP="$HOME/kiedas-orbiter/.preview-work/stage4-command-center"

if [ "${1:-}" = "--warm" ]; then
  CARGO_ARGS="test --features preview --no-run"
  LIMIT=3300
else
  CARGO_ARGS="test --features preview -- ${1:-}"
  LIMIT=1700
fi

{
  echo "=== $(date -Is) rust-tests: cargo $CARGO_ARGS"
  timeout "$LIMIT" distrobox enter kiedas-orbiter -- bash -lc \
    "export TMPDIR=${TMPDIR@Q}; cd $APP/src-tauri && CARGO_BUILD_JOBS=4 CARGO_TARGET_DIR=target-box nice -n 19 cargo $CARGO_ARGS 2>&1"
  code=$?
  echo "=== $(date -Is) exit code $code"
} >> "$LOG" 2>&1
tail -n 25 "$LOG" | grep -E "^(test result|running|error|=== |failures:|test .* FAILED)" | tail -n 12
exit 0
