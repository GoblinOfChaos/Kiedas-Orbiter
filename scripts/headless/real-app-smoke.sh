#!/usr/bin/env bash
# Run the real-app smoke test: hidden screen (Xvfb), NO network (own network namespace), throwaway data folder.
# Your real data folder (~/.local/share/kiedas-orbiter-preview) is never touched: XDG_DATA_HOME points at a copy.
# Close your own running Preview app first. Log: ~/.cache/claude-tmp/real-app-test/run.log
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$HOME/.cache/claude-tmp/real-app-test"
REAL="$HOME/.local/share/kiedas-orbiter-preview"
mkdir -p "$T/xdg/kiedas-orbiter-preview/data/user" "$T/out"
# only small saved user files are copied; nothing is linked back to the real folder
for f in settings.json inventory.json farming-targets.json; do
  [ -f "$REAL/data/user/$f" ] && cp "$REAL/data/user/$f" "$T/xdg/kiedas-orbiter-preview/data/user/$f"
done
# (2026-11-24, owner's order) No stop when the user's own Preview app is open.
export XDG_DATA_HOME="$T/xdg"
export APPIMAGE_EXTRACT_AND_RUN=1
export GDK_BACKEND=x11
# inside the build box, use the box-built driver (the host-built one needs a newer glibc)
[ -x "$HOME/.cache/claude-tmp/box-cargo/bin/tauri-driver" ] && [ "$(ldd --version | head -1 | grep -oE '[0-9]+\.[0-9]+$')" = "2.35" ] && export TAURI_DRIVER="$HOME/.cache/claude-tmp/box-cargo/bin/tauri-driver"
export REAL_APP_OUT="$T/out"
cd "$HERE" || exit 1
# unshare -rn: private network with only loopback (no internet); loopback is needed for tauri-driver <-> test script
timeout 170 nice -n 19 unshare -rn bash -c 'ip link set lo up 2>/dev/null; xvfb-run -a -s "-screen 0 1400x900x24" node real-app-smoke.mjs' < /dev/null 2>&1 | tee "$T/run.log"
