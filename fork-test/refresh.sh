#!/usr/bin/env bash
# FORK TEST SERVER ONLY — bring `test` up to date: merge upstream dev, then
# every branch in branches.txt. Stops at the first conflict for you to resolve
# (then commit and run this again). Verifies after the merges.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; root="$(dirname "$here")"
cd "$root"
[ "$(git branch --show-current)" = test ] || { echo "check out the test branch first" >&2; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "commit or set aside changes first" >&2; exit 1; }
git fetch -q origin; git fetch -q fork
merge() { git merge --no-edit -m "Merge $1 into test" "$1" || { echo "Conflict merging $1: resolve, commit, rerun." >&2; exit 1; }; }
merge origin/dev
grep -vE '^\s*(#|$)' "$here/branches.txt" | while read -r b; do
  if git rev-parse -q --verify "fork/$b" >/dev/null && \
     { ! git rev-parse -q --verify "$b" >/dev/null || git merge-base --is-ancestor "$b" "fork/$b"; }; then
    merge "fork/$b"
  else
    merge "$b"
  fi
done
npm run verify
echo "Next: git push fork test && fork-test/deploy.sh"
