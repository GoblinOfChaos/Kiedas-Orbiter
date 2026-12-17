#!/usr/bin/env bash
# Runs the scheduled data check from the home connection (the official server refuses GitHub's machines)
# and opens one issue on GitHub when there are findings that were not already reported.
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DATA="${DATA_CHECK_HOME:-$HOME/.local/share/kiedas-orbiter-data-check}"
REPO="GoblinOfChaos/Kiedas-Orbiter"
mkdir -p "$DATA"
cd "$ROOT" || exit 2
nice -n 19 ionice -c3 node scripts/updater/scheduled-check.mjs --state-dir "$DATA/state" --work "$DATA/work" --out "$DATA/report.md" ${FORCE:+--force} < /dev/null
code=$?
if [ "$code" = 0 ]; then
  gh label create data-check --repo "$REPO" --description "Scheduled data check findings" --color 0e8a16 2>/dev/null || true
  gh issue create --repo "$REPO" --label data-check --title "Data check $(date -u +%F) (home run)" --body-file "$DATA/report.md" < /dev/null
elif [ "$code" != 3 ]; then
  exit "$code"
fi
