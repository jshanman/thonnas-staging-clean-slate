#!/usr/bin/env bash
# @intent Bump CLI to the next SemVer -beta.N, commit it, and tag with that version
set -euo pipefail
cd "$(dirname "$0")/.."

REF_NAME="${GITHUB_REF_NAME:-$(git branch --show-current 2>/dev/null || true)}"
if [ "$REF_NAME" != "beta" ]; then
  echo "Skipping version bump on ref '${REF_NAME:-detached}' (only runs on beta)."
  exit 0
fi

# @intent Install deps so bump-version.js can require semver (version runs before compile)
if [ ! -d node_modules/semver ]; then
  npm ci
fi

PREV="$(node -p "require('./thonnas-package.json').version")"
# @intent First beta hop is preminor (0.3.1 -> 0.4.0-beta.0); later merges bump -beta.N
npm run version:bump -- --beta
VER="$(node -p "require('./thonnas-package.json').version")"
echo "CLI version ${PREV} -> ${VER}"

if [ -z "${GITHUB_ACTIONS:-}" ]; then
  echo "Skipping git commit/tag/push outside GitHub Actions."
  exit 0
fi

git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git checkout -B beta
git fetch origin --tags --force >/dev/null 2>&1 || true

TAGS_TO_PUSH=()

# @intent Tag the version already on HEAD if CI previously skipped bump (e.g. 0.3.1)
if [ -n "$PREV" ] && ! git rev-parse "refs/tags/${PREV}" >/dev/null 2>&1; then
  git tag -a "$PREV" -m "CLI ${PREV}"
  TAGS_TO_PUSH+=("$PREV")
  echo "Tagged current version ${PREV} before bump commit"
else
  echo "Tag ${PREV} already exists; not retagging"
fi

git add thonnas-package.json
if git diff --cached --quiet; then
  echo "thonnas-package.json unchanged; not creating a bump commit."
else
  git commit -m "chore(cli): bump version to ${VER} [skip cicd]"
fi

if git rev-parse "refs/tags/${VER}" >/dev/null 2>&1; then
  echo "Tag ${VER} already exists locally."
else
  git tag -a "$VER" -m "CLI ${VER}"
  TAGS_TO_PUSH+=("$VER")
fi

git push origin beta
if [ "${#TAGS_TO_PUSH[@]}" -gt 0 ]; then
  git push origin "${TAGS_TO_PUSH[@]}"
  echo "Pushed branch beta and tags ${TAGS_TO_PUSH[*]}"
else
  echo "Pushed branch beta; no new tags"
fi

