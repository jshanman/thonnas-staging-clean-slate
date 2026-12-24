import { describe, expect, it } from '@jest/globals';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { boundedName, buildEnvProfile, serviceDiscoveryName, taskFamilyPrefix } from './env-profiles';
import { computeHostname, tidyHostname } from '../registry/resolve-strategies';
import { NetworkingStack } from '../stacks/networking-stack';
import { EcsSharedStack } from '../stacks/ecs-shared-stack';
import { EcsServiceStack, serviceRepository } from '../stacks/ecs-service-stack';
import { Stack } from 'aws-cdk-lib';
import type { ResolvedCloudComponent } from '../types';

describe('serviceDiscoveryName', () => {
  it('keeps the bare component name without a slug and prefixes the slug with one', () => {
    expect(serviceDiscoveryName('api-go')).toBe('api-go');
    expect(serviceDiscoveryName('api-go', '  ')).toBe('api-go');
    expect(serviceDiscoveryName('api-go', '--')).toBe('api-go');
    expect(serviceDiscoveryName('api-go', 'Feat1')).toBe('feat1-api-go');
  });

  it('stays within a DNS label', () => {
    expect(serviceDiscoveryName('c'.repeat(80), 'feat1').length).toBeLessThanOrEqual(63);
  });
});

describe('taskFamilyPrefix', () => {
  it('puts the project in front, and nothing (no doubled separator) when there is none', () => {
    expect(taskFamilyPrefix('staging', 'Dt_Alpha')).toBe('dt-alpha-staging');
    expect(taskFamilyPrefix('staging-feat1', 'dt-alpha')).toBe('dt-alpha-staging-feat1');
    expect(taskFamilyPrefix('staging')).toBe('staging');
    expect(taskFamilyPrefix('staging', '')).toBe('staging');
  });
});

describe('computeHostname', () => {
  const intent = { component: 'api', domainPattern: '{env}-{component}.{rootDomain}' };

  it('is unchanged without a slug', () => {
    expect(computeHostname(intent, 'staging', 'example.com')).toBe('staging-api.example.com');
    expect(computeHostname(intent, 'staging', 'example.com', '')).toBe('staging-api.example.com');
  });

  it('prefixes the slug when the pattern does not place it', () => {
    expect(computeHostname(intent, 'staging', 'example.com', 'feat1')).toBe('feat1-staging-api.example.com');
  });

  it('lets the pattern place the slug, with no stray separator when it is empty', () => {
    const placed = { component: 'api', domainPattern: '{env}-{deploy-slug}-{component}.{rootDomain}' };
    expect(computeHostname(placed, 'staging', 'example.com', 'feat1')).toBe('staging-feat1-api.example.com');
    expect(computeHostname(placed, 'staging', 'example.com')).toBe('staging-api.example.com');
    const leading = { component: 'api', domainPattern: '{deploy-slug}.{env}.{component}.{rootDomain}' };
    expect(computeHostname(leading, 'staging', 'example.com')).toBe('staging.api.example.com');
  });

  it('defaults to the slug as its own leading label', () => {
    const bare = { component: 'web', domainPattern: '' };
    expect(computeHostname(bare, 'beta', 'example.com', 'feat1')).toBe('feat1.beta.web.example.com');
    expect(computeHostname(bare, 'beta', 'example.com')).toBe('beta.web.example.com');
    expect(computeHostname(bare, 'production', 'example.com', 'feat1')).toBe('web.example.com');
    expect(computeHostname(bare, 'prod', 'example.com')).toBe('web.example.com');
  });

  it('uses a thonnas-infra pattern that names the host instead of the component', () => {
    const named = { component: 'web-angular', domainPattern: '{deploy-slug}.{env}.web.{rootDomain}' };
    expect(computeHostname(named, 'beta', 'example.com')).toBe('beta.web.example.com');
    expect(computeHostname(named, 'beta', 'example.com', 'feat1')).toBe('feat1.beta.web.example.com');
    const perEnv = { ...named, environmentDomainPatterns: { production: 'www.{rootDomain}' } };
    expect(computeHostname(perEnv, 'production', 'example.com')).toBe('www.example.com');
  });

  it('never slugs production hostnames, and drops the env from them', () => {
    expect(computeHostname(intent, 'production', 'example.com', 'feat1')).toBe('api.example.com');
  });

  it('tidies separators', () => {
    expect(tidyHostname('-a--b.-c..d-')).toBe('a-b.c.d');
  });
});

