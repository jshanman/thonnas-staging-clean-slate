#!/usr/bin/env bash
# @intent FEAT-016 phase 2 live check: run the REAL infra-docker e2e-build in a scratch project, read the
# host-port manifest it writes, then start two checkouts of that project on a real Docker daemon with no
# manual port variables and prove each answers on its own host port.
#
#   bash test/live/two-roots-allocated-ports.sh [--step generate|start|release|exhaust|concurrent|repeated-installs|token-compare|all]
#
#   generate  real e2e-build in a scratch project; inspect generated/host-ports.json and the project-root label
#             (also checks that a template port written as {hostPort:<endpoint>} is reported as not remappable)
#   start     two checkouts via the built CLI: defaults for the first, moved ports for the second, stable on a
#             restart, and the upgrade case (registry record without ports while the stack already runs)
#   release   (phase 3) stop keeps the reservation and a restart reuses it; the status hook reports the ports the running
#             stack holds; a registry wipe while stacks run does not break a start or take a held port;
#             `stop --release --reset` frees a checkout; a deleted, stopped checkout is reclaimed by the next start
#   exhaust   a narrowed THONNAS_PORT_RANGE with every port held: `thonnas start` exits 12 (no Docker needed)
#   concurrent  (phase 5) CONCURRENT_COUNT (default 3, at least 2) real `git worktree add` checkouts of one scratch project
#             run `thonnas start` at the same moment (one barrier releases them; the step fails unless the starts overlap).
#             Checks, whichever worktree becomes the primary: one primary, distinct instance names, distinct ports (registry
#             and Docker agree), each stack answers on its own web and loopback admin port, networks/containers/named
#             volumes are per instance, derived URLs carry each proxy port. Then a plain stop of one leaves the others
#             running; after stopping all, names, ports and volumes remain; a second concurrent round reuses them (a marker
#             written into each volume survives); `stop --release --reset` leaves no container, network, volume, record or
#             worktree. Needs git. Run by hand on Windows (Git Bash) and Linux (WSL); never both at once: they share the daemon.
#   repeated-installs  (phase 6) one component installed three times into one project (a plain install plus the aliases `one`
#             and `two`, written from test/live/fixtures/repeat-component, with a hand-written infra graph). Part 1, one
#             checkout: the real e2e-build writes six app keys plus the proxy with distinct defaults (the plain install keeps its
#             variable, labels name the installs); a literal port, a fixed container name, a shared volume name, two aliases that
#             derive one variable and an install missing from the graph each fail the build with a message that names the install
#             (the same template installed once only warns); then start: each install answers on its own web and loopback debug
#             port, Docker publishes them as reserved, each install has its own volume. Part 2, two git worktrees start at the
#             same moment: 14 distinct ports (registry and Docker agree), a plain stop of one leaves the other running, a second
#             round reuses names, ports and volume data, and `stop --release --reset` leaves nothing. Needs git and Docker.
#   token-compare  (phase 4, analysis only, no Docker, not part of `all`) renders a project whose compose template writes a
#             port as `{hostPort:<endpoint>}` twice: as today (a literal number) and with a temporary patched copy of the
#             renderer that emits `${<SERVICE>_<ENDPOINT>_HOST_PORT:-<n>}`; resolves two checkouts of each; prints the
#             rendered fragments, the manifests and what the allocator does. Set TOKEN_COMPARE_OUT=<file> to keep the output.
#             The renderer is never changed in the repository.
#
# Needs: the built CLI (npm run build in the cli component), the synced components/infra-docker with its
# node_modules (npm ci runs once if missing), and for `start` a Docker daemon with compose v2 plus the
# busybox:1.36 and nginx:1.27-alpine images (pulled on first run). Everything it creates is removed on exit.
# Primary default ports are free-port picks on this machine; the proxy's default host port 80 may be busy here,
# in which case the allocator moves it, so assertions compare against what the registry reserved.
set -euo pipefail

STEP="all"
while [ $# -gt 0 ]; do
  case "$1" in
    --step) STEP="${2:-all}"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
case "$STEP" in generate|start|release|exhaust|concurrent|repeated-installs|token-compare|all) ;; *) echo "--step must be generate, start, release, exhaust, concurrent, repeated-installs, token-compare or all" >&2; exit 2 ;; esac

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CLI="$HERE/dist/bin/thonnas.js"
VENDORED="$(cd "$HERE/../infra-docker" && pwd)"
[ -f "$CLI" ] || { echo "dist/bin/thonnas.js missing - run 'npm run build' first" >&2; exit 2; }
[ -f "$VENDORED/scripts/e2e-build.ts" ] || { echo "components/infra-docker is missing" >&2; exit 2; }

wp() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi; }
WORK="$HERE/test/live/.tmp/run-$$"
rm -rf "$WORK"; mkdir -p "$WORK/home"
export THONNAS_HOME="$(wp "$WORK/home")"
unset THONNAS_INSTANCE THONNAS_PROJECT_NAME THONNAS_PORT_RANGE PROBE_WEB_PORT PROBE_ADMIN_PORT REVERSE_PROXY_HOST_PORT

HOLD_PID=""
HOLD2_PID=""
EXTRA_INSTANCES=""
# teardown_registry <instances.json>: remove the stacks and networks of every instance a registry lists
teardown_registry() {
  [ -f "$1" ] || return 0
  command -v docker >/dev/null 2>&1 || return 0
  node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));for(const v of Object.values(r.instances))console.log(v.instance)' "$1" 2>/dev/null | tr -d '\r' | while read -r inst; do
    [ -n "$inst" ] || continue
    docker compose -p "$inst" down -v --remove-orphans >/dev/null 2>&1 || true
    docker network rm "${inst}-thonnas-network" >/dev/null 2>&1 || true
  done
}
cleanup() {
  [ -n "$HOLD_PID" ] && kill "$HOLD_PID" 2>/dev/null || true
  [ -n "$HOLD2_PID" ] && kill "$HOLD2_PID" 2>/dev/null || true
  # instances already removed from the registry (reclaimed or released) whose stopped containers may remain
  if command -v docker >/dev/null 2>&1; then
    for inst in $EXTRA_INSTANCES; do
      docker compose -p "$inst" down -v --remove-orphans >/dev/null 2>&1 || true
      docker network rm "${inst}-thonnas-network" >/dev/null 2>&1 || true
    done
  fi
  teardown_registry "$WORK/home/instances.json"
  teardown_registry "$WORK/home-release/instances.json"
  teardown_registry "$WORK/home-concurrent/instances.json"
  teardown_registry "$WORK/home-repeated/instances.json"
  rm -rf "$WORK"
}
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"0.0.0.0",()=>{console.log(s.address().port);s.close();});' | tr -d '\r'; }
json() { # file expression (js, `m` is the parsed file) ; prints the result
  node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(String(eval(process.argv[2])))' "$1" "$2" | tr -d '\r'
}

WEB_DEFAULT="${FORCE_WEB_DEFAULT:-$(free_port)}"
ADMIN_DEFAULT="$(free_port)"
LITERAL_PORT="$(free_port)"

# --- scratch project -------------------------------------------------------------------------------------
# scaffold <dir> [with-literal]: the real infra-docker component (synced copy), one app component whose compose
# template publishes two env-var ports (one loopback-only), and a hand-written infra graph (what
# `thonnas infra graph` would produce for it).
scaffold() {
  local dir="$1" literal="${2:-}"
  mkdir -p "$dir/.thonnas" "$dir/components/infra-docker" "$dir/components/probe-web" "$dir/project/generated"
  (cd "$VENDORED" && tar -c --exclude=node_modules --exclude=generated --exclude=dist --exclude=test .) | tar -x -C "$dir/components/infra-docker"
  printf '{"name":"e2eports","version":"1.0.0","dependencies":{"@thonnas/infra-docker":"*","@e2e/probe-web":"*"},"thonnas":{"package_type":"project"}}' > "$dir/thonnas-package.json"
  printf '{"name":"@e2e/probe-web","version":"1.0.0","dependencies":{"@thonnas/infra-docker":"*"},"thonnas":{"package_type":"component","key":"probe-web","component_type":"app"}}' > "$dir/components/probe-web/thonnas-package.json"
  local extra_port="" extra_endpoint=""
  if [ -n "$literal" ]; then
    extra_port="      - \"{hostPort:fixed}:8082\""
    extra_endpoint=",{\"name\":\"fixed\",\"host\":\"probe-web\",\"containerPort\":8082,\"hostPort\":$LITERAL_PORT}"
  fi
  cat > "$dir/components/probe-web/docker-compose.yml" <<EOF
# @intent Live-check probe: serves its instance name on two env-var host ports (one loopback-only)
services:
  {serviceName}:
    image: busybox:1.36
    environment:
      PROBE_ID: \${THONNAS_INSTANCE:-none}
    command: ["sh", "-c", "mkdir -p /www /adm && echo \$\$PROBE_ID > /www/index.html && echo \$\$PROBE_ID > /adm/index.html && (httpd -p 8081 -h /adm &) && httpd -f -p 8080 -h /www"]
    ports:
      - "\${PROBE_WEB_PORT:-$WEB_DEFAULT}:8080"
      - "127.0.0.1:\${PROBE_ADMIN_PORT:-$ADMIN_DEFAULT}:8081"
$extra_port
    volumes:
      - probe-data:/data
    networks:
      - thonnas-network
volumes:
  probe-data:
EOF
  # an external endpoint served through the reverse proxy, and a derivation that renders its URL (V-4.15)
  printf '{"default":{"endpoints":{"internal":{"default":{"protocol":"http","host":"probe-web","port":8080}},"external":{"default":{"protocol":"http","host":"probe.localhost"}}},"derivations":[{"name":"PROBE_EXTERNAL_URL","source":"{{endpoints.external.default.protocol}}://{{endpoints.external.default.host}}{{#if endpoints.external.default.port}}:{{endpoints.external.default.port}}{{/if}}"}]}}' > "$dir/components/probe-web/thonnas-infra.json"
  write_graph "$dir" "$extra_endpoint"
}

