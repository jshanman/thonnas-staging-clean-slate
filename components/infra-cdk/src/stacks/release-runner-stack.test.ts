import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Template } from 'aws-cdk-lib/assertions';
import { createCdkApp } from '../cdk/runtime';
import { DependencyGraph, ResolvedCloudComponent } from '../types';
import { RdsStack } from './rds-stack';
import { RelationalToEcsStack } from './relational-to-ecs-stack';
import { ReleaseRunnerStack, releaseRunnerFamily, releaseRunnerSecurityGroupName } from './release-runner-stack';

// @intent Real cdk synth of the whole app, via createCdkApp (same harness
// relational-to-ecs-stack.test.ts already uses) -- this is the "local verification of the full
// dispatch path" T-3.5.11 asked for. LocalStack's community edition does not emulate ECS/EC2 at
// all (confirmed via its own /_localstack/health: neither appears, not even as "disabled"), so a
// real RunTask dispatch cannot be exercised against it; a real cdk synth of ReleaseRunnerStack
// plus the mocked-AWS-SDK unit tests in run-task-dispatcher.test.ts (59/59 passing) together
// cover what LocalStack's free tier cannot -- infra correctness here, dispatch-decision logic
// there. See phases/phase-3.5/changes for the full note.

const env = { account: '123456789012', region: 'us-east-1' };

const fixtureDb = (): ResolvedCloudComponent => ({
  id: 'staging-dbt-postgres-database',
  component: 'dbt-postgres',
  env: 'staging',
  strategy: 'database',
  construct: 'RdsPostgresInstance',
  scope: 'service',
  requires: [],
  metadata: {
    extras: { engine: 'postgres' },
    engine: 'postgres',
  },
});

const emptyGraph = (): DependencyGraph => ({ environment: 'staging', nodes: [], edges: [] });

function projectWithReleaseCommand(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-runner-synth-'));
  const componentDir = path.join(dir, 'components', 'dbt-postgres');
  fs.mkdirSync(componentDir, { recursive: true });
  fs.writeFileSync(
    path.join(componentDir, 'thonnas-infra.json'),
    JSON.stringify({
      staging: {
        strategies: {
          relational: {
            key: 'infra.db.relational',
            extras: { releaseCommand: 'thonnas db-migrate up --db dbt-postgres --env "$THONNAS_ENV"' },
          },
        },
      },
    }),
  );
  return dir;
}

describe('ReleaseRunnerStack (FEAT-013 Phase 3.5)', () => {
  it('is not created when no component declares a release/seed/rollback command', () => {
    const app = createCdkApp({
      env: 'staging',
      graph: emptyGraph(),
      resolution: { components: [fixtureDb()], resources: [] },
      imageTag: 'latest',
      accountId: env.account,
      region: env.region,
      projectRoot: fs.mkdtempSync(path.join(os.tmpdir(), 'release-runner-synth-empty-')),
    });
    expect(app.node.findAll().some((node) => node instanceof ReleaseRunnerStack)).toBe(false);
    // @intent Regression guard for relational-to-ecs-stack.test.ts's own adjacent assertion --
    // with no Fargate peers AND no declaring release runner, the edge still must not be invented.
    expect(app.node.findAll().some((node) => node instanceof RelationalToEcsStack)).toBe(false);
  });

  it('is created, with its own SG and task definition, when dbt-postgres declares releaseCommand under extras', () => {
    const projectRoot = projectWithReleaseCommand();
    const app = createCdkApp({
      env: 'staging',
      graph: emptyGraph(),
      resolution: { components: [fixtureDb()], resources: [] },
      imageTag: 'latest',
      accountId: env.account,
      region: env.region,
      projectRoot,
    });
    const runner = app.node.findAll().find((node) => node instanceof ReleaseRunnerStack) as
      | ReleaseRunnerStack
      | undefined;
    expect(runner).toBeDefined();

    const runnerTemplate = Template.fromStack(runner!);
    const taskDefs = runnerTemplate.findResources('AWS::ECS::TaskDefinition');
    const taskJson = JSON.stringify(taskDefs);
    expect(taskJson).toMatch(/release-runner/);
    expect(taskJson).toMatch(new RegExp(releaseRunnerFamily('staging')));

    const sgs = runnerTemplate.findResources('AWS::EC2::SecurityGroup');
    expect(JSON.stringify(sgs)).toMatch(new RegExp(releaseRunnerSecurityGroupName('staging')));
  });

  it('is added as a peer to RelationalToEcs even with zero managed-host Fargate services -- the exact gap V-3.5 exists to close', () => {
    const projectRoot = projectWithReleaseCommand();
    const app = createCdkApp({
      env: 'staging',
      graph: emptyGraph(),
      resolution: { components: [fixtureDb()], resources: [] },
      imageTag: 'latest',
      accountId: env.account,
      region: env.region,
      projectRoot,
    });
    const edge = app.node.findAll().find((node) => node instanceof RelationalToEcsStack) as
      | RelationalToEcsStack
      | undefined;
    expect(edge).toBeDefined();
    const edgeTemplate = Template.fromStack(edge!);
    // @intent Exactly one ingress rule -- from the release runner's own SG, sourced via its
    // Fn::ImportValue export, since there are no managed-host Fargate peers in this fixture.
    const ingress = edgeTemplate.findResources('AWS::EC2::SecurityGroupIngress');
    expect(Object.keys(ingress).length).toBe(1);
    expect(JSON.stringify(ingress)).toMatch(/ServiceSg/);
  });

  it('declares a real CDK stack dependency on the release runner, not just a value import -- regression for a live-apply failure where RelationalToEcs deployed before ReleaseRunner finished publishing its SG export', () => {
    const projectRoot = projectWithReleaseCommand();
    const app = createCdkApp({
      env: 'staging',
      graph: emptyGraph(),
      resolution: { components: [fixtureDb()], resources: [] },
      imageTag: 'latest',
      accountId: env.account,
      region: env.region,
      projectRoot,
    });
    const runner = app.node.findAll().find((node) => node instanceof ReleaseRunnerStack) as
      | ReleaseRunnerStack
      | undefined;
    const edge = app.node.findAll().find((node) => node instanceof RelationalToEcsStack) as
      | RelationalToEcsStack
      | undefined;
    expect(runner).toBeDefined();
    expect(edge).toBeDefined();
    expect(edge!.dependencies).toContain(runner);
  });
});

