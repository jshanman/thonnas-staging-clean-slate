#!/usr/bin/env bash
# e2e spec for journey `cli.local-instances.parallel-worktrees` (thonnas-journeys.json of this component).
# Run by `thonnas test e2e --only cli.local-instances.parallel-worktrees` (or directly with bash).
# Scaffolds two checkouts of one project with a probe component whose start script records the instance
# variables it received, then drives the built CLI: first checkout keeps the plain project name, the second
# gets a hashed non-primary name, names are stable across restarts, stop does not change registrations, and
# the registry lists both. No Docker is needed; THONNAS_HOME points at a temp directory.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
CLI="$HERE/dist/bin/thonnas.js"
if [ ! -f "$CLI" ]; then
  echo "dist/bin/thonnas.js missing — run 'npm run build' first" >&2
  exit 2
fi

WORK="$HERE/test/e2e/.tmp/instances-$$"
rm -rf "$WORK"; mkdir -p "$WORK/home"
trap 'rm -rf "$WORK"' EXIT
export THONNAS_HOME="$WORK/home"
unset THONNAS_INSTANCE THONNAS_PROJECT_NAME

# A default host port that is free on this machine right now, so the first checkout can keep it
DEFAULT_PORT="$(node -e 'const s=require("net").createServer();s.listen(0,"0.0.0.0",()=>{console.log(s.address().port);s.close();});')"

scaffold() { # dir
  local dir="$1"
  mkdir -p "$dir/.thonnas" "$dir/components/probe/scripts" "$dir/components/probe/generated"
  printf '{"name":"e2e-par","version":"1.0.0","thonnas":{"package_type":"project"}}' > "$dir/thonnas-package.json"
  # The probe opts into the contract with a port manifest (what infra-docker's e2e-build produces)
  printf '{"name":"@e2e/probe","version":"1.0.0","thonnas":{"package_type":"component","key":"probe","component_type":"infra","local_instance":{"port_manifest":"generated/host-ports.json","status_hook":"scripts/instance-status.sh"}}}' > "$dir/components/probe/thonnas-package.json"
  # A status hook that always reports "nothing runs" and holds no ports (no Docker in this spec)
  printf '#!/usr/bin/env bash\nexit 0\n' > "$dir/components/probe/scripts/instance-status.sh"
  printf '{"schema_version":1,"ports":[{"key":"PROBE_WEB_PORT","default":%s,"bind":"0.0.0.0"}]}' "$DEFAULT_PORT" > "$dir/components/probe/generated/host-ports.json"
  printf '#!/usr/bin/env bash\necho "${THONNAS_INSTANCE:-none} ${THONNAS_INSTANCE_PRIMARY:-none}" > "$THONNAS_PROJECT_ROOT/instance.out"\necho "${PROBE_WEB_PORT:-unset}" > "$THONNAS_PROJECT_ROOT/port.out"\n' > "$dir/components/probe/scripts/start.development.sh"
  printf '#!/usr/bin/env bash\necho "${THONNAS_INSTANCE:-none} ${THONNAS_INSTANCE_PRIMARY:-none}" > "$THONNAS_PROJECT_ROOT/stop.out"\n' > "$dir/components/probe/scripts/stop.development.sh"
}
A="$WORK/checkout-a"; B="$WORK/checkout-b"
scaffold "$A"; scaffold "$B"

run() { # dir command ; runs the built CLI inside a checkout
  ( cd "$1" && node "$CLI" "$2" --quiet >/dev/null 2>&1 )
}
seen() { # dir file ; prints what the probe recorded
  cat "$1/$2"
}

# 1. first checkout registers and keeps the plain project name
run "$A" start
[ "$(seen "$A" instance.out | tr -d '\r')" = "e2e-par true" ] || { echo "checkout A: expected 'e2e-par true', got '$(seen "$A" instance.out)'" >&2; exit 1; }
echo "first checkout ok"

# 2. second checkout of the same project gets its own hashed, non-primary name
run "$B" start
OUT_B="$(seen "$B" instance.out | tr -d '\r')"
case "$OUT_B" in
  e2e-par-??????" false") ;;
  *) echo "checkout B: expected 'e2e-par-<hash> false', got '$OUT_B'" >&2; exit 1 ;;
esac
echo "second checkout ok"

# 3. names are stable across restarts
run "$A" start; run "$B" start
[ "$(seen "$A" instance.out | tr -d '\r')" = "e2e-par true" ] || { echo "checkout A changed name on restart" >&2; exit 1; }
[ "$(seen "$B" instance.out | tr -d '\r')" = "$OUT_B" ] || { echo "checkout B changed name on restart" >&2; exit 1; }
echo "restart stability ok"

# 4. stop reads the existing registration (same names) and registers nothing new
run "$A" stop; run "$B" stop
[ "$(seen "$A" stop.out | tr -d '\r')" = "e2e-par true" ] || { echo "stop A saw a different instance" >&2; exit 1; }
[ "$(seen "$B" stop.out | tr -d '\r')" = "$OUT_B" ] || { echo "stop B saw a different instance" >&2; exit 1; }
echo "stop ok"

