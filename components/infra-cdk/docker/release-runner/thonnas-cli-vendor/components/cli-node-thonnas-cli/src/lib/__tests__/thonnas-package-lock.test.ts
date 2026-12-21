import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import {
  buildThonnasPackageLockFromGraph,
  getThonnasPackageLockPath,
  loadThonnasPackageLock,
  persistThonnasPackageLockAfterInstall,
  validateLockAgainstManifest,
  writeMergeThonnasPackageLock,
  writeReplaceThonnasPackageLock,
  lockKeyFromPackageName,
  type ThonnasPackageLock,
} from '../thonnas-package-lock';

describe('thonnas-package-lock', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-package-lock-'));
    await fs.writeJson(path.join(tempDir, 'thonnas-package.json'), {
      name: '@thonnas/test-project',
      version: '1.2.3',
      dependencies: {
        '@thonnas/api-nest': '^1.0.0',
      },
    });
  });

  afterEach(async () => {
    await fs.remove(tempDir);
  });

  function sampleLock(overrides: Partial<ThonnasPackageLock> = {}): ThonnasPackageLock {
    return {
      lockfileVersion: 1,
      name: '@thonnas/test-project',
      version: '1.2.3',
      packages: {
        '@thonnas/api-nest': {
          version: '1.0.0',
          package_type: 'component',
          key: 'api-nest',
          direct: true,
          dependencies: { '@thonnas/lib-helper': '^2.0.0' },
        },
        '@thonnas/lib-helper': {
          version: '2.0.0',
          package_type: 'lib',
          key: 'lib-helper',
          direct: false,
        },
      },
      ...overrides,
    };
  }

  it('returns null when the lock file is missing', async () => {
    await expect(loadThonnasPackageLock(tempDir)).resolves.toBeNull();
  });

  it('writes a replace lock atomically with sorted package keys', async () => {
    await writeReplaceThonnasPackageLock(tempDir, sampleLock());
    const lockPath = getThonnasPackageLockPath(tempDir);
    const raw = await fs.readFile(lockPath, 'utf8');
    const parsed = JSON.parse(raw) as ThonnasPackageLock;
    expect(Object.keys(parsed.packages)).toEqual(['@thonnas/api-nest', '@thonnas/lib-helper']);
    expect(raw).toContain('\n  "packages"');
    expect(raw.endsWith('\n')).toBe(true);
  });

  it('merges new packages without dropping unrelated existing entries', async () => {
    await writeReplaceThonnasPackageLock(tempDir, sampleLock());
    await writeMergeThonnasPackageLock(tempDir, {
      lockfileVersion: 1,
      name: '@thonnas/test-project',
      version: '1.2.3',
      packages: {
        '@thonnas/tm-auth': {
          version: '3.1.0',
          package_type: 'module',
          key: 'tm-auth',
          direct: true,
        },
      },
    });

    const lock = await loadThonnasPackageLock(tempDir);
    expect(lock?.packages['@thonnas/api-nest']?.version).toBe('1.0.0');
    expect(lock?.packages['@thonnas/tm-auth']?.version).toBe('3.1.0');
  });

  it('leaves the existing lock unchanged when the temp write fails', async () => {
    await writeReplaceThonnasPackageLock(tempDir, sampleLock());
    const { promises: nodeFs } = await import('fs');
    const writeFileSpy = jest.spyOn(nodeFs, 'writeFile').mockImplementationOnce(async () => {
      throw new Error('ENOSPC');
    });

    await expect(writeReplaceThonnasPackageLock(tempDir, sampleLock({
      packages: {
        '@thonnas/api-nest': {
          version: '9.9.9',
          package_type: 'component',
          key: 'api-nest',
          direct: true,
        },
      },
    }))).rejects.toThrow('ENOSPC');

    writeFileSpy.mockRestore();
    const lock = await loadThonnasPackageLock(tempDir);
    expect(lock?.packages['@thonnas/api-nest']?.version).toBe('1.0.0');
  });

  it('builds lock entries without inventing integrity when checksums are absent', () => {
    const lock = buildThonnasPackageLockFromGraph({
      name: '@thonnas/test-project',
      version: '1.2.3',
      graph: [
        {
          name: '@thonnas/sdk-thonnas',
          version: '4.0.0',
          packageType: 'lib',
          depth: 0,
          dependencies: { '@thonnas/lib-helper': '^1.0.0' },
          resolvedOneOf: { logger: '@thonnas/log-pino' },
        },
      ],
    });

    expect(lock.packages['@thonnas/sdk-thonnas']).toEqual({
      version: '4.0.0',
      package_type: 'lib',
      key: 'sdk-thonnas',
      direct: true,
      dependencies: { '@thonnas/lib-helper': '^1.0.0' },
      resolved_one_of: { logger: '@thonnas/log-pino' },
    });
    expect(lock.packages['@thonnas/sdk-thonnas'].integrity).toBeUndefined();
  });

  it('records integrity and resolved when the loader supplies them', () => {
    const lock = buildThonnasPackageLockFromGraph({
      name: 'proj',
      version: '1.0.0',
      graph: [
        {
          name: '@thonnas/api-nest',
          version: '1.0.0',
          packageType: 'component',
          depth: 0,
          integrity: 'sha512-abc',
          resolved: 'https://registry.example/@thonnas/api-nest/-/api-nest-1.0.0.tgz',
        },
      ],
    });
    expect(lock.packages['@thonnas/api-nest'].integrity).toBe('sha512-abc');
    expect(lock.packages['@thonnas/api-nest'].resolved).toContain('api-nest-1.0.0.tgz');
  });

  it('fails validation when a root dep is missing, the version mismatches, or a direct entry is undeclared', () => {
    const lock = sampleLock();
    expect(validateLockAgainstManifest(lock, {
      dependencies: { '@thonnas/api-nest': '^2.0.0' },
    }).valid).toBe(false);

    expect(validateLockAgainstManifest(lock, {
      dependencies: { '@thonnas/missing': '^1.0.0' },
    }).errors.some((error) => error.includes('@thonnas/missing'))).toBe(true);

    expect(validateLockAgainstManifest(lock, {
      dependencies: {},
    }).errors.some((error) => error.includes('direct'))).toBe(true);
  });

  it('accepts extra transitives and satisfying direct versions', () => {
    const result = validateLockAgainstManifest(sampleLock(), {
      dependencies: { '@thonnas/api-nest': '^1.0.0' },
    });
    expect(result).toEqual({ valid: true, errors: [] });
  });

  describe('dist-tag ranges and libs-only validation (lib ci)', () => {
    const mixedLock = (): ThonnasPackageLock => ({
      lockfileVersion: 1,
      name: 'p',
      version: '1.0.0',
      packages: {
        '@thonnas/some-lib': { version: '0.3.0-beta.32', package_type: 'lib', key: 'some-lib', direct: true },
        '@thonnas/some-component': { version: '0.1.30', package_type: 'component', key: 'some-component', direct: true },
        '@thonnas/undeclared-module': { version: '0.1.0', package_type: 'module', key: 'undeclared-module', direct: true },
      },
    });

    it('accepts any locked version for a dist-tag range such as latest', () => {
      const result = validateLockAgainstManifest(mixedLock(), {
        dependencies: { '@thonnas/some-lib': '^0.3.0-beta.27', '@thonnas/some-component': 'latest', '@thonnas/undeclared-module': 'latest' },
      });
      expect(result).toEqual({ valid: true, errors: [] });
    });

    it('with libsOnly ignores stale, missing and undeclared components and modules', () => {
      const result = validateLockAgainstManifest(
        mixedLock(),
        { dependencies: { '@thonnas/some-lib': '^0.3.0-beta.27', '@thonnas/some-component': '0.9.0', '@thonnas/not-in-lock': '^1.0.0' } },
        { libsOnly: true },
      );
      expect(result).toEqual({ valid: true, errors: [] });
    });

    it('with libsOnly still fails a lib that does not satisfy its range or is direct but undeclared', () => {
      const stale = validateLockAgainstManifest(mixedLock(), { dependencies: { '@thonnas/some-lib': '^0.4.0' } }, { libsOnly: true });
      expect(stale.errors.some((e) => e.includes('@thonnas/some-lib'))).toBe(true);
      const undeclared = validateLockAgainstManifest(mixedLock(), { dependencies: {} }, { libsOnly: true });
      expect(undeclared.errors).toEqual(['Lock marks @thonnas/some-lib as direct, but it is not declared on the root manifest.']);
    });

    it('without libsOnly still reports a stale component and a missing root dependency', () => {
      const result = validateLockAgainstManifest(mixedLock(), { dependencies: { '@thonnas/some-component': '0.9.0', '@thonnas/not-in-lock': '^1.0.0' } });
      expect(result.errors.some((e) => e.includes('@thonnas/some-component'))).toBe(true);
      expect(result.errors.some((e) => e.includes('@thonnas/not-in-lock'))).toBe(true);
    });
  });

  it('persists a replace lock from the graph and skips writes during dry-run', async () => {
    await persistThonnasPackageLockAfterInstall({
      projectRoot: tempDir,
      mode: 'replace',
      graph: [
        {
          name: '@thonnas/api-nest',
          version: '1.0.5',
          packageType: 'component',
          depth: 0,
        },
      ],
    });

    const written = await loadThonnasPackageLock(tempDir);
    expect(written?.name).toBe('@thonnas/test-project');
    expect(written?.packages['@thonnas/api-nest']?.version).toBe('1.0.5');

    await persistThonnasPackageLockAfterInstall({
      projectRoot: tempDir,
      mode: 'replace',
      dryRun: true,
      graph: [
        {
          name: '@thonnas/api-nest',
          version: '9.0.0',
          packageType: 'component',
          depth: 0,
        },
      ],
    });

    const afterDryRun = await loadThonnasPackageLock(tempDir);
    expect(afterDryRun?.packages['@thonnas/api-nest']?.version).toBe('1.0.5');
  });

  it('merges after install and uses empty name when the manifest is missing', async () => {
    await fs.remove(path.join(tempDir, 'thonnas-package.json'));
    await persistThonnasPackageLockAfterInstall({
      projectRoot: tempDir,
      mode: 'merge',
      graph: [
        {
          name: '@thonnas/sdk-thonnas',
          version: '1.0.0',
          packageType: 'lib',
          depth: 0,
        },
      ],
    });
    const lock = await loadThonnasPackageLock(tempDir);
    expect(lock?.name).toBe('');
    expect(lock?.packages['@thonnas/sdk-thonnas']?.version).toBe('1.0.0');

    await persistThonnasPackageLockAfterInstall({
      projectRoot: tempDir,
      mode: 'merge',
      graph: [
        {
          name: '@thonnas/lib-helper',
          version: '2.0.0',
          packageType: 'lib',
          depth: 1,
        },
      ],
    });
    const merged = await loadThonnasPackageLock(tempDir);
    expect(merged?.packages['@thonnas/sdk-thonnas']?.version).toBe('1.0.0');
    expect(merged?.packages['@thonnas/lib-helper']?.version).toBe('2.0.0');

    await writeMergeThonnasPackageLock(tempDir, {
      lockfileVersion: 1,
      name: '',
      version: '',
      packages: {},
    });
    expect((await loadThonnasPackageLock(tempDir))?.name).toBe('');
  });

  it('derives a lock key from the package name and omits empty dep maps', () => {
    expect(lockKeyFromPackageName('@thonnas/sdk-thonnas')).toBe('sdk-thonnas');
    expect(lockKeyFromPackageName('')).toBe('');
    const lock = buildThonnasPackageLockFromGraph({
      name: 'proj',
      version: '1.0.0',
      graph: [
        {
          name: '@thonnas/sdk-thonnas',
          version: '1.0.0',
          packageType: 'lib',
          depth: 0,
          dependencies: {},
          resolvedOneOf: {},
        },
      ],
    });
    expect(lock.packages['@thonnas/sdk-thonnas'].dependencies).toBeUndefined();
    expect(lock.packages['@thonnas/sdk-thonnas'].resolved_one_of).toBeUndefined();
    expect(
      buildThonnasPackageLockFromGraph({
        name: 'proj',
        version: '1.0.0',
        graph: [{ name: '@thonnas/sdk-thonnas', version: '1.0.0', packageType: 'lib', depth: 0, key: '' }],
      }).packages['@thonnas/sdk-thonnas'].key,
    ).toBe('sdk-thonnas');
    expect(validateLockAgainstManifest({ lockfileVersion: 1, name: 'p', version: '1', packages: {} }, {}).valid).toBe(
      true,
    );
  });

  it('defaults merged lock identity when both incoming and existing values are empty', async () => {
    await writeMergeThonnasPackageLock(tempDir, {
      lockfileVersion: 1,
      name: '',
      version: '',
      packages: {},
    });
    const lock = await loadThonnasPackageLock(tempDir);
    expect(lock?.name).toBe('');
    expect(lock?.version).toBe('0.0.0');
  });

  it('keeps an explicit graph key when one is provided', () => {
    const lock = buildThonnasPackageLockFromGraph({
      name: 'proj',
      version: '1.0.0',
      graph: [
        {
          name: '@thonnas/sdk-thonnas',
          version: '1.0.0',
          packageType: 'lib',
          depth: 0,
          key: 'custom-sdk',
        },
      ],
    });
    expect(lock.packages['@thonnas/sdk-thonnas'].key).toBe('custom-sdk');
  });
});

