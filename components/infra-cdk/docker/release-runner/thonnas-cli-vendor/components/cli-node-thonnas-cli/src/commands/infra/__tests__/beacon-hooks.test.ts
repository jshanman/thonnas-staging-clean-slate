/**
 * FEAT-010 phase 3 (AC-10.1, AC-10.4): provider discovery for the beacon. The three beacon commands are all-or-none; a provider that
 * releases without them (and does not opt out) is the "missing" case; discovery that finds no provider reads as "no infra".
 *
 * @usecase Project@1.0.0
 * @action report_deployment
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { BeaconHooks, pickBeaconProvider } from '../beacon-hooks';
import type { InfraProviderInfo } from '../base';

const BEACON = { beaconProvision: 'bp', beaconTrigger: 'bt', beaconDeprovision: 'bd' };

const info = (key: string, commands: Partial<InfraProviderInfo['commandPrefixes']>, beacon?: InfraProviderInfo['beacon']): InfraProviderInfo => ({
  componentKey: key,
  routeKey: key,
  packageName: key,
  directory: '/x',
  implementsStrategies: ['infra.fake'],
  commandPrefixes: { plan: 'p', apply: 'a', destroy: 'd', ...commands },
  ...(beacon ? { beacon } : {}),
});

describe('pickBeaconProvider', () => {
  it('takes the first provider that declares the three commands (one beacon per project, not per component)', () => {
    const a = info('a', { release: 'r', rollback: 'rb' });
    const b = info('b', { release: 'r', rollback: 'rb', ...BEACON });
    const c = info('c', { release: 'r', rollback: 'rb', ...BEACON });
    expect(pickBeaconProvider([a, b, c])).toEqual({ status: 'capable', provider: b });
  });

  it('is missing when a provider releases without the beacon and has not opted out (AC-10.4)', () => {
    expect(pickBeaconProvider([info('a', { release: 'r', rollback: 'rb' })]).status).toBe('missing');
  });

  it('is not applicable when every releasing provider opts out', () => {
    expect(pickBeaconProvider([info('a', { release: 'r', rollback: 'rb' }, 'not-applicable')]).status).toBe('not_applicable');
  });

  it('is missing when one releasing provider opts out and another does not', () => {
    expect(pickBeaconProvider([info('a', { release: 'r', rollback: 'rb' }, 'not-applicable'), info('b', { release: 'r', rollback: 'rb' })]).status).toBe('missing');
  });

  it('is no_infra when no provider can release', () => {
    expect(pickBeaconProvider([info('a', {})]).status).toBe('no_infra');
    expect(pickBeaconProvider([]).status).toBe('no_infra');
  });
});

describe('BeaconHooks.resolve (real discovery of provider packages)', () => {
  let root: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'beacon-hooks-'));
    await fs.ensureDir(path.join(root, 'components'));
  });
  afterEach(() => fs.remove(root));

  const addProvider = async (key: string, infra: Record<string, string>, extra: Record<string, unknown> = {}) => {
    const dir = path.join(root, 'components', key);
    await fs.ensureDir(dir);
    await fs.writeJson(path.join(dir, 'thonnas-package.json'), {
      name: `@vendor/${key}`,
      version: '1.0.0',
      dependencies: {},
      thonnas: { package_type: 'component', key, implements_strategies: ['infra.fake'], infra_provider: { plan: 'p', apply: 'a', destroy: 'd', ...infra }, ...extra },
    });
  };

  it('finds a provider that declares all three commands', async () => {
    await addProvider('infra-a', { release: 'r', rollback: 'rb', ...BEACON });
    const r = await new BeaconHooks({}).resolve(root);
    expect(r.status).toBe('capable');
    expect(r.provider?.componentKey).toBe('infra-a');
    expect(r.provider?.commandPrefixes.beaconProvision).toBe('bp');
  });

  it.each([['beaconProvision'], ['beaconTrigger'], ['beaconDeprovision']])('refuses a provider that declares only %s', async (only) => {
    await addProvider('infra-a', { release: 'r', rollback: 'rb', [only]: 'x' });
    await expect(new BeaconHooks({}).resolve(root)).rejects.toThrow(/together/);
  });

  it('reads thonnas.beacon not-applicable from the package', async () => {
    await addProvider('infra-a', { release: 'r', rollback: 'rb' }, { beacon: 'not-applicable' });
    expect((await new BeaconHooks({}).resolve(root)).status).toBe('not_applicable');
  });

  it('reads a beacon handler declaration', async () => {
    await addProvider('infra-a', { release: 'r', rollback: 'rb', ...BEACON }, { beacon: { handler: 'dist/beacon/handler.js' } });
    expect((await new BeaconHooks({}).resolve(root)).provider?.beacon).toEqual({ handler: 'dist/beacon/handler.js' });
  });

  it('keeps providers that know nothing about the beacon working (missing, not an error)', async () => {
    await addProvider('infra-a', { release: 'r', rollback: 'rb' });
    expect((await new BeaconHooks({}).resolve(root)).status).toBe('missing');
  });

  it('reads no provider at all as no_infra', async () => {
    expect((await new BeaconHooks({}).resolve(root)).status).toBe('no_infra');
  });
});