# write_graph <dir> [extra-endpoint-json]: the hand-written infra graph; it lives under generated/, so a git worktree
# does not get it and has to write its own
write_graph() {
  mkdir -p "$1/project/generated"
  printf '{"schemaVersion":"1","generatedAt":"2026-01-01T00:00:00Z","env":"development","nodes":[{"instanceKey":"probe-web","componentKey":"probe-web","implementsStrategies":[],"serviceName":"probe-web","endpoints":[{"name":"primary","host":"probe-web","containerPort":8080}%s]}],"edges":[],"unresolved":[],"portConflicts":[]}' "${2:-}" > "$1/project/generated/infra-graph.development.json"
}

# e2e_build <dir>: the real generator, run from the synced component against the scratch project
e2e_build() {
  [ -d "$VENDORED/node_modules" ] || (cd "$VENDORED" && npm ci >/dev/null 2>&1)
  (cd "$VENDORED" && THONNAS_PROJECT_ROOT="$(wp "$1")" THONNAS_SKIP_COMPOSE_VALIDATE=1 THONNAS_ENV=development \
     node --import tsx scripts/e2e-build.ts >"$1/e2e-build.out" 2>&1) || { cat "$1/e2e-build.out" >&2; fail "e2e-build failed in $1"; }
}

generate_step() {
  echo "== generate: real e2e-build in a scratch project"
  local A="$WORK/gen-a"
  scaffold "$A"; e2e_build "$A"
  local M="$A/components/infra-docker/generated/host-ports.json"
  [ -f "$M" ] || fail "e2e-build did not write generated/host-ports.json"
  [ "$(json "$M" 'm.schema_version')" = "1" ] || fail "manifest schema_version is not 1"
  [ "$(json "$M" 'm.ports.find(p=>p.key==="PROBE_WEB_PORT").default')" = "$WEB_DEFAULT" ] || fail "PROBE_WEB_PORT default missing or wrong"
  [ "$(json "$M" 'm.ports.find(p=>p.key==="PROBE_ADMIN_PORT").bind')" = "127.0.0.1" ] || fail "loopback bind of PROBE_ADMIN_PORT not kept"
  [ "$(json "$M" 'm.ports.find(p=>p.key==="REVERSE_PROXY_HOST_PORT").default')" = "80" ] || fail "reverse proxy port missing from the manifest"
  echo "manifest ok: $(json "$M" 'm.ports.map(p=>p.key+"="+p.default).join(", ")')"
  local REAL; REAL="$(node -e 'console.log(require("fs").realpathSync.native(process.argv[1]).replace(/\\/g,"/"))' "$(wp "$A")" | tr -d '\r')"
  grep -qi "com.thonnas.project-root: \"$REAL\"" "$A/components/infra-docker/generated/docker-compose.generated.yml" \
    || { grep -n "project-root" "$A/components/infra-docker/generated/docker-compose.generated.yml" >&2 || true; fail "project-root label does not carry the real scratch root ($REAL)"; }
  echo "project-root label ok"

  # a port written as {hostPort:<endpoint>} renders to a literal number, so it cannot be moved
  local L="$WORK/gen-literal"
  scaffold "$L" literal; e2e_build "$L"
  local LM="$L/components/infra-docker/generated/host-ports.json"
  [ "$(json "$LM" 'm.ports.filter(p=>p.remappable===false&&p.default==='"$LITERAL_PORT"').length')" = "1" ] \
    || fail "the {hostPort:...} template port should be listed as not remappable"
  grep -q "{hostPort" "$L/e2e-build.out" && fail "unrendered token in build output"
  echo "template-token port is listed as remappable:false (a known limit: it cannot be allocated per checkout)"
  rm -rf "$A" "$L"
}

reserved() { # instance key -> port from the registry
  node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=Object.values(r.instances).find(x=>x.instance===process.argv[2]);console.log(v&&v.ports[process.argv[3]]!==undefined?v.ports[process.argv[3]]:"")' "$WORK/home/instances.json" "$1" "$2" | tr -d '\r'
}
instances() { node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));for(const v of Object.values(r.instances))console.log((v.primary?"P ":"S ")+v.instance)' "$WORK/home/instances.json" | tr -d '\r'; }
answers() { # port expected-body
  for _ in $(seq 1 30); do
    [ "$(curl -s --max-time 2 "http://127.0.0.1:$1/" 2>/dev/null | tr -d '\r\n')" = "$2" ] && return 0
    sleep 1
  done
  return 1
}
derived_url() { # dir proxy-port -> the PROBE_EXTERNAL_URL the real generate-endpoints derives for that checkout
  local dir="$1" port="$2"
  ( cd "$VENDORED" && THONNAS_PROJECT_ROOT="$(wp "$dir")" THONNAS_ENV=development REVERSE_PROXY_HOST_PORT="$port" \
      node --import tsx scripts/generate-endpoints.ts >"$dir/generate-endpoints.out" 2>&1 ) || { cat "$dir/generate-endpoints.out" >&2; fail "generate-endpoints failed in $dir"; }
  node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(c.config.development["probe-web"].PROBE_EXTERNAL_URL)' "$dir/components/infra-docker/generated/thonnas-config.generated.json" | tr -d '\r'
}
cli_start() { # dir [VAR=value ...]
  local dir="$1"; shift
  ( cd "$dir" && env "$@" node "$CLI" start --quiet >"$dir/start.out" 2>&1 ) || { cat "$dir/start.out" >&2; fail "thonnas start failed in $dir"; }
}

start_step() {
  echo "== start: two checkouts on a real Docker daemon"
  if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then echo "SKIP: docker is not available"; return 0; fi
  docker image inspect busybox:1.36 >/dev/null 2>&1 || docker pull busybox:1.36 >/dev/null
  local A="$WORK/checkout-a" B="$WORK/checkout-b"
  scaffold "$A"; e2e_build "$A"
  scaffold "$B"; e2e_build "$B"

  # The proxy's default host port 80 is often taken on a dev machine, so the first checkout pins it explicitly
  # (an explicit value is kept and reserved); every other port is allocated.
  local PROXY_A; PROXY_A="$(free_port)"
  cli_start "$A" "REVERSE_PROXY_HOST_PORT=$PROXY_A"; cli_start "$B"
  local INST_A INST_B
  INST_A="$(instances | grep '^P ' | cut -d' ' -f2)"; INST_B="$(instances | grep '^S ' | cut -d' ' -f2)"
  [ -n "$INST_A" ] && [ -n "$INST_B" ] || fail "expected one primary and one other instance in the registry"
  local WEB_A WEB_B ADM_A ADM_B
  WEB_A="$(reserved "$INST_A" PROBE_WEB_PORT)"; WEB_B="$(reserved "$INST_B" PROBE_WEB_PORT)"
  ADM_A="$(reserved "$INST_A" PROBE_ADMIN_PORT)"; ADM_B="$(reserved "$INST_B" PROBE_ADMIN_PORT)"
  [ -n "$WEB_A" ] && [ -n "$WEB_B" ] && [ -n "$ADM_A" ] && [ -n "$ADM_B" ] || fail "ports were not reserved in the registry"
  [ "$WEB_A" != "$WEB_B" ] && [ "$ADM_A" != "$ADM_B" ] || fail "both checkouts were given the same ports"
  [ "$WEB_B" != "$WEB_DEFAULT" ] && [ "$ADM_B" != "$ADMIN_DEFAULT" ] || fail "the second checkout received the primary's default ports"
  echo "reserved: $INST_A web=$WEB_A admin=$ADM_A | $INST_B web=$WEB_B admin=$ADM_B (defaults $WEB_DEFAULT/$ADMIN_DEFAULT)"
  answers "$WEB_A" "$INST_A" || fail "$INST_A does not answer on its web port $WEB_A"
  answers "$WEB_B" "$INST_B" || fail "$INST_B does not answer on its web port $WEB_B"
  answers "$ADM_A" "$INST_A" || fail "$INST_A does not answer on its loopback admin port $ADM_A"
  answers "$ADM_B" "$INST_B" || fail "$INST_B does not answer on its loopback admin port $ADM_B"
  echo "both stacks answer on their own host ports"

  # V-4.15: the URL derived for a checkout carries that checkout's reverse proxy port, not another checkout's
  local PROXY_B; PROXY_B="$(reserved "$INST_B" REVERSE_PROXY_HOST_PORT)"
  [ -n "$PROXY_B" ] && [ "$PROXY_B" != "$PROXY_A" ] || fail "the checkouts should have different proxy ports ($PROXY_A / $PROXY_B)"
  local URL_A URL_B
  URL_A="$(derived_url "$A" "$PROXY_A")"; URL_B="$(derived_url "$B" "$PROXY_B")"
  [ "$URL_A" = "http://probe.localhost:$PROXY_A" ] || fail "$INST_A derived '$URL_A', expected the port $PROXY_A"
  [ "$URL_B" = "http://probe.localhost:$PROXY_B" ] || fail "$INST_B derived '$URL_B', expected the port $PROXY_B"
  [ "$(derived_url "$B" 80)" = "http://probe.localhost" ] || fail "port 80 must leave the URL unchanged"
  echo "derived URLs follow each checkout's proxy port ($URL_A | $URL_B)"

  # exposure parity: the loopback-only port stays loopback-only
  local PUB; PUB="$(docker ps --filter "label=com.docker.compose.project=$INST_B" --format '{{.Ports}}' | tr ',' '\n' | grep "$ADM_B->" | head -1)"
  case "$PUB" in *"127.0.0.1:$ADM_B"*) ;; *) fail "admin port of $INST_B is not loopback-only (docker shows '$PUB')" ;; esac
  echo "exposure parity ok (loopback stays loopback)"

  # a restart keeps every reservation
  cli_start "$B"
  [ "$(reserved "$INST_B" PROBE_WEB_PORT)" = "$WEB_B" ] || fail "restart changed $INST_B web port"
  answers "$WEB_B" "$INST_B" || fail "$INST_B stopped answering after a restart"
  echo "restart keeps the ports"

  # upgrade: a record written before port allocation existed (no ports) while the stack already runs on them
  node -e 'const fs=require("fs");const p=process.argv[1];const r=JSON.parse(fs.readFileSync(p,"utf8"));for(const v of Object.values(r.instances)){if(v.instance===process.argv[2]){v.ports={};v.bind={};delete v.defaults;}}fs.writeFileSync(p,JSON.stringify(r,null,2))' "$WORK/home/instances.json" "$INST_A"
  cli_start "$A" "REVERSE_PROXY_HOST_PORT=$PROXY_A"
  [ "$(reserved "$INST_A" PROBE_WEB_PORT)" = "$WEB_A" ] || fail "upgrade moved $INST_A off its running web port ($(reserved "$INST_A" PROBE_WEB_PORT) instead of $WEB_A)"
  answers "$WEB_A" "$INST_A" || fail "$INST_A stopped answering after the upgrade case"
  echo "upgrade case keeps the running ports"
  # free the project name for the steps that follow (they start a primary of their own)
  teardown_registry "$WORK/home/instances.json"
}

