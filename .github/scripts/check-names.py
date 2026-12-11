#!/usr/bin/env python3
"""Block real personal and company names from being committed.

A regular expression cannot tell a person's name from a product name, so this
script works from an explicit list of blocked names. That list is PII itself,
so it is NEVER stored in this repo. It comes from one of two places:

  * CI:    the PII_NAME_LIST repository secret (one name per line)
  * Local: .github/pii-names.local (gitignored, one name per line)

If neither is configured the script FAILS rather than passing quietly, because
a check that silently does nothing is worse than no check at all.

Matching ignores case, accents, punctuation and spacing, so one entry covers
"First Last", "first last" and "First-Last". Entries may be one to six words.
An entry that cannot be enforced is reported, never dropped in silence.

Matching is order-independent, because directory exports write names both
ways round: one entry covers "First Last" and "Last, First".

Usage:
    python3 .github/scripts/check-names.py --all     # scan every tracked file
    python3 .github/scripts/check-names.py --add     # add a name locally
"""

from __future__ import annotations

import argparse
import getpass
import os
import re
import subprocess
import sys
import unicodedata
import pathlib
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
LOCAL_LIST = REPO_ROOT / ".github" / "pii-names.local"
SECRET_ENV = "PII_NAME_LIST"

# Longest run of words worth checking, e.g. a four-part first and last name.
MAX_NGRAM = 6

# Content nothing here can read. Every one of these is also refused entry by
# .gitignore and by the pii-unreadable-file rule in .gitleaks.toml, because a
# file this script cannot read is a file that could hide a name.
SKIP_SUFFIXES = {
    ".pdf", ".png", ".jpg", ".jpeg", ".gif", ".ico", ".webp",
    ".zip", ".gz", ".tar", ".woff", ".woff2", ".ttf", ".eot",
    ".xlsx", ".xlsm", ".xls", ".docx", ".doc", ".pptx", ".ppt",
    ".odt", ".ods", ".odp", ".pages", ".numbers", ".key", ".rtf",
}
SKIP_DIR_PARTS = {".git", "node_modules", ".venv", "__pycache__", "dist", "build"}

WORD_RE = re.compile(r"[^\W\d_]+", re.UNICODE)


def normalise(text: str) -> str:
    """Lowercase, drop accents, keep letters only. 'Zoë' == 'Zoe'."""
    decomposed = unicodedata.normalize("NFKD", text)
    stripped = "".join(c for c in decomposed if not unicodedata.combining(c))
    return "".join(c for c in stripped.lower() if c.isalpha())


def canonical(words: list[str]) -> str:
    """Order-independent key for a run of words.

    Directory exports write names both ways round -- "First Last" and
    "Last, First" -- so the key sorts its parts. One list entry then covers
    both orders, and the punctuation between them is irrelevant because
    normalise() has already dropped it.
    """
    return "|".join(sorted(normalise(w) for w in words if normalise(w)))


def load_blocked() -> tuple[set[str], str, list[str]]:
    """Return (blocked keys, where the list came from, entries we must reject)."""
    raw = os.environ.get(SECRET_ENV)
    source = f"the {SECRET_ENV} secret"
    if raw is None and LOCAL_LIST.exists():
        raw = LOCAL_LIST.read_text(encoding="utf-8")
        source = str(LOCAL_LIST.relative_to(REPO_ROOT))
    if raw is None:
        return set(), "", []

    blocked: set[str] = set()
    rejected: list[str] = []
    for n, line in enumerate(raw.splitlines(), 1):
        entry = line.split("#", 1)[0].strip()
        if not entry:
            continue
        words = WORD_RE.findall(entry)
        letters = normalise(entry)
        # Two letters or fewer would match far too much; more than MAX_NGRAM
        # words can never be found, because that is the widest window checked.
        if len(letters) < 3:
            rejected.append(f"line {n}: fewer than 3 letters")
        elif len(words) > MAX_NGRAM:
            rejected.append(f"line {n}: more than {MAX_NGRAM} words")
        else:
            blocked.add(canonical(words))

    # Never drop an entry in silence. An entry the owner believed was being
    # enforced, and was not, is exactly the failure this script exists to stop.
    for note in rejected:
        print(f"ERROR: blocked-name entry cannot be enforced -- {note}",
              file=sys.stderr)
    return blocked, source, rejected


def should_skip(path: str) -> bool:
    p = Path(path)
    if p.suffix.lower() in SKIP_SUFFIXES:
        return True
    if SKIP_DIR_PARTS & set(p.parts):
        return True
    # This script describes the rule it enforces, so it names the patterns it
    # blocks. Nothing else is exempt -- not even the CI documentation, which is
    # the file most likely to be edited while thinking about real names.
    return path == ".github/scripts/check-names.py"


def hits_in_line(line: str, blocked: set[str]) -> list[str]:
    words = WORD_RE.findall(line)
    found = []
    for size in range(1, MAX_NGRAM + 1):
        for i in range(len(words) - size + 1):
            gram = words[i : i + size]
            if canonical(gram) in blocked:
                found.append(" ".join(gram))
    return found



