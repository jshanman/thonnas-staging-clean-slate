import { describe, expect, it } from '@jest/globals';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildEnvProfile } from '../cdk/env-profiles';
import { createCdkApp } from '../cdk/runtime';
import { NetworkingStack } from './networking-stack';
import { SearchStack } from './search-stack';
import { DependencyGraph, ResolvedCloudComponent } from '../types';

const env = { account: '123456789012', region: 'us-east-1' };

const fixtureSearch = (overrides?: Partial<ResolvedCloudComponent>): ResolvedCloudComponent => ({
  id: 'staging-fixture-search-search',
  component: 'fixture-search',
  env: 'staging',
  strategy: 'search',
  construct: 'OpenSearchDomain',
  scope: 'service',
  requires: [],
  metadata: {
    extras: { engine: 'opensearch', peerSecurityGroupIds: ['sg-0123456789abcdef0'] },
    engine: 'opensearch',
  },
  ...overrides,
});

const emptyGraph = (): DependencyGraph => ({ environment: 'staging', nodes: [], edges: [] });

describe('SearchStack', () => {
  it('synthesizes a single-node domain, secret, and SG on private subnets', () => {
    const app = new App();
    const profile = buildEnvProfile('staging', []);
    const networking = new NetworkingStack(app, 'Net', { env, profile, maxAzs: 2 });
    const stack = new SearchStack(app, 'Search', {
      env,
      profile,
      networking,
      component: fixtureSearch(),
      extras: {
        secretName: 'staging/fixture-search/custom',
        peerSecurityGroupIds: ['sg-0123456789abcdef0'],
      },
    });
    const template = Template.fromStack(stack);
    template.resourceCountIs('AWS::OpenSearchService::Domain', 1);
    template.hasResourceProperties('AWS::OpenSearchService::Domain', {
      EngineVersion: 'OpenSearch_2.17',
    });
    expect(template.findResources('AWS::SecretsManager::Secret')).not.toEqual({});
    expect(template.findResources('AWS::EC2::SecurityGroup')).not.toEqual({});
    const secrets = template.findResources('AWS::SecretsManager::Secret');
    const names = Object.values(secrets).map(
      (resource) => (resource as { Properties?: { Name?: string } }).Properties?.Name,
    );
    expect(names).toContain('staging/fixture-search/custom');
    expect(stack.secretArn).toBeTruthy();
    expect(stack.domainEndpoint).toBeTruthy();
  });

  it('throws when private subnets are missing', () => {
    const app = new App();
    const profile = buildEnvProfile('beta', []);
    const networking = new NetworkingStack(app, 'NetBeta', { env, profile, maxAzs: 2 });
    expect(
      () =>
        new SearchStack(app, 'SearchBeta', {
          env,
          profile,
          networking,
          component: { ...fixtureSearch(), env: 'beta' },
        }),
    ).toThrow(/private subnet/i);
  });

  it('never sets a CloudFormation DeletionProtection property (OpenSearch has none)', () => {
    const app = new App();
    const profile = buildEnvProfile('staging', []);
    const networking = new NetworkingStack(app, 'NetProtect', { env, profile, maxAzs: 2 });
    const stack = new SearchStack(app, 'SearchProtect', {
      env,
      profile,
      networking,
      component: fixtureSearch(),
      extras: { 'protect.fromDelete': true },
    });
    const template = Template.fromStack(stack);
    const domains = template.findResources('AWS::OpenSearchService::Domain');
    const props = Object.values(domains).map((resource) => (resource as { Properties?: object }).Properties ?? {});
    expect(props.some((p) => Object.keys(p).includes('DeletionProtection'))).toBe(false);
  });

  const deletionPolicyOf = (stack: SearchStack): string | undefined => {
    const domains = Template.fromStack(stack).findResources('AWS::OpenSearchService::Domain');
    const resource = Object.values(domains)[0] as { DeletionPolicy?: string } | undefined;
    return resource?.DeletionPolicy;
  };

  it('defaults to protected (Retain) outside the development env when protect.fromDelete is unset', () => {
    const app = new App();
    const profile = buildEnvProfile('staging', []);
    const networking = new NetworkingStack(app, 'NetDefaultStaging', { env, profile, maxAzs: 2 });
    const stack = new SearchStack(app, 'SearchDefaultStaging', {
      env,
      profile,
      networking,
      component: fixtureSearch(),
    });
    expect(deletionPolicyOf(stack)).toBe('Retain');
  });

  it('defaults to unprotected (Delete) in the development env when protect.fromDelete is unset', () => {
    const app = new App();
    const profile = buildEnvProfile('development', []);
    const networking = new NetworkingStack(app, 'NetDefaultDev', { env, profile, maxAzs: 2 });
    const stack = new SearchStack(app, 'SearchDefaultDev', {
      env,
      profile,
      networking,
      component: { ...fixtureSearch(), env: 'development' },
    });
    expect(deletionPolicyOf(stack)).toBe('Delete');
  });

  it('respects an explicit protect.fromDelete: false override outside development', () => {
    const app = new App();
    const profile = buildEnvProfile('staging', []);
    const networking = new NetworkingStack(app, 'NetExplicitFalse', { env, profile, maxAzs: 2 });
    const stack = new SearchStack(app, 'SearchExplicitFalse', {
      env,
      profile,
      networking,
      component: fixtureSearch(),
      extras: { 'protect.fromDelete': false },
    });
    expect(deletionPolicyOf(stack)).toBe('Delete');
  });

  it('respects an explicit protect.fromDelete: true override inside development', () => {
    const app = new App();
    const profile = buildEnvProfile('development', []);
    const networking = new NetworkingStack(app, 'NetExplicitTrue', { env, profile, maxAzs: 2 });
    const stack = new SearchStack(app, 'SearchExplicitTrue', {
      env,
      profile,
      networking,
      component: { ...fixtureSearch(), env: 'development' },
      extras: { 'protect.fromDelete': true },
    });
    expect(deletionPolicyOf(stack)).toBe('Retain');
  });
});

describe('createCdkApp OpenSearchDomain wiring', () => {
  it('synthesizes OpenSearchDomain with Networking', () => {
    const app = createCdkApp({
      env: 'staging',
      graph: emptyGraph(),
      resolution: { components: [fixtureSearch()], resources: [] },
      imageTag: 'latest',
      accountId: env.account,
      region: env.region,
    });
    const stack = app.node.findAll().find((node) => node instanceof SearchStack) as SearchStack | undefined;
    expect(stack).toBeDefined();
    const template = Template.fromStack(stack!);
    template.resourceCountIs('AWS::OpenSearchService::Domain', 1);
  });
});

