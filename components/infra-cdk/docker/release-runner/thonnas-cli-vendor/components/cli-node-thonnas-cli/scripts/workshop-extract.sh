#!/usr/bin/env bash
# @intent Extract infra-docker and its dependency to ai-workspace for packaging/publish workshop
# Run from monorepo root: bash components/infra-docker/scripts/workshop-extract.sh

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MONOREPO_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
AI_WORKSPACE="${AI_WORKSPACE:-../ai-workspace}"

# Normalize path for Windows
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) AI_WORKSPACE="$(cygpath -u "$AI_WORKSPACE" 2>/dev/null || echo "$AI_WORKSPACE")" ;;
esac

echo "Monorepo root: $MONOREPO_ROOT"
echo "Target workspace: $AI_WORKSPACE"
echo ""

mkdir -p "$AI_WORKSPACE/components"

# Use thonnas component extract for .gitignore-aware copy.
# CLI uses the "ignore" package: full .gitignore support (negation !, anchoring /, **, trailing slash).
# Run from monorepo root with workspace mode
THONNAS_CLI="npx ts-node $MONOREPO_ROOT/components/cli-node-thonnas-cli/src/bin/thonnas.ts"

echo "Extracting infra-docker (via thonnas component extract)..."
THONNAS_MODE=workspace $THONNAS_CLI component extract components/infra-docker \
  --to "$AI_WORKSPACE/components/infra-docker" --yes

# Create workspace root thonnas-package.json
echo "Creating workspace structure..."
cat > "$AI_WORKSPACE/thonnas-package.json" << 'EOF'
{
  "name": "ai-workspace",
  "version": "1.0.0",
  "private": true,
  "thonnas": {
    "package_type": "project",
    "project_type": "monorepo",
    "lifecycle_stage": "dev"
  }
}
EOF

# Create .thonnas/preferences.json with workspace mode
mkdir -p "$AI_WORKSPACE/.thonnas"
cat > "$AI_WORKSPACE/.thonnas/preferences.json" << EOF
{
  "mode": "workspace",
  "registry_url": "http://localhost:${REGISTRY_HOST_PORT:-3003}",
  "componentsDir": "./components"
}
EOF

# Create .gitignore
cat > "$AI_WORKSPACE/.gitignore" << 'EOF'
node_modules/
.thonnas/packages/
.env
.env.*
*.log
EOF

# Initialize git for getProjectRoot (optional but recommended)
if [ ! -d "$AI_WORKSPACE/.git" ]; then
  echo "Initializing git..."
  (cd "$AI_WORKSPACE" && git init && git config user.email "workshop@thonnas.dev" && git config user.name "Workshop")
fi

echo ""
echo "Extraction complete."
echo ""
echo "Next steps (run from $AI_WORKSPACE):"
echo "  1. THONNAS_MODE=workspace npx ts-node $MONOREPO_ROOT/components/cli-node-thonnas-cli/src/bin/thonnas.ts component build components/infra-docker --no-module-removal"
echo "  2. thonnas component pack components/infra-docker"
echo "  3. thonnas publish <tarball> --yes"
echo ""
echo "See WORKSHOP_RUNBOOK.md for full workflow."

