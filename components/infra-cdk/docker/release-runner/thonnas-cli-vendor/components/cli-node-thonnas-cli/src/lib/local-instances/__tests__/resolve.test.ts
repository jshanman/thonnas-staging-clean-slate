import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { runStatusHook } from '../hooks';
import { discoverLocalInstanceComponents } from '../manifest';
import { normalizeRoot } from '../identity';
import { resolveInstance } from '../resolve';
import { InstanceRegistryStore } from '../registry';

jest.mock('../hooks');
jest.mock('../manifest');

const mockedHook = runStatusHook as unknown as jest.Mock;
const mockedDiscover = discoverLocalInstanceComponents as unknown as jest.Mock;

describe('resolveInstance', () => {
  let base: string;
  let home: string;

  async function makeRoot(name: string): Promise<string> {
    const root = path.join(base, name);
    await fs.ensureDir(root);
    return root;
  }

  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-resolve-'));
    home = path.join(base, 'home');
    mockedHook.mockReset();
    mockedDiscover.mockReset();
    mockedHook.mockResolvedValue('free');
    mockedDiscover.mockResolvedValue([]);
  });

  afterEach(async () => {
    await fs.remove(base);
  });

  const opts = (extra: Record<string, unknown> = {}) => ({
    mode: 'allocate' as const,
    home,
    env: {} as NodeJS.ProcessEnv,
    projectName: 'thonnas-marketplace',
    ...extra,
  });

  it('gives the first registered root the plain project name', async () => {
    const a = await makeRoot('a');
    const result = await resolveInstance(a, opts());
    expect(result).toMatchObject({ instance: 'thonnas-marketplace', primary: true, registered: true });
  });

  it('gives a second root of the same project a hashed non-primary name', async () => {
    const a = await makeRoot('a');
    const b = await makeRoot('b');
    await resolveInstance(a, opts());
    const second = await resolveInstance(b, opts());
    expect(second?.primary).toBe(false);
    expect(second?.instance).toMatch(/^thonnas-marketplace-[0-9a-f]{6}$/);
    const registry = await new InstanceRegistryStore(home).load();
    expect(Object.values(registry.instances).map((r) => r.ordinal).sort()).toEqual([0, 1]);
  });

  it('does not rewrite the registry when the last-used time is fresh', async () => {
    const a = await makeRoot('a');
    await resolveInstance(a, opts({ now: () => new Date('2026-01-01T00:00:00Z') }));
    const file = new InstanceRegistryStore(home).filePath;
    const before = await fs.readFile(file, 'utf8');
    await resolveInstance(a, opts({ now: () => new Date('2026-01-01T00:00:30Z') }));
    expect(await fs.readFile(file, 'utf8')).toBe(before);
    await resolveInstance(a, opts({ now: () => new Date('2026-01-01T00:02:00Z') }));
    expect(await fs.readFile(file, 'utf8')).not.toBe(before);
  });

  it('returns the same instance for the same root on every call', async () => {
    const a = await makeRoot('a');
    const b = await makeRoot('b');
    await resolveInstance(a, opts());
    const first = await resolveInstance(b, opts());
    const again = await resolveInstance(b, opts());
    expect(again?.instance).toBe(first?.instance);
  });

  it('updates lastUsedAt without changing the name', async () => {
    const a = await makeRoot('a');
    await resolveInstance(a, opts({ now: () => new Date('2026-01-01T00:00:00Z') }));
    await resolveInstance(a, opts({ now: () => new Date('2026-02-01T00:00:00Z') }));
    const record = Object.values((await new InstanceRegistryStore(home).load()).instances)[0];
    expect(record.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(record.lastUsedAt).toBe('2026-02-01T00:00:00.000Z');
  });

  it('hands the status hook the normalized real root, so a junctioned checkout is not mistaken for another', async () => {
    const real = await makeRoot('real');
    const link = path.join(base, 'link');
    try {
      await fs.symlink(real, link, 'junction');
    } catch {
      return; // symlinks unavailable on this machine
    }
    mockedDiscover.mockResolvedValue([{ componentKey: 'infra-docker', path: '/c', statusHook: '/c/hook.sh' }]);
    await resolveInstance(link, opts());
    expect(mockedHook).toHaveBeenCalledWith('/c/hook.sh', expect.objectContaining({ root: normalizeRoot(real) }));
  });

  it('does not claim the plain name when a component reports it occupied by another root (legacy stack)', async () => {
    const a = await makeRoot('a');
    mockedDiscover.mockResolvedValue([{ componentKey: 'infra-docker', path: '/c', statusHook: '/c/hook.sh' }]);
    mockedHook.mockResolvedValue('occupied');
    const result = await resolveInstance(a, opts());
    expect(result?.primary).toBe(false);
    expect(result?.instance).not.toBe('thonnas-marketplace');
    expect(mockedHook).toHaveBeenCalledWith('/c/hook.sh', { instance: 'thonnas-marketplace', root: normalizeRoot(a) });
  });

  it('claims the plain name when the hook says the running stack is this root', async () => {
    const a = await makeRoot('a');
    mockedDiscover.mockResolvedValue([{ componentKey: 'infra-docker', path: '/c', statusHook: '/c/hook.sh' }]);
    mockedHook.mockResolvedValue('mine');
    expect((await resolveInstance(a, opts()))?.primary).toBe(true);
  });

  it('skips components without a status hook', async () => {
    const a = await makeRoot('a');
    mockedDiscover.mockResolvedValue([{ componentKey: 'x', path: '/x' }]);
    await resolveInstance(a, opts());
    expect(mockedHook).not.toHaveBeenCalled();
  });

  describe('overrides', () => {
    it('lets THONNAS_INSTANCE in the environment win and registers it', async () => {
      const a = await makeRoot('a');
      const result = await resolveInstance(a, opts({ env: { THONNAS_INSTANCE: 'my-stack' } }));
      expect(result).toMatchObject({ instance: 'my-stack', primary: false, registered: true });
    });

    it('marks an override equal to the project name as primary', async () => {
      const a = await makeRoot('a');
      const result = await resolveInstance(a, opts({ env: { THONNAS_INSTANCE: 'thonnas-marketplace' } }));
      expect(result?.primary).toBe(true);
    });

    it('reads THONNAS_INSTANCE from project/config.json when the env is unset', async () => {
      const a = await makeRoot('a');
      await fs.outputJson(path.join(a, 'project', 'config.json'), { default: { THONNAS_INSTANCE: 'cfg-stack' } });
      expect((await resolveInstance(a, opts()))?.instance).toBe('cfg-stack');
    });

    it('rejects an invalid override', async () => {
      const a = await makeRoot('a');
      await expect(resolveInstance(a, opts({ env: { THONNAS_INSTANCE: 'Bad Name' } }))).rejects.toThrow(
        /Invalid THONNAS_INSTANCE/,
      );
    });

    it('rejects an override already registered for another root', async () => {
      const a = await makeRoot('a');
      const b = await makeRoot('b');
      await resolveInstance(a, opts({ env: { THONNAS_INSTANCE: 'shared' } }));
      await expect(resolveInstance(b, opts({ env: { THONNAS_INSTANCE: 'shared' } }))).rejects.toThrow(
        /already registered/,
      );
    });
  });

  describe('read mode', () => {
    it('writes nothing and returns null for an unregistered root', async () => {
      const a = await makeRoot('a');
      expect(await resolveInstance(a, opts({ mode: 'read' }))).toBeNull();
      expect(await fs.pathExists(home)).toBe(false);
    });

    it('returns the registered instance without modifying the registry', async () => {
      const a = await makeRoot('a');
      await resolveInstance(a, opts());
      const before = await fs.readFile(new InstanceRegistryStore(home).filePath, 'utf8');
      const result = await resolveInstance(a, opts({ mode: 'read' }));
      expect(result?.instance).toBe('thonnas-marketplace');
      expect(await fs.readFile(new InstanceRegistryStore(home).filePath, 'utf8')).toBe(before);
    });

    it('returns an explicit override even when the root is unregistered', async () => {
      const a = await makeRoot('a');
      const result = await resolveInstance(a, opts({ mode: 'read', env: { THONNAS_INSTANCE: 'x1' } }));
      expect(result).toMatchObject({ instance: 'x1', registered: false });
    });
  });

  it('allocates unique names for 20 parallel starts, with exactly one primary', async () => {
    const roots = await Promise.all(Array.from({ length: 20 }, (_, i) => makeRoot(`w${i}`)));
    const results = await Promise.all(roots.map((r) => resolveInstance(r, opts())));
    const names = results.map((r) => r?.instance);
    expect(new Set(names).size).toBe(20);
    expect(results.filter((r) => r?.primary)).toHaveLength(1);
  });
});

