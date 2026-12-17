#!/usr/bin/env bash
# One-step "check my work": starts the headless screens, opens chosen screens, runs chosen UI tests, optional Rust tests.
# Prints a short summary. Nothing is written to the real data folder. Stops the server when done.
#
# Usage: scripts/headless/verify.sh [--online] [--screens "Dashboard,Inventory,Settings"] [--tests "tests/ui/a.test.mjs tests/ui/b.test.mjs"]
#                                   [--rust [test-name]] [--emit 'event={"json":1}'] [--out /dir]
#   --online   read-only internet (live Dashboard, pictures); this is now the DEFAULT. --offline turns it off
#   --screens  sidebar names to open (default Dashboard,Inventory,Settings); a screenshot is saved for each
#   --tests    named node test files (run one by one, 180 s limit each); never a whole folder
#   --rust     also run the Rust tests in the build box (needs a warmed build: rust-tests.sh --warm)
#   --emit     play a game event on the first screen and print what the app asked the Rust side to do
set -u

# Keep job scratch files on disk and refuse to add work when RAM-backed /tmp is full.
if [ "${ALLOW_BIG_TMP:-}" != 1 ]; then
  job_tmp_limit_mb=${JOB_TMP_LIMIT_MB:-4096}
  if ! [[ "$job_tmp_limit_mb" =~ ^[0-9]+$ ]]; then
    echo "verify.sh: JOB_TMP_LIMIT_MB must be a whole number of MB." >&2
    exit 3
  fi
  # Count only this user's files; unreadable system folders do not invalidate the total.
  if ! job_tmp_usage=$(timeout 20 bash -c '
    (find /tmp -xdev -user "$(id -un)" -type f -printf "%s\n" 2>/dev/null || :) |
      awk "{s+=\$1} END {print int(s/1048576)}"
  '); then
    echo "verify.sh: could not measure /tmp within 20 seconds; stopping before starting work." >&2
    exit 3
  fi
  read -r job_tmp_size_mb _ <<< "$job_tmp_usage"
  if ! [[ "$job_tmp_size_mb" =~ ^[0-9]+$ ]]; then
    echo "verify.sh: could not read the size of /tmp; stopping before starting work." >&2
    exit 3
  fi
  if (( 10#$job_tmp_size_mb > 10#$job_tmp_limit_mb )); then
    echo "verify.sh: /tmp is $job_tmp_size_mb MB, above the $job_tmp_limit_mb MB limit. Stopping to protect memory. ALLOW_BIG_TMP=1 skips this check." >&2
    exit 3
  fi
fi

job_tmp_created=""
case "$(realpath -m -- "${TMPDIR:-/tmp}")" in
  /tmp|/tmp/*|/dev/shm|/dev/shm/*)
    TMPDIR="$HOME/.cache/claude-tmp/jobtmp/verify.sh-$$"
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
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$(cd "$HERE/../.." && pwd)"
TMP="$HOME/.cache/claude-tmp"
OUT="$TMP/hl"
SCREENS="Dashboard,Inventory,Settings"
TESTS=""
RUST=0
RUSTFILTER=""
EMIT=""
ONLINE=1
while [ $# -gt 0 ]; do
  case "$1" in
    --online) ONLINE=1 ;;
    --offline) ONLINE=0 ;;
    --screens) SCREENS="$2"; shift ;;
    --tests) TESTS="$2"; shift ;;
    --rust) RUST=1; if [ $# -gt 1 ] && [ "${2#--}" = "$2" ]; then RUSTFILTER="$2"; shift; fi ;;
    --emit) EMIT="$2"; shift ;;
    --out) OUT="$2"; shift ;;
  esac
  shift
done
mkdir -p "$OUT" "$TMP"
cd "$APP" || exit 1

rm -f "$TMP/headless-ui.log" "$TMP/headless-events.jsonl"
if [ "$ONLINE" = 1 ]; then export HEADLESS_ONLINE=1; fi
nohup nice -n 19 node scripts/headless/serve.mjs < /dev/null > "$TMP/headless-serve.out" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null; cleanup_job_tmp' EXIT
for i in $(seq 1 30); do curl -sf -o /dev/null http://127.0.0.1:1431/__calls && break; sleep 1; done
curl -sf -o /dev/null http://127.0.0.1:1431/__calls || { echo "SERVER DID NOT START"; cat "$TMP/headless-serve.out"; exit 1; }
sleep 3

echo "== screens (online=$ONLINE)"
FIRST=1
IFS="${SCREEN_SEP:-,}" read -ra LIST <<< "$SCREENS"   # SCREEN_SEP: task 165, for screen names that contain a comma
for s in "${LIST[@]}"; do
  EXTRA=()
  if [ "$FIRST" = 1 ] && [ -n "$EMIT" ]; then EXTRA=(--emit "$EMIT" --calls 1); fi
  FIRST=0
  echo "-- $s"
  # "Inventory>Resources" clicks the sidebar item, then the tab named after the ">" (more ">" parts click in order).
  CLICKS=(); IFS='>' read -ra PARTS <<< "$s"; for p in "${PARTS[@]}"; do CLICKS+=(--click "$p"); done
  PIC="${s//>/-}"
  EVALJS="(document.querySelector('h1,h2')||{}).innerText"
  # SCROLL_SCAN=1 prints every scrolling box with the thickness of its scroll bar (see scroll-scan.js).
  if [ "${SCROLL_SCAN:-0}" = 1 ]; then EVALJS="$(cat scripts/headless/scroll-scan.js)"; fi
  # task 165: SHOT_ARGS_FILE = a file with one extra shot argument per line (for example --url, --pre, --emit)
  XA=(); [ -n "${SHOT_ARGS_FILE:-}" ] && mapfile -t XA < "$SHOT_ARGS_FILE"
  timeout 100 nice -n 19 node scripts/headless/shot.mjs "$OUT/$PIC.png" --wait 12000 ${SHOT_WIDTH:+--width "$SHOT_WIDTH"} "${CLICKS[@]}" \
    --eval "${SHOT_EVAL:-$EVALJS}" "${EXTRA[@]}" "${XA[@]}" 2>&1 | grep -v "^saved" | sed 's/^/   /'
  echo "   picture: $OUT/$PIC.png"
done
echo "== stand-in log: unanswered requests = $(grep -c UNANSWERED "$TMP/headless-ui.log" 2>/dev/null | head -1), real errors = $(grep ' ERROR ' "$TMP/headless-ui.log" 2>/dev/null | grep -vc 'offline (headless' | head -1) (offline refusals are expected without --online)"
grep -E "UNANSWERED| ERROR " "$TMP/headless-ui.log" 2>/dev/null | grep -v 'offline (headless' | cut -c1-160 | sort | uniq -c | head -8
kill $SERVER 2>/dev/null

if [ -n "$TESTS" ]; then
  echo "== UI tests"
  for t in $TESTS; do
    echo "-- $t"
    timeout 180 nice -n 19 node --test "$t" 2>&1 | grep -E "^ℹ (tests|pass|fail)|✖" | sed 's/^/   /'
  done
fi

if [ "$RUST" = 1 ]; then
  echo "== Rust tests"
  "$HERE/rust-tests.sh" $RUSTFILTER
fi
echo "== done"
