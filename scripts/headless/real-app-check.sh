#!/usr/bin/env bash
# Run named checks against the REAL deployed app on a hidden screen (see .claude/HEADLESS_UI.md). Run inside the box:
#   distrobox enter kiedas-orbiter -- bash -lc "cd ~/kiedas-orbiter/.preview-work/stage4-command-center && scripts/headless/real-app-check.sh sweep end-key"
# Checks: sweep end-key farming widths resize-all scroll-speed market-tabs prime-resurgence refresh-partial crash-boundary language-reload hotkey memory-read sidebar
# Internet is ON by default (only refresh-partial, riven-ocr, overlay-log and memory-read cut it). Real data is COPIED once into a throwaway folder; your real folder is never written.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$HOME/.cache/claude-tmp/real-app-test"; export T
REAL="$HOME/.local/share/kiedas-orbiter-preview"
D="$T/xdg/kiedas-orbiter-preview"
mkdir -p "$D/data/user" "$T/out" "$T/fb"
# Leftovers from an earlier stopped check are closed first; if something is still held, stop now with a plain message.
. "$HERE/real-app-guard.sh"
guard_cleanup
guard_preflight || exit 3
export KO_TEST_RUN=1
# Full, unfiltered output of every run is kept (newest 15): $T/logs/check-<time>.log
mkdir -p "$T/logs"; LOG="$T/logs/check-$(date +%m%d-%H%M%S).log"; ls -1t "$T"/logs/check-*.log 2>/dev/null | tail -n +16 | xargs -r rm -f
echo "[guard] full output: $LOG"
trap 'guard_cleanup' EXIT
trap 'exit 143' TERM INT HUP
for f in settings.json inventory.json farming-targets.json inventory_history.json; do
  [ -f "$REAL/data/user/$f" ] && cp -u "$REAL/data/user/$f" "$D/data/user/$f"
done
# game data and assets: copied once (about 540 MB), reused afterwards
# cp -rn never overwrites, so files the app changed in the copy stay, and missing ones are filled in
mkdir -p "$D/data/export" "$D/data/assets"
cp -rn "$REAL/data/export/." "$D/data/export/"
cp -rn "$REAL/data/assets/." "$D/data/assets/"
# (2026-11-24, owner's order) No stop when the user's own Preview app or the real game is open.
# refresh-partial: make the saved Warframes file in the THROWAWAY copy 3 days old (the app only refreshes it after 24 h) and cut the internet,
# so the app's startup data refresh must fail that step. Your real data folder is never touched.
for a in "$@"; do
  if [ "$a" = refresh-partial ]; then
    touch -d "3 days ago" "$D/data/export/de/ExportWarframes_en.json"
    export REAL_APP_OFFLINE=1
  fi
done
# REAL_APP_WM=1 starts a small window manager (openbox) on the hidden screen, like a real desktop has.
# (2026-11-24, owner's order) memory-read and sidebar no longer refuse while the real game is open.
for a in "$@"; do
  if [ "$a" = sidebar ]; then
    export REAL_APP_WM=1 REAL_APP_OFFLINE=1
    # The stand-in game itself (process named like the game, log text in memory) is prepared by the memory-read block below, which sidebar shares.
    python3 - "$D/data/user/settings.json" <<'PY'
import json,sys
p=sys.argv[1]
with open(p) as f: d=json.load(f)
d.update(sidebar_side='left', sidebar_width=480, sidebar_hide_on_focus_loss=True, wfm_token='')
with open(p,'w') as f: json.dump(d,f,indent=2)
PY
  fi
done
# riven-ocr: a real in-game Riven screenshot (kept outside the project, in the user's Pictures) is copied into the throwaway folder.
for a in "$@"; do
  if [ "$a" = riven-ocr ]; then
    SRC="$HOME/Pictures/Screenshots/Kiedas Orbiter/Program preview pages/Riven Grader Overlay.png"
    if [ ! -f "$SRC" ]; then echo "riven-ocr: sample screenshot not found: $SRC"; exit 2; fi
    cp "$SRC" "$T/riven-sample.png"
    export REAL_APP_OFFLINE=1
  fi
done
# overlay-log: fake game log (verbatim lines from the real EE.log) in a throwaway folder; the app is told to watch that file.
# The market login in the throwaway settings is blanked and the internet is cut, so nothing can touch your real account.
# Files in the fake-game folder are simply overwritten on each run.
for a in "$@"; do
  if [ "$a" = overlay-log ] || [ "$a" = memory-read ] || [ "$a" = sidebar ] || [ "$a" = reading-banner ]; then
    export REAL_APP_OFFLINE=1
    G="$T/fake-game"; mkdir -p "$G"
    # Verbatim real log lines kept in the project (tests/fixtures/ee-log): the live game log changes every session.
    FX="$HERE/../../tests/fixtures/ee-log"
    cp "$FX/header.txt" "$G/EE.log"
    cp "$FX/picker.txt" "$G/picker.txt"; cp "$FX/rewards.txt" "$G/rewards.txt"; cp "$FX/close.txt" "$G/close.txt"
    : > "$G/mem-cmd"
    echo "0.001 Sys [Info]: this is not a relic line" > "$G/noise.txt"
    ln -sf "$(command -v python3)" "$G/Warframe.x64.exe"
    python3 - "$D/data/user/settings.json" "$G/EE.log" "$a" <<'PY'
