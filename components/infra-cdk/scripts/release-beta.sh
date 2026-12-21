#!/usr/bin/env bash
# @intent THE canonical "get the beta app running" script — identical whether this is the very
# first run right after `thonnas infra apply` provisioned the compose-host EC2 (which only
# installs docker and clones the repo; see compose-host-stack.ts) or the Nth release afterward.
# No separate bootstrap sequence: components/modules are git-tracked, so `git reset --hard` alone
# brings new ones onto the box; `thonnas lib ci` (not `lib install`) restores the gitignored
# `.thonnas/libs/` tree to exactly what's locked in the already-committed lockfile — deterministic,
# same as `npm ci` vs `npm install` in a deploy pipeline. Dependency *resolution* (deciding which
# version of a new lib/component to add) is an authoring-time action a human runs locally and
# commits; this script only ever restores what was already decided. `thonnas setup` always runs
# too, since updated code may have added a new component with its own setup step. Safe to run
# repeatedly and safe to call from CI: every step is idempotent, and remote command output is
# polled and surfaced so failures are visible to whichever caller (human shell or GitHub Actions)
# invoked this script.
set -euo pipefail

# @intent On Windows, botocore's own stdout writer crashes on the unicode glyphs (checkmarks, etc.)
# aws CLI/SSM output contains unless Python is forced into UTF-8 mode; harmless no-op elsewhere.
export PYTHONUTF8=1

# @intent Despite the "-beta" filename (kept as-is: it's referenced by exact path from multiple
# repos' thonnas-cicd.json release.compose-host steps, and renaming it would mean updating every
# one of them), this script works for any env -- the name predates compose-host deploys existing
# for staging/production. Precedence: --env flag > THONNAS_RELEASE_ENV > beta (unchanged default,
# so every existing CI caller keeps working without modification).
THONNAS_ENV="${THONNAS_RELEASE_ENV:-beta}"
while [ "$#" -gt 0 ]; do
  case "$1" in
    --env)
      THONNAS_ENV="$2"
      shift 2
      ;;
    --env=*)
      THONNAS_ENV="${1#--env=}"
      shift
      ;;
    *)
      echo "[release-beta] unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

# @intent The region lives in project/config.json (beta.AWS_REGION); a hard-coded default pointed at the wrong region and "no running instance" followed.
CONFIG_REGION=$(python3 -c 'import json,sys; c=json.load(open(sys.argv[1])); print((c.get("beta") or {}).get("AWS_REGION") or (c.get("default") or {}).get("AWS_REGION") or "")' "$(dirname "${BASH_SOURCE[0]}")/../../../project/config.json" 2>/dev/null || true)
AWS_REGION="${AWS_REGION:-${THONNAS_BETA_REGION:-${CONFIG_REGION:-us-east-1}}}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
_COMPONENT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
_REPO_ROOT="$(cd "$_COMPONENT_ROOT/../.." && pwd)"

# @intent Match the branch the compose-host EC2 actually cloned (see resolve-strategies.ts's own
# THONNAS_COMPOSE_GIT_BRANCH resolution, which defaults to "main"), not an independent "master"
# default -- a repo whose default branch is "main" would otherwise fail every release with
# "couldn't find remote ref master". THONNAS_BETA_BRANCH remains a supported explicit override.
_CONFIG_JSON_BRANCH=""
if [ -f "${_REPO_ROOT}/project/config.json" ]; then
  _CONFIG_JSON_BRANCH=$(grep -o '"THONNAS_COMPOSE_GIT_BRANCH"[[:space:]]*:[[:space:]]*"[^"]*"' "${_REPO_ROOT}/project/config.json" 2>/dev/null | head -1 | sed 's/.*:[[:space:]]*"\(.*\)"/\1/' || true)
fi
BRANCH="${THONNAS_BETA_BRANCH:-${THONNAS_COMPOSE_GIT_BRANCH:-${_CONFIG_JSON_BRANCH:-main}}}"
REPO_DIR="${THONNAS_BETA_REPO_DIR:-/opt/thonnas-app}"
COMPOSE_COMPONENT="${THONNAS_BETA_COMPOSE_COMPONENT:-infra-docker}"
export AWS_REGION