def lines_of(paths: list[str]) -> list[tuple[str, int, str]]:
    """Every line of the given files, whatever git thinks of them."""
    out: list[tuple[str, int, str]] = []
    for f in paths:
        try:
            text = pathlib.Path(f).read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError) as exc:
            print(f"WARNING: could not read {f}: {exc}", file=sys.stderr)
            continue
        for n, line in enumerate(text.splitlines(), 1):
            out.append((f, n, line))
    return out


def all_tracked_lines() -> list[tuple[str, int, str]]:
    # -z and a NUL split, not .split(). Plain whitespace splitting silently
    # skipped every file with a space in its name, which is most of the ways a
    # person names a document.
    files = [
        f for f in subprocess.run(
            ["git", "ls-files", "-z"], cwd=REPO_ROOT,
            capture_output=True, text=True, check=True,
        ).stdout.split("\0") if f
    ]
    out: list[tuple[str, int, str]] = []
    for f in files:
        if should_skip(f):
            continue
        try:
            text = (REPO_ROOT / f).read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        for n, line in enumerate(text.splitlines(), 1):
            out.append((f, n, line))
    return out


def add_name_interactively() -> int:
    name = getpass.getpass("Name to block (not echoed): ").strip()
    if not name or not normalise(name):
        print("Nothing usable entered. No change.", file=sys.stderr)
        return 1
    existing, _, _ = load_blocked()
    if canonical(WORD_RE.findall(name)) in existing:
        print("Already blocked. No change.")
        return 0
    LOCAL_LIST.parent.mkdir(parents=True, exist_ok=True)
    prefix = ""
    if LOCAL_LIST.exists() and LOCAL_LIST.stat().st_size:
        if not LOCAL_LIST.read_text(encoding="utf-8").endswith("\n"):
            prefix = "\n"
    with LOCAL_LIST.open("a", encoding="utf-8") as fh:
        fh.write(prefix + name + "\n")
    print(f"Blocked locally. {LOCAL_LIST.relative_to(REPO_ROOT)} is gitignored.")
    print(f"Paste the same list into the {SECRET_ENV} repository secret so CI "
          f"enforces it too.")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--add", action="store_true",
                    help="add a name to the local blocklist and exit")
    ap.add_argument("--all", action="store_true",
                    help="scan every tracked file (the default when no paths "
                         "are given; accepted so CI reads plainly)")
    ap.add_argument("--from", dest="from_dir", metavar="DIR",
                    help="scan every file under DIR (an exported copy of what is "
                         "being committed or pushed) instead of the working tree")
    ap.add_argument("paths", nargs="*",
                    help="specific files to scan instead of the tracked tree, "
                         "used by CI to check commit messages")
    args = ap.parse_args()

    if args.add:
        return add_name_interactively()

    blocked, source, rejected = load_blocked()
    if not blocked:
        print("")
        print("FAIL: no blocked-name list is configured, so names are not being")
        print("      checked. This check will not pass quietly.")
        print("")
        print(f"  In CI:    set the {SECRET_ENV} repository secret to the list of")
        print("            names to block, one per line.")
        print(f"  Locally:  create {LOCAL_LIST.relative_to(REPO_ROOT)} (gitignored),")
        print("            one name per line, or run this script with --add.")
        print("")
        return 1

    if rejected:
        print("")
        print("FAIL: the blocked-name list has entries this check cannot")
        print(f"      enforce (listed above). An entry you believe is being")
        print(f"      enforced, and is not, is the exact failure this exists")
        print(f"      to prevent. Entries must be 3+ letters and at most")
        print(f"      {MAX_NGRAM} words.")
        print("")
        return 1

    if args.from_dir:
        base = Path(args.from_dir)
        lines = []
        for p in sorted(base.rglob("*")):
            rel = p.relative_to(base).as_posix()
            if p.is_file() and not should_skip(rel):
                lines += [(rel, n, l) for _, n, l in lines_of([str(p)])]
    elif args.paths:
        lines = lines_of(args.paths)
    else:
        lines = all_tracked_lines()

    findings, seen = [], set()
    for path, line_no, text in lines:
        if should_skip(path):
            continue
        for gram in hits_in_line(text, blocked):
            key = (path, line_no, gram.lower())
            if key not in seen:
                seen.add(key)
                findings.append((path, line_no, gram))

    if not findings:
        print(f"No blocked names found. Checked {len(lines)} line(s) against "
              f"{len(blocked)} blocked name(s) from {source}.")
        return 0

    print("")
    print("BLOCKED: real names must never be committed to this repo.")
    print("")
    for path, line_no, gram in findings:
        print(f"  {path}:{line_no}  ->  {gram!r}")
    print("")
    print('Replace with a role: "the client", "the client company".')
    print("Anything that must keep the real name belongs outside the repo")
    print("or in gitignored pitch-coach-knowledge/, not in git.")
    print("")
    return 1


if __name__ == "__main__":
    sys.exit(main())
