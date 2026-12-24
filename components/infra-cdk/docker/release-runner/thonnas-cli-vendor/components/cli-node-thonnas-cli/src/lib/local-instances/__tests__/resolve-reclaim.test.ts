import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { Logger } from '../../logger';
import { runStatusHook, runStatusHookPorts } from '../hooks';
import { normalizeRoot } from '../identity';
import { discoverLocalInstanceComponents, resetManifestWarnings } from '../manifest';
import { isPortFree } from '../port-probe';
import { emptyRegistry, InstanceRegistryStore } from '../registry';
import { resetAllocationWarnings, resolveInstance } from '../resolve';

jest.mock('../hooks');
jest.mock('../port-probe');
jest.mock('../manifest', () => ({
  ...jest.requireActual('../manifest'),
  discoverLocalInstanceComponents: jest.fn(),
}));

const mockedHook = runStatusHook as unknown as jest.Mock;
const mockedHookPorts = runStatusHookPorts as unknown as jest.Mock;
const mockedProbe = isPortFree as unknown as jest.Mock;
const mockedDiscover = discoverLocalInstanceComponents as unknown as jest.Mock;

describe('resolveInstance reclaim, held ports and new reservations (phase 3)', () => {
  let base: string;
  let home: string;
  let manifestFile: string;
  let store: InstanceRegistryStore;
  let info: jest.SpyInstance;

  const hookComponent = () => ({
    componentKey: 'infra-docker',
    path: base,
    portManifest: manifestFile,
    statusHook: path.join(base, 'status.sh'),
  });
  const opts = (extra: Record<string, unknown> = {}) => ({
    mode: 'allocate' as const,
    home,
    env: {} as NodeJS.ProcessEnv,
    projectName: 'demo',
    ...extra,
  });
  const hookSays = (byInstance: Record<string, string>) =>
    mockedHook.mockImplementation(async (_hook: string, a: { instance: string }) => byInstance[a.instance] ?? 'free');

  async function makeRoot(name: string): Promise<string> {
    const root = path.join(base, name);
    await fs.ensureDir(root);
    return root;
  }
  async function seedDead(instance: string, ports: Record<string, number> = {}): Promise<void> {
    const key = normalizeRoot(path.join(base, `deleted-${instance}`));
    const registry = emptyRegistry();
    registry.instances[key] = {
      instance,
      project: 'demo',
      primary: false,
      ordinal: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
      lastUsedAt: '2026-01-01T00:00:00.000Z',
      ports,
      bind: {},
    };
    await store.save(registry);
  }
  const instanceNames = async (): Promise<string[]> =>
    Object.values((await store.load()).instances)
      .map((r) => r.instance)
      .sort();

  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-resolve-p3-'));
    home = path.join(base, 'home');
    manifestFile = path.join(base, 'host-ports.json');
    store = new InstanceRegistryStore(home);
    mockedHook.mockReset().mockResolvedValue('free');
    mockedHookPorts.mockReset().mockResolvedValue(null);
    mockedProbe.mockReset().mockResolvedValue(true);
    mockedDiscover.mockReset().mockResolvedValue([hookComponent()]);
    resetManifestWarnings();
    resetAllocationWarnings();
    info = jest.spyOn(Logger, 'info').mockImplementation(() => undefined);
    jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    await fs.writeJson(manifestFile, {
      schema_version: 1,
      ports: [
        { key: 'WEB_PORT', default: 8080 },
        { key: 'DBG_PORT', default: 9229 },
      ],
    });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await fs.remove(base);
  });

  it('reports the ports a call reserved as new, and none on the next call', async () => {
    const root = await makeRoot('a');
    const first = await resolveInstance(root, opts());
    expect(first?.newPorts).toEqual({ WEB_PORT: 8080, DBG_PORT: 9229 });
    const second = await resolveInstance(root, opts());
    expect(second?.newPorts).toEqual({});
  });

  it('asks the status hooks before the registry lock is taken', async () => {
    const lockPath = path.join(home, 'instances.lock');
    const heldDuringHook: boolean[] = [];
    mockedHook.mockImplementation(async () => {
      heldDuringHook.push(await fs.pathExists(lockPath));
      return 'free';
    });
    await resolveInstance(await makeRoot('a'), opts());
    expect(heldDuringHook.length).toBeGreaterThan(0);
    expect(heldDuringHook.every((held) => !held)).toBe(true);
  });

  it('asks no hook at all for a registered checkout whose ports are already reserved', async () => {
    const root = await makeRoot('a');
    await resolveInstance(root, opts());
    mockedHook.mockClear();
    mockedHookPorts.mockClear();
    resetAllocationWarnings();
    await resolveInstance(root, opts());
    // nothing is dead, nothing needs allocating: no Docker question is asked
    expect(mockedHook).not.toHaveBeenCalled();
    expect(mockedHookPorts).not.toHaveBeenCalled();
  });

  it('survives a wiped registry while the stack runs on moved ports and never takes a port another project holds', async () => {
    // The stack ran as the plain name on 20000 (web) and 9229 (debug); 8080 now belongs to another project
    hookSays({ demo: 'mine' });
    mockedHookPorts.mockResolvedValue([20000, 9229]);
    mockedProbe.mockImplementation(async (port: number) => port !== 8080 && port !== 20000);
    const result = await resolveInstance(await makeRoot('a'), opts());
    expect(result?.instance).toBe('demo');
    expect(result?.ports?.DBG_PORT).toBe(9229);
    expect(result?.ports?.WEB_PORT).not.toBe(8080);
    expect(typeof result?.ports?.WEB_PORT).toBe('number');
  });

  it('falls back to trusting a running stack when the hook cannot list its ports', async () => {
    hookSays({ demo: 'mine' });
    mockedHookPorts.mockResolvedValue(null);
    mockedProbe.mockResolvedValue(false);
    const result = await resolveInstance(await makeRoot('a'), opts());
    expect(result?.ports).toEqual({ WEB_PORT: 8080, DBG_PORT: 9229 });
  });

  it('reclaims a deleted checkout whose stack does not run and says so', async () => {
    await seedDead('gone', { WEB_PORT: 8080 });
    const result = await resolveInstance(await makeRoot('a'), opts());
    expect(await instanceNames()).toEqual(['demo']);
    expect(result?.ports?.WEB_PORT).toBe(8080);
    expect(info.mock.calls.map((c) => String(c[0])).join('\n')).toMatch(/Reclaimed 1 stale local instance reservation.*gone/);
  });

  it('keeps the reservation of a deleted checkout whose stack still runs', async () => {
    await seedDead('running', { WEB_PORT: 8080 });
    hookSays({ running: 'mine' });
    const result = await resolveInstance(await makeRoot('a'), opts());
    expect(await instanceNames()).toEqual(['demo', 'running']);
    expect(result?.ports?.WEB_PORT).not.toBe(8080);
  });

  it('reclaims once more and retries when the range is exhausted', async () => {
    // The dead checkout looks alive for the first scan and idle for the second one
    let deadAsked = 0;
    mockedHook.mockImplementation(async (_hook: string, a: { instance: string }) => {
      if (a.instance !== 'gone') return 'free';
      deadAsked += 1;
      return deadAsked === 1 ? 'mine' : 'free';
    });
    await seedDead('gone', { WEB_PORT: 30000, DBG_PORT: 30001 });
    // The defaults are taken by another process; only the range ports (reserved by the dead checkout) are free
    mockedProbe.mockImplementation(async (port: number) => port >= 30000);
    const result = await resolveInstance(await makeRoot('a'), opts({ env: { THONNAS_PORT_RANGE: '30000-30001' } }));
    expect(deadAsked).toBeGreaterThanOrEqual(2);
    expect(result?.ports?.WEB_PORT).toBeGreaterThanOrEqual(30000);
    expect(await instanceNames()).toEqual(['demo']);
  });

  it('still fails with exit 12 when reclaiming frees nothing', async () => {
    await seedDead('running', { WEB_PORT: 30000, DBG_PORT: 30001 });
    hookSays({ running: 'mine' });
    mockedProbe.mockImplementation(async (port: number) => port >= 30000);
    const attempt = resolveInstance(await makeRoot('a'), opts({ env: { THONNAS_PORT_RANGE: '30000-30001' } }));
    await expect(attempt).rejects.toMatchObject({ exitCode: 12 });
  });

  it('reports a corrupt registry as exit 11 instead of hiding it behind the reclaim step', async () => {
    await fs.ensureDir(home);
    await fs.writeFile(path.join(home, 'instances.json'), '{ not json', 'utf8');
    await expect(resolveInstance(await makeRoot('a'), opts())).rejects.toMatchObject({ exitCode: 11 });
  });
});