# Whole project: since phase 4 infra-docker's stop also stops the devtools container, so a plain stop leaves nothing running
running_count() { docker ps --filter "label=com.docker.compose.project=$1" --format '{{.Names}}' | wc -l | tr -d ' '; }
all_count() { docker ps -a --filter "label=com.docker.compose.project=$1" --format '{{.Names}}' | wc -l | tr -d ' '; }
cli_stop() { # dir [flags...]
  local dir="$1"; shift
  ( cd "$dir" && node "$CLI" stop --quiet "$@" >"$dir/stop-cmd.out" 2>&1 ) || { cat "$dir/stop-cmd.out" >&2; fail "thonnas stop $* failed in $dir"; }
}

release_step() {
  echo "== release: stop, release, reclaim and a registry wipe on real Docker"
  if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then echo "SKIP: docker is not available"; return 0; fi
  docker image inspect busybox:1.36 >/dev/null 2>&1 || docker pull busybox:1.36 >/dev/null
  # this step has its own registry
  mkdir -p "$WORK/home-release"; export THONNAS_HOME="$(wp "$WORK/home-release")"
  local REG="$WORK/home-release/instances.json"
  local A="$WORK/rel-a" B="$WORK/rel-b"
  scaffold "$A"; e2e_build "$A"; scaffold "$B"; e2e_build "$B"

  # Another process holds the ports the second checkout would try first, so it ends up on scanned range ports
  local HOLD_PORTS="" k
  # a port above 65535 does not exist: node's listen() would throw and the holder would hold nothing (verify 6 finding V-1)
  for k in 1 2 3 4; do
    [ $((WEB_DEFAULT + 100 * k)) -le 65535 ] && HOLD_PORTS="$HOLD_PORTS $((WEB_DEFAULT + 100 * k))"
    [ $((ADMIN_DEFAULT + 100 * k)) -le 65535 ] && HOLD_PORTS="$HOLD_PORTS $((ADMIN_DEFAULT + 100 * k))"
  done
  node -e 'const net=require("net");const ports=process.argv.slice(1).map(Number);let n=0;const tick=()=>{if(++n===ports.length)console.log("ready")};for(const p of ports){const s=net.createServer();s.on("error",tick);s.listen(p,"0.0.0.0",tick)}setInterval(()=>{},1000)' $HOLD_PORTS > "$WORK/hold2.out" &
  HOLD2_PID=$!
  for _ in $(seq 1 50); do grep -q ready "$WORK/hold2.out" 2>/dev/null && break; sleep 0.1; done

  local PROXY_A; PROXY_A="$(free_port)"
  cli_start "$A" "REVERSE_PROXY_HOST_PORT=$PROXY_A"; cli_start "$B"
  REG_FILE="$REG"
  local INST_A INST_B
  INST_A="$(node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(Object.values(r.instances).find(v=>v.primary).instance)' "$REG" | tr -d '\r')"
  INST_B="$(node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(Object.values(r.instances).find(v=>!v.primary).instance)' "$REG" | tr -d '\r')"
  EXTRA_INSTANCES="$INST_B"
  rel_port() { node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=Object.values(r.instances).find(x=>x.instance===process.argv[2]);console.log(v&&v.ports[process.argv[3]]!==undefined?v.ports[process.argv[3]]:"")' "$REG" "$1" "$2" | tr -d '\r'; }
  local WEB_A WEB_B ADM_B; WEB_A="$(rel_port "$INST_A" PROBE_WEB_PORT)"; WEB_B="$(rel_port "$INST_B" PROBE_WEB_PORT)"; ADM_B="$(rel_port "$INST_B" PROBE_ADMIN_PORT)"
  [ -n "$WEB_A" ] && [ -n "$WEB_B" ] && [ -n "$ADM_B" ] || fail "ports were not reserved"
  [ "$WEB_B" -ge 20000 ] || fail "the second checkout should have been moved into the range (got $WEB_B)"
  answers "$WEB_A" "$INST_A" || fail "$INST_A does not answer"
  answers "$WEB_B" "$INST_B" || fail "$INST_B does not answer"
  echo "started $INST_A (web $WEB_A) and $INST_B (web $WEB_B, moved by a holder)"

  # the status hook reports the host ports the running stack holds
  local HOOK_OUT HOOK_CODE
  set +e; HOOK_OUT="$(bash "$A/components/infra-docker/scripts/instance-status.sh" --instance "$INST_B" --root "$B" --ports | tr -d '\r')"; HOOK_CODE=$?; set -e
  [ "$HOOK_CODE" -eq 1 ] || fail "the hook should report B running for its root (exit 1), got $HOOK_CODE"
  echo "$HOOK_OUT" | grep -qx "$WEB_B" && echo "$HOOK_OUT" | grep -qx "$ADM_B" || fail "the hook did not list B's ports ($HOOK_OUT)"
  set +e; OTHER="$(bash "$A/components/infra-docker/scripts/instance-status.sh" --instance "$INST_B" --root "$A" --ports | tr -d '\r')"; OTHER_CODE=$?; set -e
  [ "$OTHER_CODE" -eq 2 ] && [ -z "$OTHER" ] || fail "another root must get exit 2 and no ports (got $OTHER_CODE '$OTHER')"
  echo "status hook --ports ok"

  # stop keeps the reservation; the other checkout is unaffected; a restart reuses the ports
  cli_stop "$A"
  [ "$(running_count "$INST_A")" -eq 0 ] || fail "$INST_A is still running after stop"
  [ "$(rel_port "$INST_A" PROBE_WEB_PORT)" = "$WEB_A" ] || fail "stop changed the reservation of $INST_A"
  answers "$WEB_B" "$INST_B" || fail "stopping A broke B"
  cli_start "$A" "REVERSE_PROXY_HOST_PORT=$PROXY_A"
  [ "$(rel_port "$INST_A" PROBE_WEB_PORT)" = "$WEB_A" ] || fail "restart changed the reservation of $INST_A"
  answers "$WEB_A" "$INST_A" || fail "$INST_A does not answer after the restart"
  echo "stop keeps the reservation; restart reuses the ports; B unaffected"

  # a registry wipe while both stacks run: the starts still succeed and no held port is taken
  rm -f "$REG" "$REG.bak"
  cli_start "$B"
  local WEB_B2; WEB_B2="$(node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=Object.values(r.instances)[0];console.log(v.ports.PROBE_WEB_PORT)' "$REG" | tr -d '\r')"
  for held in $HOLD_PORTS; do [ "$WEB_B2" != "$held" ] || fail "after the wipe B was given the port $held that another process holds"; done
  answers "$WEB_B2" "$INST_B" || fail "$INST_B does not answer after the registry wipe (reserved web port $WEB_B2)"
  cli_start "$A" "REVERSE_PROXY_HOST_PORT=$PROXY_A"
  answers "$(rel_port "$INST_A" PROBE_WEB_PORT)" "$INST_A" || fail "$INST_A does not answer after the registry wipe"
  echo "registry wipe with running stacks ok"

  # stop --release --reset frees a checkout: record gone, containers removed
  cli_stop "$A" --release --reset
  EXTRA_INSTANCES="$EXTRA_INSTANCES $INST_A"
  node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(Object.values(r.instances).some(v=>v.instance===process.argv[2])?1:0)' "$REG" "$INST_A" || fail "stop --release did not free $INST_A"
  [ "$(all_count "$INST_A")" -eq 0 ] || fail "stop --reset left containers of $INST_A"
  answers "$WEB_B2" "$INST_B" || fail "releasing A broke B"
  echo "stop --release --reset frees A, B unaffected"

  # a deleted checkout that was only stopped (no manual cleanup) is reclaimed by the next start
  cli_stop "$B"
  [ "$(running_count "$INST_B")" -eq 0 ] || fail "a plain stop left containers of $INST_B running (devtools included)"
  rm -rf "$B"
  local C="$WORK/rel-c"; scaffold "$C"; e2e_build "$C"
  cli_start "$C"
  node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(Object.values(r.instances).some(v=>v.instance===process.argv[2])?1:0)' "$REG" "$INST_B" || fail "the deleted checkout $INST_B was not reclaimed"
  local INST_C; INST_C="$(node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(Object.values(r.instances)[0].instance)' "$REG" | tr -d '\r')"
  answers "$(rel_port "$INST_C" PROBE_WEB_PORT)" "$INST_C" || fail "the new checkout $INST_C does not answer"
  echo "deleted checkout reclaimed; new checkout $INST_C runs"
  # free the project name for the steps that follow (a running primary would keep every later checkout from being one)
  teardown_registry "$REG"
  kill "$HOLD2_PID" 2>/dev/null || true; HOLD2_PID=""
  export THONNAS_HOME="$(wp "$WORK/home")"
}

# token_compare_step: see the header. Everything happens in temp directories; nothing in the repository changes.
token_compare_step() {
  echo "== token-compare: a {hostPort:<endpoint>} port rendered as a literal and as a variable"
  local OUT="${TOKEN_COMPARE_OUT:-$WORK/token-port-comparison.out.md}"
  local SERVICE_VAR="PROBE_WEB_FIXED_HOST_PORT"

  # the patched renderer: a copy of the component's scripts with one line changed, run from a temp directory
  local PATCHED="$WORK/patched-component"
  mkdir -p "$PATCHED"
  cp -r "$VENDORED/scripts" "$PATCHED/scripts"
  cp "$VENDORED/package.json" "$PATCHED/package.json"   # "type": "module", needed by the ESM scripts
  node -e '
    const fs = require("fs");
    const f = process.argv[1];
    let s = fs.readFileSync(f, "utf8");
    const before = "content = content.replaceAll(`{hostPort:${endpoint.name}}`, String(endpoint.hostPort));";
    if (!s.includes(before)) { console.error("renderer line not found; the renderer changed"); process.exit(1); }
    const key = "`${node.serviceName}_${endpoint.name}_HOST_PORT`.toUpperCase().replace(/[^A-Z0-9]+/g, \"_\")";
    const after = "content = content.replaceAll(`{hostPort:${endpoint.name}}`, `\\${${" + key + "}:-${endpoint.hostPort}}`);";
    fs.writeFileSync(f, s.replace(before, after));
  ' "$PATCHED/scripts/lib/graph-compose.ts" || fail "could not patch the temporary renderer"

  render() { # dir variant(literal|variable)
    if [ "$2" = "variable" ]; then
      (cd "$PATCHED" && THONNAS_PROJECT_ROOT="$(wp "$1")" THONNAS_SKIP_COMPOSE_VALIDATE=1 THONNAS_ENV=development \
         node --import "file:///$(wp "$VENDORED")/node_modules/tsx/dist/esm/index.mjs" scripts/e2e-build.ts >"$1/e2e-build.out" 2>&1) || { cat "$1/e2e-build.out" >&2; fail "patched e2e-build failed in $1"; }
    else
      e2e_build "$1"
    fi
  }
  resolve_ports() { # dir home -> prints the resolved ports as JSON (allocate mode, no Docker)
    THONNAS_HOME="$(wp "$2")" node -e '
      const { resolveInstance } = require(process.argv[1] + "/dist/lib/local-instances/resolve");
      resolveInstance(process.argv[2], { mode: "allocate", projectName: "e2eports" })
        .then((r) => console.log(JSON.stringify({ instance: r.instance, primary: r.primary, ports: r.ports })))
        .catch((e) => { console.error(e.message); process.exit(1); });
    ' "$(wp "$HERE")" "$(wp "$1")" 2>"$2.stderr"
  }

  : > "$OUT"
  printf '# Token port comparison (generated by `--step token-compare`)\n\n' >> "$OUT"
  local variant
  for variant in literal variable; do
    local D1="$WORK/tc-$variant-1" D2="$WORK/tc-$variant-2" HOME_V="$WORK/tc-home-$variant"
    mkdir -p "$HOME_V"
    scaffold "$D1" literal; render "$D1" "$variant"
    scaffold "$D2" literal; render "$D2" "$variant"
    local FRAG="$D1/components/infra-docker/generated/compose-fragments/probe-web.yml"
    local MAN="$D1/components/infra-docker/generated/host-ports.json"
    printf '## Variant: %s\n\n### Rendered ports of the probe-web fragment\n\n```yaml\n' "$variant" >> "$OUT"
    grep -n -A5 "ports:" "$FRAG" >> "$OUT"
    printf '```\n\n### host-ports.json\n\n```json\n' >> "$OUT"
    cat "$MAN" >> "$OUT"
    printf '\n```\n\n### Two checkouts of the same project (allocate mode)\n\n' >> "$OUT"
    local R1 R2
    R1="$(resolve_ports "$D1" "$HOME_V")" || { cat "$HOME_V.stderr" >&2; fail "resolve failed for $variant checkout 1"; }
    R2="$(resolve_ports "$D2" "$HOME_V")" || { cat "$HOME_V.stderr" >&2; fail "resolve failed for $variant checkout 2"; }
    printf 'First checkout (primary): `%s`\n\nSecond checkout: `%s`\n\n' "$R1" "$R2" >> "$OUT"
    if [ -s "$HOME_V.stderr" ]; then printf 'Warnings printed for the second checkout:\n\n```\n' >> "$OUT"; cat "$HOME_V.stderr" >> "$OUT"; printf '```\n\n' >> "$OUT"; fi
    # what the allocator can do with the fixed endpoint
    local KEYED
    KEYED="$(node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const e=m.ports.find(p=>p.default===Number(process.argv[2]));console.log(e?JSON.stringify(e):"missing")' "$MAN" "$LITERAL_PORT" | tr -d '\r')"
    printf 'Manifest entry for the token port (default %s): `%s`\n\n' "$LITERAL_PORT" "$KEYED" >> "$OUT"
  done
  echo "wrote $OUT"
  [ -z "${TOKEN_COMPARE_OUT:-}" ] && cat "$OUT"
  return 0
}

exhaust_step() {
  echo "== exhaust: a narrowed range with every port held exits 12"
  local P="$WORK/exh-primary" X="$WORK/exh-x"
  # its own registry, so checkouts registered by the start step do not count
  mkdir -p "$WORK/home-exhaust"; export THONNAS_HOME="$(wp "$WORK/home-exhaust")"
  for d in "$P" "$X"; do
    mkdir -p "$d/.thonnas" "$d/components/infra-docker/generated"
    printf '{"name":"e2eexh","version":"1.0.0","dependencies":{"@thonnas/infra-docker":"*"},"thonnas":{"package_type":"project"}}' > "$d/thonnas-package.json"
    printf '{"name":"@thonnas/infra-docker","version":"1.0.0","thonnas":{"package_type":"component","key":"infra-docker","component_type":"infra","local_instance":{"port_manifest":"generated/host-ports.json"}}}' > "$d/components/infra-docker/thonnas-package.json"
    printf '{"schema_version":1,"ports":[{"key":"PROBE_WEB_PORT","default":%s}]}' "$WEB_DEFAULT" > "$d/components/infra-docker/generated/host-ports.json"
    # `thonnas start` only resolves the instance for components that have a start script
    mkdir -p "$d/components/infra-docker/scripts"
    printf '#!/usr/bin/env bash\nexit 0\n' > "$d/components/infra-docker/scripts/start.development.sh"
  done
  ( cd "$P" && node "$CLI" start --quiet >/dev/null 2>&1 ) || true   # registers the first (primary) checkout
  local HOLD="30100 30101"
  for k in 1 2 3 4 5 6; do local n=$((WEB_DEFAULT + 100 * k)); [ "$n" -le 65535 ] && HOLD="$HOLD $n"; done
  node -e 'const net=require("net");const ports=process.argv.slice(1).map(Number);let n=0;const tick=()=>{if(++n===ports.length)console.log("ready")};for(const p of ports){const s=net.createServer();s.on("error",tick);s.listen(p,"0.0.0.0",tick)}setInterval(()=>{},1000)' $HOLD > "$WORK/hold.out" &
  HOLD_PID=$!
  for _ in $(seq 1 50); do grep -q ready "$WORK/hold.out" 2>/dev/null && break; sleep 0.1; done
  local CODE
  set +e
  ( cd "$X" && THONNAS_PORT_RANGE=30100-30101 node "$CLI" start >"$WORK/exhaust.out" 2>&1 ); CODE=$?
  set -e
  kill "$HOLD_PID" 2>/dev/null || true; HOLD_PID=""
  [ "$CODE" -eq 12 ] || { cat "$WORK/exhaust.out" >&2; fail "exhausted range: expected exit 12, got $CODE"; }
  grep -q "THONNAS_PORT_RANGE" "$WORK/exhaust.out" || fail "the message should name THONNAS_PORT_RANGE"
  grep -q "PROBE_WEB_PORT" "$WORK/exhaust.out" || fail "the message should list the unplaced key"
  [ "$(node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(Object.keys(r.instances).length)' "$WORK/home-exhaust/instances.json" | tr -d '\r')" = "1" ] \
    || fail "a failed allocation must not register the second checkout"
  echo "exit 12, key listed, nothing registered"
}

# --- concurrent: real git worktrees of one project start at the same moment (phase 5) -------------------------------
# @intent Build the scratch project as a git repository so real worktrees can be added
# make_worktree_repo <dir>: the scratch project as a git repository. generated/ and .thonnas/ are ignored, so a worktree
# gets only the tracked files and has to build its own graph and generated files, like a real second checkout.
make_worktree_repo() {
  local dir="$1"
  scaffold "$dir"
  printf 'generated/\n.thonnas/\n*.out\n' > "$dir/.gitignore"
  ( cd "$dir" && git init -q && git config core.autocrlf false && git add -A >/dev/null 2>&1 \
      && git -c user.name=e2e -c user.email=e2e@example.invalid commit -q -m "scratch project" ) \
    || fail "could not create the scratch git repository in $dir"
}

# @intent Read the registry record of every worktree, in the order given
# conc_json <registry> <dir>...: the registry record of every checkout, in the order given
conc_json() {
  local reg="$1"; shift
  local wdirs=() d
  for d in "$@"; do wdirs+=("$(wp "$d")"); done
  node -e '
    const fs = require("fs");
    const { normalizeRoot } = require(process.argv[1] + "/dist/lib/local-instances/identity");
    const r = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
    const items = process.argv.slice(3).map((d) => { const v = r.instances[normalizeRoot(d)]; return v ? { instance: v.instance, primary: !!v.primary, ports: v.ports } : null; });
    console.log(JSON.stringify({ records: Object.keys(r.instances).length, items }));
  ' "$(wp "$HERE")" "$(wp "$reg")" "${wdirs[@]}" | tr -d '\r'
}

# @intent Start every worktree at the same moment and prove the starts overlapped
# conc_start <label>: `thonnas start` in every worktree, released by one barrier so the starts overlap; any failure
# prints its output. Writes start.ts/end.ts (ns) next to each worktree and fails unless every start precedes the first end.
conc_start() {
  local label="$1" barrier="$WORK/conc-barrier-$1" i d
  local pids=()
  rm -f "$barrier"
  for i in "${!WTS[@]}"; do
    d="${WTS[$i]}"
    rm -f "$d/start.ts" "$d/end.ts" "$d/exit.code"
    local pin="E2E_NOPIN=1"
    [ "$i" -eq 0 ] && pin="REVERSE_PROXY_HOST_PORT=$PROXY_1"
    (
      set +e
      while [ ! -f "$barrier" ]; do sleep 0.02; done
      date +%s%N > "$d/start.ts"
      cd "$d" && env "$pin" node "$CLI" start --quiet >"$d/start.out" 2>&1
      echo $? > "$d/exit.code"
      date +%s%N > "$d/end.ts"
    ) &
    pids+=($!)
  done
  sleep 1
  : > "$barrier"
  for i in "${!pids[@]}"; do wait "${pids[$i]}" || true; done
  for d in "${WTS[@]}"; do
    [ "$(tr -d '\r\n ' < "$d/exit.code" 2>/dev/null)" = "0" ] || { cat "$d/start.out" >&2; fail "thonnas start failed in $d ($label)"; }
  done
  local dirs=() w
  for w in "${WTS[@]}"; do dirs+=("$(wp "$w")"); done
  node -e '
    const fs = require("fs");
    const starts = [], ends = [];
    for (const d of process.argv.slice(1)) { starts.push(BigInt(fs.readFileSync(d + "/start.ts", "utf8").trim())); ends.push(BigInt(fs.readFileSync(d + "/end.ts", "utf8").trim())); }
    const lastStart = starts.reduce((a, b) => (a > b ? a : b)), firstStart = starts.reduce((a, b) => (a < b ? a : b)), firstEnd = ends.reduce((a, b) => (a < b ? a : b));
    console.log("starts spread " + Number(lastStart - firstStart) / 1e6 + " ms, first start finished " + Number(firstEnd - lastStart) / 1e6 + " ms after the last start began");
    process.exit(lastStart < firstEnd ? 0 : 1);
  ' "${dirs[@]}" || fail "the starts did not overlap ($label): this is not a concurrent test"
}

# @intent Check registry and Docker for collisions between the running worktrees
# conc_assert <label>: order-independent checks on the registry and on Docker for the running worktrees
conc_assert() {
  local label="$1" f="$WORK/conc-$1.json" i d inst web adm proxy
  conc_json "$REG" "${WTS[@]}" > "$f"
  [ "$(json "$f" 'm.records')" = "$COUNT" ] || fail "($label) expected $COUNT registry records, found $(json "$f" 'm.records')"
  [ "$(json "$f" 'm.items.filter(x=>x===null).length')" = "0" ] || fail "($label) a worktree has no registry record"
  [ "$(json "$f" 'm.items.filter(x=>x.primary).length')" = "1" ] || fail "($label) expected exactly one primary: $(json "$f" 'JSON.stringify(m.items.map(x=>[x.instance,x.primary]))')"
  [ "$(json "$f" 'new Set(m.items.map(x=>x.instance)).size')" = "$COUNT" ] || fail "($label) instance names are not distinct"
  [ "$(json "$f" 'm.items.flatMap(x=>Object.values(x.ports)).length-new Set(m.items.flatMap(x=>Object.values(x.ports))).size')" = "0" ] \
    || fail "($label) two instances reserved the same port"
  : > "$WORK/conc-names-$1.txt"; : > "$WORK/conc-volumes-$1.txt"
  for i in "${!WTS[@]}"; do
    d="${WTS[$i]}"
    inst="$(json "$f" "m.items[$i].instance")"
    web="$(json "$f" "m.items[$i].ports.PROBE_WEB_PORT")"; adm="$(json "$f" "m.items[$i].ports.PROBE_ADMIN_PORT")"
    proxy="$(json "$f" "m.items[$i].ports.REVERSE_PROXY_HOST_PORT")"
    case " $EXTRA_INSTANCES " in *" $inst "*) ;; *) EXTRA_INSTANCES="$EXTRA_INSTANCES $inst" ;; esac
    answers "$web" "$inst" || fail "($label) $inst does not answer on its web port $web"
    answers "$adm" "$inst" || fail "($label) $inst does not answer on its loopback admin port $adm"
    local pub; pub="$(docker ps --filter "label=com.docker.compose.project=$inst" --format '{{.Ports}}' | tr ',' '\n')"
    echo "$pub" | grep -q ":$web->8080" || fail "($label) Docker does not publish $inst on the reserved web port $web (shows: $pub)"
    echo "$pub" | grep -q "127.0.0.1:$adm->8081" || fail "($label) Docker does not publish $inst loopback-only on the admin port $adm (shows: $pub)"
    docker network ls --format '{{.Name}}' | tr -d '\r' | grep -qx "${inst}-thonnas-network" || fail "($label) network ${inst}-thonnas-network is missing"
    local names; names="$(docker ps --filter "label=com.docker.compose.project=$inst" --format '{{.Names}}' | tr -d '\r')"
    [ -n "$names" ] || fail "($label) $inst has no running container"
    echo "$names" >> "$WORK/conc-names-$1.txt"
    local nets; nets="$(echo "$names" | xargs docker inspect -f '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}' | tr -d '\r')"
    for n in $nets; do case "$n" in "$inst"-*) ;; *) fail "($label) a container of $inst is attached to the network $n of another project" ;; esac; done
    local vols; vols="$(docker volume ls --filter "label=com.docker.compose.project=$inst" --format '{{.Name}}' | tr -d '\r')"
    [ -n "$vols" ] || fail "($label) $inst has no named volume"
    for v in $vols; do case "$v" in "$inst"_*) ;; *) fail "($label) the volume $v is not named for $inst" ;; esac; done
    echo "$vols" >> "$WORK/conc-volumes-$1.txt"
    local want="http://probe.localhost:$proxy"; [ "$proxy" = "80" ] && want="http://probe.localhost"
    [ "$(derived_url "$d" "$proxy")" = "$want" ] || fail "($label) $inst derived '$(derived_url "$d" "$proxy")', expected $want"
  done
  [ -z "$(sort "$WORK/conc-names-$1.txt" | uniq -d)" ] || fail "($label) two instances share a container name"
  [ -z "$(sort "$WORK/conc-volumes-$1.txt" | uniq -d)" ] || fail "($label) two instances share a volume"
  echo "($label) $COUNT instances: one primary, distinct names/ports/networks/containers/volumes, each answers, derived URLs follow each proxy port"
}

