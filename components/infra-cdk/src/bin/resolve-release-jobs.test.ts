import { describe, expect, it, jest } from '@jest/globals';
import path from 'node:path';

interface MockIntent {
  component: string;
  componentPath: string;
  environments: Record<string, Record<string, { extras?: { monorepoDeploy?: boolean } }>>;
  strategies: Record<string, { extras?: { monorepoDeploy?: boolean } }>;
}

const mockIntents: MockIntent[] = [];

// @intent Minimal real-shaped intent -- environments/strategies are non-optional on
// DeploymentIntent, and filterIntentsForEnv (now reused here) reads intent.environments[env].
const intent = (
  component: string,
  componentPath: string,
  strategies: Record<string, { extras?: { monorepoDeploy?: boolean } }> = {},
): MockIntent => ({ component, componentPath, environments: {}, strategies });

jest.mock('../planner/collector/deployment-intents', () => ({
  collectDeploymentIntents: jest.fn(async () => mockIntents),
}));

describe('resolveReleaseJobs', () => {
  it('routes a lib-sourced intent (componentPath under .thonnas/libs/) through --lib, not --target-component', async () => {
    mockIntents.length = 0;
    mockIntents.push(
      intent('api-go', path.join('components', 'api-go')),
      intent('cicd-github-actions', path.join('.thonnas', 'libs', 'cicd-github-actions')),
    );
    const { resolveReleaseJobs } = await import('./resolve-release-jobs');
    const jobs = await resolveReleaseJobs('/fake/root', 'staging', {});
    expect(jobs).toEqual([
      { targetComponent: 'api-go' },
      { lib: 'cicd-github-actions' },
    ]);
  });

  it('still returns plain --target-component jobs when every intent is a real component', async () => {
    mockIntents.length = 0;
    mockIntents.push(
      intent('api-go', path.join('components', 'api-go')),
      intent('dbt-postgres', path.join('components', 'dbt-postgres')),
    );
    const { resolveReleaseJobs } = await import('./resolve-release-jobs');
    const jobs = await resolveReleaseJobs('/fake/root', 'staging', {});
    expect(jobs).toEqual([{ targetComponent: 'api-go' }, { targetComponent: 'dbt-postgres' }]);
  });

  it('collapses every app component to just the monorepoDeploy one (compose-host folds everything in)', async () => {
    mockIntents.length = 0;
    mockIntents.push(
      intent('infra-docker', path.join('components', 'infra-docker'), {
        composeHost: { extras: { monorepoDeploy: true } },
      }),
      intent('dba-clickhouse', path.join('components', 'dba-clickhouse'), {
        store: { extras: {} },
      }),
      intent('queue-mqtt', path.join('components', 'queue-mqtt'), {
        broker: { extras: {} },
      }),
      intent('cicd-github-actions', path.join('.thonnas', 'libs', 'cicd-github-actions')),
    );
    const { resolveReleaseJobs } = await import('./resolve-release-jobs');
    const jobs = await resolveReleaseJobs('/fake/root', 'staging', {});
    // @intent dba-clickhouse/queue-mqtt never got their own fleet stack (apply folded them into
    // the compose-host instance too) -- a release job for either would target a nonexistent stack.
    expect(jobs).toEqual([
      { targetComponent: 'infra-docker' },
      { lib: 'cicd-github-actions' },
    ]);
  });

  it('passes through an explicit --target-component without consulting collectDeploymentIntents', async () => {
    mockIntents.length = 0;
    const { resolveReleaseJobs } = await import('./resolve-release-jobs');
    const jobs = await resolveReleaseJobs('/fake/root', 'staging', { targetComponent: 'api-go' });
    expect(jobs).toEqual([{ targetComponent: 'api-go' }]);
  });
});

