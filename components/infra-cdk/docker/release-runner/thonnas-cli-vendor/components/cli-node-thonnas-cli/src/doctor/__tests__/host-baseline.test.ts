import { describe, expect, it } from '@jest/globals';
import {
  HOST_BASELINE_OWNER,
  HOST_GIT_MIN_VERSION,
  createHostGitRequirement,
  ensureHostBaselineRequirements,
} from '../host-baseline';
import type { AggregatedRequirement } from '../types';

describe('host-baseline', () => {
  it('creates a required git engine check for the CLI host', () => {
    const req = createHostGitRequirement();
    expect(req).toEqual({
      type: 'engine',
      name: 'git',
      version: HOST_GIT_MIN_VERSION,
      versionCmd: 'git --version',
      optional: false,
      fix: expect.stringContaining('git-scm.com'),
      requiredBy: [HOST_BASELINE_OWNER],
    });
  });

  it('adds git when no package requirements exist', () => {
    const merged = ensureHostBaselineRequirements([]);
    expect(merged).toHaveLength(1);
    expect(merged[0].name).toBe('git');
    expect(merged[0].requiredBy).toEqual([HOST_BASELINE_OWNER]);
  });

  it('merges package git requirement with host baseline', () => {
    const fromPackage: AggregatedRequirement = {
      type: 'engine',
      name: 'git',
      version: '>=2.40.0',
      versionCmd: 'git --version',
      optional: false,
      fix: 'Use the project git install guide',
      requiredBy: ['api-nest'],
    };
    const docker: AggregatedRequirement = {
      type: 'engine',
      name: 'docker',
      version: '>=20.0.0',
      versionCmd: 'docker --version',
      optional: false,
      requiredBy: ['infra-docker'],
    };

    const merged = ensureHostBaselineRequirements([fromPackage, docker]);
    expect(merged.map((r) => r.name)).toEqual(['git', 'docker']);

    const git = merged[0];
    expect(git.version).toBe('>=2.40.0');
    expect(git.requiredBy).toEqual(['api-nest', HOST_BASELINE_OWNER]);
    expect(git.fix).toBe('Use the project git install guide');
  });

  it('keeps host min version when package asks for a lower git', () => {
    const fromPackage: AggregatedRequirement = {
      type: 'engine',
      name: 'git',
      version: '>=1.0.0',
      optional: false,
      requiredBy: ['some-pkg'],
    };

    const merged = ensureHostBaselineRequirements([fromPackage]);
    expect(merged[0].version).toBe(HOST_GIT_MIN_VERSION);
    expect(merged[0].requiredBy).toContain(HOST_BASELINE_OWNER);
    expect(merged[0].requiredBy).toContain('some-pkg');
  });
});

