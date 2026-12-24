/**
 * Wiring of the deploy heartbeat (FEAT-003 phase 5b, AC-47.4, AC-53.1): `thonnas release` (both the full aggregator and the per-target
 * loop) and `thonnas infra apply` send it after the provider work succeeded, never before it, and a failed provider run sends none. A
 * heartbeat that fails never changes the command's outcome. The decision table itself is covered in deploy-heartbeat.test.ts.
 *
 * @usecase Project@1.0.0
 * @action send_heartbeat
 */

import { CommandBase } from '../../lib/command-base';
import { InfraCommandBase } from '../infra/base';
import { InfraApplyCommand } from '../infra/apply';
import { ReleaseCommand } from './release';

const order: string[] = [];
const heartbeatArgs: Array<Record<string, unknown>> = [];
let heartbeatThrows = false;

jest.mock('../../lib/project-link/deploy-gate', () => ({
  DeployGate: jest.fn().mockImplementation(() => ({
    authorize: async () => {
      order.push('gate');
      return { checked: false, reason: 'no_monetized_records' };
    },
  })),
}));
jest.mock('../../lib/project-link/deploy-heartbeat', () => ({
  DeployHeartbeat: jest.fn().mockImplementation((options: Record<string, unknown>) => {
    heartbeatArgs.push(options);
    return {
      send: async () => {
        order.push('heartbeat');
        if (heartbeatThrows) throw new Error('should be swallowed by the real class; the command must not depend on it');
        return { sent: false, reason: 'no_recurring_records' };
      },
    };
  }),
}));
jest.mock('./resolve-strategy', () => ({
  findTargetDirectory: () => '/x/pkg',
  resolveRuntimeStrategyKey: () => 'web.static',
}));

const provider = (key: string) => ({
  componentKey: key,
  routeKey: key,
  packageName: key,
  directory: '/x',
  implementsStrategies: ['infra.fake', 'web.static'],
  commandPrefixes: { plan: 'p', apply: 'a', destroy: 'd', release: 'r', rollback: 'rb' },
});

describe('deploy heartbeat wiring', () => {
  let providerFails: boolean;

  beforeEach(() => {
    order.length = 0;
    heartbeatArgs.length = 0;
    heartbeatThrows = false;
    providerFails = false;
    jest.spyOn(CommandBase.prototype as unknown as { runPreflightChecks: () => Promise<void> }, 'runPreflightChecks').mockResolvedValue(undefined);
    jest.spyOn(InfraCommandBase.prototype as unknown as { discoverInfraProviders: () => Promise<unknown[]> }, 'discoverInfraProviders').mockResolvedValue([provider('one'), provider('two')]);
    jest
      .spyOn(InfraCommandBase.prototype as unknown as { runProviderScript: (p: { componentKey: string }, s: string) => Promise<void> }, 'runProviderScript')
      .mockImplementation(async (p, script) => {
        order.push(`provider:${p.componentKey}:${script}`);
        if (providerFails) throw new Error('provider failed');
      });
  });
  afterEach(() => jest.restoreAllMocks());

  const release = (extra: Record<string, unknown> = {}) => new ReleaseCommand({ env: 'production', projectRoot: '/x', ...extra } as never).execute();

  it('release without a target (the early-return branch) sends the heartbeat once, after every provider ran', async () => {
    await release();
    expect(order).toEqual(['gate', 'provider:one:release', 'provider:two:release', 'heartbeat']);
    expect(heartbeatArgs).toHaveLength(1);
    expect(heartbeatArgs[0]).toMatchObject({ env: 'production', root: '/x', hook: 'release' });
  });

  it('release with targets (the loop branch) sends the heartbeat once, after the last target', async () => {
    await release({ targetComponent: ['web', 'api'] });
    const providerRuns = order.filter((o) => o.startsWith('provider:'));
    expect(providerRuns).toHaveLength(2);
    expect(order[order.length - 1]).toBe('heartbeat');
    expect(order.filter((o) => o === 'heartbeat')).toHaveLength(1);
    expect(order.indexOf('heartbeat')).toBeGreaterThan(order.lastIndexOf(providerRuns[1]));
  });

  it('passes the dry run, the rollback hook, the output flags and the resolved root on, so the heartbeat can stay silent', async () => {
    await release({ dryRun: true, json: true, quiet: true });
    expect(heartbeatArgs[0]).toMatchObject({ dryRun: true, json: true, quiet: true, root: '/x' });
    await release({ hook: 'rollback', releaseId: 'r-1' });
    expect(heartbeatArgs[1]).toMatchObject({ hook: 'rollback' });
  });

  it('a failed provider run sends no heartbeat, in either branch', async () => {
    providerFails = true;
    await expect(release()).rejects.toThrow('provider failed');
    await expect(release({ targetComponent: 'web' })).rejects.toThrow('provider failed');
    expect(order).not.toContain('heartbeat');
    expect(heartbeatArgs).toHaveLength(0);
  });

  it('the heartbeat is sent for the environment as typed (the class decides what is production)', async () => {
    await release({ env: 'staging' });
    expect(heartbeatArgs[0]).toMatchObject({ env: 'staging' });
  });

  it('infra apply sends the heartbeat once, after every provider applied; a failed apply sends none', async () => {
    await new InfraApplyCommand({ env: 'production', projectRoot: '/x' } as never).execute();
    expect(order).toEqual(['gate', 'provider:one:apply', 'provider:two:apply', 'heartbeat']);
    expect(heartbeatArgs[0]).toMatchObject({ env: 'production', root: '/x' });

    order.length = 0;
    providerFails = true;
    await expect(new InfraApplyCommand({ env: 'production', projectRoot: '/x' } as never).execute()).rejects.toThrow('provider failed');
    expect(order).not.toContain('heartbeat');
  });

  it('infra apply passes the dry run on', async () => {
    await new InfraApplyCommand({ env: 'production', projectRoot: '/x', dryRun: true } as never).execute();
    expect(heartbeatArgs[0]).toMatchObject({ dryRun: true });
  });
});

