#!/usr/bin/env bash
# @intent Unit test of the dbt-postgres-init entrypoint's wait for Postgres (docker-compose.yml), with no docker and no
# database: the entrypoint is read out of the compose file, cut right before its first real step (00-users.sh), and run
# with `psql` and `sleep` replaced by stubs. It was added after a beta release failed with "the database system is not yet
# accepting connections" although the service was reported healthy.
#
# Usage: bash scripts/test-init-wait.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_FILE="$SCRIPT_DIR/../docker-compose.yml"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/bin"

# @intent The entrypoint is the block scalar under the init service's `- |`; compose's `$$` is a literal `$`.
python3 - "$COMPOSE_FILE" "$WORK/entrypoint.sh" <<'PY'
import sys
lines = open(sys.argv[1], encoding='utf-8').read().splitlines()
start = next(i for i, l in enumerate(lines) if l.strip() == 'dbt-postgres-init:')
marker = next(i for i in range(start, len(lines)) if lines[i].strip() == '- |')
indent = len(lines[marker]) - len(lines[marker].lstrip()) + 2
body = []
for line in lines[marker + 1:]:
    if line.strip() and len(line) - len(line.lstrip()) < indent:
        break
    body.append(line[indent:].replace('$$', '$'))
cut = next((i for i, l in enumerate(body) if '00-users.sh' in l), None)
if cut is None:
    sys.exit('entrypoint no longer runs 00-users.sh; update this test')
if not any('select 1' in l for l in body[:cut]):
    sys.exit('FAIL: the entrypoint does not wait for Postgres before 00-users.sh')
open(sys.argv[2], 'w', encoding='utf-8', newline='\n').write('\n'.join(body[:cut] + ['echo REACHED_FIRST_STEP']) + '\n')
PY

# psql fails until it has been called more than $PSQL_FAILURES times; sleep only counts
cat > "$WORK/bin/psql" <<'STUB'
#!/usr/bin/env bash
n=$(( $(cat "$COUNT_DIR/psql" 2>/dev/null || echo 0) + 1 ))
echo "$n" > "$COUNT_DIR/psql"
[ "$n" -gt "${PSQL_FAILURES:-0}" ]
STUB
cat > "$WORK/bin/sleep" <<'STUB'
#!/usr/bin/env bash
echo $(( $(cat "$COUNT_DIR/sleep" 2>/dev/null || echo 0) + 1 )) > "$COUNT_DIR/sleep"
STUB
chmod +x "$WORK/bin/psql" "$WORK/bin/sleep"

FAILED=0
# run <name> <psql failures> ; sets STATUS, OUT, PSQL_CALLS, SLEEPS
run() {
  local name="$1" failures="$2"
  export COUNT_DIR="$WORK/$name"
  mkdir -p "$COUNT_DIR"
  set +e
  OUT=$(PATH="$WORK/bin:$PATH" PSQL_FAILURES="$failures" PGDATABASE=testdb SECRET__DBT_POSTGRES_PASSWORD=x bash "$WORK/entrypoint.sh" 2>&1)
  STATUS=$?
  set -e
  PSQL_CALLS=$(cat "$COUNT_DIR/psql" 2>/dev/null || echo 0)
  SLEEPS=$(cat "$COUNT_DIR/sleep" 2>/dev/null || echo 0)
}
check() {
  if eval "$2"; then echo "  ok   $1"; else echo "  FAIL $1 (status=$STATUS psql=$PSQL_CALLS sleeps=$SLEEPS)"; FAILED=1; fi
}

echo "Postgres answers at once"
run ready 0
check "goes straight on" '[ "$STATUS" -eq 0 ] && grep -q REACHED_FIRST_STEP <<<"$OUT"'
check "one query, no sleep" '[ "$PSQL_CALLS" -eq 1 ] && [ "$SLEEPS" -eq 0 ]'

echo "Postgres is still recovering for three attempts"
run recovering 3
check "waits, then goes on" '[ "$STATUS" -eq 0 ] && grep -q REACHED_FIRST_STEP <<<"$OUT"'
check "four queries, three sleeps" '[ "$PSQL_CALLS" -eq 4 ] && [ "$SLEEPS" -eq 3 ]'

echo "Postgres never answers"
run down 1000
check "fails instead of hanging" '[ "$STATUS" -ne 0 ]'
check "says why" 'grep -q "did not accept connections" <<<"$OUT"'
check "never reaches the first real step" '! grep -q "^REACHED_FIRST_STEP" <<<"$OUT"'
check "gives up after 30 attempts" '[ "$PSQL_CALLS" -eq 30 ]'

if [ "$FAILED" -ne 0 ]; then echo "FAILED"; exit 1; fi
echo "all passed"

