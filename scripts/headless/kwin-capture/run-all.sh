#!/usr/bin/env bash
# TASK-113: the ONE named command for the hidden KDE Wayland capture check.
#
# Usage (from the repo root, on the host):
#   bash scripts/headless/kwin-capture/run-all.sh [OUT_DIR]
#
# It (self-enforced under timeout 178 s, nice -n 19):
#   1. starts a private KDE Wayland session at 1920x1080 (kwin_wayland --virtual on its own
#      message bus, own XWayland; no X server, no real display, no privileges; nothing appears
#      on the real screen — DISPLAY/XAUTHORITY/WAYLAND_DISPLAY are removed before start),
#   2. shows a known reward picture with 4 planted rarity icons (the app's own rarity PNGs at
#      the app's own 1080p slot centres, same geometry as real-app-check.mjs overlay-log),
#   3. runs (a) the app's whole-screen capture (xcap Monitor::capture_image, the KDE
#      screenshot-portal route), (b) the app's window-grab capture (xcap Window::capture_image),
#      (c) a STAND-IN strip measurement = whole-screen capture + crop of the reward row, which
#      is NOT the app's old strip capture (that was reverted in TASK-112),
#   4. runs the app's own icon matching (ported verbatim from src-tauri/src/ocr.rs) on each
#      captured picture,
#   5. prints ONE table (route, ms, picture size, icons found) and writes everything to
#      OUT_DIR/session.log + OUT_DIR/table.txt.
#
# The heavy build is NOT done here (no builds in this step): the owner's assistant runs
# scripts/headless/kwin-capture/build-in-box.sh once before this command.
set -u
# Self-wrap: make sure the whole check runs under `timeout 178` and `nice -n 19` no matter how
# the owner's assistant invokes it.
if [ "${T113_WRAPPED:-0}" != 1 ]; then
  exec env T113_WRAPPED=1 nice -n 19 timeout 178 bash "$0" "$@"
fi
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=${1:-$HOME/.cache/claude-tmp/kwin-capture-out}
bash "$HERE/run-private-session.sh" "$OUT" || echo "WARNING: run-private-session.sh exited non-zero (see $OUT/session.log)"
echo
echo "============== CAPTURE ROUTE TABLE (private KDE Wayland screen, 1920x1080, 4 planted rarity icons) =============="
if [ -s "$OUT/table.txt" ]; then
  {
    printf 'route\tms\tpicture size\ticons found\tstatus\n'
    cat "$OUT/table.txt"
  } | awk -F'\t' 'BEGIN { OFS="\t" } { printf "%-58s %8s %14s %14s %s\n", $1, $2, $3, $4, $5 }'
else
  echo "TABLE MISSING: no rows were produced (see $OUT/session.log and $OUT/kwin.log)"
fi
echo "=================================================================================================================="
echo
echo "--- inner steps (from kwin.log: fixture, route banners, informational lines) ---"
if [ -f "$OUT/kwin.log" ]; then
  grep -e '^INNER' -e '^FIXTURE' -e '^ROUTE-NOTE' -e '^--- ' -e '^INFO ' "$OUT/kwin.log" || true
  grep -e '^MEASURE ' -e '^MATCH ' -e '^SCORES ' "$OUT/kwin.log" || true
  grep -e 'MEASURE \|MATCH \|SCORES \|STEP ' "$OUT"/route-*.log 2>/dev/null || true
else
  echo "kwin.log missing — the private session may never have started (see $OUT/session.log)"
fi
echo
echo "LIMITS — what this check covers and what it still cannot prove:"
echo "- Covered: the app's whole-screen route (capture_monitor_image -> xcap Monitor::capture_image on a"
echo "  Wayland session type; on KDE xcap 0.4.1 reaches the desktop screenshot portal) and the app's window-grab"
echo "  route (xcap Window::capture_image), on the private virtual KWin screen at 1920x1080 with the app's own"
echo "  icons planted at the app's own slot centres. The strip row measures whole-screen-capture-plus-crop,"
echo "  a DIFFERENT measurement from the app's old strip capture (reverted in TASK-112)."
echo "- Icon counts are of PLANTED rarity icons on a stand-in dark picture, not a real game reward screen."
echo "- The MEASURE 'ms' is the FIRST capture in the process (the app-like cold attempt); ms_best is in the log."
echo "- Not proven here: grim (checked for, absent) and spectacle are not re-run; the real game inside the"
echo "  private screen; multi-monitor, GPU/Proton game windows, real focus handling; whether identical numbers"
echo "  transfer to the real KDE Wayland desktop; and the app's OCR text pipeline beyond icon detection."
echo "- The X11-path whole-screen line in the log is INFORMATION ONLY (it is not a route the app uses on Wayland)."
echo "- The private-session route explanation (portal usage) was verified on the private screen only; it is an"
echo "  inference, not an observation, that the same portal route serves the real desktop."
echo "Log: $OUT/session.log  Table: $OUT/table.txt  Per-route logs: $OUT/route-*.log  Pictures: $OUT/cap-*.png"
# Exit non-zero, loudly, if any route failed: the private-session script's own exit code does not
# reflect capture/match failures, so the table decides here. No status is ever hidden.
if [ ! -s "$OUT/table.txt" ]; then
  echo "FAIL: no table rows were produced"
  exit 1
fi
NOT_OK=$(awk -F'\t' '$5 !~ /^OK/ { n++ } END { print n + 0 }' "$OUT/table.txt")
if [ "$NOT_OK" != 0 ]; then
  echo "FAIL: $NOT_OK of $(( $(wc -l < "$OUT/table.txt") )) route rows did not pass (see the table above)"
  exit 1
fi
echo "PASS: all $(wc -l < "$OUT/table.txt") route rows OK"
exit 0
