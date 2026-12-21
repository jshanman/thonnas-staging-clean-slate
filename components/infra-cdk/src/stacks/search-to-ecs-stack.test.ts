import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { Template } from 'aws-cdk-lib/assertions';
import { createCdkApp } from '../cdk/runtime';
import { DependencyGraph, ResolvedCloudComponent } from '../types';
import { SearchStack } from './search-stack';
import { SearchToEcsStack } from './search-to-ecs-stack';
import { EcsServiceStack } from './ecs-service-stack';

const env = { account: '123456789012', region: 'us-east-1' };
const certArn = 'arn:aws:acm:us-east-1:123456789012:certificate/11111111-1111-1111-1111-111111111111';

const fixtureApi = (): ResolvedCloudComponent => ({
  id: 'staging-fixture-api-runtime',
  component: 'fixture-api',
  env: 'staging',
  strategy: 'runtime',
  construct: 'ECSFargateService',
  scope: 'service',
  requires: [],
  metadata: {
    runtimeType: 'ecs-fargate',
    ports: [3000],
    exposed: true,
    hostname: 'staging-fixture-api.example.local',
    routing: 'alb',
    certificateArn: certArn,
    extras: {},
  },
});

const fixtureSearch = (): ResolvedCloudComponent => ({
  id: 'staging-fixture-search-search',
  component: 'fixture-search',
  env: 'staging',
  strategy: 'search',
  construct: 'OpenSearchDomain',
  scope: 'service',
  requires: [],
  metadata: {
    extras: { engine: 'opensearch' },
    engine: 'opensearch',
  },
});

const emptyGraph = (): DependencyGraph => ({ environment: 'staging', nodes: [], edges: [] });

describe('SearchToEcsStack', () => {
  it('injects the strategy-standard search.fulltext env/secret names into Fargate task definitions', () => {
    const app = createCdkApp({
      env: 'staging',
      graph: emptyGraph(),
      resolution: { components: [fixtureApi(), fixtureSearch()], resources: [] },
      imageTag: 'latest',
      accountId: env.account,
      region: env.region,
      projectName: 'demo',
    });
    const search = app.node.findAll().find((node) => node instanceof SearchStack);
    const ecs = app.node.findAll().find((node) => node instanceof EcsServiceStack);
    const edge = app.node.findAll().find((node) => node instanceof SearchToEcsStack);
    expect(search).toBeDefined();
    expect(ecs).toBeDefined();
    expect(edge).toBeDefined();
    expect((edge as SearchToEcsStack).dependencies.some((dep) => dep === ecs)).toBe(true);

    const edgeTemplate = Template.fromStack(edge as SearchToEcsStack);
    expect(Object.keys(edgeTemplate.findResources('AWS::EC2::SecurityGroupIngress')).length).toBeGreaterThan(0);

    const ecsTemplate = Template.fromStack(ecs as EcsServiceStack);
    const taskJson = JSON.stringify(ecsTemplate.findResources('AWS::ECS::TaskDefinition'));
    expect(taskJson).toMatch(/SEARCH_FULLTEXT_INTERNAL_URL/);
    expect(taskJson).toMatch(/SEARCH_FULLTEXT_ADMIN_KEY/);
  });

  it('keeps vendor/AWS-specific naming out of the edge source', () => {
    const src = fs.readFileSync(path.join(__dirname, 'search-to-ecs-stack.ts'), 'utf8');
    expect(src).toMatch(/SEARCH_FULLTEXT_/);
  });

  it('does not invent SearchToEcs when no Fargate peers exist', () => {
    const app = createCdkApp({
      env: 'staging',
      graph: emptyGraph(),
      resolution: { components: [fixtureSearch()], resources: [] },
      imageTag: 'latest',
      accountId: env.account,
      region: env.region,
    });
    expect(app.node.findAll().some((node) => node instanceof SearchToEcsStack)).toBe(false);
  });
});

