#!/usr/bin/env bash
# Refuse any tracked file whose contents nothing in CI can read.
#
# Why this exists separately from .gitleaks.toml: gitleaks skips Office
# formats outright -- .docx, .xlsx, .pptx and friends are zip archives, and it
# never applies its rules to them. Verified against gitleaks 8.30.1: a .docx
# holding a real name, address and phone number passed every rule, including
# the path rule that names .docx explicitly. A path rule cannot fire on a file
# the scanner has already set aside.
#
# .gitignore stops these being staged in the normal case. This is the backstop
# for `git add -f`, and it asks git directly rather than asking a scanner.
#
# Keep this list, .gitignore, and pii-unreadable-file in .gitleaks.toml in step.

set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

BLOCKED_EXT='pdf|doc|docx|ppt|pptx|xls|xlsm|xlsx|csv|tsv|vcf|msg|eml|pst|mbox|odt|ods|odp|rtf|pages|numbers|key'

# No exceptions in this repo.

found=0
while IFS= read -r -d '' f; do
  if printf '%s' "$f" | grep -qiE "\.($BLOCKED_EXT)$" \
     ; then
    if [ "$found" -eq 0 ]; then
      echo ""
      echo "BLOCKED: nothing here can read inside these files, so a real name"
      echo "         could be hiding in one. They must not be committed."
      echo ""
      found=1
    fi
    echo "  $f"
  fi
done < <(git ls-files -z)

if [ "$found" -eq 1 ]; then
  echo ""
  echo "Move them outside the repo, or into gitignored pitch-coach-knowledge/."
  echo "If one genuinely belongs in git, it needs a documented exception in"
  echo ".github/scripts/check-file-types.sh, not a --force."
  echo ""
  exit 1
fi

echo "No unreadable file types are tracked."
