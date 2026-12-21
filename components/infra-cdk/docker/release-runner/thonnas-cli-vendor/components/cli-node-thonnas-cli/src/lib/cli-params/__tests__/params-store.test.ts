/**
 * @usecase MonetizationFeatureGate@1.0.0
 * @intent FEAT-005 T-8.3: the generic user-level params file keeps named sections for one registry, atomically (AC-9.1, AC-9.6)
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ParamsStore } from '../params-store';

jest.mock('../../logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const REGISTRY = 'https://market.example.test';
const OTHER = 'https://elsewhere.example.test';
const asText = (value: unknown): string | null => (typeof value === 'string' ? value : null);
let home: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'params-store-'));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));
const file = () => ParamsStore.getFilePath(home);

describe('ParamsStore', () => {
  it('lives in ~/.thonnas/params.json', () => {
    expect(ParamsStore.getFilePath('/home/x').replace(/\\/g, '/')).toBe('/home/x/.thonnas/params.json');
  });

  it('round trips a section', async () => {
    await ParamsStore.writeSection('gates', REGISTRY, 'on', home);
    expect(await ParamsStore.readSection('gates', REGISTRY, asText, home)).toBe('on');
  });

  it('keeps two sections side by side and replaces only the one written', async () => {
    await ParamsStore.writeSection('gates', REGISTRY, 'on', home);
    await ParamsStore.writeSection('other', REGISTRY, 'x', home);
    await ParamsStore.writeSection('gates', REGISTRY, 'off', home);
    expect(await ParamsStore.readSection('gates', REGISTRY, asText, home)).toBe('off');
    expect(await ParamsStore.readSection('other', REGISTRY, asText, home)).toBe('x');
  });

  it('a registry written with a trailing slash or capitals is the same registry', async () => {
    await ParamsStore.writeSection('gates', `${REGISTRY}/`, 'on', home);
    expect(await ParamsStore.readSection('gates', REGISTRY.toUpperCase(), asText, home)).toBe('on');
  });

  it('params of another registry are not read, and a write for the new registry drops them', async () => {
    await ParamsStore.writeSection('gates', REGISTRY, 'on', home);
    await ParamsStore.writeSection('other', REGISTRY, 'x', home);
    expect(await ParamsStore.readSection('gates', OTHER, asText, home)).toBeNull();
    await ParamsStore.writeSection('gates', OTHER, 'new', home);
    expect(await ParamsStore.readSection('other', REGISTRY, asText, home)).toBeNull();
    expect(await ParamsStore.readSection('other', OTHER, asText, home)).toBeNull();
    expect(await ParamsStore.readSection('gates', OTHER, asText, home)).toBe('new');
  });

  it('a missing, malformed or wrong-shaped file is nothing stored', async () => {
    expect(await ParamsStore.readSection('gates', REGISTRY, asText, home)).toBeNull();
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    for (const body of ['{ not json', '[]', '{"registryUrl":5,"sections":{}}', `{"registryUrl":"${REGISTRY}","sections":[]}`]) {
      fs.writeFileSync(file(), body);
      expect(await ParamsStore.readSection('gates', REGISTRY, asText, home)).toBeNull();
    }
  });

  it('a section the validator rejects is nothing stored', async () => {
    await ParamsStore.writeSection('gates', REGISTRY, { not: 'text' }, home);
    expect(await ParamsStore.readSection('gates', REGISTRY, asText, home)).toBeNull();
  });

  it('writes atomically: no temp file stays, and a write over a bad file works', async () => {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), '{ broken');
    await ParamsStore.writeSection('gates', REGISTRY, 'on', home);
    expect(fs.readdirSync(path.dirname(file()))).toEqual(['params.json']);
    expect(await ParamsStore.readSection('gates', REGISTRY, asText, home)).toBe('on');
  });

  it('a write that cannot happen never throws', async () => {
    const blocker = path.join(home, 'blocked');
    fs.writeFileSync(blocker, 'a file where a folder should be');
    await expect(ParamsStore.writeSection('gates', REGISTRY, 'on', blocker)).resolves.toBeUndefined();
  });

  it('removeSection drops one section and keeps the others, and is safe when there is none', async () => {
    await ParamsStore.writeSection('gates', REGISTRY, 'on', home);
    await ParamsStore.writeSection('other', REGISTRY, 'x', home);
    await ParamsStore.removeSection('gates', REGISTRY, home);
    expect(await ParamsStore.readSection('gates', REGISTRY, asText, home)).toBeNull();
    expect(await ParamsStore.readSection('other', REGISTRY, asText, home)).toBe('x');
    await expect(ParamsStore.removeSection('gates', REGISTRY, home)).resolves.toBeUndefined();
    await expect(ParamsStore.removeSection('gates', OTHER, home)).resolves.toBeUndefined();
    expect(await ParamsStore.readSection('other', REGISTRY, asText, home)).toBe('x');
    expect(fs.readdirSync(path.dirname(file()))).toEqual(['params.json']);
  });

  it('clear removes the whole file and is safe when there is none', async () => {
    await ParamsStore.writeSection('gates', REGISTRY, 'on', home);
    await ParamsStore.clear(home);
    expect(fs.existsSync(file())).toBe(false);
    await expect(ParamsStore.clear(home)).resolves.toBeUndefined();
  });
});

