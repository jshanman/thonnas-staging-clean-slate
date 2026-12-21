import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { discoverComponents } from '../../discovery';
import { Logger } from '../../logger';
import {
  discoverLocalInstanceComponents,
  mergeManifests,
  readPortManifest,
  resetManifestWarnings,
} from '../manifest';
import { MergedPortEntry } from '../types';

jest.mock('../../discovery');

const mockedDiscover = discoverComponents as unknown as jest.Mock;

function component(dir: string, localInstance?: Record<string, unknown>) {
  return {
    name: dir,
    version: '1.0.0',
    path: path.join('/proj/components', dir),
    packagePath: path.join('/proj/components', dir, 'thonnas-package.json'),
    package: { name: dir, version: '1.0.0', thonnas: { package_type: 'component', local_instance: localInstance } },
  };
}

describe('discoverLocalInstanceComponents', () => {
  beforeEach(() => mockedDiscover.mockReset());

  it('returns only components that declare thonnas.local_instance', async () => {
    mockedDiscover.mockResolvedValue([
      component('api-nest'),
      component('infra-docker', {
        status_hook: 'scripts/instance-status.sh',
        port_manifest: 'generated/host-ports.json',
        footprint_mb: 2048,
      }),
    ]);
    const result = await discoverLocalInstanceComponents('/proj');
    expect(result).toEqual([
      {
        componentKey: 'infra-docker',
        path: path.join('/proj/components', 'infra-docker'),
        statusHook: path.join('/proj/components', 'infra-docker', 'scripts/instance-status.sh'),
        portManifest: path.join('/proj/components', 'infra-docker', 'generated/host-ports.json'),
        footprintMb: 2048,
      },
    ]);
  });

  it('supports a declaration with only some fields', async () => {
    mockedDiscover.mockResolvedValue([component('x', { port_manifest: 'p.json' })]);
    const [item] = await discoverLocalInstanceComponents('/proj');
    expect(item.statusHook).toBeUndefined();
    expect(item.portManifest).toBe(path.join('/proj/components', 'x', 'p.json'));
  });

  it('returns an empty list when nothing declares the contract', async () => {
    mockedDiscover.mockResolvedValue([component('a'), component('b')]);
    expect(await discoverLocalInstanceComponents('/proj')).toEqual([]);
  });

  it('composes the shared component discovery with the project root', async () => {
    mockedDiscover.mockResolvedValue([]);
    await discoverLocalInstanceComponents('/proj');
    expect(mockedDiscover).toHaveBeenCalledWith('/proj');
  });
});

describe('readPortManifest', () => {
  let dir: string;
  let warn: jest.SpyInstance;
  const comp = (file: string) => ({ componentKey: 'infra-docker', path: dir, portManifest: file });

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-portmanifest-'));
    resetManifestWarnings();
    warn = jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    warn.mockRestore();
    await fs.remove(dir);
  });

  async function write(content: unknown): Promise<string> {
    const file = path.join(dir, 'host-ports.json');
    await fs.writeFile(file, typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
    return file;
  }

  it('reads a valid manifest and fills in defaults', async () => {
    const file = await write({
      schema_version: 1,
      ports: [
        { key: 'WEB_PORT', default: 8080 },
        { key: 'DBG_PORT', default: 9229, bind: '127.0.0.1', remappable: false, label: 'api' },
      ],
    });
    expect(await readPortManifest(comp(file))).toEqual([
      { key: 'WEB_PORT', default: 8080, bind: '0.0.0.0', label: undefined, remappable: true, component: 'infra-docker' },
      { key: 'DBG_PORT', default: 9229, bind: '127.0.0.1', label: 'api', remappable: false, component: 'infra-docker' },
    ]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('returns null without a declared manifest', async () => {
    expect(await readPortManifest({ componentKey: 'x', path: dir })).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    ['a missing file', undefined, /does not exist/],
    ['invalid JSON', '{ nope', /could not be read/],
    ['a wrong schema version', { schema_version: 2, ports: [] }, /schema_version 1/],
    ['no ports array', { schema_version: 1 }, /"ports" array/],
    ['a lower-case key', { schema_version: 1, ports: [{ key: 'web_port', default: 80 }] }, /upper-case/],
    ['a port out of range', { schema_version: 1, ports: [{ key: 'WEB', default: 70000 }] }, /1 to 65535/],
    ['a bad bind address', { schema_version: 1, ports: [{ key: 'WEB', default: 80, bind: 'localhost' }] }, /IPv4/],
    ['a non-boolean remappable', { schema_version: 1, ports: [{ key: 'WEB', default: 80, remappable: 'no' }] }, /true or false/],
    ['a duplicate key', { schema_version: 1, ports: [{ key: 'WEB', default: 80 }, { key: 'WEB', default: 81 }] }, /listed twice/],
  ])('warns once and returns null for %s', async (_name, content, message) => {
    const file = content === undefined ? path.join(dir, 'missing.json') : await write(content);
    expect(await readPortManifest(comp(file))).toBeNull();
    expect(await readPortManifest(comp(file))).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(message);
  });
});

describe('mergeManifests', () => {
  let warn: jest.SpyInstance;
  const e = (component: string, key: string, def: number): MergedPortEntry => ({
    key,
    default: def,
    bind: '0.0.0.0',
    remappable: true,
    component,
  });

  beforeEach(() => {
    resetManifestWarnings();
    warn = jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  it('combines components and keeps order', () => {
    expect(mergeManifests([[e('a', 'A', 1000)], [e('b', 'B', 2000)]]).map((x) => x.key)).toEqual(['A', 'B']);
  });

  it('treats the same key and default from two components as one entry', () => {
    expect(mergeManifests([[e('a', 'A', 1000)], [e('b', 'A', 1000)]])).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('keeps the first entry and warns when defaults differ', () => {
    const merged = mergeManifests([[e('a', 'A', 1000)], [e('b', 'A', 2000)]]);
    expect(merged).toEqual([e('a', 'A', 1000)]);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