# @intent Prove several git worktrees of one project run, stop, restart and release without collisions
concurrent_step() {
  COUNT="${CONCURRENT_COUNT:-3}"
  echo "== concurrent: $COUNT git worktrees of one project start at the same moment"
  if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then echo "SKIP: docker is not available"; return 0; fi
  command -v git >/dev/null 2>&1 || fail "git is required for the concurrent step"
  [ "$COUNT" -ge 2 ] 2>/dev/null || fail "CONCURRENT_COUNT must be a number of at least 2"
  docker image inspect busybox:1.36 >/dev/null 2>&1 || docker pull busybox:1.36 >/dev/null
  mkdir -p "$WORK/home-concurrent"; export THONNAS_HOME="$(wp "$WORK/home-concurrent")"
  REG="$WORK/home-concurrent/instances.json"
  local REPO="$WORK/conc-repo" i d
  make_worktree_repo "$REPO"
  WTS=()
  for i in $(seq 1 "$COUNT"); do
    d="$WORK/conc-wt-$i"
    ( cd "$REPO" && git worktree add -q -b "wt-$i" "$(wp "$d")" >/dev/null 2>&1 ) || fail "git worktree add failed for $d"
    mkdir -p "$d/.thonnas"; write_graph "$d"; e2e_build "$d"
    WTS+=("$d")
  done
  [ "$(cd "$REPO" && git worktree list | wc -l | tr -d ' ')" = "$((COUNT + 1))" ] || fail "expected $COUNT worktrees besides the main checkout"
  # The proxy's default port 80 is often busy, so worktree 1 pins its proxy port; which worktree becomes the primary
  # is decided by the registry lock, so no assertion depends on it.
  PROXY_1="$(free_port)"

  echo "-- round 1: concurrent start"
  conc_start r1
  conc_assert r1
  # mark each volume so the second round can prove it is reused
  for i in "${!WTS[@]}"; do
    local inst web cname
    inst="$(json "$WORK/conc-r1.json" "m.items[$i].instance")"; web="$(json "$WORK/conc-r1.json" "m.items[$i].ports.PROBE_WEB_PORT")"
    cname="$(docker ps --filter "publish=$web" --format '{{.Names}}' | head -1 | tr -d '\r')"
    [ -n "$cname" ] || fail "no container publishes $web"
    docker exec "$cname" sh -c 'echo $PROBE_ID > /data/marker' || fail "could not write the volume marker of $inst"
  done

  echo "-- independent teardown with a plain stop"
  local first="${WTS[0]}" fst; fst="$(json "$WORK/conc-r1.json" 'm.items[0].instance')"
  cli_stop "$first"
  [ "$(running_count "$fst")" -eq 0 ] || fail "$fst is still running after stop"
  for i in "${!WTS[@]}"; do
    [ "$i" -eq 0 ] && continue
    local inst web; inst="$(json "$WORK/conc-r1.json" "m.items[$i].instance")"; web="$(json "$WORK/conc-r1.json" "m.items[$i].ports.PROBE_WEB_PORT")"
    answers "$web" "$inst" || fail "stopping $fst broke $inst"
    [ "$(running_count "$inst")" -ge 1 ] || fail "stopping $fst stopped containers of $inst"
    docker network ls --format '{{.Name}}' | tr -d '\r' | grep -qx "${inst}-thonnas-network" || fail "stopping $fst removed the network of $inst"
  done
  for i in "${!WTS[@]}"; do [ "$i" -eq 0 ] || cli_stop "${WTS[$i]}"; done
  for i in "${!WTS[@]}"; do
    local inst; inst="$(json "$WORK/conc-r1.json" "m.items[$i].instance")"
    [ "$(running_count "$inst")" -eq 0 ] || fail "a plain stop left containers of $inst running"
    [ -n "$(docker volume ls --filter "label=com.docker.compose.project=$inst" --format '{{.Name}}' | tr -d '\r')" ] || fail "a plain stop removed the volume of $inst"
  done
  conc_json "$REG" "${WTS[@]}" > "$WORK/conc-stopped.json"
  [ "$(json "$WORK/conc-stopped.json" 'm.records')" = "$COUNT" ] || fail "the registry lost a record after the plain stops"
  [ "$(json "$WORK/conc-stopped.json" 'JSON.stringify(m.items)')" = "$(json "$WORK/conc-r1.json" 'JSON.stringify(m.items)')" ] \
    || fail "a plain stop changed a name or reservation"
  echo "plain stop: one at a time, the others kept running; all stopped; names, ports and volumes kept"

  echo "-- round 2: concurrent start again reuses names, ports and volumes"
  conc_start r2
  conc_assert r2
  [ "$(json "$WORK/conc-r2.json" 'JSON.stringify(m.items)')" = "$(json "$WORK/conc-r1.json" 'JSON.stringify(m.items)')" ] \
    || fail "round 2 changed an instance name or a port (sticky reservations)"
  [ "$(sort "$WORK/conc-volumes-r1.txt")" = "$(sort "$WORK/conc-volumes-r2.txt")" ] || fail "round 2 created different volumes"
  for i in "${!WTS[@]}"; do
    local inst web cname got
    inst="$(json "$WORK/conc-r2.json" "m.items[$i].instance")"; web="$(json "$WORK/conc-r2.json" "m.items[$i].ports.PROBE_WEB_PORT")"
    cname="$(docker ps --filter "publish=$web" --format '{{.Names}}' | head -1 | tr -d '\r')"
    got="$(docker exec "$cname" sh -c 'cat /data/marker' | tr -d '\r\n')"
    [ "$got" = "$inst" ] || fail "the volume of $inst lost its data between rounds (read '$got')"
  done
  echo "round 2: same names and ports, volumes reused with their data"

  echo "-- release and reset everything"
  for d in "${WTS[@]}"; do cli_stop "$d" --release --reset; done
  for i in "${!WTS[@]}"; do
    local inst; inst="$(json "$WORK/conc-r1.json" "m.items[$i].instance")"
    [ "$(all_count "$inst")" -eq 0 ] || fail "stop --release --reset left containers of $inst"
    docker network ls --format '{{.Name}}' | tr -d '\r' | grep -qx "${inst}-thonnas-network" && fail "the network of $inst remains"
    [ -z "$(docker volume ls --filter "label=com.docker.compose.project=$inst" --format '{{.Name}}' | tr -d '\r')" ] || fail "a volume of $inst remains"
  done
  if [ -f "$REG" ]; then [ "$(json "$REG" 'Object.keys(m.instances).length')" = "0" ] || fail "the registry still lists instances after release"; fi
  for d in "${WTS[@]}"; do ( cd "$REPO" && git worktree remove --force "$(wp "$d")" ) || fail "git worktree remove failed for $d"; done
  ( cd "$REPO" && git worktree prune )
  [ "$(cd "$REPO" && git worktree list | wc -l | tr -d ' ')" = "1" ] || fail "worktrees remain after removal"
  for d in "${WTS[@]}"; do [ ! -e "$d" ] || fail "the worktree directory $d remains"; done
  rm -rf "$REPO"
  export THONNAS_HOME="$(wp "$WORK/home")"
  echo "released: no container, network, volume, record or worktree remains"
}

