#!/usr/bin/env bash
# Raise one GitHub issue when the watcher has not sent its status note for a day or more.
# Plain facts only: this page is public. No paths, no names of people or tools.
# Env: GH_REPO (owner/name), THRESHOLD_HOURS (default 24), DRY=1 to print and change nothing.
set -euo pipefail

REPO="${GH_REPO:?GH_REPO is required}"
THRESHOLD="${THRESHOLD_HOURS:-24}"
DRY="${DRY:-0}"
STATUS_LABEL="wiki-watch-status"
ALERT_LABEL="wiki-watch"
MARKER='<!-- wiki-watch:watcher-silent -->'

# The standing status note is the one open issue with the status label.
status_json=$(gh issue list --repo "$REPO" --state open --label "$STATUS_LABEL" --json number,updatedAt --limit 5)
count=$(echo "$status_json" | jq 'length')
if [ "$count" -eq 0 ]; then
  echo "No open status note found. Treating this as silent."
  last="never"
  hours=9999
else
  last=$(echo "$status_json" | jq -r 'sort_by(.updatedAt) | last | .updatedAt')
  now_s=$(date -u +%s)
  last_s=$(date -u -d "$last" +%s)
  hours=$(( (now_s - last_s) / 3600 ))
fi
echo "Last status note: $last ($hours hours ago). Limit: $THRESHOLD hours."

if [ "$hours" -lt "$THRESHOLD" ]; then
  echo "The watcher is reporting. Nothing to do."
  exit 0
fi

title="Watcher has gone quiet"
if [ "$hours" -ge 9999 ]; then
  body="The watcher has never sent a status note."
else
  body="The watcher has not sent a status note for $hours hours. Last note: $last (UTC)."
fi
body="$body"$'\n\n'"Nothing changing is a normal status note, so this means the checks may not be running. $MARKER"

# One issue per problem: comment on the open one, otherwise create it. Never closed here.
open_json=$(gh issue list --repo "$REPO" --state open --label "$ALERT_LABEL" --json number,body --limit 200)
existing=$(echo "$open_json" | jq -r --arg m "$MARKER" '[.[] | select(.body | contains($m))] | first | .number // empty')

if [ "$DRY" = "1" ]; then
  if [ -n "$existing" ]; then echo "DRY: would comment on issue $existing: $body"; else echo "DRY: would create issue '$title': $body"; fi
  exit 0
fi

if [ -n "$existing" ]; then
  gh issue comment "$existing" --repo "$REPO" --body "$body"
  echo "Commented on issue $existing."
else
  gh issue create --repo "$REPO" --title "$title" --body "$body" --label "$ALERT_LABEL"
  echo "Created a new issue."
fi
