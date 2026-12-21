import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import {
  collectMissingLibPeers,
  listLockedLibEntries,
  wipeUnrecordedLibCopies,
} from '../lib-ci';
import type { ThonnasPackageLock } from '../thonnas-package-lock';
import { InstallationTracker } from '../installation-tracker';

describe('lib-ci helpers', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-lib-ci-'));
  });

  afterEach(async () => {
    await fs.remove(tempDir);
  });

  const lock: ThonnasPackageLock = {
    lockfileVersion: 1,
    name: 'demo',
    version: '1.0.0',
    packages: {
      '@thonnas/sdk-thonnas': {
        version: '1.2.3',
        package_type: 'lib',
        key: 'sdk-thonnas',
        direct: true,
        dependencies: { '@thonnas/api-nest': '^1.0.0' },
      },
      '@thonnas/api-nest': {
        version: '1.0.0',
        package_type: 'component',
        key: 'api-nest',
        direct: false,
      },
    },
  };

  it('lists only lib entries from the lock', () => {
    expect(listLockedLibEntries(lock)).toEqual([
      {
        name: '@thonnas/sdk-thonnas',
        version: '1.2.3',
        key: 'sdk-thonnas',
        package_type: 'lib',
      },
    ]);
  });

  it('reports missing component peers on disk', async () => {
    const tracker = new InstallationTracker(tempDir);
    const missing = await collectMissingLibPeers(tempDir, lock, tracker);
    expect(missing.map((peer) => peer.name)).toContain('@thonnas/api-nest');
  });

  it('wipes copied libs except keys recorded in lib-dev-links.json', async () => {
    const libsDir = path.join(tempDir, '.thonnas', 'libs');
    await fs.ensureDir(path.join(libsDir, 'copied-lib'));
    await fs.ensureDir(path.join(libsDir, 'linked-lib'));
    await fs.writeJson(path.join(tempDir, '.thonnas', 'lib-dev-links.json'), {
      schema_version: '1.0',
      lib_dev_links: {
        'linked-lib': {
          source: '/src',
          worktree_path: '.thonnas/worktrees/linked-lib',
          branch: 'b',
          package_root: '.',
          linked_path: '.thonnas/libs/linked-lib',
        },
      },
    });

    const removed = await wipeUnrecordedLibCopies(tempDir);
    expect(removed).toContain('copied-lib');
    expect(removed).not.toContain('linked-lib');
    expect(await fs.pathExists(path.join(libsDir, 'copied-lib'))).toBe(false);
    expect(await fs.pathExists(path.join(libsDir, 'linked-lib'))).toBe(true);
  });

  it('returns no removals when the libs directory is missing', async () => {
    await expect(wipeUnrecordedLibCopies(tempDir)).resolves.toEqual([]);
  });

  it('treats a lock dep with no package entry as a missing peer', async () => {
    const tracker = new InstallationTracker(tempDir);
    const incomplete: ThonnasPackageLock = {
      lockfileVersion: 1,
      name: 'demo',
      version: '1.0.0',
      packages: {
        '@thonnas/sdk-thonnas': {
          version: '1.2.3',
          package_type: 'lib',
          key: 'sdk-thonnas',
          direct: true,
          dependencies: { '@thonnas/ghost': '^1.0.0' },
        },
      },
    };
    const missing = await collectMissingLibPeers(tempDir, incomplete, tracker);
    expect(missing[0]).toMatchObject({ name: '@thonnas/ghost', package_type: 'unknown' });
  });

  it('accepts a component peer when the on-disk version matches', async () => {
    await fs.ensureDir(path.join(tempDir, 'components', 'api-nest'));
    await fs.writeJson(path.join(tempDir, 'components', 'api-nest', 'thonnas-package.json'), {
      name: '@thonnas/api-nest',
      version: '1.0.0',
    });
    const tracker = new InstallationTracker(tempDir);
    await expect(collectMissingLibPeers(tempDir, lock, tracker)).resolves.toEqual([]);
  });

  it('reports a component peer with the wrong version', async () => {
    await fs.ensureDir(path.join(tempDir, 'components', 'api-nest'));
    await fs.writeJson(path.join(tempDir, 'components', 'api-nest', 'thonnas-package.json'), {
      name: '@thonnas/api-nest',
      version: '9.9.9',
    });
    const tracker = new InstallationTracker(tempDir);
    const missing = await collectMissingLibPeers(tempDir, lock, tracker);
    expect(missing.map((peer) => peer.name)).toContain('@thonnas/api-nest');
  });

  it('accepts a module peer via the installation tracker or a matching component folder', async () => {
    const moduleLock: ThonnasPackageLock = {
      lockfileVersion: 1,
      name: 'demo',
      version: '1.0.0',
      packages: {
        '@thonnas/sdk-thonnas': {
          version: '1.0.0',
          package_type: 'lib',
          key: 'sdk-thonnas',
          direct: true,
          dependencies: { '@thonnas/tm-auth': '^2.0.0' },
        },
        '@thonnas/tm-auth': {
          version: '2.0.0',
          package_type: 'module',
          key: 'tm-auth',
          direct: false,
        },
      },
    };
    const tracker = new InstallationTracker(tempDir);
    jest.spyOn(tracker, 'isInstalled').mockResolvedValue(true);
    await expect(collectMissingLibPeers(tempDir, moduleLock, tracker)).resolves.toEqual([]);

    jest.spyOn(tracker, 'isInstalled').mockResolvedValue(false);
    await fs.ensureDir(path.join(tempDir, 'components', 'tm-auth'));
    await fs.writeJson(path.join(tempDir, 'components', 'tm-auth', 'thonnas-package.json'), {
      name: '@thonnas/tm-auth',
      version: '2.0.0',
    });
    await expect(collectMissingLibPeers(tempDir, moduleLock, tracker)).resolves.toEqual([]);
  });

  it('ignores lib-to-lib lock deps and reports a missing module peer', async () => {
    const mixed: ThonnasPackageLock = {
      lockfileVersion: 1,
      name: 'demo',
      version: '1.0.0',
      packages: {
        '@thonnas/sdk-thonnas': {
          version: '1.0.0',
          package_type: 'lib',
          key: 'sdk-thonnas',
          direct: true,
          dependencies: {
            '@thonnas/lib-helper': '^1.0.0',
            '@thonnas/tm-auth': '^1.0.0',
          },
        },
        '@thonnas/lib-helper': {
          version: '1.0.0',
          package_type: 'lib',
          key: 'lib-helper',
          direct: false,
        },
        '@thonnas/tm-auth': {
          version: '1.0.0',
          package_type: 'module',
          key: 'tm-auth',
          direct: false,
        },
      },
    };
    const tracker = new InstallationTracker(tempDir);
    jest.spyOn(tracker, 'isInstalled').mockResolvedValue(false);
    const missing = await collectMissingLibPeers(tempDir, mixed, tracker);
    expect(missing.map((peer) => peer.name)).toEqual(['@thonnas/tm-auth']);
  });
});