if [ -n "${THONNAS_BETA_INSTANCE_ID:-}" ]; then
  INSTANCE_ID="$THONNAS_BETA_INSTANCE_ID"
  echo "[release-beta] using explicit THONNAS_BETA_INSTANCE_ID=$INSTANCE_ID"
else
  # @intent No stored instance id needed: the compose-host instance Name tag is deterministic
  # from project name + env (resolve-compose-host-name.js mirrors buildEnvProfile's stackPrefix
  # computation), so look it up fresh every run. This also means release-beta.sh keeps working
  # unmodified across a `thonnas infra apply` instance replacement (new instance id, same tag) —
  # no manual THONNAS_BETA_INSTANCE_ID/secret update required. Requires `npm run build` in
  # components/infra-cdk to have produced dist/ first (same prerequisite infra:apply already has).
  NAME_TAG=$(node "$SCRIPT_DIR/resolve-compose-host-name.js" --env "$THONNAS_ENV" --component "$COMPOSE_COMPONENT")
  echo "[release-beta] resolving instance by Name tag: $NAME_TAG"
  MATCHES=$(aws ec2 describe-instances \
    --filters "Name=tag:Name,Values=$NAME_TAG" "Name=instance-state-name,Values=running" \
    --query "Reservations[].Instances[].InstanceId" --output text)
  MATCH_COUNT=$(echo "$MATCHES" | wc -w)
  if [ "$MATCH_COUNT" -eq 0 ]; then
    echo "[release-beta] ERROR: no running instance found with Name tag '$NAME_TAG'" >&2
    exit 1
  elif [ "$MATCH_COUNT" -gt 1 ]; then
    echo "[release-beta] ERROR: found $MATCH_COUNT running instances with Name tag '$NAME_TAG' (expected exactly 1): $MATCHES" >&2
    exit 1
  fi
  INSTANCE_ID="$MATCHES"
  echo "[release-beta] resolved instance: $INSTANCE_ID"
fi

echo "[release-beta] instance=$INSTANCE_ID region=$AWS_REGION branch=$BRANCH repo=$REPO_DIR"

