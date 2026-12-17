#!/usr/bin/env bash
# Builds the small kwin-capture timing tool inside the kiedas-orbiter box (Ubuntu 22.04).
# Run from the host as:
#   distrobox enter kiedas-orbiter -- bash -lc "bash ~/kiedas-orbiter/.preview-work/stage4-command-center/scripts/headless/kwin-capture/build-in-box.sh"
# Output binary: ~/.cache/claude-tmp/kwin-capture-target/release/kwin-capture (unchanged; run-all.sh depends on it).
#
# TASK-113 round 3 — route evidence: the build compiles against a PATCHED PRIVATE COPY of
# xcap 0.4.1 (copied from the single cached registry source into .build/xcap; the registry
# copy and the app's dependency are never touched). The copy reports WHICH screenshot method
# actually succeeded, without changing the fallback order: a stderr line
# XCAP_SUCCESS_ROUTE=... plus the file named by the env TASK113_ROUTE_TRACE. The generated
# manifest and lock live inside .build/ (via [patch.crates-io]), so the tracked Cargo.toml
# and Cargo.lock stay byte-identical. The build is offline and all cargo state stays in .build/.
set -u
HERE=$(cd "$(dirname "$0")" && pwd -P) || exit 1
cd "$HERE" || exit 1
export CARGO_BUILD_JOBS=4
export CARGO_TARGET_DIR="$HOME/.cache/claude-tmp/kwin-capture-target"
export CARGO_NET_OFFLINE=true
mkdir -p "$HERE/.build/project"

python3 - "$HERE" <<'PREPARE' || { echo 'build exit: 2 (preparation failed)'; exit 2; }
import json
import os
import shutil
import sys
from pathlib import Path

here = Path(sys.argv[1])
build = here / '.build'
project = build / 'project'

# The rig's own tracked Cargo.lock pins the exact version; refuse to drift.
lock_text = (here / 'Cargo.lock').read_text()
if 'name = "xcap"\nversion = "0.4.1"\n' not in lock_text:
    raise SystemExit('FAIL: rig no longer pins xcap 0.4.1; route evidence needs review')

# Vendor the cached registry copy of xcap 0.4.1 into .build/xcap (offline: no download).
registry_src = Path(os.environ.get('CARGO_HOME', str(Path.home() / '.cargo'))) / 'registry' / 'src'
candidates = sorted(registry_src.glob('*/xcap-0.4.1'))
if len(candidates) != 1:
    raise SystemExit('FAIL: need exactly one cached xcap-0.4.1 source in the cargo registry; no network is used')
vendor = build / 'xcap'
shutil.copytree(candidates[0], vendor, dirs_exist_ok=True)

# Observation-only patch of the SAME dispatch, same order: name the branch that produced the image.
wayland = vendor / 'src/linux/wayland_capture.rs'
text = wayland.read_text()
old = '''    let res = org_gnome_shell_screenshot(&conn, x, y, width, height)
        .or_else(|_| org_freedesktop_portal_screenshot(&conn, x, y, width, height))
        .or_else(|_| wlroots_screenshot(x, y, width, height));'''
new = '''    let res = org_gnome_shell_screenshot(&conn, x, y, width, height)
        .map(|img| { task113_trace("org.gnome.Shell.Screenshot"); img })
        .or_else(|_| org_freedesktop_portal_screenshot(&conn, x, y, width, height)
            .map(|img| { task113_trace("org.freedesktop.portal.Screenshot"); img }))
        .or_else(|_| wlroots_screenshot(x, y, width, height)
            .map(|img| { task113_trace("wlroots-screencopy"); img }));'''
if text.count(old) != 1:
    raise SystemExit('FAIL: xcap capture dispatch changed; route evidence needs review')
text = text.replace(old, new)
text += '''
// Test-only observation of the successful branch; no change to capture/fallback behavior.
fn task113_trace(route: &str) {
    eprintln!("XCAP_SUCCESS_ROUTE={route}");
    if let Ok(path) = std::env::var("TASK113_ROUTE_TRACE") {
        if let Err(error) = std::fs::write(path, route) {
            eprintln!("FAIL: cannot save route evidence: {error}");
        }
    }
}
'''
wayland.write_text(text)

# Generated manifest (inside .build/, never the tracked one): the tracked package/deps plus a
# bin target that still points at the rig's own src/main.rs (so the include_bytes! template
# paths resolve identically), and the [patch.crates-io] entry for the observed xcap copy.
manifest = (here / 'Cargo.toml').read_text()
manifest += '\n[[bin]]\nname = "kwin-capture"\npath = "../../src/main.rs"\n\n[patch.crates-io]\nxcap = { path = ' + json.dumps(str(vendor)) + ' }\n'
(project / 'Cargo.toml').write_text(manifest)
(project / 'Cargo.lock').write_text(lock_text)
print('Prepared observation-only patched xcap copy at ' + str(vendor))
PREPARE

# Cargo's own locks and usage records also belong inside this folder. Cached crates are read
# through links; missing sources would be unpacked locally, and --offline forbids downloads.
TASK113_CACHED_CARGO_HOME=${CARGO_HOME:-$HOME/.cargo}
export CARGO_HOME="$HERE/.build/cargo-home"
python3 - "$TASK113_CACHED_CARGO_HOME" "$CARGO_HOME" <<'CACHE'
from pathlib import Path
import sys
cached, local = map(Path, sys.argv[1:])
(local / 'registry/src').mkdir(parents=True, exist_ok=True)
for name in ['cache', 'index']:
    link = local / 'registry' / name
    if not link.exists():
        link.symlink_to(cached / 'registry' / name, target_is_directory=True)
for registry in (cached / 'registry/src').glob('*'):
    target = local / 'registry/src' / registry.name
    target.mkdir(exist_ok=True)
    for crate in registry.iterdir():
        link = target / crate.name
        if not link.exists():
            link.symlink_to(crate, target_is_directory=True)
CACHE
# pipefail is implicit in the exit code check: a failed build must never be reported as a fine tail.
timeout 580 nice -n 19 cargo build --offline --release --manifest-path "$HERE/.build/project/Cargo.toml" < /dev/null 2>&1 | tee "$HERE/.build/build.log" | tail -n 25
echo "build exit: ${PIPESTATUS[0]}"
ls -l "$CARGO_TARGET_DIR/release/kwin-capture" 2>&1