import json,sys
p,ee,mode=sys.argv[1],sys.argv[2],sys.argv[3]
d=json.load(open(p))
d.update({"use_ee_log":mode=="overlay-log","ee_log_path":ee,"fissure_overlay_enabled":True,"wfm_token":""})
json.dump(d,open(p,"w"),indent=2)
PY
    if [ "$a" = reading-banner ]; then
      # The game "updated": its log names a newer version than the last one the app read successfully.
      echo "0.075 Sys [Diag]: Build Label: 2026.12.16.14.24 Retail Windows x64 [Stripped]" > "$G/EE.log.new"
      cat "$FX/header.txt" >> "$G/EE.log.new"; mv "$G/EE.log.new" "$G/EE.log"
      python3 - "$D/data/user/settings.json" <<'PY'
import json,sys
p=sys.argv[1]; d=json.load(open(p)); d["last_good_game_version"]="2026.01.01.00.00"; json.dump(d,open(p,"w"),indent=2)
PY
    fi
  fi
done
# feed-go-back: two saved data versions are put in place (older: 3 items; newer: 5 items and two notices, one live and one expired),
# the internet is cut so nothing is downloaded over them, and the check presses the Settings button itself.
for a in "$@"; do
  if [ "$a" = feed-go-back ]; then
    export REAL_APP_OFFLINE=1
    python3 - "$D/data/updater-feed" <<'PY'
import json,os,sys,datetime
d=sys.argv[1]; os.makedirs(d+'/history',exist_ok=True)
def feed(n,notices):
    items=[{"uniqueName":f"/Lotus/Test/Item{i}","name":f"Test item {i}","category":"ExportWeapons"} for i in range(n)]
    f={"total":n,"groups":[{"folder":"/Lotus/Test","count":n,"items":items}]}
    if notices: f["notices"]=notices
    return f
now=datetime.datetime.utcnow().isoformat()+'+00:00'
old=feed(3,[]); new=feed(5,[{"id":"live","text":"TEST NOTICE: this message comes from the data file."},{"id":"old","text":"EXPIRED NOTICE must not show.","until":"2020-01-01T00:00:00Z"}])
json.dump(old,open(d+'/history/aaaaaaaa0001.json','w')); json.dump(new,open(d+'/history/bbbbbbbb0002.json','w'))
json.dump([{"version":"aaaaaaaa0001","total":3,"builtAt":"2027-01-01T00:00:00Z","savedAt":now},{"version":"bbbbbbbb0002","total":5,"builtAt":"2027-01-02T00:00:00Z","savedAt":now}],open(d+'/history.json','w'))
json.dump(new,open(d+'/live.json','w'))
json.dump({"version":"bbbbbbbb0002","total":5,"builtAt":"2027-01-02T00:00:00Z","fetchedAt":now,"checkedAt":now},open(d+'/current.json','w'))
PY
  fi
done
export XDG_DATA_HOME="$T/xdg"
# The hidden test screen reports itself as Wayland; the app then skips the screenshot tool that works on
# that screen and every picture attempt fails. Reporting plain X11 lets the app fall back to that tool.
# Test-only: the real desktop uses its own built-in capture, which works there.
export XDG_SESSION_TYPE=x11
export APPIMAGE_EXTRACT_AND_RUN=1
export GDK_BACKEND=x11
export REAL_APP_OUT="$T/out"
[ -x "$HOME/.cache/claude-tmp/box-cargo/bin/tauri-driver" ] && [ "$(ldd --version | head -1 | grep -oE '[0-9]+\.[0-9]+$')" = "2.35" ] && export TAURI_DRIVER="$HOME/.cache/claude-tmp/box-cargo/bin/tauri-driver"
cd "$HERE" || exit 1
# Internet is ON by default (the real app reaches Warframe's servers and the picture hosts).
# Set REAL_APP_OFFLINE=1 to cut it with a private network namespace (loopback only).
if [ "${REAL_APP_OFFLINE:-0}" = 1 ]; then
  ( timeout 900 nice -n 19 unshare -rn bash -c 'ip link set lo up 2>/dev/null; xvfb-run -a -s "-screen 0 ${REAL_APP_SCREEN:-1400x1000}x24 -fbdir $T/fb" ./real-app-run.sh "$@"' _ "$@" < /dev/null 2>&1 | tee "$T/check.log" "$LOG" ) &
else
  ( timeout 900 nice -n 19 xvfb-run -a -s "-screen 0 ${REAL_APP_SCREEN:-1400x1000}x24 -fbdir $T/fb" ./real-app-run.sh "$@" < /dev/null 2>&1 | tee "$T/check.log" "$LOG" ) &
fi
# Waiting on the background run lets a stop signal reach the trap above, which closes every test program at once.
wait $!
