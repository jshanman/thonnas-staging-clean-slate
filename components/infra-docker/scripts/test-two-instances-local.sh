#!/usr/bin/env bash
# @intent FEAT-016 smoke test: run two instances of ONE project side by side with the real start/stop
# scripts and a real Docker daemon, and prove they do not share a network, containers or DNS names.
#
#   bash scripts/test-two-instances-local.sh
#
# Needs: docker with compose v2, and the busybox:1.36 image (pulled on first run). Uses host ports
# 18081 and 18082 (override with SMOKE_PORT_A / SMOKE_PORT_B). Everything it creates is removed on exit.
# The compose entry files are the real ones from this component; only generated/*.yml is a tiny fixture.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPONENT="$(cd "$SCRIPT_DIR/.." && pwd)"
PORT_A="${SMOKE_PORT_A:-18081}"
PORT_B="${SMOKE_PORT_B:-18082}"
INST_A="smoke-a-$$"
INST_B="smoke-b-$$"
IMAGE="busybox:1.36"

if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
  echo "SKIP: docker is not available" >&2
  exit 0
fi

FIXTURE="$(mktemp -d)"
FAILED=1
cleanup() {
  for inst in "$INST_A" "$INST_B"; do
    docker compose -p "$inst" down -v --remove-orphans >/dev/null 2>&1 || true
    docker network rm "${inst}-thonnas-network" >/dev/null 2>&1 || true
  done
  rm -rf "$FIXTURE"
  [ "$FAILED" -eq 0 ] && echo "two-instance smoke test passed" || echo "two-instance smoke test FAILED" >&2
}
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }

# --- fixture project: real compose entry files, tiny generated stack --------------------------------
mkdir -p "$FIXTURE/.thonnas" "$FIXTURE/components/infra-docker/generated"
printf '{"name":"smoke","version":"1.0.0","thonnas":{"package_type":"project"}}' > "$FIXTURE/thonnas-package.json"
for f in docker-compose.yml docker-compose.override.yml docker-compose.devtools.yml; do
  cp "$COMPONENT/$f" "$FIXTURE/components/infra-docker/$f"
done
G="$FIXTURE/components/infra-docker/generated"
cat > "$G/docker-compose.generated.yml" <<EOF
name: smoke
services:
  web:
    image: $IMAGE
    environment:
      SMOKE_ID: \${THONNAS_INSTANCE:-none}
    command: ["sh", "-c", "mkdir -p /www && echo \$\$SMOKE_ID > /www/index.html && httpd -f -p 8080 -h /www"]
    ports:
      - "\${SMOKE_PORT:-18080}:8080"
    networks: [thonnas-network]
  probe:
    image: $IMAGE
    command: ["sleep", "3600"]
    networks: [thonnas-network]
networks:
  thonnas-network:
    external: true
    name: \${THONNAS_NETWORK_NAME:-smoke-thonnas-network}
EOF
echo 'include: []' > "$G/docker-compose.override.generated.yml"
cat > "$G/docker-compose.devtools.generated.yml" <<EOF
name: smoke
services:
  devtools-node:
    image: $IMAGE
    command: ["sleep", "3600"]
    networks: [thonnas-network]
EOF

start_instance() { # instance port
  ( cd "$FIXTURE" && THONNAS_PROJECT_ROOT="$FIXTURE" THONNAS_PROJECT_NAME=smoke THONNAS_INSTANCE="$1" SMOKE_PORT="$2" \
      bash "$SCRIPT_DIR/start.development.sh" >/dev/null )
}
stop_instance() { # instance
  ( cd "$FIXTURE" && THONNAS_PROJECT_ROOT="$FIXTURE" THONNAS_PROJECT_NAME=smoke THONNAS_INSTANCE="$1" \
      bash "$SCRIPT_DIR/stop.development.sh" >/dev/null )
}
running() { docker ps --filter "label=com.docker.compose.project=$1" --format '{{.Names}}' | wc -l | tr -d ' '; }
hook() { bash "$SCRIPT_DIR/instance-status.sh" --instance "$1" --root "$2"; }

