import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { Logger } from '../../logger';
import { runStatusHook } from '../hooks';
import { discoverLocalInstanceComponents, resetManifestWarnings } from '../manifest';
import { isPortFree } from '../port-probe';
import { InstanceRegistryStore } from '../registry';
import { resetAllocationWarnings, resolveInstance } from '../resolve';

jest.mock('../hooks');
jest.mock('../port-probe');
jest.mock('../manifest', () => ({
  ...jest.requireActual('../manifest'),
  discoverLocalInstanceComponents: jest.fn(),
}));

const mockedHook = runStatusHook as unknown as jest.Mock;
const mockedProbe = isPortFree as unknown as jest.Mock;
const mockedDiscover = discoverLocalInstanceComponents as unknown as jest.Mock;

describe('resolveInstance port allocation', () => {
  let base: string;
  let home: string;
  let manifestFile: string;
  let warn: jest.SpyInstance;

  async function makeRoot(name: string): Promise<string> {
    const root = path.join(base, name);
    await fs.ensureDir(root);
    return root;
  }

  async function writeManifest(ports: unknown[]): Promise<void> {
    await fs.writeJson(manifestFile, { schema_version: 1, ports });
  }

  const opts = (extra: Record<string, unknown> = {}) => ({
    mode: 'allocate' as const,
    home,
    env: {} as NodeJS.ProcessEnv,
    projectName: 'demo',
    ...extra,
  });

  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-resolve-ports-'));
    home = path.join(base, 'home');
    manifestFile = path.join(base, 'host-ports.json');
    mockedHook.mockReset().mockResolvedValue('free');
    mockedProbe.mockReset().mockResolvedValue(true);
    mockedDiscover.mockReset().mockResolvedValue([{ componentKey: 'infra-docker', path: base, portManifest: manifestFile }]);
    resetManifestWarnings();
    resetAllocationWarnings();
    warn = jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    await writeManifest([
      { key: 'WEB_PORT', default: 8080 },
      { key: 'DBG_PORT', default: 9229, bind: '127.0.0.1' },
    ]);
  });

  afterEach(async () => {
    warn.mockRestore();
    await fs.remove(base);
  });

  it('gives the first checkout its default ports and the second different ones', async () => {
    const a = await resolveInstance(await makeRoot('a'), opts());
    const b = await resolveInstance(await makeRoot('b'), opts());
    expect(a?.ports).toEqual({ WEB_PORT: 8080, DBG_PORT: 9229 });
    expect(b?.ports).toEqual({ WEB_PORT: 8180, DBG_PORT: 9329 });
    expect(b?.portDefaults).toEqual({ WEB_PORT: 8080, DBG_PORT: 9229 });
  });

  it('stores ports, bind addresses and defaults in the registry', async () => {
    const root = await makeRoot('a');
    await resolveInstance(root, opts());
    const registry = await new InstanceRegistryStore(home).load();
    const record = Object.values(registry.instances)[0];
    expect(record.ports).toEqual({ WEB_PORT: 8080, DBG_PORT: 9229 });
    expect(record.bind).toEqual({ WEB_PORT: '0.0.0.0', DBG_PORT: '127.0.0.1' });
    expect(record.defaults).toEqual({ WEB_PORT: 8080, DBG_PORT: 9229 });
  });

  it('keeps the same ports on later runs without probing them again', async () => {
    const a = await makeRoot('a');
    const b = await makeRoot('b');
    await resolveInstance(a, opts());
    const first = await resolveInstance(b, opts());
    mockedProbe.mockClear();
    const second = await resolveInstance(b, opts());
    expect(second?.ports).toEqual(first?.ports);
    expect(mockedProbe).not.toHaveBeenCalled();
  });

  it('skips a port another process holds', async () => {
    mockedProbe.mockImplementation(async (port: number) => port !== 8080);
    const a = await resolveInstance(await makeRoot('a'), opts());
    expect(a?.ports?.WEB_PORT).toBe(20000);
    expect(a?.ports?.DBG_PORT).toBe(9229);
  });

  it('never writes in read mode and returns the stored ports', async () => {
    const root = await makeRoot('a');
    await resolveInstance(root, opts());
    const file = new InstanceRegistryStore(home).filePath;
    const before = await fs.readFile(file, 'utf8');
    mockedProbe.mockClear();
    const read = await resolveInstance(root, opts({ mode: 'read' }));
    expect(read?.ports).toEqual({ WEB_PORT: 8080, DBG_PORT: 9229 });
    expect(await fs.readFile(file, 'utf8')).toBe(before);
    expect(mockedProbe).not.toHaveBeenCalled();
    expect(await resolveInstance(await makeRoot('unknown'), opts({ mode: 'read' }))).toBeNull();
  });

  it('warns once and keeps going when a manifest is invalid', async () => {
    await fs.writeFile(manifestFile, '{ nope');
    const root = await makeRoot('a');
    const first = await resolveInstance(root, opts());
    await resolveInstance(root, opts());
    expect(first).toMatchObject({ instance: 'demo', primary: true });
    expect(first?.ports).toEqual({});
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('keeps the previous reservation when a manifest becomes unreadable', async () => {
    const root = await makeRoot('a');
    await resolveInstance(root, opts());
    await fs.writeFile(manifestFile, '{ nope');
    const again = await resolveInstance(root, opts());
    expect(again?.ports).toEqual({ WEB_PORT: 8080, DBG_PORT: 9229 });
  });

  it('degrades on an unexpected allocation error and keeps the reservation', async () => {
    mockedProbe.mockRejectedValue(Object.assign(new Error('boom'), { code: 'EADDRNOTAVAIL' }));
    const result = await resolveInstance(await makeRoot('a'), opts());
    expect(result).toMatchObject({ instance: 'demo', primary: true });
    expect(result?.ports).toEqual({});
    expect(String(warn.mock.calls[0][0])).toContain('Could not allocate host ports');
  });

  it('fails with exit 12 when the range is exhausted and saves nothing', async () => {
    mockedProbe.mockResolvedValue(false);
    const attempt = resolveInstance(await makeRoot('a'), opts({ env: { THONNAS_PORT_RANGE: '30000-30003' } }));
    await expect(attempt).rejects.toMatchObject({ exitCode: 12 });
    const registry = await new InstanceRegistryStore(home).load();
    expect(Object.keys(registry.instances)).toHaveLength(0);
  });

  it('rejects an invalid THONNAS_PORT_RANGE as a user error', async () => {
    const attempt = resolveInstance(await makeRoot('a'), opts({ env: { THONNAS_PORT_RANGE: 'nope' } }));
    await expect(attempt).rejects.toThrow(/THONNAS_PORT_RANGE/);
  });

  it('respects an explicit port from the environment', async () => {
    const result = await resolveInstance(await makeRoot('a'), opts({ env: { WEB_PORT: '7777' } }));
    expect(result?.ports?.WEB_PORT).toBe(7777);
  });

  it('warns once for a literal port on a non-primary checkout and does not allocate it', async () => {
    await writeManifest([
      { key: 'WEB_PORT', default: 8080 },
      { key: 'LITERAL_API_5432', default: 5432, remappable: false },
    ]);
    await resolveInstance(await makeRoot('a'), opts());
    expect(warn).not.toHaveBeenCalled();
    const b = await makeRoot('b');
    const second = await resolveInstance(b, opts());
    await resolveInstance(b, opts());
    expect(second?.ports).toEqual({ WEB_PORT: 8180 });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('5432');
  });

  it('allocates new keys when the manifest changes and drops removed ones', async () => {
    const root = await makeRoot('a');
    await resolveInstance(root, opts());
    await writeManifest([
      { key: 'WEB_PORT', default: 8080 },
      { key: 'API_PORT', default: 3000 },
    ]);
    const again = await resolveInstance(root, opts());
    expect(again?.ports).toEqual({ WEB_PORT: 8080, API_PORT: 3000 });
  });

  it('keeps the default ports of an instance whose own stack already runs', async () => {
    mockedDiscover.mockResolvedValue([]);
    const root = await makeRoot('a');
    await resolveInstance(root, opts());
    mockedDiscover.mockResolvedValue([
      { componentKey: 'infra-docker', path: base, portManifest: manifestFile, statusHook: path.join(base, 'status.sh') },
    ]);
    mockedHook.mockResolvedValue('mine');
    mockedProbe.mockResolvedValue(false);
    const upgraded = await resolveInstance(root, opts());
    expect(upgraded?.ports).toEqual({ WEB_PORT: 8080, DBG_PORT: 9229 });
    expect(mockedProbe).not.toHaveBeenCalled();
  });

  it('gives 20 parallel checkouts unique ports and loses no record', async () => {
    const roots = await Promise.all(Array.from({ length: 20 }, (_, i) => makeRoot(`r${i}`)));
    const results = await Promise.all(roots.map((r) => resolveInstance(r, opts())));
    const web = results.map((r) => r?.ports?.WEB_PORT);
    expect(new Set(web).size).toBe(20);
    expect(Object.keys((await new InstanceRegistryStore(home).load()).instances)).toHaveLength(20);
  });
});

