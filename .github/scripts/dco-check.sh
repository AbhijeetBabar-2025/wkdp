#!/usr/bin/env bash
# Developer Certificate of Origin: every commit in a pull request must carry a
# "Signed-off-by: Name <email>" line matching its author (git commit -s). Bot commits ([bot] authors) are exempt.
# Usage: dco-check.sh <base sha> <head sha>
set -euo pipefail
base="$1"; head="$2"
missing=0
for c in $(git rev-list --no-merges "$base..$head"); do
  author="$(git log -1 --format='%an <%ae>' "$c")"
  # Bots (Dependabot, GitHub Actions) can't certify the DCO; their updates still go through every other check and review.
  case "$(git log -1 --format='%an' "$c")" in *"[bot]") echo "Skipping bot commit $(git log -1 --format='%h %an' "$c")."; continue ;; esac
  if ! git log -1 --format=%B "$c" | grep -qiF "Signed-off-by: $author"; then
    echo "::error::Commit $(git log -1 --format='%h %s' "$c") has no 'Signed-off-by: $author' line."
    missing=1
  fi
done
if [ "$missing" -ne 0 ]; then
  echo "Sign off each commit to certify the DCO (https://developercertificate.org): git commit -s."
  echo "To fix existing commits: git rebase --signoff $base, then git push --force-with-lease."
  exit 1
fi
echo "All commits are signed off."
