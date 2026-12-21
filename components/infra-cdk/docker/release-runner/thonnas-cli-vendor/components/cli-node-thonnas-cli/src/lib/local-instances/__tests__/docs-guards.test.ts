/**
 * Guards for two statements in docs/local-instances.md that had no test (FEAT-016 phase 4, docs coverage rows 12 and 31):
 * the port manifest JSON schema describes what the reader accepts, and only the instance registry honors THONNAS_HOME.
 */
import Ajv2020 from 'ajv/dist/2020';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { Logger } from '../../logger';
import { readPortManifest, resetManifestWarnings } from '../manifest';

const SRC = path.resolve(__dirname, '..', '..', '..');
const SCHEMA = path.join(SRC, 'config', 'schemas', 'thonnas-port-manifest.schema.json');

describe('thonnas-port-manifest.schema.json matches the manifest reader', () => {
  let dir: string;
  let validate: (data: unknown) => boolean;

  beforeAll(async () => {
    const ajv = new Ajv2020({ strict: false, allErrors: true });
    validate = ajv.compile(await fs.readJson(SCHEMA)) as (data: unknown) => boolean;
  });

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-schema-'));
    resetManifestWarnings();
    jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await fs.remove(dir);
  });

  async function readerAccepts(manifest: unknown): Promise<boolean> {
    const file = path.join(dir, 'host-ports.json');
    await fs.writeJson(file, manifest);
    return (await readPortManifest({ componentKey: 'c', path: dir, portManifest: file })) !== null;
  }

  const valid: [string, unknown][] = [
    ['the example in the doc', {
      schema_version: 1,
      ports: [
        { key: 'API_HOST_PORT', default: 8080 },
        { key: 'DEBUG_PORT', default: 9229, bind: '127.0.0.1', label: 'api' },
        { key: 'LITERAL_DB_5432', default: 5432, remappable: false },
      ],
    }],
    ['an empty list', { schema_version: 1, ports: [] }],
    ['the highest and lowest ports', { schema_version: 1, ports: [{ key: 'A', default: 1 }, { key: 'B_1', default: 65535 }] }],
  ];

  const invalid: [string, unknown][] = [
    ['a wrong schema version', { schema_version: 2, ports: [] }],
    ['a lower-case key', { schema_version: 1, ports: [{ key: 'api_port', default: 80 }] }],
    ['a key that starts with a digit', { schema_version: 1, ports: [{ key: '1API', default: 80 }] }],
    ['a port above 65535', { schema_version: 1, ports: [{ key: 'A', default: 70000 }] }],
    ['port 0', { schema_version: 1, ports: [{ key: 'A', default: 0 }] }],
    ['a bind that is not an IPv4 address', { schema_version: 1, ports: [{ key: 'A', default: 80, bind: 'localhost' }] }],
    ['a bind with an octet above 255', { schema_version: 1, ports: [{ key: 'A', default: 80, bind: '300.1.1.1' }] }],
    ['a non-boolean remappable', { schema_version: 1, ports: [{ key: 'A', default: 80, remappable: 'no' }] }],
    ['a missing default', { schema_version: 1, ports: [{ key: 'A' }] }],
    ['a missing ports list', { schema_version: 1 }],
  ];

  it.each(valid)('both accept %s', async (_name, manifest) => {
    expect(validate(manifest)).toBe(true);
    expect(await readerAccepts(manifest)).toBe(true);
  });

  it.each(invalid)('both reject %s', async (_name, manifest) => {
    expect(validate(manifest)).toBe(false);
    expect(await readerAccepts(manifest)).toBe(false);
  });
});

describe('THONNAS_HOME scope', () => {
  function sourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'generated' ? [] : sourceFiles(full);
      return /\.ts$/.test(entry.name) && !/\.(test|spec)\.ts$/.test(entry.name) ? [full] : [];
    });
  }

  it('is read only by the instance registry code and the per-process cache key', () => {
    const using = sourceFiles(SRC)
      .filter((file) => fs.readFileSync(file, 'utf8').includes('THONNAS_HOME'))
      .map((file) => path.relative(SRC, file).replace(/\\/g, '/'))
      .sort();
    expect(using).toEqual(['lib/local-instances/home.ts', 'lib/thonnas-script-env.ts']);
  });

  it('is read through getThonnasHome only inside the local-instances module', () => {
    const using = sourceFiles(SRC)
      .filter((file) => /getThonnasHome\(/.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(SRC, file).replace(/\\/g, '/'))
      .sort();
    expect(using.every((file) => file.startsWith('lib/local-instances/'))).toBe(true);
  });
});

