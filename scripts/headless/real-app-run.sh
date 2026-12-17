#!/usr/bin/env bash
# Started by real-app-check.sh on the hidden screen. REAL_APP_WM=1 first starts a small window manager (openbox), like a real desktop has.
if [ "${REAL_APP_WM:-0}" = 1 ]; then openbox > /dev/null 2>&1 & sleep 1.5; fi
exec node real-app-check.mjs "$@"