const env = { account: '123456789012', region: 'us-east-1' };
const api = (): ResolvedCloudComponent =>
  ({
    id: 'staging-api',
    component: 'api',
    env: 'staging',
    strategy: 'runtime',
    construct: 'EcsFargateService',
    scope: 'service',
    requires: [],
    metadata: { ports: [3000], exposed: true, hostname: 'staging-api.example.com', runtimeType: 'ecs-fargate', routing: 'alb' },
  }) as unknown as ResolvedCloudComponent;

function synthService(slug?: string) {
  const app = new App();
  const profile = buildEnvProfile('staging', [api()], slug, 'proj');
  const networking = new NetworkingStack(app, 'Net', { env, profile, maxAzs: 2 });
  const shared = new EcsSharedStack(app, 'Wiring', {
    env,
    profile,
    networking,
    enableAlb: true,
    certificateArn: 'arn:aws:acm:us-east-1:123456789012:certificate/abc',
  });
  const stack = new EcsServiceStack(app, 'Svc', { env, profile, networking, shared, component: api(), repositoryName: 'proj/x-api', imageTag: 'latest' });
  return JSON.stringify(Template.fromStack(stack).toJSON());
}

describe('EcsServiceStack per-deployment names', () => {
  it('registers a slugged service under its own Service Connect name and task family', () => {
    const base = synthService();
    const slugged = synthService('feat1');
    expect(base).toContain('"DiscoveryName":"api"');
    expect(base).toContain('"Family":"proj-staging-api"');
    expect(slugged).toContain('"DiscoveryName":"feat1-api"');
    expect(slugged).toContain('"Family":"proj-staging-feat1-api"');
    expect(slugged).not.toContain('"DiscoveryName":"api"');
  });
});

describe('serviceRepository', () => {
  it('creates the repository, or adopts one a rolled-back or destroyed stack left behind', () => {
    const created = new Stack(new App(), 'A');
    serviceRepository(created, 'Repository', 'proj/staging-api');
    expect(Object.keys(Template.fromStack(created).findResources('AWS::ECR::Repository'))).toHaveLength(1);

    const adopted = new Stack(new App({ context: { 'ThonnasEcrRepoOrphan:proj/staging-api': 'true' } }), 'B');
    const repo = serviceRepository(adopted, 'Repository', 'proj/staging-api');
    expect(Template.fromStack(adopted).findResources('AWS::ECR::Repository')).toEqual({});
    expect(repo.repositoryName).toBe('proj/staging-api');
  });
});

describe('account-wide names', () => {
  it('carry the project, env and slug, with no doubled separator when a part is missing', () => {
    expect(buildEnvProfile('staging', [], undefined, 'Dt_Alpha').accountNameKey).toBe('dt-alpha-staging');
    expect(buildEnvProfile('staging', [], 'feat1', 'dt-alpha').accountNameKey).toBe('dt-alpha-staging-feat1');
    expect(buildEnvProfile('staging', []).accountNameKey).toBe('staging');
    expect(buildEnvProfile('beta', [], '', '').accountNameKey).toBe('beta');
  });

  it('stay within a length limit without two long names collapsing into one', () => {
    const a = boundedName('a-very-long-project-name-staging-feature-branch-cache-one', 40);
    const b = boundedName('a-very-long-project-name-staging-feature-branch-cache-two', 40);
    expect(a.length).toBeLessThanOrEqual(40);
    expect(a).not.toBe(b);
    expect(boundedName('short', 40)).toBe('short');
  });
});

