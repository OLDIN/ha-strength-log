"""Hygiene check for commits: no webhook address, no real Home Assistant host, no real workouts in git.

Usage (pre-commit passes the staged files or the commit message): python3 tools/hygiene_check.py FILE...
Private values, the external host of the real Home Assistant first of all, go one per line into the git-ignored
`.hygiene-deny` (`#` starts a comment). Without them the host cannot be recognised, so on a developer's machine an
empty or missing file is an error; CI has no such file and checks only what can be recognised by its shape.
Findings name the file, the line and the kind of value; the value itself is never printed.
A line with the marker `hygiene: allow` may hold something that only looks like a webhook id; values from
`.hygiene-deny` are always flagged.
"""

from __future__ import annotations

import hashlib
import os
import re
import sys
from pathlib import Path

DENY_FILE = ".hygiene-deny"
ALLOW_MARKER = "hygiene: allow"

# The only files with workouts that may be committed: made-up ones, named by the SHA-256 of their content.
# After making the fixture again, put the new `shasum -a 256 tests/fixtures/month.json` here.
MADE_UP_WORKOUTS = {
    "991822f0747f4bb0ed957b751231a223a1528f1307f56965f56d75c2072a7dec",  # tests/fixtures/month.json  hygiene: allow
}

_SLASH = r"(?:/|%2f)"
_SHAPES = (
    # Home Assistant makes webhook ids of 64 hex characters; one repeated character is a placeholder
    ("a webhook id", re.compile(r"(?<![0-9a-f])(?!([0-9a-f])\1{63})[0-9a-f]{64}(?![0-9a-f])")),
    (
        "a webhook address",
        re.compile(rf"{_SLASH}api{_SLASH}webhook{_SLASH}(?!([\w-])\1+(?![\w-]))[\w-]{{8,}}", re.IGNORECASE | re.ASCII),
    ),
    ("a remote access host", re.compile(r"[a-z0-9-]+\.(?:ui\.nabu\.casa|duckdns\.org|ts\.net)\b", re.IGNORECASE)),
)
# What the phone sends and `.storage/strength_log` keeps, also as JSON inside a string: exercises next to a UUID.
# A UUID that starts with zeros is an example.
_EXERCISES = re.compile(r'"exercises\\?"\s*:')
_PHONE_ID = re.compile(r'"(?!0{8})[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\\?"', re.IGNORECASE)


def load_deny(path: Path) -> set[str]:
    """Values from the deny file in lower case, without comments and blank lines."""
    if not path.is_file():
        return set()
    lines = (line.split("#", 1)[0].strip().lower() for line in path.read_text(encoding="utf-8").splitlines())
    return {line for line in lines if line}


def check_files(paths: list[Path], deny: set[str]) -> list[tuple[Path, int, str]]:
    """Return (file, 1-based line, kind of value) for everything that must not be committed."""
    findings: list[tuple[Path, int, str]] = []
    for path in paths:
        if not path.is_file():
            continue
        raw = path.read_bytes()
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            continue
        for number, line in enumerate(text.splitlines(), start=1):
            if ALLOW_MARKER not in line:
                findings.extend((path, number, kind) for kind, shape in _SHAPES if shape.search(line))
            if any(value in line.lower() for value in deny):
                findings.append((path, number, f"a value from {DENY_FILE}"))
        workout = _PHONE_ID.search(text) if _EXERCISES.search(text) else None
        if workout and hashlib.sha256(raw).hexdigest() not in MADE_UP_WORKOUTS:
            findings.append((path, text.count("\n", 0, workout.start()) + 1, "workouts from a phone"))
    return findings


def main(argv: list[str]) -> int:
    deny = load_deny(Path(DENY_FILE))
    if not deny and not os.environ.get("CI"):
        print(f"{DENY_FILE} has no values: put the external host of your Home Assistant there, one value per line")
        return 1
    findings = check_files([Path(arg) for arg in argv], deny)
    for path, number, kind in findings:
        print(f"{path}:{number}: {kind}")
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
