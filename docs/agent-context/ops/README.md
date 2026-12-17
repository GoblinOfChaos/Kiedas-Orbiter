

| Piece | Live location | What it does |
|---|---|---|
| container limit | `podman update kiedas-orbiter --memory 10g --memory-swap 10g --cpus 4` | builds run INSIDE the `kiedas-orbiter` Ubuntu 22.04 box (NOT covered by the agent slice). 10 GB RAM + 4 CPU quota. `CARGO_BUILD_JOBS=4` is also set in the box profile / `run-preview.mjs`. Undo: `podman update kiedas-orbiter --memory 0 --memory-swap -1 --cpus 0` |
| `vscode-scope-50-memory.conf` | `~/.config/systemd/user/app-com.microsoft.VSCode-.scope.d/50-memory.conf` | 32 GB cap on VS Code (normal use peaks ~19 GB); catches a 50 GB runaway. Set live with `systemctl --user set-property --runtime`; the drop-in is unverified until the next VS Code launch |

Test rule (also in briefs COMMON.md and HANDOFF.md): always `node --test --test-concurrency=2` (real-data tests load ~1 GB per process; Node's default is one per CPU core).

## Addendum 2026-10-06 14:30: /tmp is RAM and was the thing filling the cap

## Safe memory-fill demonstration
Run `timeout 180 scripts/headless/simulate-memory-fill.sh --phase 2` from the project folder for the safe launcher check. Phase 2 needs no approval.
Phase 1 raises a real out-of-memory alarm on the desktop. It requires the user's explicit approval within the last 30 minutes and the game must be closed.
To approve phase 1 for 30 minutes, the user must type in chat: `!mkdir -p ~/.config && date +%s > ~/.config/kiedas-memory-test-ok`.
The cap defaults to 256 MB; `--memory-mb 64` changes it, with only 32 through 1024 MB accepted.
Read the PASS or FAIL lines; the script removes its samples and needs user systemd access for phase 1.
