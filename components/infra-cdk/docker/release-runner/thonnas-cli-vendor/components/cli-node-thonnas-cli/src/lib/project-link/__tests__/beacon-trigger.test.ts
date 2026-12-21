/**
 * FEAT-010 phase 3 (AC-10.2, AC-10.3, AC-10.4): the beacon trigger decides when to tell the provider which deployment is live and never lets a failure
 * change a release. The secret travels only in the environment of the provider process.
 *
 * @usecase Project@1.0.0
 * @action report_deployment
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { BEACON_SECRET_ENV, BeaconProviderStatus } from '../beacon-provisioner';
import { BeaconTrigger } from '../beacon-trigger';
import { BeaconSecretStore } from '../beacon-secret-store';
import type { DeploymentReportResult } from '../deployment-reporter';

const reported = (over: Partial<Extract<DeploymentReportResult, { reported: true }>> = {}): DeploymentReportResult => ({
  reported: true,
  deploymentId: '5d0b6f0c-1c5e-4c1c-9d8f-0f6f6f0a1b2c',
  env: 'production',
  packages: 1,
  status: 'current',
  replayed: 0,
  projectId: 'p1',
  registryUrl: 'https://market.example',
  deployedAt: '2026-01-10T00:00:00.000Z',
  manifest: [{ packageId: '@vendor/pkg', version: '1.2.3' }],
  ...over,
});

describe('BeaconTrigger', () => {
  let root: string;
  let warnings: string[];
  let infos: string[];
  let calls: Array<{ args: string[]; env: Record<string, string>; manifestAtCall?: unknown }>;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'beacon-prov-'));
    warnings = [];
    infos = [];
    calls = [];
  });
  afterEach(() => fs.remove(root));

  const make = (over: { env?: string; hook?: string; dryRun?: boolean; report?: DeploymentReportResult; status?: BeaconProviderStatus; fail?: boolean } = {}) =>
    new BeaconTrigger({
      env: over.env ?? 'production',
      hook: over.hook ?? 'release',
      dryRun: over.dryRun,
      root,
      report: over.report ?? reported(),
      resolveProvider: async () => over.status ?? 'capable',
      runTrigger: async (args, env) => {
        const manifestFile = args[args.indexOf('--manifest-file') + 1];
        calls.push({ args, env, manifestAtCall: await fs.readJson(manifestFile) });
        if (over.fail) throw new Error('Provider infra-cdk command exited with code 1: npm run infra:beacon-trigger -- --env production');
      },
      out: { warn: (m) => warnings.push(m), info: (m) => infos.push(m) },
    });

  it('triggers once for a production release with the deployment id, project, registry and manifest', async () => {
    const result = await make().trigger();
    expect(result).toEqual({ triggered: true, deploymentId: '5d0b6f0c-1c5e-4c1c-9d8f-0f6f6f0a1b2c' });
    expect(calls).toHaveLength(1);
    const { args } = calls[0];
    expect(args.slice(0, 4)).toEqual(['--env', 'production', '--project-root', root]);
    expect(args[args.indexOf('--project-id') + 1]).toBe('p1');
    expect(args[args.indexOf('--deployment-id') + 1]).toBe('5d0b6f0c-1c5e-4c1c-9d8f-0f6f6f0a1b2c');
    expect(args[args.indexOf('--registry-url') + 1]).toBe('https://market.example');
    expect(calls[0].manifestAtCall).toEqual({ deployedAt: '2026-01-10T00:00:00.000Z', packages: [{ packageId: '@vendor/pkg', version: '1.2.3' }] });
    expect(warnings).toEqual([]);
  });

  it('puts the secret only in the environment: never in an argument, a warning or an info line', async () => {
    await make().trigger();
    const secret = calls[0].env[BEACON_SECRET_ENV];
    expect(secret).toHaveLength(43);
    expect(secret).toBe(new BeaconSecretStore(root).getOrCreate('p1', 'production'));
    expect(calls[0].args.join(' ')).not.toContain(secret);
    expect([...warnings, ...infos].join('\n')).not.toContain(secret);
    expect(Object.keys(calls[0].env)).toEqual([BEACON_SECRET_ENV]);
  });

  it('keeps the secret stable across releases (one claim, one beacon)', async () => {
    await make().trigger();
    await make().trigger();
    expect(calls[1].env[BEACON_SECRET_ENV]).toBe(calls[0].env[BEACON_SECRET_ENV]);
  });

  it('removes the manifest file after a successful trigger', async () => {
    await make().trigger();
    expect(await fs.pathExists(path.join(root, '.thonnas', 'deployments', 'beacon-manifest.json'))).toBe(false);
  });

  it.each([
    ['staging', { env: 'staging' }, 'not_production'],
    ['a dry run', { dryRun: true }, 'dry_run'],
    ['nothing reported', { report: { reported: false, reason: 'nothing_to_report' } as DeploymentReportResult }, 'not_reported'],
    ['another environment ignored by the marketplace', { report: reported({ status: 'ignored' }) }, 'not_reported'],
    ['a provider that opts out', { status: 'not_applicable' as const }, 'not_applicable'],
    ['no infra provider at all', { status: 'no_infra' as const }, 'no_infra'],
  ])('does nothing for %s', async (_name, over, reason) => {
    const result = await make(over).trigger();
    expect(result).toEqual({ triggered: false, reason });
    expect(calls).toHaveLength(0);
    expect(warnings).toEqual([]);
  });

  it('triggers for a queued deployment too: the beacon heals through unknown_deployment', async () => {
    const result = await make({ report: reported({ status: 'queued' }) }).trigger();
    expect(result.triggered).toBe(true);
  });

  it('triggers for a rollback with the restored manifest and the new deployment id', async () => {
    const restored = reported({ deploymentId: '6e1c7d1d-2d6f-4d2d-8e9a-1a7a7a1b2c3d', restoresDeploymentId: '5d0b6f0c-1c5e-4c1c-9d8f-0f6f6f0a1b2c', manifest: [{ packageId: '@vendor/old', version: '0.9.0' }] });
    await make({ hook: 'rollback', report: restored }).trigger();
    expect(calls[0].args[calls[0].args.indexOf('--deployment-id') + 1]).toBe('6e1c7d1d-2d6f-4d2d-8e9a-1a7a7a1b2c3d');
    expect(calls[0].manifestAtCall).toMatchObject({ packages: [{ packageId: '@vendor/old', version: '0.9.0' }] });
  });

  it('warns once when no provider declares the beacon (lease-by-release fallback) and stays clean', async () => {
    const result = await make({ status: 'missing' }).trigger();
    expect(result).toMatchObject({ triggered: false, reason: 'missing' });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/lease/);
    expect(calls).toHaveLength(0);
  });

  it('turns a provider failure into one warning, never a throw, and does not echo the secret', async () => {
    const result = await make({ fail: true }).trigger();
    expect(result).toMatchObject({ triggered: false, reason: 'failed' });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/not updated/);
    expect(warnings[0]).not.toContain(calls[0].env[BEACON_SECRET_ENV]);
  });

  it('never throws when provider discovery itself fails', async () => {
    const p = new BeaconTrigger({
      env: 'production',
      root,
      report: reported(),
      resolveProvider: async () => {
        throw new Error('boom');
      },
      runTrigger: async () => undefined,
      out: { warn: (m) => warnings.push(m), info: () => undefined },
    });
    await expect(p.trigger()).resolves.toMatchObject({ triggered: false, reason: 'failed' });
    expect(warnings).toHaveLength(1);
  });
});