# --- repeated-installs: one component installed three times into one project (phase 6) ---------------------------------
# @intent Write a scratch project whose one component is installed three times (a plain install plus the aliases
# `one` and `two`), from the fixture under test/live/fixtures/repeat-component, with a hand-written infra graph that has a
# node per install. A variant writes one of the bad shapes the build must refuse.
# scaffold_installs <dir> [good|literal|container-name|shared-volume|collision|missing-node|single-literal]
scaffold_installs() {
  local dir="$1" variant="${2:-good}" fx="$HERE/test/live/fixtures/repeat-component"
  local aliases=("" one two) tpl="docker-compose.yml" a
  case "$variant" in
    literal) tpl="bad-literal-port.docker-compose.yml" ;;
    container-name) tpl="bad-container-name.docker-compose.yml" ;;
    shared-volume) tpl="bad-shared-volume.docker-compose.yml" ;;
    collision) aliases=("" "api-1" "api_1") ;;
    single-literal) aliases=(""); tpl="bad-literal-port.docker-compose.yml" ;;
  esac
  mkdir -p "$dir/.thonnas" "$dir/components/infra-docker" "$dir/project/generated"
  (cd "$VENDORED" && tar -c --exclude=node_modules --exclude=generated --exclude=dist --exclude=test .) | tar -x -C "$dir/components/infra-docker"
  local deps='"@thonnas/infra-docker":"*"' nodes="" name svc d sep=""
  for a in "${aliases[@]}"; do
    name="repeat"; [ -n "$a" ] && name="repeat-$a"
    deps="$deps,\"@e2e/$name\":\"*\""
  done
  printf '{"name":"e2eports","version":"1.0.0","dependencies":{%s},"thonnas":{"package_type":"project"}}' "$deps" > "$dir/thonnas-package.json"
  local graph_port
  for a in "${aliases[@]}"; do
    name="repeat"; [ -n "$a" ] && name="repeat-$a"
    d="$dir/components/$name"; mkdir -p "$d"
    local alias_json=""; [ -n "$a" ] && alias_json=",\"alias\":\"$a\""
    printf '{"name":"@e2e/%s","version":"1.0.0","dependencies":{"@thonnas/infra-docker":"*"},"thonnas":{"package_type":"component","key":"repeat"%s,"component_type":"app"}}' "$name" "$alias_json" > "$d/thonnas-package.json"
    sed -e "s/__WEB_DEFAULT__/$REPEAT_WEB_DEFAULT/g" -e "s/__DEBUG_DEFAULT__/$REPEAT_DEBUG_DEFAULT/g" "$fx/$tpl" > "$d/docker-compose.yml"
    [ "$tpl" = "docker-compose.yml" ] && sed -e "s/__WEB_DEFAULT__/$REPEAT_WEB_DEFAULT/g" -e "s/__DEBUG_DEFAULT__/$REPEAT_DEBUG_DEFAULT/g" "$fx/docker-compose.override.yml" > "$d/docker-compose.override.yml"
    # export names must be unique across components (a known limit, not part of this phase), so each install names its own
    local dname; dname="$(echo "$name" | tr 'a-z-' 'A-Z_')_EXTERNAL_URL"
    printf '{"default":{"endpoints":{"internal":{"default":{"protocol":"http","host":"%s","port":80}},"external":{"default":{"protocol":"http","host":"%s.localhost"}}},"derivations":[{"name":"'"$dname"'","source":"{{endpoints.external.default.protocol}}://{{endpoints.external.default.host}}{{#if endpoints.external.default.port}}:{{endpoints.external.default.port}}{{/if}}"}]}}' "$name" "$name" > "$d/thonnas-infra.json"
    # the plain install has no published graph port (it keeps its template default); an alias gets one
    local ep='{"name":"primary","host":"'"$name"'","containerPort":80}'
    if [ -n "$a" ]; then graph_port="$(free_port)"; ep='{"name":"primary","host":"'"$name"'","containerPort":80,"hostPort":'"$graph_port"'}'; fi
    local key="repeat"; [ -n "$a" ] && key="repeat::$a"
    local alias_node=""; [ -n "$a" ] && alias_node=",\"alias\":\"$a\""
    # missing-node: the last install is left out of the graph
    if [ "$variant" = "missing-node" ] && [ "$a" = "two" ]; then continue; fi
    nodes="$nodes$sep{\"instanceKey\":\"$key\",\"componentKey\":\"repeat\"$alias_node,\"implementsStrategies\":[],\"serviceName\":\"$name\",\"endpoints\":[$ep]}"
    sep=","
  done
  printf '{"schemaVersion":"1","generatedAt":"2026-01-01T00:00:00Z","env":"development","nodes":[%s],"edges":[],"unresolved":[],"portConflicts":[]}' "$nodes" > "$dir/project/generated/infra-graph.development.json"
}