# 5. the registry lists exactly the two checkouts, one primary
node -e '
  const fs = require("fs");
  const reg = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const recs = Object.values(reg.instances);
  if (reg.schema_version !== 1 || recs.length !== 2 || recs.filter((r) => r.primary).length !== 1) {
    console.error("unexpected registry", JSON.stringify(reg)); process.exit(1);
  }
  console.log("registry ok");
' "$THONNAS_HOME/instances.json"

# 6. an explicit THONNAS_INSTANCE override wins and is validated
OVERRIDE_DIR="$WORK/checkout-c"; scaffold "$OVERRIDE_DIR"
( cd "$OVERRIDE_DIR" && THONNAS_INSTANCE=my-stack node "$CLI" start --quiet >/dev/null 2>&1 )
[ "$(seen "$OVERRIDE_DIR" instance.out | tr -d '\r')" = "my-stack false" ] || { echo "override not applied" >&2; exit 1; }
if ( cd "$OVERRIDE_DIR" && THONNAS_INSTANCE='Bad Name' node "$CLI" start --quiet >/dev/null 2>&1 ); then
  echo "invalid override should have failed" >&2; exit 1
fi
echo "override ok"

# 7. host ports (phase 2): the first checkout keeps the default (nothing extra exported), the second gets a
#    different free port that stays the same on a second start, and the registry holds both reservations
[ "$(seen "$A" port.out | tr -d '\r')" = "unset" ] || { echo "primary should not receive a port override, got '$(seen "$A" port.out)'" >&2; exit 1; }
PORT_B="$(seen "$B" port.out | tr -d '\r')"
case "$PORT_B" in
  ''|unset|*[!0-9]*) echo "checkout B: expected an allocated numeric port, got '$PORT_B'" >&2; exit 1 ;;
esac
[ "$PORT_B" != "$DEFAULT_PORT" ] || { echo "checkout B received the primary's default port" >&2; exit 1; }
run "$B" start
[ "$(seen "$B" port.out | tr -d '\r')" = "$PORT_B" ] || { echo "checkout B changed port on restart" >&2; exit 1; }
node -e '
  const fs = require("fs");
  const reg = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const [def, moved] = [process.argv[2], process.argv[3]].map(Number);
  const recs = Object.values(reg.instances);
  const primary = recs.find((r) => r.primary);
  const other = recs.find((r) => !r.primary && r.ports.PROBE_WEB_PORT === moved);
  if (!primary || primary.ports.PROBE_WEB_PORT !== def || !other) {
    console.error("unexpected port reservations", JSON.stringify(reg)); process.exit(1);
  }
  console.log("port reservations ok");
' "$THONNAS_HOME/instances.json" "$DEFAULT_PORT" "$PORT_B"

# 8. stop never allocates ports and never changes the reservation
BEFORE="$(cat "$THONNAS_HOME/instances.json")"
run "$A" stop; run "$B" stop
[ "$(cat "$THONNAS_HOME/instances.json")" = "$BEFORE" ] || { echo "stop changed the registry" >&2; exit 1; }
echo "stop keeps reservations ok"

# 9. an exhausted range fails with exit code 12 and names the setting to widen
EXHAUST_DIR="$WORK/checkout-d"; scaffold "$EXHAUST_DIR"
# Hold every port the new checkout could be offered: default + 100*k for the next ordinals and the whole narrowed range
HOLD_PORTS="30000 30001"
for k in 1 2 3 4 5 6; do
  P=$((DEFAULT_PORT + 100 * k)); [ "$P" -le 65535 ] && HOLD_PORTS="$HOLD_PORTS $P"
done
node -e '
  const net = require("net");
  const ports = process.argv.slice(1).map(Number);
  let done = 0;
  const tick = () => { if (++done === ports.length) console.log("ready"); };
  for (const p of ports) { const s = net.createServer(); s.on("error", tick); s.listen(p, "0.0.0.0", tick); }
  setInterval(() => {}, 1000);
' $HOLD_PORTS > "$WORK/hold.out" &
HOLD_PID=$!
trap 'kill "$HOLD_PID" 2>/dev/null || true; rm -rf "$WORK"' EXIT
for _ in $(seq 1 50); do grep -q ready "$WORK/hold.out" 2>/dev/null && break; sleep 0.1; done
set +e
( cd "$EXHAUST_DIR" && THONNAS_PORT_RANGE=30000-30001 node "$CLI" start >"$WORK/exhaust.out" 2>&1 )
CODE=$?
set -e
kill "$HOLD_PID" 2>/dev/null || true
[ "$CODE" -eq 12 ] || { echo "exhausted range: expected exit 12, got $CODE" >&2; cat "$WORK/exhaust.out" >&2; exit 1; }
grep -q "THONNAS_PORT_RANGE" "$WORK/exhaust.out" || { echo "exhaustion message should name THONNAS_PORT_RANGE" >&2; exit 1; }
echo "range exhaustion ok"

