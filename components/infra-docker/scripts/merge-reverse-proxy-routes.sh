#!/usr/bin/env bash
# @intent Combine two environments' own generated reverse-proxy-routes.txt files into one, for
# a single, instance-level infra-docker-reverse-proxy container to serve both (needed when two
# environments share one host, e.g. infra-oracle-cloud's staging/production compose-host
# topology -- only one proxy container may bind the host's public 80/443 at a time, started
# separately from either environment's own `thonnas start` via SKIP_REVERSE_PROXY=1). No change
# needed to the proxy's own entrypoint.sh -- it already just reads whatever routes file it's
# given, one `host|upstream|websocket` line at a time.
set -euo pipefail

if [ "$#" -lt 3 ]; then
  echo "Usage: $0 <routes-file-1> <routes-file-2> [...] <output-file>" >&2
  exit 1
fi

OUTPUT="${@: -1}"
INPUTS=("${@:1:$#-1}")

: > "$OUTPUT"
for routes_file in "${INPUTS[@]}"; do
  if [ ! -f "$routes_file" ]; then
    echo "merge-reverse-proxy-routes: missing routes file: $routes_file" >&2
    exit 1
  fi
  cat "$routes_file" >> "$OUTPUT"
done

echo "merge-reverse-proxy-routes: wrote $(wc -l < "$OUTPUT") route(s) to $OUTPUT"

