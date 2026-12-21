import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { Logger } from '../../logger';
import { checkFootprint, resetFootprintWarning } from '../footprint';
import { runStatusHook } from '../hooks';
import { discoverLocalInstanceComponents, mergeManifests, readPortManifest, resetManifestWarnings } from '../manifest';
import { isPortFree } from '../port-probe';
import { InstanceRegistryStore } from '../registry';
import { resetAllocationWarnings, resolveInstance } from '../resolve';

/**
 * FEAT-016 Phase 6 (US-9): one component installed several times. infra-docker writes one manifest key per install
 * and port (`<ALIAS>_<VAR>`); the CLI needs no code for it and treats each key as one more port. These tests pin that
 * contract with the real manifest reader and allocator, so a later change cannot quietly break it.
 *
 * @usecase LocalInstanceIsolation
 */
jest.mock('../hooks');
jest.mock('../port-probe');
jest.mock('../manifest', () => ({
  ...jest.requireActual('../manifest'),
  discoverLocalInstanceComponents: jest.fn(),
}));

const mockedHook = runStatusHook as unknown as jest.Mock;
const mockedProbe = isPortFree as unknown as jest.Mock;
const mockedDiscover = discoverLocalInstanceComponents as unknown as jest.Mock;
const actualDiscover = jest.requireActual('../manifest').discoverLocalInstanceComponents as typeof discoverLocalInstanceComponents;
const MB = 1024 * 1024;

const threeInstalls = [
  { key: 'REPEAT_WEB_PORT', default: 8080, label: 'repeat' },
  { key: 'REPEAT_DEBUG_PORT', default: 9229, label: 'repeat', bind: '127.0.0.1' },
  { key: 'ONE_REPEAT_WEB_PORT', default: 18081, label: 'repeat::one' },
  { key: 'ONE_REPEAT_DEBUG_PORT', default: 9230, label: 'repeat::one', bind: '127.0.0.1' },
  { key: 'TWO_REPEAT_WEB_PORT', default: 18082, label: 'repeat::two' },
  { key: 'TWO_REPEAT_DEBUG_PORT', default: 9231, label: 'repeat::two', bind: '127.0.0.1' },
  { key: 'REVERSE_PROXY_HOST_PORT', default: 80, label: 'infra-docker-reverse-proxy' },
];

describe('one component installed more than once', () => {
  let base: string;
  let home: string;
  let manifestFile: string;
  let warn: jest.SpyInstance;

  const makeRoot = async (name: string): Promise<string> => {
    const root = path.join(base, name);
    await fs.ensureDir(root);
    return root;
  };
  const writeManifest = (ports: unknown[]): Promise<void> => fs.writeJson(manifestFile, { schema_version: 1, ports });
  const opts = () => ({ mode: 'allocate' as const, home, env: {} as NodeJS.ProcessEnv, projectName: 'demo' });

  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-repeated-installs-'));
    home = path.join(base, 'home');
    manifestFile = path.join(base, 'host-ports.json');
    mockedHook.mockReset().mockResolvedValue('free');
    mockedProbe.mockReset().mockResolvedValue(true);
    mockedDiscover.mockReset().mockResolvedValue([{ componentKey: 'infra-docker', path: base, portManifest: manifestFile }]);
    resetManifestWarnings();
    resetAllocationWarnings();
    resetFootprintWarning();
    warn = jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    await writeManifest(threeInstalls);
  });

  afterEach(async () => {
    warn.mockRestore();
    await fs.remove(base);
  });

  it('reads the derived keys as separate entries and keeps them apart when merging', async () => {
    const entries = await readPortManifest({ componentKey: 'infra-docker', path: base, portManifest: manifestFile });
    expect(entries?.map((e) => e.key)).toEqual(threeInstalls.map((p) => p.key));
    const merged = mergeManifests([entries ?? []]);
    expect(merged).toHaveLength(threeInstalls.length);
    expect(merged.find((e) => e.key === 'ONE_REPEAT_DEBUG_PORT')?.bind).toBe('127.0.0.1');
    expect(warn).not.toHaveBeenCalled();
  });

  it('gives every install its own port in every checkout, all different from each other', async () => {
    const a = await resolveInstance(await makeRoot('a'), opts());
    const b = await resolveInstance(await makeRoot('b'), opts());
    expect(Object.keys(a?.ports ?? {})).toHaveLength(threeInstalls.length);
    expect(a?.ports).toMatchObject({ REPEAT_WEB_PORT: 8080, ONE_REPEAT_WEB_PORT: 18081, TWO_REPEAT_WEB_PORT: 18082 });
    const all = [...Object.values(a?.ports ?? {}), ...Object.values(b?.ports ?? {})];
    expect(new Set(all).size).toBe(all.length);
    expect(b?.ports?.ONE_REPEAT_WEB_PORT).toBe(18181);
  });

  it('forgets the keys of an install that was removed, and keeps the old keys when the manifest cannot be read', async () => {
    const root = await makeRoot('a');
    await resolveInstance(root, opts());
    await writeManifest(threeInstalls.filter((p) => !p.key.startsWith('TWO_')));
    const afterRemoval = await resolveInstance(root, opts());
    expect(Object.keys(afterRemoval?.ports ?? {})).not.toContain('TWO_REPEAT_WEB_PORT');
    expect(afterRemoval?.ports?.ONE_REPEAT_WEB_PORT).toBe(18081);

    await fs.writeFile(manifestFile, '{ not json');
    const unreadable = await resolveInstance(root, opts());
    expect(Object.keys(unreadable?.ports ?? {})).toContain('ONE_REPEAT_WEB_PORT');
    const registry = await new InstanceRegistryStore(home).load();
    expect(Object.values(registry.instances)[0].ports.ONE_REPEAT_WEB_PORT).toBe(18081);
  });

  it('keeps the ports of the other installs when one is added', async () => {
    const root = await makeRoot('a');
    await writeManifest(threeInstalls.filter((p) => !p.key.startsWith('TWO_')));
    const before = await resolveInstance(root, opts());
    await writeManifest(threeInstalls);
    const after = await resolveInstance(root, opts());
    expect(after?.ports).toMatchObject(before?.ports ?? {});
    expect(after?.ports?.TWO_REPEAT_WEB_PORT).toBe(18082);
  });

  it('counts the footprint of every install directory, not of the component once', async () => {
    const project = path.join(base, 'project');
    for (const dir of ['repeat', 'repeat-one', 'repeat-two']) {
      const dirPath = path.join(project, 'components', dir);
      await fs.ensureDir(dirPath);
      await fs.writeJson(path.join(dirPath, 'thonnas-package.json'), {
        name: `@demo/${dir}`,
        version: '1.0.0',
        description: 'fixture',
        thonnas: {
          package_type: 'component',
          key: 'repeat',
          ...(dir === 'repeat' ? {} : { alias: dir.replace('repeat-', '') }),
          local_instance: { footprint_mb: 700 },
        },
      });
    }
    const components = await actualDiscover(project);
    expect(components.map((c) => c.componentKey).sort()).toEqual(['repeat', 'repeat-one', 'repeat-two']);
    checkFootprint(components, 1000 * MB);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('2100 MB');
  });
});

