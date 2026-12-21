import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  buildInstanceName,
  MAX_INSTANCE_NAME_LENGTH,
  normalizePath,
  normalizeRoot,
  pathHash,
  slugProject,
  validateInstanceName,
} from '../identity';

describe('normalizePath', () => {
  it('converts backslashes and trims trailing slashes', () => {
    expect(normalizePath('C:\\Code\\Proj\\', 'linux')).toBe('C:/Code/Proj');
  });

  it('lowercases on Windows so case variants are one identity', () => {
    expect(normalizePath('C:\\Code\\Proj', 'win32')).toBe(normalizePath('c:/code/proj/', 'win32'));
  });

  it('keeps case on POSIX', () => {
    expect(normalizePath('/Work/Proj', 'linux')).not.toBe(normalizePath('/work/proj', 'linux'));
  });

  it('keeps a drive root intact', () => {
    expect(normalizePath('C:\\', 'linux')).toBe('C:/');
  });
});

describe('normalizeRoot', () => {
  it('resolves symlinked paths to the real directory', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-id-'));
    const real = path.join(base, 'real');
    const link = path.join(base, 'link');
    fs.mkdirSync(real);
    try {
      fs.symlinkSync(real, link, 'junction');
    } catch {
      fs.rmSync(base, { recursive: true, force: true });
      return; // symlinks unavailable on this machine
    }
    expect(normalizeRoot(link)).toBe(normalizeRoot(real));
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('falls back to the resolved path when the directory does not exist', () => {
    const missing = path.join(os.tmpdir(), 'thonnas-id-missing-dir');
    expect(normalizeRoot(missing)).toBe(normalizePath(path.resolve(missing)));
  });
});

describe('slugProject', () => {
  it.each([
    ['thonnas-marketplace', 'thonnas-marketplace'],
    ['@Parfia/My App', 'parfia-my-app'],
    ['--weird--', 'weird'],
    ['', 'thonnas'],
    [undefined, 'thonnas'],
    ['_x', 'x'],
    ['!!!', 'thonnas'],
  ])('slugs %p to %p', (input, expected) => {
    expect(slugProject(input as string | undefined)).toBe(expected);
  });

  it('truncates to the maximum length', () => {
    expect(slugProject('a'.repeat(120)).length).toBe(MAX_INSTANCE_NAME_LENGTH);
  });
});

describe('buildInstanceName', () => {
  const rootA = '/work/a';
  const rootB = '/work/b';

  it('keeps the plain slug for the primary instance', () => {
    expect(buildInstanceName('thonnas-marketplace', rootA, true)).toBe('thonnas-marketplace');
  });

  it('appends a stable hash for non-primary instances', () => {
    const first = buildInstanceName('thonnas-marketplace', rootA, false);
    expect(first).toMatch(/^thonnas-marketplace-[0-9a-f]{6}$/);
    expect(buildInstanceName('thonnas-marketplace', rootA, false)).toBe(first);
  });

  it('gives different roots different names', () => {
    expect(buildInstanceName('p', rootA, false)).not.toBe(buildInstanceName('p', rootB, false));
  });

  it('never exceeds the maximum length even for long project names', () => {
    const name = buildInstanceName('x'.repeat(200), rootA, false, 12);
    expect(name.length).toBeLessThanOrEqual(MAX_INSTANCE_NAME_LENGTH);
    expect(name).toMatch(/^[a-z0-9][a-z0-9_-]*$/);
  });

  it('uses longer hashes when asked (collision fallback)', () => {
    expect(pathHash(rootA, 10)).toHaveLength(10);
    expect(buildInstanceName('p', rootA, false, 10)).toMatch(/-[0-9a-f]{10}$/);
  });
});

describe('validateInstanceName', () => {
  it('accepts compose-safe names', () => {
    expect(validateInstanceName(' my-app_2 ')).toBe('my-app_2');
  });

  it.each(['', 'Upper', '-lead', 'has space', 'a'.repeat(MAX_INSTANCE_NAME_LENGTH + 1), 'dot.name'])(
    'rejects %p',
    (bad) => {
      expect(() => validateInstanceName(bad)).toThrow(/Invalid THONNAS_INSTANCE/);
    },
  );
});

