/**
 * Unify multiple version specs for a single package name.
 *
 * Dist-tags (`latest`, `next`, `beta`) are unconstrained when mixed with
 * real ranges. The result is an npm-style AND range for maxSatisfying,
 * or a tag when every request is the same tag.
 */

import * as semver from 'semver';

/** npm dist-tags treated as floating specs, not compatibility ranges. */
export const VERSION_DIST_TAGS = ['latest', 'next', 'beta'] as const;

export interface VersionSpecRequest {
  range: string;
  requiredBy: string;
}

export class VersionConflictError extends Error {
  readonly packageName: string;
  readonly requests: VersionSpecRequest[];

  constructor(packageName: string, requests: VersionSpecRequest[]) {
    const details = requests
      .map((request) => `    - ${request.range} (required by ${request.requiredBy})`)
      .join('\n');
    super(
      `Incompatible versions for ${packageName}: no single version satisfies all requests.\n${details}\nThonnas installs one copy per package name; align the declared ranges.`,
    );
    this.name = 'VersionConflictError';
    this.packageName = packageName;
    this.requests = requests;
  }
}

// @intent Treat npm dist-tags as floating specs rather than semver ranges
export function isVersionDistTag(spec: string): boolean {
  return (VERSION_DIST_TAGS as readonly string[]).includes(spec.trim().toLowerCase());
}

// @intent Map tags and wildcards to * so they do not pin before intersection
export function normalizeSpecForIntersection(spec: string): string {
  const trimmed = spec.trim();
  if (!trimmed || trimmed === '*' || isVersionDistTag(trimmed)) {
    return '*';
  }
  return trimmed;
}

// @intent Intersect requested specs; tags yield * unless every request is the same tag
export function unifyVersionSpecs(packageName: string, requests: VersionSpecRequest[]): string {
  if (requests.length === 0) {
    return 'latest';
  }

  const normalized = requests.map((request) => normalizeSpecForIntersection(request.range));
  const concrete = [...new Set(normalized.filter((spec) => spec !== '*'))];

  if (concrete.length === 0) {
    const tags = [
      ...new Set(requests.map((request) => request.range.trim().toLowerCase()).filter(Boolean)),
    ];
    return tags.length === 1 ? requests[0].range.trim() : '*';
  }

  for (const spec of concrete) {
    if (!semver.validRange(spec)) {
      throw new Error(`Invalid version range "${spec}" for ${packageName}`);
    }
  }

  for (let i = 0; i < concrete.length; i++) {
    for (let j = i + 1; j < concrete.length; j++) {
      if (!semver.intersects(concrete[i], concrete[j], { includePrerelease: true })) {
        throw new VersionConflictError(packageName, requests);
      }
    }
  }

  return concrete.join(' ');
}