# 10. phase 3: stop keeps the reservation and a restart reuses the same ports
rec() { # instance field -> value from the registry ("" when the record is missing)
  node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=Object.values(r.instances).find(x=>x.instance===process.argv[2]);console.log(v?(process.argv[3]==="port"?(v.ports.PROBE_WEB_PORT===undefined?"":String(v.ports.PROBE_WEB_PORT)):"yes"):"")' "$THONNAS_HOME/instances.json" "$1" "$2" | tr -d '\r'
}
INST_B="$(echo "$OUT_B" | cut -d' ' -f1)"
BEFORE_STOP="$(rec "$INST_B" port)"
[ -n "$BEFORE_STOP" ] || { echo "checkout B has no reserved port before stop" >&2; exit 1; }
run "$B" stop
[ "$(rec "$INST_B" port)" = "$BEFORE_STOP" ] || { echo "stop changed B's reservation" >&2; exit 1; }
run "$B" start
[ "$(seen "$B" port.out | tr -d '\r')" = "$BEFORE_STOP" ] || { echo "restart did not reuse B's port" >&2; exit 1; }
echo "stop keeps the reservation, restart reuses the ports"

# 11. stop --release frees the checkout (and only after the stop script succeeded)
( cd "$B" && node "$CLI" stop --release --quiet >/dev/null 2>&1 )
[ -z "$(rec "$INST_B" yes)" ] || { echo "stop --release did not free B's record" >&2; exit 1; }
[ -n "$(rec "$(echo "$(seen "$A" instance.out | tr -d '\r')" | cut -d' ' -f1)" yes)" ] || { echo "stop --release removed another checkout" >&2; exit 1; }
( cd "$B" && node "$CLI" stop --release --quiet >/dev/null 2>&1 ) || { echo "releasing a checkout with no reservation must exit 0" >&2; exit 1; }
printf '#!/usr/bin/env bash\nexit 1\n' > "$B/components/probe/scripts/stop.development.sh"
run "$B" start
INST_B2="$(seen "$B" instance.out | tr -d '\r' | cut -d' ' -f1)"
[ -n "$(rec "$INST_B2" yes)" ] || { echo "B did not register again after a release" >&2; exit 1; }
( cd "$B" && node "$CLI" stop --release --quiet >/dev/null 2>&1 ) && { echo "a failing stop script must fail the command" >&2; exit 1; }
[ -n "$(rec "$INST_B2" yes)" ] || { echo "a failed stop must not release the record" >&2; exit 1; }
echo "stop --release frees only after a successful stop"

# 12. a deleted checkout whose stack runs nothing is reclaimed by the next start
E="$WORK/checkout-e"; scaffold "$E"; run "$E" start
INST_E="$(seen "$E" instance.out | tr -d '\r' | cut -d' ' -f1)"
[ -n "$(rec "$INST_E" yes)" ] || { echo "checkout E did not register" >&2; exit 1; }
rm -rf "$E"
F="$WORK/checkout-f"; scaffold "$F"; run "$F" start
[ -z "$(rec "$INST_E" yes)" ] || { echo "the deleted checkout E was not reclaimed" >&2; exit 1; }
[ -n "$(rec "$(seen "$F" instance.out | tr -d '\r' | cut -d' ' -f1)" yes)" ] || { echo "checkout F is missing after the reclaim" >&2; exit 1; }
echo "deleted checkout reclaimed"

# 13. a start whose script fails drops only the ports it just reserved
G="$WORK/checkout-g"; scaffold "$G"; run "$G" start
INST_G="$(seen "$G" instance.out | tr -d '\r' | cut -d' ' -f1)"
KEPT="$(rec "$INST_G" port)"
printf '#!/usr/bin/env bash\nexit 1\n' > "$G/components/probe/scripts/start.development.sh"
( cd "$G" && node "$CLI" start --quiet >/dev/null 2>&1 ) && { echo "a failing start script must fail the command" >&2; exit 1; }
[ "$(rec "$INST_G" port)" = "$KEPT" ] || { echo "a failed restart dropped a sticky reservation" >&2; exit 1; }
H="$WORK/checkout-h"; scaffold "$H"
printf '#!/usr/bin/env bash\nexit 1\n' > "$H/components/probe/scripts/start.development.sh"
( cd "$H" && node "$CLI" start --quiet >/dev/null 2>&1 ) && { echo "a failing first start must fail the command" >&2; exit 1; }
INST_H="$(node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=Object.entries(r.instances).find(([k])=>k.endsWith("checkout-h"));console.log(v?v[1].instance:"")' "$THONNAS_HOME/instances.json" | tr -d '\r')"
if [ -n "$INST_H" ]; then
  [ -z "$(rec "$INST_H" port)" ] || { echo "a failed first start left its new port reserved" >&2; exit 1; }
fi
echo "failed start drops only its new ports"

echo "cli.local-instances.parallel-worktrees e2e passed"

