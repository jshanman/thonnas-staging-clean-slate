import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { InstanceRegistryError } from '../../errors';
import { emptyRegistry, InstanceRegistryStore } from '../registry';
import { InstanceRecord, REGISTRY_SCHEMA_VERSION } from '../types';

function record(instance: string): InstanceRecord {
  return {
    instance,
    project: 'p',
    primary: false,
    ordinal: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastUsedAt: '2026-01-01T00:00:00.000Z',
    ports: {},
    bind: {},
  };
}

describe('InstanceRegistryStore', () => {
  let home: string;
  let store: InstanceRegistryStore;

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-registry-'));
    store = new InstanceRegistryStore(home);
  });

  afterEach(async () => {
    await fs.remove(home);
  });

  it('treats a missing file as an empty registry', async () => {
    expect(await store.load()).toEqual(emptyRegistry());
  });

  it('round-trips a registry', async () => {
    const registry = emptyRegistry();
    registry.instances['/work/a'] = record('p-aaa111');
    await store.save(registry);
    expect(await store.load()).toEqual(registry);
  });

  it('keeps the previous file as .bak on overwrite', async () => {
    const first = emptyRegistry();
    first.instances['/work/a'] = record('first');
    await store.save(first);
    const second = emptyRegistry();
    second.instances['/work/b'] = record('second');
    await store.save(second);
    const bak = JSON.parse(await fs.readFile(`${store.filePath}.bak`, 'utf8'));
    expect(Object.keys(bak.instances)).toEqual(['/work/a']);
  });

  it('leaves no temp files behind after a successful write', async () => {
    await store.save(emptyRegistry());
    const entries = await fs.readdir(home);
    expect(entries.filter((e) => e.endsWith('.tmp'))).toEqual([]);
  });

  it('reports corrupt JSON without resetting the file', async () => {
    await fs.writeFile(store.filePath, '{ not json', 'utf8');
    await expect(store.load()).rejects.toBeInstanceOf(InstanceRegistryError);
    expect(await fs.readFile(store.filePath, 'utf8')).toBe('{ not json');
  });

  it('reports an unexpected structure', async () => {
    await fs.writeFile(store.filePath, JSON.stringify({ hello: 'world' }), 'utf8');
    await expect(store.load()).rejects.toThrow(/unexpected structure/);
  });

  it('refuses a registry written by a newer schema', async () => {
    await fs.writeFile(
      store.filePath,
      JSON.stringify({ schema_version: REGISTRY_SCHEMA_VERSION + 1, instances: {} }),
      'utf8',
    );
    await expect(store.load()).rejects.toThrow(/newer thonnas/);
  });

  it('exposes exit code 11 on registry errors', async () => {
    await fs.writeFile(store.filePath, 'nope', 'utf8');
    await expect(store.load()).rejects.toMatchObject({ exitCode: 11 });
  });

  it('wraps write failures as registry errors and cleans the temp file', async () => {
    // A directory where the registry file should be makes the final move fail
    await fs.ensureDir(store.filePath);
    await fs.writeFile(path.join(store.filePath, 'keep'), 'x');
    await expect(store.save(emptyRegistry())).rejects.toBeInstanceOf(InstanceRegistryError);
    const entries = await fs.readdir(home);
    expect(entries.filter((e) => e.endsWith('.tmp'))).toEqual([]);
  });

  it('reports a home directory that cannot be created as a registry error', async () => {
    const blocker = path.join(home, 'blocker');
    await fs.writeFile(blocker, 'x');
    const blocked = new InstanceRegistryStore(path.join(blocker, 'home'));
    const attempt = blocked.withLock(async () => 'never');
    await expect(attempt).rejects.toBeInstanceOf(InstanceRegistryError);
    await expect(attempt).rejects.toThrow(/could not be created/);
  });

  it('serializes read-modify-write cycles under the lock', async () => {
    const writers = Array.from({ length: 10 }, (_, i) =>
      store.withLock(async () => {
        const reg = await store.load();
        reg.instances[`/work/${i}`] = record(`inst-${i}`);
        await store.save(reg);
      }),
    );
    await Promise.all(writers);
    expect(Object.keys((await store.load()).instances)).toHaveLength(10);
  });
});

