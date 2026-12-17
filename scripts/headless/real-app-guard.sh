#!/usr/bin/env bash
# Clean-up and early-stop helpers for the hidden-screen checks (sourced by real-app-check.sh).
# A leftover is any program whose environment holds KO_TEST_RUN=1 or XDG_DATA_HOME=<throwaway folder>.
# Only the environment is read (never command-line text, so the wrapper cannot match itself) and the
# user's real Preview app has neither marker, so it is never touched.
guard_leftovers() {
  local p pid env skip=" "
  p=$BASHPID
  # skip this program and everything that started it (the program name in /proc/N/stat can hold spaces, so cut after the last ")")
  while [ -n "$p" ] && [ "$p" -gt 1 ]; do skip+="$p "; p=$( { sed 's/.*) //' "/proc/$p/stat" | awk '{print $2}'; } 2>/dev/null ); done
  for d in /proc/[0-9]*; do
    pid=$(basename "$d"); case "$skip" in *" $pid "*) continue;; esac
    env=$( { tr '\0' '\n' < "$d/environ"; } 2>/dev/null ) || continue
    case "$env" in *$'\nKO_TEST_RUN=1'*|KO_TEST_RUN=1*|*$'\nXDG_DATA_HOME='"$T/xdg"$'\n'*) echo "$pid";; esac
  done
}
guard_cleanup() {
  local pids; pids=$(guard_leftovers); [ -n "$pids" ] || return 0
  echo "[guard] closing $(echo $pids | wc -w) leftover test program(s): $(for x in $pids; do cat /proc/$x/comm 2>/dev/null; done | sort | uniq -c | tr '\n' ' ')"
  kill $pids 2>/dev/null; sleep 3
  pids=$(guard_leftovers); [ -n "$pids" ] && { kill -9 $pids 2>/dev/null; sleep 1; }
  return 0
}
# Stops at once, in plain words, when a connection number or the test data lock is still held.
guard_preflight() {
  local bad=0 port holder f
  for port in 4444 4445; do
    holder=$(ss -ltnpH "sport = :$port" 2>/dev/null | head -1)
    [ -n "$holder" ] && { echo "[guard] STOP: connection number $port is still busy, held by: $holder"; bad=1; }
  done
  for f in "$D"/data/user/.preview-profile.lock "$D"/data/user/.preview-import.lock; do
    [ -e "$f" ] || continue
    holder=$(lsof -t "$f" 2>/dev/null | head -1)
    [ -n "$holder" ] && { echo "[guard] STOP: the test data folder is locked by program $holder ($(cat /proc/$holder/comm 2>/dev/null)); file $f"; bad=1; }
  done
  [ "$bad" = 0 ]
}
