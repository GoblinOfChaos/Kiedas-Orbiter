#!/usr/bin/env bash
# Hidden KDE Wayland check (TASK-113). Starts a private KWin virtual screen at 1920x1080 (with its
# own XWayland and its own message bus), shows a known reward picture with four planted rarity
# icons on it, then runs the app's real capture routes (whole-screen via xcap Monitor, window grab
# via xcap Window, and a stand-in strip measurement), matches the icons with the app's own code and
# writes per-route timings to OUT/table.txt. Nothing appears on the real screen: the session is
# virtual and DISPLAY/XAUTHORITY/WAYLAND_DISPLAY of the real desktop are removed before start.
# Everything started here is stopped at the end, including an interrupted run.
# Needs the tool built first: build-in-box.sh (no build happens here).
# Run on the HOST (not in the box); normally via run-all.sh:
#   bash scripts/headless/kwin-capture/run-private-session.sh [OUT_DIR]
# Log: OUT_DIR/session.log, table: OUT_DIR/table.txt (default OUT ~ ~/.cache/claude-tmp/kwin-capture-out)
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=${1:-$HOME/.cache/claude-tmp/kwin-capture-out}
BIN=$HOME/.cache/claude-tmp/kwin-capture-target/release/kwin-capture
mkdir -p "$OUT"
RT=/run/user/$(id -u)/t113
mkdir -p "$RT" && chmod 700 "$RT"
# Stops every process still attached to the private runtime folder. Also runs if this script is
# interrupted (only looks at that folder, so the real desktop's kwin_wayland / portals / ksecretd
# are never touched or counted).
cleanup_private() {
  local d
  for d in /proc/[0-9]*; do
    if tr '\0' '\n' 2>/dev/null < "$d/environ" | grep -qx "XDG_RUNTIME_DIR=$RT"; then
      echo "CLEANUP stopping leftover pid ${d#/proc/} ($(cat "$d/comm" 2>/dev/null))"; kill "${d#/proc/}" 2>/dev/null
    fi
  done
}
trap 'cleanup_private; exit 130' INT TERM
rm -f "$OUT"/reward-fixture.png "$OUT"/cap-*.png "$OUT"/route-*.log "$OUT"/fixture.log \
      "$OUT"/picture.log "$OUT"/table.txt "$OUT"/inner.done "$OUT"/kwin.log
[ -x "$BIN" ] || { echo "missing $BIN (run build-in-box.sh first)"; exit 2; }
# (XDG_RUNTIME_DIR=$RT is given ONLY to the private session below, never exported here, so the
#  cleanup at the end can tell the private session's processes from this script's own.)
export XDG_SESSION_TYPE=wayland XDG_CURRENT_DESKTOP=KDE HERE OUT BIN
# WAYLAND_DISPLAY and QT_QPA_PLATFORM are set for the private bus BEFORE it starts:
# xdg-desktop-portal-kde crashed on start without them, and then no Screenshot portal
# service existed at all (2026-11-11 finding, kept from the previous version).
# The private session must never see the real desktop: remove every real-display variable.
timeout 150 env -u DISPLAY -u XAUTHORITY XDG_RUNTIME_DIR="$RT" WAYLAND_DISPLAY=t113w QT_QPA_PLATFORM=wayland dbus-run-session -- bash -c '
  env -u WAYLAND_DISPLAY kwin_wayland --virtual --xwayland --socket t113w --width 1920 --height 1080 --no-lockscreen "$HERE/inner-steps.sh" > "$OUT/kwin.log" 2>&1 &
  KPID=$!
  for i in $(seq 1 120); do [ -f "$OUT/inner.done" ] && break; sleep 0.5; done
  echo "PRIVATE-SCREEN inner_done=$([ -f "$OUT/inner.done" ] && echo yes || echo no)"
  kill $KPID 2>/dev/null; sleep 2; kill -9 $KPID 2>/dev/null
  echo "PRIVATE-SCREEN stopped"
' < /dev/null > "$OUT/session.log" 2>&1
# Cleanup: stop anything still attached to this test's private runtime folder (helper services the
# private bus started, e.g. its portal helpers).
cleanup_private
sleep 1
# (written to a file, not a pipe: helper services started by the private bus can hold a pipe open)
grep -v "dbus-daemon\|xdg-desktop-portal\|^$" "$OUT/session.log"
echo "--- captured pictures ---"
CONV=$(command -v magick || command -v convert)
for f in "$OUT"/cap-*.png; do
  [ -e "$f" ] && "$CONV" identify -format "$(basename "$f") %wx%h mean=%[fx:mean]\n" "$f" 2>/dev/null
done
echo "--- leftover test processes (processes still attached to the private runtime folder; should be none) ---"
LEFT=$(for d in /proc/[0-9]*; do tr '\0' '\n' 2>/dev/null < "$d/environ" | grep -qx "XDG_RUNTIME_DIR=$RT" && echo "${d#/proc/} $(cat "$d/comm" 2>/dev/null)"; done)
if [ -z "$LEFT" ]; then echo none; else echo "$LEFT"; fi
echo "--- stray screenshot files in Pictures from the last 10 minutes (should be none) ---"
find "$HOME/Pictures" -maxdepth 1 -name "Screenshot_*" -mmin -10 | grep . || echo none
