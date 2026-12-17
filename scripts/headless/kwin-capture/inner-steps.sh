#!/usr/bin/env bash
# Runs INSIDE the private KWin session (started by kwin itself, so DISPLAY and WAYLAND_DISPLAY
# point at the private screen only; the real desktop's variables were removed before start).
# Called by run-private-session.sh, driven by run-all.sh. Needs: HERE OUT BIN exported.
#
# Steps: build the known reward picture (1920x1080, four rarity icons planted at the app's own
# 1080p slot centres, exactly like real-app-check.mjs overlay-log does), show it on the private
# screen, then run the app's real capture routes on it, then run the app's own icon matching
# (ported verbatim into the tool) on every captured picture. One table row per route is
# appended to $OUT/table.txt; run-all.sh prints the finished table.
set -u
echo "INNER display=${DISPLAY:-unset} wayland=${WAYLAND_DISPLAY:-unset} session_type=${XDG_SESSION_TYPE:-unset}"
TABLE="$OUT/table.txt"; : > "$TABLE"
finish() { touch "$OUT/inner.done"; exit "${1:-0}"; }
trap 'touch "$OUT/inner.done"' INT TERM

# ── The known reward picture: dark background + 4 planted rarity icons ──────────
# The app root is THREE folders up from this rig (rig: <root>/scripts/headless/kwin-capture/),
# so the icons live at <app root>/src-tauri/data/assets/ocr/ — the same files the app embeds.
ASSETS="$HERE/../../../src-tauri/data/assets/ocr"
CONV=$(command -v magick || command -v convert || true)
if [ -z "$CONV" ]; then printf 'fixture\t0\t-\t-\tFAIL magick/convert not found\n' >> "$TABLE"; finish 1; fi
for f in rarity_rare rarity_uncommon rarity_common; do
  if [ ! -f "$ASSETS/$f.png" ]; then
    echo "FIXTURE FAIL missing icon file, tried: $ASSETS/$f.png"
    printf 'fixture\t0\t-\t-\tFAIL missing %s (tried: %s/%s.png)\n' "$f" "$ASSETS" "$f" >> "$TABLE"
    finish 1
  fi
done
echo "FIXTURE icon folder ok: $ASSETS"
FIX="$OUT/reward-fixture.png"
# Slot centres at 1920x1080 (CENTERS_1080P 0/2/4/6), y=478; icons at native size, so the
# app's templates match at scale 1.00 — the same planting geometry real-app-check.mjs uses.
FIX_OK=1
"$CONV" -size 1920x1080 xc:'#1e1e1e' "$FIX" 2> "$OUT/fixture.log" || FIX_OK=0
for slot in 595:rarity_common 838:rarity_uncommon 1080:rarity_rare 1323:rarity_common; do
  [ "$FIX_OK" = 1 ] || break
  cx=${slot%%:*} icon=${slot#*:}
  "$CONV" "$FIX" "$ASSETS/$icon.png" -gravity center -geometry "+$((cx-960))+$((478-540))" -composite "$FIX" 2>> "$OUT/fixture.log" || FIX_OK=0
done
if [ "$FIX_OK" != 1 ]; then
  echo 'FIXTURE FAIL: fixture build failed (see fixture.log in OUT_DIR)'
  printf 'fixture\t0\t-\t-\tFAIL fixture build failed (see fixture.log)\n' >> "$TABLE"; finish 1
fi
printf 'FIXTURE %s planted=4 icons=595:rarity_common 838:rarity_uncommon 1080:rarity_rare 1323:rarity_common (PLANTED icons, not a real game screen)\n' \
  "$("$CONV" identify -format %wx%h "$FIX" 2>/dev/null || echo unknown)"

# ── Show it as an X11 window on the private screen (the way a Proton game appears under XWayland) ──
QT_QPA_PLATFORM=xcb timeout 75 /usr/bin/python3 "$HERE/show_picture.py" "$FIX" 60 > "$OUT/picture.log" 2>&1 &
VPID=$!
sleep 8
echo "ROUTE-NOTE grim=$(command -v grim || echo absent) (the app tries grim first on Wayland; absent here, so xcap Monitor::capture_image is the app's whole-screen route)"

add_row() { # LOGFILE ROUTE-NAME [EXPECTED-XCAP-ROUTE] -> one line in $TABLE: name \t ms \t size \t icons \t status
  # With an expected route (whole-screen/strip rows), the observed route from the MEASURE line
  # goes into the row text, and the row FAILS loudly if the observed route is not the portal —
  # a fallback must never look like a pass.
  local log="$1" name="$2" want="${3:-}" m ms size icons found obs
  m=$(grep -m1 '^MEASURE ' "$log" 2>/dev/null || true)
  if [ -z "$m" ] || [[ "$m" == *FAILED* ]]; then
    local reason="${m:-no MEASURE line in log}"; reason=${reason:0:200}
    printf '%s\t0\t-\t-\tCAPTURE FAIL %s\n' "$name" "$reason" >> "$TABLE"
    return 1
  fi
  ms=$(grep -o ' ms=[0-9]*' <<< "$m" | head -1 | tr -dc '0-9')
  size=$(grep -o ' size=[0-9]*x[0-9]*' <<< "$m" | head -1 | tr -dc '0-9x')
  icons=$(grep -m1 -o 'slots=-\?[0-9]*' "$log" || true)
  obs=$(grep -o ' observed_route=[^ ]*' <<< "$m" | head -1 | cut -d= -f2- || true)
  status=OK
  case "$icons" in
    slots=4) found=4 ;;
    "") status="MATCH FAIL $(grep -m1 '^MATCH FAILED' "$log" | cut -c1-160)"; found=- ;;
    *) found=${icons#slots=}; status="MISMATCH (planted=4, match found $found)" ;;
  esac
  if [ -n "$want" ]; then
    name="$name [observed=${obs:-none}]"
    if [ "$obs" != "$want" ]; then
      status="ROUTE FAIL: observed ${obs:-none}, expected $want (a fallback must never look like a pass)"
      found=-; ms=${ms:-0}; size=${size:--}
    fi
  fi
  printf '%s\t%s\t%s\t%s\t%s\n' "$name" "$ms" "$size" "$found" "$status" >> "$TABLE"
}

