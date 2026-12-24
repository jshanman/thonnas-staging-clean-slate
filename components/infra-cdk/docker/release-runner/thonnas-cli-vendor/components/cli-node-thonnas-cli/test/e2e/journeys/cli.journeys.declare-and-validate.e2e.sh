#!/usr/bin/env bash
# e2e spec for journey `cli.journeys.declare-and-validate`. Two independent checks of the same journey, merged from two features, run one after the other:
#  1. features.part.sh   (FEAT-001 P2): features[] declarations validate clean; a default_enabled conflict is reported as `feature-default-conflict`.
#  2. docs-impact.part.sh (FEAT-014 phase 3): a documentation-only change has no undeclared impact while uncovered code is still reported.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$HERE/cli.journeys.declare-and-validate.features.part.sh" || exit $?
bash "$HERE/cli.journeys.declare-and-validate.docs-impact.part.sh" || exit $?
echo "cli.journeys.declare-and-validate: both parts passed"