docker image inspect "$IMAGE" >/dev/null 2>&1 || docker pull "$IMAGE" >/dev/null

# --- before: nothing exists under either name -------------------------------------------------------
set +e; hook "$INST_A" "$FIXTURE"; RC=$?; set -e
[ "$RC" -eq 0 ] || fail "status hook should report free before start (got $RC)"

# --- start both instances ---------------------------------------------------------------------------
start_instance "$INST_A" "$PORT_A"
start_instance "$INST_B" "$PORT_B"

docker network inspect "${INST_A}-thonnas-network" >/dev/null 2>&1 || fail "network for $INST_A missing"
docker network inspect "${INST_B}-thonnas-network" >/dev/null 2>&1 || fail "network for $INST_B missing"
[ "${INST_A}-thonnas-network" != "${INST_B}-thonnas-network" ] || fail "networks are not distinct"
[ "$(running "$INST_A")" -ge 3 ] || fail "expected web, probe and devtools-node running for $INST_A"
[ "$(running "$INST_B")" -ge 3 ] || fail "expected web, probe and devtools-node running for $INST_B"
echo "both instances running with distinct networks"

# --- each instance resolves its OWN sibling by service name ------------------------------------------
probe_of() { docker ps --filter "label=com.docker.compose.project=$1" --filter "label=com.docker.compose.service=probe" --format '{{.Names}}'; }
for _ in 1 2 3 4 5 6 7 8 9 10; do
  GOT_A="$(docker exec "$(probe_of "$INST_A")" wget -qO- http://web:8080 2>/dev/null | tr -d '\r\n' || true)"
  [ "$GOT_A" = "$INST_A" ] && break
  sleep 1
done
GOT_B="$(docker exec "$(probe_of "$INST_B")" wget -qO- http://web:8080 2>/dev/null | tr -d '\r\n' || true)"
[ "$GOT_A" = "$INST_A" ] || fail "probe in $INST_A reached '$GOT_A' instead of its own web"
[ "$GOT_B" = "$INST_B" ] || fail "probe in $INST_B reached '$GOT_B' instead of its own web"
echo "service-name resolution stays inside each instance"

# --- status hook sees the running stack and tells roots apart ---------------------------------------
set +e
hook "$INST_A" "$FIXTURE"; RC_MINE=$?
hook "$INST_A" "$FIXTURE/../some-other-checkout"; RC_OTHER=$?
set -e
[ "$RC_MINE" -eq 1 ] || fail "status hook should report running for this root (got $RC_MINE)"
[ "$RC_OTHER" -eq 2 ] || fail "status hook should report occupied for another root (got $RC_OTHER)"
echo "status hook reports mine=1 other=2"

# --- stopping one instance leaves the other running -------------------------------------------------
stop_instance "$INST_A"
# stop.development.sh stops the main stack and the separately started devtools container
service_running() { docker ps --filter "label=com.docker.compose.project=$1" --filter "label=com.docker.compose.service=$2" --format '{{.Names}}' | wc -l | tr -d ' '; }
[ "$(service_running "$INST_A" web)" -eq 0 ] || fail "$INST_A web still running after stop"
[ "$(service_running "$INST_A" probe)" -eq 0 ] || fail "$INST_A probe still running after stop"
[ "$(service_running "$INST_A" devtools-node)" -eq 0 ] || fail "$INST_A devtools-node still running after stop"
[ "$(running "$INST_A")" -eq 0 ] || fail "$INST_A still has running containers after stop"
[ "$(service_running "$INST_B" devtools-node)" -eq 1 ] || fail "stopping $INST_A stopped the devtools container of $INST_B"
[ "$(running "$INST_B")" -ge 3 ] || fail "$INST_B was affected by stopping $INST_A"
echo "stopping $INST_A left $INST_B running"

FAILED=0

