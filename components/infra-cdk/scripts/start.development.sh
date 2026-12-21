#!/usr/bin/env bash
# @intent `thonnas start` hook: when the project runs on the AWS Emulator, create the stack's local resources by applying
# infra-cdk's stacks against it, after the emulator's own start script (directory order: infra-aws-emulator < infra-cdk)
# and before infra-docker's compose up starts the dependents. Does nothing unless the emulator is selected.
set -euo pipefail

export MSYS_NO_PATHCONV=1

COMPONENT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="$(cd "$COMPONENT_ROOT/../.." && pwd)"
# @intent Native Windows node cannot read Git Bash's /tmp-style paths; hand it C:/ paths (Phase 1 learning L-1)
if command -v cygpath >/dev/null 2>&1; then
  COMPONENT_ROOT="$(cygpath -m "$COMPONENT_ROOT")"
  REPO_ROOT="$(cygpath -m "$REPO_ROOT")"
fi
ENV_NAME="${THONNAS_ENV:-development}"

if [ ! -f "$COMPONENT_ROOT/dist/bin/infra-provider.js" ]; then
  echo "infra-cdk: dist/bin/infra-provider.js is missing, so the AWS Emulator apply step cannot run." >&2
  echo "Run 'npm run build' in components/infra-cdk (or 'thonnas build'), then 'thonnas start' again." >&2
  # Only a failure when the project actually runs on the emulator; with LocalStack there is nothing to apply.
  if [ "${INFRA_CDK_AWS_EMULATOR:-}" = "infra-aws-emulator" ] || [ "${INFRA_CDK_TARGET:-}" = "aws-emulator" ]; then exit 1; fi
  if grep -q '"INFRA_CDK_AWS_EMULATOR"[[:space:]]*:[[:space:]]*"infra-aws-emulator"' "$REPO_ROOT/project/config.json" 2>/dev/null; then exit 1; fi
  exit 0
fi

# @intent The provider command skips with exit 0 when the emulator is not selected; any other exit stops `thonnas start`
node "$COMPONENT_ROOT/dist/bin/infra-provider.js" emulator-apply --env "$ENV_NAME" --project-root "$REPO_ROOT"

