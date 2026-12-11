#!/usr/bin/env bash
# Run the same checks CI runs, before you push.
#
# Why this exists rather than "gitleaks dir .": that command walks the
# filesystem and ignores .gitignore, so it reports findings inside
# gitignored folders -- files that are deliberately never committed. This script
# exports exactly what git tracks to a temporary directory and scans that, so
# what it reports is what CI would report.
#
# Needs gitleaks on PATH:  brew install gitleaks

set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel)"
cd "$REPO_ROOT"

if ! command -v gitleaks >/dev/null 2>&1; then
  echo "gitleaks is not installed. Run: brew install gitleaks" >&2
  exit 127
fi

TREE="$(mktemp -d)"
trap 'rm -rf "$TREE"' EXIT
git checkout-index -a --prefix="$TREE/"

status=0

echo "--- secrets, emails, phone numbers, data files (tracked files only) ---"
gitleaks dir "$TREE" --config .gitleaks.toml --redact --no-banner --exit-code 1 || status=1

echo
echo "--- file types nothing can read inside ---"
.github/scripts/check-file-types.sh || status=1

echo
echo "--- blocked personal and client names ---"
# Reads the exported copy, so a name that is staged but edited out of the
# working file is still caught.
python3 .github/scripts/check-names.py --from "$TREE" || status=1

echo
if [ "$status" -eq 0 ]; then
  echo "Clean. This is what CI will see."
else
  echo "Findings above. Fix them before pushing; CI will reject the pull request."
fi
exit "$status"
