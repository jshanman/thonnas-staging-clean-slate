#!/usr/bin/env bash
# @intent Local Instance Contract status hook (FEAT-016): tell the thonnas CLI whether the compose project
# named by --instance already has containers, and whether they belong to --root.
#
#   bash scripts/instance-status.sh --instance <compose project name> --root <project root path> [--ports]
#
# Exit codes (read by the CLI, see docs/local-instances.md in the CLI component):
#   0  free: nothing exists under that name, or only stopped containers of this same root
#   1  running for this root
#   2  occupied by a different root (running or stopped); the checkout must not claim the plain name
# Docker missing or unreachable counts as free, so a broken environment never blocks a start.
#
# With --ports, when the exit code is 1 (a stack of this root runs) the host ports that stack publishes are also
# printed, one number per line (TCP and UDP, IPv4 and IPv6 duplicates merged, port ranges expanded). Nothing is
# printed in any other case, so a caller never mistakes another checkout's ports for its own. The thonnas CLI uses
# the list to know which ports its own running stack holds, instead of probing them or assuming the defaults.
set -uo pipefail

INSTANCE=""
ROOT=""
WANT_PORTS=0
while [ $# -gt 0 ]; do
  case "$1" in
    --instance) INSTANCE="${2:-}"; shift 2 ;;
    --root) ROOT="${2:-}"; shift 2 ;;
    --ports) WANT_PORTS=1; shift ;;
    *) echo "instance-status: unknown argument: $1" >&2; exit 64 ;;
  esac
done
if [ -z "$INSTANCE" ] || [ -z "$ROOT" ]; then
  echo "usage: instance-status.sh --instance <name> --root <path> [--ports]" >&2
  exit 64
fi

# @intent Compare paths across spellings of the same location: backslashes, MSYS (/c/...), WSL (/mnt/c/...),
# Docker Desktop (/run/desktop/mnt/host/c/...) and drive-letter case. Output is lowercase with forward slashes.
normalize_path() {
  local p="${1//\\//}"
  # Docker Desktop and WSL spell a drive as /run/desktop/mnt/host/c/... or /mnt/c/...
  p="$(printf '%s' "$p" | sed -E 's#^/run/desktop/mnt/host/([A-Za-z])/#\1:/#; s#^/mnt/([A-Za-z])/#\1:/#')"
  # Git Bash on Windows: turn the remaining MSYS paths (/tmp/x, /c/x) into C:/... (cygpath only exists there)
  if [[ "$p" == /* ]] && command -v cygpath >/dev/null 2>&1; then
    p="$(cygpath -m "$p" 2>/dev/null || printf '%s' "$p")"
  fi
  p="$(printf '%s' "$p" | sed -E 's#^/([A-Za-z])/#\1:/#')"
  p="${p%/}"
  printf '%s' "$p" | tr '[:upper:]' '[:lower:]'
}

# @intent Turn the `docker ps` Ports column ("0.0.0.0:80->80/tcp, [::]:80->80/tcp, 127.0.0.1:8000-8002->8000-8002/tcp,
# 5432/tcp") into the host ports it publishes, one per line. Exposed-only ports (no "->") hold nothing on the host.
host_ports() {
  local token left hostpart start end
  # `|| [ -n "$token" ]` keeps the last token, which has no trailing newline
  while IFS= read -r token || [ -n "$token" ]; do
    token="${token#"${token%%[![:space:]]*}"}"
    case "$token" in *"->"*) ;; *) continue ;; esac
    left="${token%%->*}"
    hostpart="${left##*:}"
    if [[ "$hostpart" =~ ^([0-9]+)-([0-9]+)$ ]]; then
      start="${BASH_REMATCH[1]}"; end="${BASH_REMATCH[2]}"
      # A published range is expanded, capped so a huge range cannot flood the output
      [ $((end - start)) -le 1000 ] && seq "$start" "$end"
    elif [[ "$hostpart" =~ ^[0-9]+$ ]]; then
      printf '%s\n' "$hostpart"
    fi
  done < <(printf '%s' "$1" | tr ',' '\n')
}

if ! command -v docker >/dev/null 2>&1; then
  exit 0
fi

ROWS="$(docker ps -a \
  --filter "label=com.docker.compose.project=$INSTANCE" \
  --format '{{.Label "com.thonnas.project-root"}}|{{.Label "com.docker.compose.project.working_dir"}}|{{.State}}|{{.Ports}}' \
  2>/dev/null)" || exit 0
[ -z "$ROWS" ] && exit 0

WANT="$(normalize_path "$ROOT")"
MINE_RUNNING=0
HELD=""
while IFS='|' read -r LABEL_ROOT WORKDIR STATE PORTS; do
  [ -z "${LABEL_ROOT}${WORKDIR}${STATE}" ] && continue
  # The project-root label is authoritative; older stacks only have the compose working directory
  # (the directory of the first -f file, which sits inside the project root).
  OWNER="${LABEL_ROOT:-$WORKDIR}"
  OWNER="$(normalize_path "$OWNER")"
  if [ "$OWNER" = "$WANT" ] || [[ "$OWNER" == "$WANT"/* ]]; then
    if [ "$STATE" = "running" ]; then
      MINE_RUNNING=1
      [ "$WANT_PORTS" -eq 1 ] && [ -n "$PORTS" ] && HELD="${HELD}$(host_ports "$PORTS")"$'\n'
    fi
  else
    exit 2
  fi
done <<< "$ROWS"

if [ "$MINE_RUNNING" -eq 1 ]; then
  [ "$WANT_PORTS" -eq 1 ] && printf '%s' "$HELD" | grep -E '^[0-9]+$' | sort -n -u
  exit 1
fi
exit 0