# ── (a) whole-screen: the app's own route on Wayland = capture_monitor_image -> xcap Monitor::capture_image ──
echo '--- (a) whole-screen capture: app route xcap Monitor::capture_image (KDE screenshot portal behind xcap 0.4.1) ---'
TASK113_ROUTE_TRACE="$OUT/route-whole.trace"; : > "$TASK113_ROUTE_TRACE"; export TASK113_ROUTE_TRACE
"$BIN" monitor "$OUT/cap-whole.png" 3 < /dev/null 2>&1 | tee "$OUT/route-whole.log"
"$BIN" match "$OUT/cap-whole.png" < /dev/null 2>&1 | tee -a "$OUT/route-whole.log"
add_row "$OUT/route-whole.log" '1 whole-screen xcap_Monitor_capture_image (Wayland portal route)' 'org.freedesktop.portal.Screenshot'

# ── (b) window-grab: the app's fallback route xcap Window::capture_image ─────────────────────────
echo '--- (b) window-grab capture: app route xcap Window::capture_image (fallback) ---'
TASK113_ROUTE_TRACE="$OUT/route-window.trace"; : > "$TASK113_ROUTE_TRACE"; export TASK113_ROUTE_TRACE
"$BIN" window "$OUT/cap-window.png" 3 reward-fixture < /dev/null 2>&1 | tee "$OUT/route-window.log"
"$BIN" match "$OUT/cap-window.png" < /dev/null 2>&1 | tee -a "$OUT/route-window.log"
add_row "$OUT/route-window.log" '2 window-grab xcap_Window_capture_image (fallback route)'

# ── (c) STAND-IN strip measurement: whole-screen capture + crop of the reward row ────────────────
echo '--- (c) strip: STAND-IN whole-screen capture + crop of the reward row (NOT the app'"'"'s old strip capture) ---'
TASK113_ROUTE_TRACE="$OUT/route-strip.trace"; : > "$TASK113_ROUTE_TRACE"; export TASK113_ROUTE_TRACE
"$BIN" strip "$OUT/cap-strip.png" 3 < /dev/null 2>&1 | tee "$OUT/route-strip.log"
"$BIN" match "$OUT/cap-strip.png" 1.0 1.0 strip < /dev/null 2>&1 | tee -a "$OUT/route-strip.log"
add_row "$OUT/route-strip.log" '3 strip = whole-screen + crop (STAND-IN, different from app'"'"'s old strip)' 'org.freedesktop.portal.Screenshot'

# ── Informational only: the X11-path whole-screen variant (expected to fail; not an app route
#    on Wayland). Kept out of the table, logged so its failure cannot hide or pretend. ──
echo '--- info (not a route): whole-screen with XDG_SESSION_TYPE unset (xcap X11 path) ---'
env -u XDG_SESSION_TYPE -u TASK113_ROUTE_TRACE timeout 60 "$BIN" monitor "$OUT/cap-x11.png" 3 < /dev/null 2>&1 | tee "$OUT/route-x11.log" || true
grep -m1 '^MEASURE \|^RESULT ' "$OUT/route-x11.log" || echo 'INFO no result line (x11 path failed before any result)'

kill $VPID 2>/dev/null
touch "$OUT/inner.done"
