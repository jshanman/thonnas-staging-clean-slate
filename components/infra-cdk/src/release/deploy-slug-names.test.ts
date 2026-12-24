import { afterEach, describe, expect, it } from '@jest/globals';
import { buildEnvProfile, deployNameKey } from '../cdk/env-profiles';
import { releaseNameKey } from './context';
import { ecrRepositoryName } from '../utils/path-helpers';
import { resolveEcsReleaseIds, releaseTargetGroupName } from './ecs-fargate';
import { httpTargetGroupName } from '../stacks/ecs-service-stack';
import { releaseRunnerFamily, releaseRunnerSecurityGroupName } from '../stacks/release-runner-stack';

describe('deploy-slug resource names', () => {
  afterEach(() => {
    delete process.env.THONNAS_DEPLOY_SLUG;
  });

  it('leaves unslugged names exactly as they were', () => {
    expect(deployNameKey('staging')).toBe('staging');
    expect(buildEnvProfile('staging', [], undefined, 'proj').nameKey).toBe('staging');
    expect(releaseRunnerFamily('staging')).toBe('staging-release-runner');
    expect(httpTargetGroupName('staging', 'api-go', 'proj')).toBe('ip-proj-stagin-apigo');
    expect(resolveEcsReleaseIds({ projectRoot: '/p', env: 'staging', component: 'api-go' }).service).toBe('staging-api-go');
  });

  it('gives each slug of one env its own names, the same on the apply and release sides', () => {
    const profile = buildEnvProfile('staging', [], 'feat1', 'proj');
    expect(profile.nameKey).toBe('staging-feat1');
    expect(releaseRunnerSecurityGroupName(profile.nameKey)).toBe('staging-feat1-release-runner-ecs-sg');
    const ctx = { projectRoot: '/p', env: 'staging', deploySlug: 'feat1', component: 'api-go' };
    expect(releaseNameKey(ctx)).toBe(profile.nameKey);
    expect(resolveEcsReleaseIds(ctx).service).toBe('staging-feat1-api-go');
    const tg = httpTargetGroupName('staging', 'api-go', 'proj', 'feat1');
    expect(tg).not.toBe(httpTargetGroupName('staging', 'api-go', 'proj'));
    expect(tg).not.toBe(httpTargetGroupName('staging', 'api-go', 'proj', 'feat2'));
    expect(tg.length).toBeLessThanOrEqual(32);
    process.env.THONNAS_PROJECT_NAME = 'proj';
    expect(releaseTargetGroupName(ctx, 'staging-feat1-api-go')).toBe(tg);
    delete process.env.THONNAS_PROJECT_NAME;
  });

  it('falls back to THONNAS_DEPLOY_SLUG when the release context carries no slug', () => {
    process.env.THONNAS_DEPLOY_SLUG = 'feat2';
    expect(releaseNameKey({ env: 'staging' })).toBe('staging-feat2');
  });

  it('treats an empty, blank or all-separator slug as no slug: no segment and no doubled separator', () => {
    for (const empty of [undefined, '', '   ', '-', '--', ' - ']) {
      expect(deployNameKey('staging', empty)).toBe('staging');
      const profile = buildEnvProfile('staging', [], empty, 'proj');
      expect(profile.nameKey).toBe('staging');
      expect(profile.stackPrefix).toBe('ProjStaging');
      expect(releaseRunnerFamily(profile.nameKey)).toBe('staging-release-runner');
      expect(httpTargetGroupName('staging', 'api-go', 'proj', empty)).toBe('ip-proj-stagin-apigo');
      const service = resolveEcsReleaseIds({ projectRoot: '/p', env: 'staging', deploySlug: empty, component: 'api-go' }).service;
      expect(service).toBe('staging-api-go');
    }
    process.env.THONNAS_DEPLOY_SLUG = '';
    expect(releaseNameKey({ env: 'staging' })).toBe('staging');
    // A slug that needs cleaning never leaves a doubled or trailing separator behind.
    expect(deployNameKey('staging', '-Feat__1-')).toBe('staging-feat-1');
    expect(deployNameKey('staging', '-Feat__1-')).not.toMatch(/--|-$/);
  });

  it('gives each slug its own ECR repository, and the unslugged one keeps its name', () => {
    expect(ecrRepositoryName(deployNameKey('staging'), 'api-go', 'proj')).toBe('proj/staging-api-go');
    expect(ecrRepositoryName(deployNameKey('staging', 'feat1'), 'api-go', 'proj')).toBe('proj/staging-feat1-api-go');
  });
});

