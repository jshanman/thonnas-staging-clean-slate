#!/usr/bin/env bash
# Run Docker-based install tests. From component root: ./test/install-beta/run-docker-tests.sh
set -e
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPONENT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
COMPOSE_FILE="$COMPONENT_ROOT/test/install-beta/docker-compose.yml"
cd "$COMPONENT_ROOT"

# Start mock and wait for it to serve (port 8000 published)
docker compose -f "$COMPOSE_FILE" up -d mock
echo "Waiting for mock server..."
for i in $(seq 1 30); do
  if curl -sSf -o /dev/null http://127.0.0.1:8000/install-beta 2>/dev/null; then
    break
  fi
  [ "$i" -eq 30 ] && (echo "Mock server did not become ready" >&2; docker compose -f "$COMPOSE_FILE" down; exit 1)
  sleep 0.5
done

# Run both tests sequentially (so Linux test can finish; it's slower due to npm install)
docker compose -f "$COMPOSE_FILE" run --rm linux-test
EXIT_LINUX=$?
[ "$EXIT_LINUX" -eq 0 ] && echo "linux-test: PASSED (exit 0)" || echo "linux-test: FAILED (exit $EXIT_LINUX)" >&2

docker compose -f "$COMPOSE_FILE" run --rm windows-test
EXIT_WIN=$?
[ "$EXIT_WIN" -eq 0 ] && echo "windows-test: PASSED (exit 0)" || echo "windows-test: FAILED (exit $EXIT_WIN)" >&2

docker compose -f "$COMPOSE_FILE" down

if [ "$EXIT_LINUX" -eq 0 ] && [ "$EXIT_WIN" -eq 0 ]; then
  echo "All install-beta Docker tests passed."
  exit 0
fi
echo "One or more tests failed. linux-test exit: $EXIT_LINUX, windows-test exit: $EXIT_WIN" >&2
exit 1

