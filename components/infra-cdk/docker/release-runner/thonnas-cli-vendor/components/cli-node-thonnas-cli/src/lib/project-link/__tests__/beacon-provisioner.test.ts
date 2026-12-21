/**
 * FEAT-010 phase 3 (AC-10.2, AC-10.3): `infra apply` for production creates the beacon once, with the project's secret only in the environment.
 *
 * @usecase Project@1.0.0
 * @action report_deployment
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { BEACON_SECRET_ENV, BeaconProvisioner, BeaconProviderStatus } from '../beacon-provisioner';
import { BeaconSecretStore } from '../beacon-secret-store';

describe('BeaconProvisioner (infra apply)', () => {
  let root: string;
  let warnings: string[];
  let infos: string[];
  let calls: Array<{ args: string[]; env: Record<string, string> }>;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'beacon-apply-'));
    warnings = [];
    infos = [];
    calls = [];
  });
  afterEach(() => fs.remove(root));

  const make = (over: { env?: string; dryRun?: boolean; partial?: boolean; status?: BeaconProviderStatus; fail?: boolean; projectId?: string | undefined } = {}) =>
    new BeaconProvisioner({
      env: over.env ?? 'production',
      dryRun: over.dryRun,
      partial: over.partial,
      root,
      projectId: () => ('projectId' in over ? over.projectId : 'p1'),
      resolveProvider: async () => over.status ?? 'capable',
      runProvision: async (args, env) => {
        calls.push({ args, env });
        if (over.fail) throw new Error('Provider infra-cdk command exited with code 1: npm run infra:beacon-provision -- --env production');
      },
      out: { warn: (m) => warnings.push(m), info: (m) => infos.push(m) },
    });

  it('provisions once for a full production apply, without any deployment data', async () => {
    expect(await make().provision()).toEqual({ provisioned: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual(['--env', 'production', '--project-root', root]);
    expect(warnings).toEqual([]);
  });

  it('puts the secret only in the environment and keeps it stable across applies', async () => {
    await make().provision();
    await make().provision();
    const secret = calls[0].env[BEACON_SECRET_ENV];
    expect(secret).toHaveLength(43);
    expect(secret).toBe(new BeaconSecretStore(root).getOrCreate('p1', 'production'));
    expect(calls[1].env[BEACON_SECRET_ENV]).toBe(secret);
    expect(calls[0].args.join(' ')).not.toContain(secret);
    expect([...warnings, ...infos].join('\n')).not.toContain(secret);
    expect(Object.keys(calls[0].env)).toEqual([BEACON_SECRET_ENV]);
  });

  it.each([
    ['staging', { env: 'staging' }, 'not_production'],
    ['a dry run', { dryRun: true }, 'dry_run'],
    ['a partial apply', { partial: true }, 'partial'],
    ['a project that is not linked', { projectId: undefined }, 'not_linked'],
    ['a provider that opts out', { status: 'not_applicable' as const }, 'not_applicable'],
    ['no infra provider', { status: 'no_infra' as const }, 'no_infra'],
    ['a provider without beacon commands (silent here, the release warns)', { status: 'missing' as const }, 'missing'],
  ])('does nothing for %s', async (_name, over, reason) => {
    expect(await make(over).provision()).toEqual({ provisioned: false, reason });
    expect(calls).toHaveLength(0);
    expect(warnings).toEqual([]);
  });

  it('turns a provider failure into one warning that names the retry, never a throw, and does not echo the secret', async () => {
    const result = await make({ fail: true }).provision();
    expect(result).toMatchObject({ provisioned: false, reason: 'failed' });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/infra apply/);
    expect(warnings[0]).not.toContain(calls[0].env[BEACON_SECRET_ENV]);
  });

  it('never throws when provider discovery itself fails', async () => {
    const p = new BeaconProvisioner({
      env: 'production',
      root,
      projectId: () => 'p1',
      resolveProvider: async () => {
        throw new Error('boom');
      },
      runProvision: async () => undefined,
      out: { warn: (m) => warnings.push(m), info: () => undefined },
    });
    await expect(p.provision()).resolves.toMatchObject({ provisioned: false, reason: 'failed' });
    expect(warnings).toHaveLength(1);
  });
});

