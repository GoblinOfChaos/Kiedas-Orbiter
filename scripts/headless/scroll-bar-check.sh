#!/usr/bin/env bash
# Hidden check (TASK-163): every box that scrolls in the main window must draw the slim themed bar
# (8 px, or 12 px inside the main area), never the plain default bar (about 15 px).
# Usage: scripts/headless/scroll-bar-check.sh ["Screen1,Inventory>RESOURCES,..."]   (default: main screens, 1100 px wide)
# Prints one line per scrolling box; exits 1 and says FAIL if any bar is thicker than 12 px.
cd "$(dirname "$0")/../.." || exit 1
SCREENS="${1:-Dashboard,Inventory>RESOURCES,Inventory>RAILJACK,Mastery,Mods,Foundry,Relics,Relic Planner,Farming Targets,Market,Rivens,History,Settings}"
OUT=$(SHOT_WIDTH="${SHOT_WIDTH:-1100}" SCROLL_SCAN=1 scripts/headless/verify.sh --screens "$SCREENS" 2>&1)
printf '%s\n' "$OUT" | grep -E "^-- |eval =>" | cut -c1-600
BAD=$(printf '%s\n' "$OUT" | grep -E "eval =>" | grep -oE "[a-z0-9.\[\]_:/-]+ hbar=(1[3-9]|[2-9][0-9])|[a-z0-9.\[\]_:/-]+ vbar=(1[3-9]|[2-9][0-9])" | sort -u)
if [ -n "$BAD" ]; then echo "FAIL: scrolling boxes still drawing the plain default bar:"; echo "$BAD"; exit 1; fi
echo "PASS: no scrolling box draws the plain default bar"
