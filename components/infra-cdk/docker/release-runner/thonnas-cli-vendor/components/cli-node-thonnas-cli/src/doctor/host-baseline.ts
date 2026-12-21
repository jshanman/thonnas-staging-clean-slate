/**
 * Host baseline doctor requirements
 *
 * Always-on checks that run even outside a project (no components discovered).
 * Package-level thonnas.doctor / engines cover node, docker, npm, etc.
 */

import { AggregatedRequirement } from './types';
import { getHigherVersion } from './utils/version';

/** @intent Label host baseline checks in doctor requiredBy attribution */
export const HOST_BASELINE_OWNER = 'thonnas-cli (host)';

/** @intent Minimum git for patch apply and Thonnas install workflows */
export const HOST_GIT_MIN_VERSION = '>=2.0.0';

// @intent Build the always-on git engine check for doctor
export function createHostGitRequirement(): AggregatedRequirement {
  return {
    type: 'engine',
    name: 'git',
    version: HOST_GIT_MIN_VERSION,
    versionCmd: 'git --version',
    optional: false,
    fix: 'Install Git: https://git-scm.com/ (Windows: https://gitforwindows.org/)',
    requiredBy: [HOST_BASELINE_OWNER],
  };
}

/**
 * Ensure host baseline requirements are present.
 * If a package already requires the same engine, merge versions (highest wins)
 * and union requiredBy / prefer package fix when set.
 */
// @intent Merge host git baseline into aggregated doctor requirements
export function ensureHostBaselineRequirements(
  requirements: AggregatedRequirement[],
): AggregatedRequirement[] {
  const baseline = createHostGitRequirement();
  const byKey = new Map<string, AggregatedRequirement>();

  for (const req of requirements) {
    byKey.set(requirementKey(req), req);
  }

  const key = requirementKey(baseline);
  const existing = byKey.get(key);
  if (!existing) {
    byKey.set(key, baseline);
  } else if (existing.type === 'engine') {
    byKey.set(key, mergeEngineRequirement(existing, baseline));
  }

  // Host git first for stable, useful empty-project output
  const merged = Array.from(byKey.values());
  merged.sort((a, b) => {
    if (a.type === 'engine' && a.name === 'git') return -1;
    if (b.type === 'engine' && b.name === 'git') return 1;
    return a.name.localeCompare(b.name);
  });
  return merged;
}

function requirementKey(req: AggregatedRequirement): string {
  return `${req.type}:${req.name}`;
}

function mergeEngineRequirement(
  fromPackages: AggregatedRequirement,
  fromHost: AggregatedRequirement,
): AggregatedRequirement {
  const version =
    fromPackages.version && fromHost.version
      ? getHigherVersion(fromPackages.version, fromHost.version)
      : fromPackages.version || fromHost.version;

  const requiredBy = [...fromPackages.requiredBy];
  for (const owner of fromHost.requiredBy) {
    if (!requiredBy.includes(owner)) {
      requiredBy.push(owner);
    }
  }

  return {
    ...fromPackages,
    version,
    versionCmd: fromPackages.versionCmd || fromHost.versionCmd,
    optional: fromPackages.optional && fromHost.optional,
    fix: fromPackages.fix || fromHost.fix,
    requiredBy,
  };
}