# @intent Single remote script so the whole release is one SSM invocation (simpler polling/log
# capture than chaining several send-command calls, and avoids races between steps).
REMOTE_SCRIPT=$(cat <<REMOTE
set -euo pipefail
log() { echo "[release-beta \$(date -u +%H:%M:%SZ)] \$*"; }

# @intent Every release rebuilds images, and nothing removed what the previous one left: the docker
# data volume filled up, and Mongo could not write its journal and took the site down. Two levels:
# the safe level only drops what no container can use (untagged layers, build cache above a bound
# that still keeps the next build warm) and so also runs when the release fails, which is exactly
# when a retry needs the space. The full level also drops whole images, stopped containers and
# anonymous volumes that nothing uses, so it runs only once the new stack is up: before that, the
# previous release's images are the only thing a failed start can fall back on.
# Cleanup never fails a release (every command is guarded).
docker_usage() { df -h "\$(docker info -f '{{.DockerRootDir}}' 2>/dev/null || echo /var/lib/docker)" 2>/dev/null | awk 'NR==2 {print \$3 " used, " \$4 " free (" \$5 ")"}'; }
cleanup_safe() {
  docker image prune -f >/dev/null 2>&1 || true
  docker builder prune -f --keep-storage "${THONNAS_RELEASE_BUILD_CACHE_KEEP:-2gb}" >/dev/null 2>&1 || true
}
cleanup_full() {
  log "Step 9/9: remove what the previous release left (docker disk before: \$(docker_usage))"
  # @intent Only containers outside this compose project: its own exited one-shot init containers stay, for their logs.
  docker container prune -f --filter "label!=com.docker.compose.project=\${PROJECT_NAME:-none}" >/dev/null 2>&1 || log "container cleanup failed (non-fatal)"
  docker image prune -af >/dev/null 2>&1 || log "image cleanup failed (non-fatal)"
  # @intent Without --all this removes anonymous volumes only (each recreated container left one behind); named volumes hold the data and are never touched.
  docker volume prune -f >/dev/null 2>&1 || log "volume cleanup failed (non-fatal)"
  cleanup_safe
  log "docker disk after: \$(docker_usage)"
}
trap 'RC=\$?; if [ "\$RC" -ne 0 ]; then log "Release failed (exit \$RC); freeing build leftovers only"; cleanup_safe; log "docker disk: \$(docker_usage)"; fi' EXIT

log "Step 0/9: refresh the thonnas CLI (always: a host that kept an old CLI could not validate the current lock)"
curl -fsSL "https://thonnas.parfiamlabs.com/install-beta?agree-to-terms=yes&v=latest" | bash || log "CLI refresh failed (continuing with the installed one)"
export PATH="/usr/bin:\$PATH"
command -v thonnas >/dev/null 2>&1 || { log "thonnas CLI missing after refresh"; exit 1; }
log "thonnas \$(thonnas --version)"

cd "${REPO_DIR}"

# @intent Everything up to and including the image build runs while the previous release keeps
# serving: the stack used to be stopped first, so the site was down for the whole build, and a
# build that failed (it did, on a full disk) left it down. Now a failure before "stop" changes
# nothing that is running, and the downtime is only stop + start.
log "Step 1/9: update repo in place (fetch + reset to origin/${BRANCH})"
DIRTY=\$(git status --porcelain)
if [ -n "\$DIRTY" ]; then
  log "WARNING: discarding uncommitted local drift before reset:"
  echo "\$DIRTY"
fi
git fetch origin "${BRANCH}"
git reset --hard "origin/${BRANCH}"
log "Now at \$(git rev-parse --short HEAD): \$(git log -1 --pretty=%s)"

log "Step 2/9: thonnas lib ci --yes (restore .thonnas/libs/ to exactly what's locked; deploy-restore, never touches components/)"
thonnas lib ci --yes

log "Step 3/9: thonnas setup --continue-on-error --env ${THONNAS_ENV} (in case updated code added a component with its own setup step)"
thonnas setup --continue-on-error --env ${THONNAS_ENV} || log "setup had failures (non-fatal)"

log "Step 4/9: thonnas config resolve --env ${THONNAS_ENV} (reads the secrets already in Secrets Manager; the host role is read-only, and config setup --env ${THONNAS_ENV} is run from the development machine before merge/deploy)"
thonnas config resolve --env ${THONNAS_ENV}

log "Step 5/9: thonnas build --continue-on-error --env ${THONNAS_ENV}"
thonnas build --continue-on-error --env ${THONNAS_ENV} || log "build had failures (non-fatal)"

log "Step 6/9: build images while the running stack keeps serving"
PRE_BUILD_SCRIPT="components/${COMPOSE_COMPONENT}/scripts/start.${THONNAS_ENV}.sh"
if [ -f "\$PRE_BUILD_SCRIPT" ] && grep -q START_BUILD_ONLY "\$PRE_BUILD_SCRIPT"; then
  THONNAS_ENV=${THONNAS_ENV} START_BUILD_ONLY=1 bash "\$PRE_BUILD_SCRIPT"
else
  log "\$PRE_BUILD_SCRIPT has no build-only mode; images will be built during start (after stop)"
fi

log "Step 7/9: thonnas stop --env ${THONNAS_ENV}"
thonnas stop --env ${THONNAS_ENV} || log "stop had failures (continuing; containers may not have been running)"

log "Step 8/9: thonnas start --env ${THONNAS_ENV}"
docker network create thonnas-network 2>/dev/null || true
# @intent \`docker compose up\` reuses a container already sitting in "created"/"exited" state
# instead of recreating it, even with a fresh image — so a one-shot init container (db-migrate,
# provisioning, etc.) that failed on a previous run stays broken forever until force-recreated.
# Clear any such stragglers from this project before starting so init containers always get a
# genuinely fresh attempt this release. Same project-name resolution as start.beta.sh.
PROJECT_NAME="\${THONNAS_PROJECT_NAME:-}"
if [ -z "\$PROJECT_NAME" ]; then
  PROJECT_NAME=\$(grep -E '"THONNAS_PROJECT_NAME"' project/config.json 2>/dev/null | sed -n 's/.*"THONNAS_PROJECT_NAME"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1) || true
fi
if [ -z "\$PROJECT_NAME" ]; then
  PROJECT_NAME=\$(grep -E '"name"' thonnas-package.json | head -1 | sed -n 's/.*"name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p') || true
fi
if [ -n "\$PROJECT_NAME" ]; then
  STALE=\$(docker ps -a --filter "label=com.docker.compose.project=\$PROJECT_NAME" --filter "status=created" --filter "status=exited" -q) || true
  if [ -n "\$STALE" ]; then
    log "Removing \$(echo "\$STALE" | wc -l) stale one-shot container(s) before start"
    # @intent -v: a one-shot container (dbt-mongo-init) keeps ~600MB of scratch in an anonymous volume, which a plain rm leaves behind on every release.
    docker rm -f -v \$STALE >/dev/null
  fi
else
  log "WARNING: could not determine compose project name; skipping stale-container cleanup"
fi
# @intent A reverse-proxy container that is not part of this compose project (left by an older deploy) makes compose fail with a name conflict and
# takes the whole site down. Keep serving through it: start.beta.sh honours SKIP_REVERSE_PROXY=1.
if docker ps --format '{{.Names}}' | grep -q 'reverse-proxy'; then
  log "A reverse-proxy container is already running (thonnas stop leaves it up, and recreating it fails with a name conflict); keeping it (SKIP_REVERSE_PROXY=1)"
  export SKIP_REVERSE_PROXY=1
fi
thonnas start --env ${THONNAS_ENV}

cleanup_full

log "Release complete"
REMOTE
)

# @intent The `commands=...` shorthand for --parameters cannot carry a multi-line script (AWS CLI
# flattens/mis-escapes it); build a proper JSON parameters document instead.
PARAMS_FILE="${TMPDIR:-${TEMP:-/tmp}}/thonnas-release-beta-params-$$.json"
trap 'rm -f "$PARAMS_FILE"' EXIT
python3 -c 'import json,sys; print(json.dumps({"commands": [sys.stdin.read()]}))' <<<"$REMOTE_SCRIPT" > "$PARAMS_FILE"
# @intent aws.exe on Windows doesn't understand Git Bash's /tmp path; use a native path for file://
if command -v cygpath >/dev/null 2>&1; then
  PARAMS_FILE_NATIVE=$(cygpath -w "$PARAMS_FILE")
else
  PARAMS_FILE_NATIVE="$PARAMS_FILE"
fi

CMD_ID=$(aws ssm send-command \
  --instance-ids "$INSTANCE_ID" \
  --document-name "AWS-RunShellScript" \
  --comment "thonnas release beta" \
  --timeout-seconds 1800 \
  --parameters "file://$PARAMS_FILE_NATIVE" \
  --query "Command.CommandId" --output text)

echo "[release-beta] SSM command: $CMD_ID (polling, up to 30 min)"
STATUS="InProgress"
for i in $(seq 1 180); do
  STATUS=$(aws ssm get-command-invocation --command-id "$CMD_ID" --instance-id "$INSTANCE_ID" --query "Status" --output text 2>/dev/null || echo "Pending")
  case "$STATUS" in
    Success|Failed|Cancelled|TimedOut) break ;;
  esac
  sleep 10
done
aws ssm get-command-invocation --command-id "$CMD_ID" --instance-id "$INSTANCE_ID" --query "StandardOutputContent" --output text
echo "----- stderr -----"
aws ssm get-command-invocation --command-id "$CMD_ID" --instance-id "$INSTANCE_ID" --query "StandardErrorContent" --output text

echo "[release-beta] final status: $STATUS"
if [ "$STATUS" != "Success" ]; then
  echo "[release-beta] FAILED"
  exit 1
fi