# e2e_build_fails <dir> <pattern>: the real generator must exit non-zero and say <pattern>
e2e_build_fails() {
  local dir="$1" pattern="$2" code
  [ -d "$VENDORED/node_modules" ] || (cd "$VENDORED" && npm ci >/dev/null 2>&1)
  set +e
  ( cd "$VENDORED" && THONNAS_PROJECT_ROOT="$(wp "$dir")" THONNAS_SKIP_COMPOSE_VALIDATE=1 THONNAS_ENV=development \
      node --import tsx scripts/e2e-build.ts >"$dir/e2e-build.out" 2>&1 ); code=$?
  set -e
  [ "$code" -ne 0 ] || { cat "$dir/e2e-build.out" >&2; fail "the build should have failed ($pattern) but exited 0"; }
  grep -q -- "$pattern" "$dir/e2e-build.out" || { cat "$dir/e2e-build.out" >&2; fail "the build failed but did not say '$pattern'"; }
}

# rep_pairs: "<service>:<manifest prefix>" for the three installs
REP_PAIRS="repeat:REPEAT repeat-one:ONE_REPEAT repeat-two:TWO_REPEAT"

# rep_build_checks <dir>: what a build of the three installs must have written
rep_build_checks() {
  local dir="$1" pair svc pre
  local M="$dir/components/infra-docker/generated/host-ports.json"
  [ "$(json "$M" 'm.ports.length')" = "7" ] || fail "expected six app keys plus the proxy in host-ports.json, found: $(json "$M" 'm.ports.map(p=>p.key).join(",")')"
  [ "$(json "$M" 'new Set(m.ports.map(p=>p.default)).size')" = "7" ] || fail "two manifest entries share a default: $(json "$M" 'm.ports.map(p=>p.key+"="+p.default).join(", ")')"
  [ "$(json "$M" 'm.ports.find(p=>p.key==="REPEAT_WEB_PORT").default')" = "$REPEAT_WEB_DEFAULT" ] || fail "the plain install changed its variable or default"
  for pair in $REP_PAIRS; do
    svc="${pair%%:*}"; pre="${pair##*:}"
    [ -n "$(json "$M" "m.ports.find(p=>p.key==='${pre}_WEB_PORT')&&1||''")" ] || fail "${pre}_WEB_PORT missing from the manifest"
    [ -n "$(json "$M" "m.ports.find(p=>p.key==='${pre}_DEBUG_PORT')&&1||''")" ] || fail "${pre}_DEBUG_PORT missing from the manifest"
    local frag="$dir/components/infra-docker/generated/compose-fragments/$svc.yml"
    grep -q "^  $svc-data:" "$frag" || fail "the fragment of $svc does not declare its own volume $svc-data"
    grep -q "^  $svc:" "$frag" || fail "the fragment of $svc does not declare its own service"
  done
  [ "$(json "$M" 'm.ports.find(p=>p.key==="ONE_REPEAT_WEB_PORT").label')" = "repeat::one" ] || fail "labels do not name the install"
  [ "$(json "$M" 'm.ports.find(p=>p.key==="ONE_REPEAT_DEBUG_PORT").bind')" = "127.0.0.1" ] || fail "the loopback bind of an install's debug port was lost"
  grep -q "ONE_REPEAT_WEB_PORT.*from the infra graph" "$dir/e2e-build.out" || fail "the build output does not name where the default of ONE_REPEAT_WEB_PORT came from"
  grep -q "ONE_REPEAT_DEBUG_PORT.*next free above" "$dir/e2e-build.out" || fail "the build output does not report the fallback of ONE_REPEAT_DEBUG_PORT"
  echo "build ok: $(json "$M" 'm.ports.map(p=>p.key+"="+p.default).join(", ")')"
}

