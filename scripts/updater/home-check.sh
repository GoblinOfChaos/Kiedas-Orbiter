#!/usr/bin/env bash
# Runs the scheduled data check from the home connection (the official server refuses GitHub's machines)
# and opens one issue on GitHub when there are findings that were not already reported.
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DATA="${DATA_CHECK_HOME:-$HOME/.local/share/kiedas-orbiter-data-check}"
REPO="GoblinOfChaos/Kiedas-Orbiter"
mkdir -p "$DATA"
cd "$ROOT" || exit 2
nice -n 19 ionice -c3 node scripts/updater/scheduled-check.mjs --state-dir "$DATA/state" --work "$DATA/work" --out "$DATA/report.md" --feed-out "$DATA/feed" --export-dir "$HOME/.local/share/kiedas-orbiter-preview/data/export" ${FORCE:+--force} < /dev/null
code=$?
if [ "$code" = 0 ]; then
  gh label create data-check --repo "$REPO" --description "Scheduled data check findings" --color 0e8a16 2>/dev/null || true
  gh issue create --repo "$REPO" --label data-check --title "Data check $(date -u +%F) (home run)" --body-file "$DATA/report.md" < /dev/null
elif [ "$code" != 3 ]; then
  exit "$code"
fi

# Publish the prepared data file when it changed since the last successful upload.
if [ -f "$DATA/feed/latest.json" ]; then
  sha="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).sha256)' "$DATA/feed/latest.json")"
  if [ "$sha" != "$(cat "$DATA/published-sha" 2>/dev/null)" ]; then
    gh release view data-feed --repo "$REPO" > /dev/null 2>&1 || gh release create data-feed --repo "$REPO" --title "Prepared game data" --notes "Prepared data file for the app. Replaced automatically; do not edit." --prerelease < /dev/null || exit 4
    # The data file goes up first and the note last, so the app never sees a note without its file.
    gh release upload data-feed "$DATA/feed/updater-unsorted.json" --repo "$REPO" --clobber < /dev/null \
      && gh release upload data-feed "$DATA/feed/latest.json" --repo "$REPO" --clobber < /dev/null \
      && printf '%s' "$sha" > "$DATA/published-sha" || exit 4
  fi
fi
