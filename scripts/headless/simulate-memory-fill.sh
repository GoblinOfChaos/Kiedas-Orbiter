#!/usr/bin/env bash
# Safely demonstrate RAM-backed files and the job launcher's refusal check.
set -u
umask 077

phase=all
limit=${SIMFILL_MEMORY_MB:-256}
usage() {
  echo 'Usage: simulate-memory-fill.sh [--phase 1|2|all] [--memory-mb 32..1024]'
}
while (( $# )); do
  case "$1" in
    --phase|--memory-mb)
      if (( $# < 2 )); then usage >&2; exit 2; fi
      case "$1" in --phase) phase=$2 ;; --memory-mb) limit=$2 ;; esac
      shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done
case "$phase" in 1|2|all) ;; *) usage >&2; exit 2 ;; esac
# Bound the string before arithmetic, including unusually large inputs.
if ! [[ "$limit" =~ ^[0-9]{1,4}$ ]]; then
  echo 'Refusing: the memory limit must be a whole number from 32 to 1024 MB.' >&2
  exit 2
fi
limit=$((10#$limit))
if (( limit < 32 || limit > 1024 )); then
  echo 'Refusing: the memory limit must be from 32 to 1024 MB.' >&2
  exit 2
fi

scratch=''
ram_file=''
cleanup() {
  if [[ -n "$ram_file" ]]; then rm -f -- "$ram_file"; fi
  if [[ -n "$scratch" ]]; then rm -rf -- "$scratch"; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
failed=0

phase_one() {
  local approval_file="$HOME/.config/kiedas-memory-test-ok"
  local approved_at='' now age
  if [[ -f "$approval_file" ]]; then
    approved_at=$(cat -- "$approval_file" 2>/dev/null) || approved_at=''
  fi
  if [[ "$approved_at" =~ ^[0-9]+$ ]]; then
    # Remove leading zeroes before bounded, base-ten arithmetic.
    approved_at="${approved_at#"${approved_at%%[!0]*}"}"
    approved_at=${approved_at:-0}
    now=$(date +%s) || return 1
    if (( ${#approved_at} <= 18 )); then
      age=$((now - 10#$approved_at))
    else
      age=-1
    fi
  else
    age=-1
  fi
  if (( age < 0 || age >= 1800 )); then
    echo "Refusing phase 1: it raises a real out-of-memory alarm on the desktop and needs the user's explicit yes." >&2
    echo 'To approve for 30 minutes, type this in chat: !mkdir -p ~/.config && date +%s > ~/.config/kiedas-memory-test-ok' >&2
    return 1
  fi
  if pgrep -f Warframe.x64.exe >/dev/null; then
    echo "Refusing phase 1: it raises a real out-of-memory alarm on the desktop. Close the game first; the user's explicit yes is also required." >&2
    return 1
  fi
  scratch=$(mktemp -d /tmp/simfill-XXXXXXXX) || return 1
  echo 'Phase 1: kernel containment demo'
  if ! command -v systemd-run >/dev/null; then
    echo 'FAIL phase 1: systemd-run is unavailable; no RAM file was written.'
    return 1
  fi
  # Reserve a unique name without allocating the large file outside the cap.
  ram_file="/dev/shm/$(basename "$scratch")-$$"
  local output code
  output=$(systemd-run --user --scope -q \
    -p "MemoryMax=${limit}M" -p MemorySwapMax=0 \
    nice -n 19 bash -c '
      set -u
      ram_file=$1
      limit=$2
      trap '\''rm -f -- "$ram_file"'\'' EXIT
      group=$(awk -F: '\''$1 == "0" {print $3}'\'' /proc/self/cgroup)
      control="/sys/fs/cgroup${group}"
      expected=$((limit * 1048576))
      if [[ ! -r "$control/memory.max" || ! -r "$control/memory.swap.max" ]] ||
         [[ "$(cat "$control/memory.max")" != "$expected" ]] ||
         [[ "$(cat "$control/memory.swap.max")" != 0 ]]; then
        echo "Containment could not be verified; refusing to write."
        exit 70
      fi
      echo "CONTAINMENT_READY: memory cap ${limit} MB; swap cap 0."
      if [[ -r "$control/memory.stat" ]]; then
        awk '\''$1 == "shmem" {print "Before writing: memory.stat shmem=" $2 " bytes"}'\'' "$control/memory.stat"
      fi
      before=$(awk '\''$1 == "oom_kill" {print $2}'\'' "$control/memory.events")
      # One MB at a time; the kernel checks the cap before granting more RAM.
      result=$(LC_ALL=C dd if=/dev/zero of="$ram_file" bs=1M count=$((limit + 200)) conv=excl status=none 2>&1)
      code=$?
      [[ -z "$result" ]] || printf "%s\n" "$result"
      if [[ -r "$control/memory.stat" ]]; then
        awk '\''$1 == "shmem" {print "After writing: memory.stat shmem=" $2 " bytes"}'\'' "$control/memory.stat"
      fi
      after=$(awk '\''$1 == "oom_kill" {print $2}'\'' "$control/memory.events")
      if (( code != 0 )) && { (( after > before )) || [[ "$result" == *"No space left on device"* || "$result" == *"Cannot allocate memory"* ]]; }; then
        echo "EXPECTED_STOP: the writer stopped, exit $code; kernel memory kills $((after - before))."
        exit 0
      fi
      echo "Unexpected writer result: exit $code; kernel memory kills $((after - before))."
      exit 71
    ' bash "$ram_file" "$limit" 2>&1)
  code=$?
  printf '%s\n' "$output"
  # The outer shell also removes the file if the entire scope was killed.
  if ! rm -f -- "$ram_file" || [[ -e "$ram_file" ]]; then
    echo 'FAIL phase 1: the RAM file could not be removed.'
    return 1
  fi
  echo 'Cleanup confirmed: the RAM file is absent.'
  if [[ "$output" != *'After writing: memory.stat shmem='* ]]; then
    echo 'After-write memory.stat shmem is unavailable because the scope ended.'
  fi
  if [[ "$output" == *CONTAINMENT_READY:* ]] &&
     { { (( code == 0 )) && [[ "$output" == *EXPECTED_STOP:* ]]; } || (( code == 137 )); }; then
    if (( code == 137 )); then echo 'The kernel killed the contained child (exit 137).'; fi
    echo 'PASS phase 1: the contained writer stopped and its file was removed.'
    return 0
  fi
  echo "FAIL phase 1: expected containment was not demonstrated (scope exit $code)."
  return 1
}

phase_two() {
  echo 'Phase 2: launcher protection demo'
  local launcher=/home/jedwards/kiedas-orbiter/.claude/bin/bgjob
  local output code bypass bypass_code
  if [[ ! -x "$launcher" ]]; then
    echo 'FAIL phase 2: the job launcher is unavailable.'
    return 1
  fi
  # Exactly 50 MB of payload, plus small launcher logs, all beneath /tmp.
  if ! nice -n 19 dd if=/dev/zero of="$scratch/launcher-fill" bs=1M count=50 conv=excl status=none; then
    echo 'FAIL phase 2: the 50 MB sample could not be written.'
    return 1
  fi
  mkdir -p -- "$scratch/home" "$scratch/jobtmp" || return 1
  output=$(env HOME="$scratch/home" TMPDIR="$scratch/jobtmp" \
    ALLOW_BIG_TMP=0 JOB_TMP_LIMIT_MB=20 \
    "$launcher" simfill-check -- true < /dev/null 2>&1)
  code=$?
  printf 'Limit check exit: %s\n%s\n' "$code" "$output"
  bypass=$(env HOME="$scratch/home" TMPDIR="$scratch/jobtmp" \
    ALLOW_BIG_TMP=1 JOB_TMP_LIMIT_MB=20 BGJOB_TIMEOUT=30 \
    "$launcher" simfill-check -- true < /dev/null 2>&1)
  bypass_code=$?
  printf 'Override check exit: %s\n%s\n' "$bypass_code" "$bypass"
  if ! rm -f -- "$scratch/launcher-fill" || [[ -e "$scratch/launcher-fill" ]]; then
    echo 'FAIL phase 2: the 50 MB sample could not be removed.'
    return 1
  fi
  echo 'Cleanup confirmed: the 50 MB sample is absent.'
  if (( code == 3 && bypass_code == 0 )) &&
     [[ "$output" == *'above the 20 MB limit. Stopping to protect memory.'* ]]; then
    echo 'PASS phase 2: the launcher refused excess temporary data; the override ran successfully.'
    return 0
  fi
  echo 'FAIL phase 2: the expected refusal and successful override were not both observed.'
  return 1
}

if [[ "$phase" == 1 || "$phase" == all ]]; then phase_one || failed=1; fi
if [[ "$phase" == 2 || "$phase" == all ]]; then
  if [[ -z "$scratch" ]]; then scratch=$(mktemp -d /tmp/simfill-XXXXXXXX) || exit 1; fi
  phase_two || failed=1
fi
if ! cleanup; then
  echo 'FAIL cleanup: a temporary file or folder could not be removed.'
  failed=1
fi
if [[ -e "$scratch" || ( -n "$ram_file" && -e "$ram_file" ) ]]; then
  echo 'FAIL cleanup: temporary data remains.'
  failed=1
fi
if (( failed )); then
  echo 'Final summary: FAIL; at least one requested phase or cleanup failed.'
else
  echo 'Final summary: PASS; all requested phases passed and temporary data was removed.'
fi
exit "$failed"