# rep_registry <registry> <dir>: the registry record of a checkout as JSON {instance,ports}
rep_registry() {
  node -e '
    const fs = require("fs");
    const { normalizeRoot } = require(process.argv[1] + "/dist/lib/local-instances/identity");
    const r = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
    const v = r.instances[normalizeRoot(process.argv[3])];
    console.log(JSON.stringify(v ? { instance: v.instance, ports: v.ports } : null));
  ' "$(wp "$HERE")" "$(wp "$1")" "$(wp "$2")" | tr -d '\r'
}

# rep_answers <instance> <registry-json-file> <item-expression>: every install answers on its own web and debug port,
# Docker publishes each on the reserved port (the debug one loopback-only), and each has its own volume
rep_answers() {
  local inst="$1" f="$2" ex="$3" pair svc pre web dbg pub vols
  pub="$(docker ps --filter "label=com.docker.compose.project=$inst" --format '{{.Ports}}' | tr ',' '\n')"
  for pair in $REP_PAIRS; do
    svc="${pair%%:*}"; pre="${pair##*:}"
    web="$(json "$f" "$ex.ports.${pre}_WEB_PORT")"; dbg="$(json "$f" "$ex.ports.${pre}_DEBUG_PORT")"
    answers "$web" "$svc" || fail "$inst: $svc does not answer on its web port $web"
    answers "$dbg" "$svc" || fail "$inst: $svc does not answer on its debug port $dbg"
    echo "$pub" | grep -q ":$web->80" || fail "$inst: Docker does not publish $svc on the reserved port $web (shows: $pub)"
    echo "$pub" | grep -q "127.0.0.1:$dbg->9229" || fail "$inst: Docker does not publish the debug port of $svc loopback-only on $dbg (shows: $pub)"
  done
  vols="$(docker volume ls --filter "label=com.docker.compose.project=$inst" --format '{{.Name}}' | tr -d '\r' | sort)"
  for pair in $REP_PAIRS; do
    svc="${pair%%:*}"
    echo "$vols" | grep -qx "${inst}_${svc}-data" || fail "$inst: the volume ${inst}_${svc}-data is missing (volumes: $vols)"
  done
  [ "$(echo "$vols" | grep -c -- '-data$')" = "3" ] || fail "$inst: expected three data volumes, one per install (found: $vols)"
}

# rep_marker <instance> <registry-json-file> <item-expression> write|check: a marker in each volume names its install
rep_marker() {
  local inst="$1" f="$2" ex="$3" mode="$4" pair svc pre web cname got
  for pair in $REP_PAIRS; do
    svc="${pair%%:*}"; pre="${pair##*:}"
    web="$(json "$f" "$ex.ports.${pre}_WEB_PORT")"
    cname="$(docker ps --filter "publish=$web" --format '{{.Names}}' | head -1 | tr -d '\r')"
    [ -n "$cname" ] || fail "$inst: no container publishes $web"
    if [ "$mode" = "write" ]; then
      docker exec "$cname" sh -c "echo $svc > /data/marker" || fail "$inst: could not write the marker of $svc"
    else
      got="$(docker exec "$cname" sh -c 'cat /data/marker' | tr -d '\r\n')"
      [ "$got" = "$svc" ] || fail "$inst: the volume of $svc holds '$got' instead of its own marker (volumes shared or lost)"
    fi
  done
}

