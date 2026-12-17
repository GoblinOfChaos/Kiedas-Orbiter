#!/usr/bin/env python3
"""Claude Code PreToolUse hook (matcher: Bash). Blocks commands that break the job limits.

Limits (from the 2026-10-07 failures):
- a background job launch must redirect stdin from /dev/null (otherwise it waits forever)
- a test run must be wrapped in `timeout`
- a test run may not use a whole-suite glob or the known-broken farming folder
Exit 2 blocks the call and returns the reason.
"""
import json
import re
import sys

LAUNCH = re.compile(r"delegate-run\b")
TEST = re.compile(r"\bnode\s+--test\b")
SUITE_GLOB = re.compile(r"""['"]?tests/(\*|\*\*|farming/\*|completeness/\*)""")
FARMING = re.compile(r"tests/farming\b")


SHELL_C = re.compile(r"""\b(?:bash|sh)\s+-\w*c\s+(["'])(.*?)\1""", re.S)


def split_outside_quotes(command):
    """Split at ;, &, | and newline marks that are NOT inside quotes.

    Quoted text (single or double) never breaks a piece: `grep -E "a|b" x` stays
    one piece, so a launcher named inside quotes cannot fake a launch piece.
    Quotes and how they are paired are validated by the shell itself, not here.
    """
    pieces, cur = [], []
    quote = None
    for ch in command:
        if quote:
            cur.append(ch)
            if ch == quote:
                quote = None
        elif ch in ('"', "'"):
            quote = ch
            cur.append(ch)
        elif ch in ";&|\n":
            pieces.append("".join(cur))
            cur = []
        else:
            cur.append(ch)
    pieces.append("".join(cur))
    return pieces


def is_launch(command, depth=0):
    """True only when delegate-run is the program being run in one piece of the command.

    Reading, listing or writing text that merely names it (cat, ls, grep, task text) is not a launch.
    A launch inside bash -c "..." is found by reading that quoted text the same way (3 levels deep).
    shortcut: other quoting tricks (eval, $(...), here-documents) are not seen; upgrade if that ever matters."""
    if depth < 3:
        for m in SHELL_C.finditer(command):
            if is_launch(m.group(2), depth + 1):
                return True
    for piece in split_outside_quotes(command):
        words = piece.split()
        i = 0
        while i < len(words):
            w = words[i].rsplit("/", 1)[-1]
            if re.match(r"[A-Za-z_]\w*=", w) or w in ("nice", "env", "time", "setsid", "bash", "sh"):
                i += 1
            elif w == "timeout":
                i += 2
            elif w.startswith("-") or w.isdigit():
                i += 1  # options and numbers of nice -n 19
            elif w == "bgjob":
                i += 3  # bgjob NAME --
            else:
                break
        if i < len(words) and LAUNCH.fullmatch(words[i].rsplit("/", 1)[-1]):
            return True
    return False


def main():
    try:
        command = json.load(sys.stdin).get("tool_input", {}).get("command", "")
    except (ValueError, AttributeError):
        return 0
    reasons = []
    if is_launch(command) and "< /dev/null" not in command:
        reasons.append("job launch without '< /dev/null' (the job would wait on input forever)")
    if TEST.search(command):
        if "timeout " not in command:
            reasons.append("test run without 'timeout 180' (a hung test would never end)")
        if SUITE_GLOB.search(command):
            reasons.append("whole-suite or whole-folder test globs (run named files only)")
    if not reasons:
        return 0
    sys.stderr.write("Blocked by the job limits: " + "; ".join(reasons) + ".\n")
    return 2


if __name__ == "__main__":
    sys.exit(main())
