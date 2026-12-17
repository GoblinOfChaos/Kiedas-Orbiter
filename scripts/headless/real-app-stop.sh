#!/usr/bin/env bash
# Closes leftover test programs of earlier hidden-screen checks (same rules as the start of real-app-check.sh).
T="$HOME/.cache/claude-tmp/real-app-test"; export T
. "$(cd "$(dirname "$0")" && pwd)/real-app-guard.sh"
guard_cleanup