# @intent Prove one component installed three times gets its own host ports, volumes and debug ports, in one checkout and
# in two worktrees at the same moment, and that the bad shapes fail the build before any container starts
repeated_installs_step() {
  echo "== repeated-installs: one component installed three times (plain, one, two)"
  REPEAT_WEB_DEFAULT="$(free_port)"; REPEAT_DEBUG_DEFAULT="$(free_port)"
  local docker_ok=1
  if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then docker_ok=0; fi

  echo "-- part 1: one checkout, build checks"
  local A="$WORK/rep-a" V
  scaffold_installs "$A"; e2e_build "$A"; rep_build_checks "$A"

  echo "-- part 1: bad shapes fail the build with a clear message"
  V="$WORK/rep-literal"; scaffold_installs "$V" literal; e2e_build_fails "$V" "publishes the fixed host port"
  grep -q "repeat::one" "$V/e2e-build.out" || fail "the literal-port error does not name the install"
  grep -q 'VAR:-' "$V/e2e-build.out" || fail "the literal-port error does not show the \${VAR:-default} form"
  V="$WORK/rep-cname"; scaffold_installs "$V" container-name; e2e_build_fails "$V" 'container_name "repeat-fixed-name"'
  V="$WORK/rep-volume"; scaffold_installs "$V" shared-volume; e2e_build_fails "$V" 'same named volume "data"'
  grep -q '{serviceName}-data' "$V/e2e-build.out" || fail "the shared-volume error does not tell the author what to write"
  V="$WORK/rep-collision"; scaffold_installs "$V" collision; e2e_build_fails "$V" "API_1_REPEAT_WEB_PORT"
  V="$WORK/rep-missing"; scaffold_installs "$V" missing-node; e2e_build_fails "$V" "thonnas infra graph --env development"
  grep -q "repeat::two" "$V/e2e-build.out" || fail "the missing-node error does not name the install"
  # the same template with one install only keeps today's behavior: it builds, and the literal port is only reported
  V="$WORK/rep-single"; scaffold_installs "$V" single-literal; e2e_build "$V"
  [ "$(json "$V/components/infra-docker/generated/host-ports.json" 'm.ports.filter(p=>p.remappable===false).length')" = "1" ] || fail "a single install with a literal port should list it as not remappable"
  echo "literal port, container name, shared volume, derived-name collision and a missing graph node fail the build; one install only warns"
  rm -rf "$WORK"/rep-literal "$WORK"/rep-cname "$WORK"/rep-volume "$WORK"/rep-collision "$WORK"/rep-missing "$WORK"/rep-single

  if [ "$docker_ok" = "0" ]; then echo "SKIP: docker is not available, runtime parts skipped"; rm -rf "$A"; return 0; fi
  docker image inspect busybox:1.36 >/dev/null 2>&1 || docker pull busybox:1.36 >/dev/null

  echo "-- part 1: start the three installs in one checkout"
  mkdir -p "$WORK/home-repeated"; export THONNAS_HOME="$(wp "$WORK/home-repeated")"
  REG="$WORK/home-repeated/instances.json"
  local PROXY_A; PROXY_A="$(free_port)"
  cli_start "$A" "REVERSE_PROXY_HOST_PORT=$PROXY_A"
  rep_registry "$REG" "$A" > "$WORK/rep-a.json"
  local INST_A; INST_A="$(json "$WORK/rep-a.json" 'm.instance')"
  case " $EXTRA_INSTANCES " in *" $INST_A "*) ;; *) EXTRA_INSTANCES="$EXTRA_INSTANCES $INST_A" ;; esac
  [ "$(json "$WORK/rep-a.json" 'Object.keys(m.ports).length')" = "7" ] || fail "expected seven reserved ports, found $(json "$WORK/rep-a.json" 'Object.keys(m.ports).join(",")')"
  [ "$(json "$WORK/rep-a.json" 'new Set(Object.values(m.ports)).size')" = "7" ] || fail "two keys of one checkout were reserved the same port"
  rep_answers "$INST_A" "$WORK/rep-a.json" "m"
  rep_marker "$INST_A" "$WORK/rep-a.json" "m" write
  rep_marker "$INST_A" "$WORK/rep-a.json" "m" check
  echo "one checkout: three installs answer on their own web and debug ports, the debug ports are loopback-only, each has its own volume"
  # the URL derived for each install carries the proxy port of this checkout (every install has its own host name)
  local PROXY_RES; PROXY_RES="$(json "$WORK/rep-a.json" 'm.ports.REVERSE_PROXY_HOST_PORT')"
  ( cd "$VENDORED" && THONNAS_PROJECT_ROOT="$(wp "$A")" THONNAS_ENV=development REVERSE_PROXY_HOST_PORT="$PROXY_RES"       node --import tsx scripts/generate-endpoints.ts >"$A/generate-endpoints.out" 2>&1 ) || { cat "$A/generate-endpoints.out" >&2; fail "generate-endpoints failed for the three installs"; }
  local URLS; URLS="$(node -e '
    const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const out = [];
    (function walk(o){ if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { if (/^REPEAT(_[A-Z]+)?_EXTERNAL_URL$/.test(k)) out.push(v); else walk(v); } })(c);
    console.log(out.sort().join(" "));
  ' "$A/components/infra-docker/generated/thonnas-config.generated.json" | tr -d '
')"
  [ "$URLS" = "http://repeat-one.localhost:$PROXY_RES http://repeat-two.localhost:$PROXY_RES http://repeat.localhost:$PROXY_RES" ]     || fail "derived URLs do not carry the proxy port $PROXY_RES (found: $URLS)"
  echo "derived URLs carry the proxy port: $URLS"
  cli_stop "$A" --release --reset
  [ "$(all_count "$INST_A")" -eq 0 ] || fail "stop --release --reset left containers of $INST_A"
  rm -rf "$A"

  echo "-- part 2: two worktrees of one project start at the same moment"
  COUNT=2
  local REPO="$WORK/rep-repo" i d
  scaffold_installs "$REPO"
  printf 'generated/\n.thonnas/\n*.out\n' > "$REPO/.gitignore"
  ( cd "$REPO" && git init -q && git config core.autocrlf false && git add -A >/dev/null 2>&1 \
      && git -c user.name=e2e -c user.email=e2e@example.invalid commit -q -m "scratch project" ) || fail "could not create the scratch git repository"
  WTS=()
  for i in $(seq 1 "$COUNT"); do
    d="$WORK/rep-wt-$i"
    ( cd "$REPO" && git worktree add -q -b "rep-wt-$i" "$(wp "$d")" >/dev/null 2>&1 ) || fail "git worktree add failed for $d"
    mkdir -p "$d/.thonnas"
    mkdir -p "$d/project" && cp -r "$REPO/project/generated" "$d/project/"
    e2e_build "$d"
    WTS+=("$d")
  done
  PROXY_1="$(free_port)"
  local round
  for round in r1 r2; do
    [ "$round" = "r2" ] && echo "-- part 2: second round reuses names, ports and volumes"
    conc_start "rep-$round"
    : > "$WORK/rep-all-ports-$round.txt"
    local items="["
    for i in "${!WTS[@]}"; do
      rep_registry "$REG" "${WTS[$i]}" > "$WORK/rep-wt-$round-$i.json"
      [ "$(json "$WORK/rep-wt-$round-$i.json" 'm!==null&&Object.keys(m.ports).length')" = "7" ] || fail "($round) worktree $i has no seven reserved ports"
      local inst; inst="$(json "$WORK/rep-wt-$round-$i.json" 'm.instance')"
      case " $EXTRA_INSTANCES " in *" $inst "*) ;; *) EXTRA_INSTANCES="$EXTRA_INSTANCES $inst" ;; esac
      json "$WORK/rep-wt-$round-$i.json" 'Object.values(m.ports).join("\n")' >> "$WORK/rep-all-ports-$round.txt"
      rep_answers "$inst" "$WORK/rep-wt-$round-$i.json" "m"
      [ "$round" = "r1" ] && rep_marker "$inst" "$WORK/rep-wt-$round-$i.json" "m" write
      [ "$round" = "r2" ] && rep_marker "$inst" "$WORK/rep-wt-$round-$i.json" "m" check
      items="$items$(cat "$WORK/rep-wt-$round-$i.json"),"
    done
    echo "${items%,}]" > "$WORK/rep-items-$round.json"
    [ -z "$(sort "$WORK/rep-all-ports-$round.txt" | uniq -d)" ] || fail "($round) two worktrees or installs reserved the same port"
    [ "$(wc -l < "$WORK/rep-all-ports-$round.txt" | tr -d ' ')" = "14" ] || fail "($round) expected 14 reserved ports (six app ports and one proxy port per worktree)"
    [ "$(json "$WORK/rep-items-$round.json" 'new Set(m.map(x=>x.instance)).size')" = "$COUNT" ] || fail "($round) the worktrees share an instance name"
    echo "($round) both worktrees: 14 distinct ports, registry and Docker agree, every install answers, volumes are separate"
    if [ "$round" = "r1" ]; then
      echo "-- part 2: a plain stop of one worktree leaves the other running"
      local fst snd; fst="$(json "$WORK/rep-wt-r1-0.json" 'm.instance')"; snd="$(json "$WORK/rep-wt-r1-1.json" 'm.instance')"
      local before; before="$(running_count "$snd")"
      cli_stop "${WTS[0]}"
      [ "$(running_count "$fst")" -eq 0 ] || fail "$fst is still running after stop"
      [ "$(running_count "$snd")" -eq "$before" ] || fail "stopping $fst changed the containers of $snd"
      rep_answers "$snd" "$WORK/rep-wt-r1-1.json" "m"
      cli_stop "${WTS[1]}"
      [ "$(running_count "$snd")" -eq 0 ] || fail "$snd is still running after stop"
    fi
    [ "$round" = "r2" ] && [ "$(cat "$WORK/rep-items-r1.json" | tr -d '\r\n ')" != "$(cat "$WORK/rep-items-r2.json" | tr -d '\r\n ')" ] && fail "round 2 changed an instance name or a port (sticky reservations)"
  done

  echo "-- part 2: release and reset everything"
  for d in "${WTS[@]}"; do cli_stop "$d" --release --reset; done
  for i in "${!WTS[@]}"; do
    local inst; inst="$(json "$WORK/rep-wt-r1-$i.json" 'm.instance')"
    [ "$(all_count "$inst")" -eq 0 ] || fail "stop --release --reset left containers of $inst"
    docker network ls --format '{{.Name}}' | tr -d '\r' | grep -qx "${inst}-thonnas-network" && fail "the network of $inst remains"
    [ -z "$(docker volume ls --filter "label=com.docker.compose.project=$inst" --format '{{.Name}}' | tr -d '\r')" ] || fail "a volume of $inst remains"
  done
  if [ -f "$REG" ]; then [ "$(json "$REG" 'Object.keys(m.instances).length')" = "0" ] || fail "the registry still lists instances after release"; fi
  for d in "${WTS[@]}"; do ( cd "$REPO" && git worktree remove --force "$(wp "$d")" ) || fail "git worktree remove failed for $d"; done
  ( cd "$REPO" && git worktree prune )
  rm -rf "$REPO"
  export THONNAS_HOME="$(wp "$WORK/home")"
  echo "released: no container, network, volume, record or worktree remains"
}

[ "$STEP" = "generate" ] || [ "$STEP" = "all" ] && generate_step
[ "$STEP" = "start" ] || [ "$STEP" = "all" ] && start_step
[ "$STEP" = "release" ] || [ "$STEP" = "all" ] && release_step
[ "$STEP" = "exhaust" ] || [ "$STEP" = "all" ] && exhaust_step
[ "$STEP" = "concurrent" ] || [ "$STEP" = "all" ] && concurrent_step
[ "$STEP" = "repeated-installs" ] || [ "$STEP" = "all" ] && repeated_installs_step
[ "$STEP" = "token-compare" ] && token_compare_step
echo "two-roots-allocated-ports live check passed ($STEP)"

