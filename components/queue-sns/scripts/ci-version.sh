#!/usr/bin/env bash
# @intent Set the next marketplace version of thonnas-package.json for the release channel of this branch.
#   beta    -> X.Y.Z-beta.N   (pre-release, published to the beta marketplace)
#   staging -> X.Y.Z-rc.N     (release candidate)
#   main    -> X.Y.Z          (stable)
#   Any other branch: nothing to do.
#   Default:        change the file only, so the build packs the new version.
#   --local-commit: also commit the change on the runner (never pushed), for builds that need a clean tree.
#   --record:       after a successful publish, compute the same version again from the same commit,
#                   then commit, push and tag. A failed run leaves no commit and no tag.
#   --print:        print the next version and change nothing.
#   <dir>:          optional package directory, for a package that is not in the current directory.
# Git tags (one per published version) are the record of what is taken, so branches do not need
# to be merged back for the next version to be right.
set -euo pipefail

RECORD=0
LOCAL_COMMIT=0
PRINT=0
TARGET_DIR=""
for arg in "$@"; do
  case "$arg" in
    --record) RECORD=1 ;;
    --local-commit) LOCAL_COMMIT=1 ;;
    --print) PRINT=1 ;;
    *) [ -z "$TARGET_DIR" ] && TARGET_DIR="$arg" ;;
  esac
done

# @intent Artifacts are downloaded at the workspace root, which is not the package dir when the package lives in a subfolder
ARTIFACTS_DIR="${GITHUB_WORKSPACE:-$PWD}/artifacts"

# @intent Optional directory argument names the package dir; else cwd when thonnas-package.json is here; else the script's package root
if [ -n "$TARGET_DIR" ]; then
  cd "$TARGET_DIR"
elif [ ! -f thonnas-package.json ]; then
  cd "$(dirname "$0")/.."
fi

REF_NAME="${THONNAS_CI_BRANCH:-${GITHUB_REF_NAME:-$(git branch --show-current 2>/dev/null || true)}}"
case "$REF_NAME" in
  beta) CHANNEL="beta" ;;
  staging) CHANNEL="rc" ;;
  main | master) CHANNEL="stable" ;;
  *)
    echo "Skipping version change on ref '${REF_NAME:-detached}' (only beta, staging and main release)."
    exit 0
    ;;
esac

# @intent Tags are the record of published versions; a shallow or tagless clone would hand out a taken version
if [ -n "${GITHUB_ACTIONS:-}" ]; then
  git fetch origin --tags --force >/dev/null 2>&1 || true
fi

PREV="$(node -p "require('./thonnas-package.json').version")"
VER="$(git tag --list | CHANNEL="$CHANNEL" node -e '
const fs = require("fs");
const tags = new Set(fs.readFileSync(0, "utf8").split(/\r?\n/).map((t) => t.trim()).filter(Boolean));
const channel = process.env.CHANNEL;
const pkg = JSON.parse(fs.readFileSync("thonnas-package.json", "utf8"));
const current = String(pkg.version || "0.1.0");
const m = current.match(/^(\d+)\.(\d+)\.(\d+)(?:-(beta|rc)\.(\d+))?$/);
if (!m) {
  console.error("Unsupported version for a release bump:", current);
  process.exit(1);
}
let [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
const pre = m[4];
const preN = m[5] === undefined ? -1 : Number(m[5]);
const base = () => `${major}.${minor}.${patch}`;
const released = () => tags.has(base());
let next;
if (channel === "beta") {
  // A stable or release-candidate version in the file, or a base that is already released, means the next beta belongs to the next minor
  let n = pre === "beta" ? preN + 1 : 0;
  if (pre !== "beta" || released()) {
    minor += 1;
    patch = 0;
    n = 0;
  }
  while (tags.has(`${base()}-beta.${n}`)) n += 1;
  next = `${base()}-beta.${n}`;
} else {
  // A released base can only be followed by a patch (a fix made directly on staging or main)
  while (released()) patch += 1;
  if (channel === "rc") {
    let n = 0;
    while (tags.has(`${base()}-rc.${n}`)) n += 1;
    next = `${base()}-rc.${n}`;
  } else {
    next = base();
  }
}
process.stdout.write(next);
')"

if [ "$PRINT" -eq 1 ]; then
  echo "$VER"
  exit 0
fi

VER="$VER" node -e '
const fs = require("fs");
const pkg = JSON.parse(fs.readFileSync("thonnas-package.json", "utf8"));
pkg.version = process.env.VER;
fs.writeFileSync("thonnas-package.json", `${JSON.stringify(pkg, null, 2)}\n`);
'
echo "version ${PREV} -> ${VER} (${CHANNEL} channel, branch ${REF_NAME})"

BOT_NAME="github-actions[bot]"
BOT_EMAIL="41898282+github-actions[bot]@users.noreply.github.com"

if [ "$RECORD" -ne 1 ]; then
  if [ "$LOCAL_COMMIT" -eq 1 ] && ! git diff --quiet -- thonnas-package.json; then
    git -c user.name="$BOT_NAME" -c user.email="$BOT_EMAIL" commit -q \
      -m "chore: version for this build (local to the runner, never pushed)" -- thonnas-package.json
  fi
  echo "Version set for this build only; it is committed and tagged after a successful publish."
  exit 0
fi

if [ -z "${GITHUB_ACTIONS:-}" ]; then
  echo "Skipping git commit/tag/push outside GitHub Actions."
  exit 0
fi

# @intent Refuse to record a version that this run did not build
if [ -d "$ARTIFACTS_DIR" ] && ! find "$ARTIFACTS_DIR" -name "*-${VER}.tgz" | grep -q .; then
  echo "No built tarball for ${VER} in ${ARTIFACTS_DIR}; not recording the version." >&2
  exit 1
fi

git config user.name "$BOT_NAME"
git config user.email "$BOT_EMAIL"
git checkout -B "$REF_NAME"

git add thonnas-package.json
if git diff --cached --quiet; then
  echo "thonnas-package.json unchanged; not creating a bump commit."
else
  git commit -m "chore: bump version to ${VER} [skip cicd]"
fi

# @intent Retry push when another package bumped the branch in parallel
for attempt in 1 2 3 4 5; do
  if git push origin "$REF_NAME"; then
    break
  fi
  if [ "$attempt" -eq 5 ]; then
    echo "git push origin ${REF_NAME} failed after ${attempt} attempts" >&2
    exit 1
  fi
  echo "push rejected; rebase onto origin/${REF_NAME} (attempt ${attempt})"
  git fetch origin "$REF_NAME"
  git rebase "origin/${REF_NAME}"
done

# @intent Tag only once the bump commit is on the branch, so the tag names the pushed commit
if git rev-parse "refs/tags/${VER}" >/dev/null 2>&1; then
  echo "Tag ${VER} already exists."
else
  git tag -a "$VER" -m "${VER}"
  git push origin "$VER"
fi

