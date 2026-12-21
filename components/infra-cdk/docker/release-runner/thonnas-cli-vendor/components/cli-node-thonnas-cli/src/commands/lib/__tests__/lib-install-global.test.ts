/**
 * LibInstallCommand global mode (FEAT-017 Phase 1): root, preflight, libs-only, paid gate, dry-run, JSON.
 */
import * as os from 'os';
import * as path from 'path';

jest.mock('../../../lib/package-loader');
jest.mock('../../../lib/installation-tracker');
jest.mock('../../../lib/version-resolver');
jest.mock('../../../lib/package-source-config', () => ({
  PackageSourceConfigManager: {
    getInstance: jest.fn(() => ({
      useLocalPackages: jest.fn(),
      isRemote: jest.fn(() => false),
      getRegistryUrl: jest.fn(() => 'https://registry.example.test'),
    })),
  },
}));
jest.mock('../../../lib/lib-installer');
jest.mock('../../../lib/lock-manager');
jest.mock('../../../lib/git-validator');
jest.mock('../../../lib/discover-cache', () => ({
  clearDiscoverCache: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../component/install', () => ({
  ComponentInstallCommand: jest.fn().mockImplementation(() => ({ execute: jest.fn() })),
}));
jest.mock('../../module/install', () => ({
  ModuleInstallCommand: jest.fn().mockImplementation(() => ({ execute: jest.fn() })),
}));
jest.mock('../../../lib/thonnas-package-lock', () => ({
  persistThonnasPackageLockAfterInstall: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../../lib/project-link/paid-install-gate', () => ({
  PaidInstallGate: jest.fn(),
}));

import { LibInstallCommand } from '../install';
import { LockManager } from '../../../lib/lock-manager';
import { GitValidator } from '../../../lib/git-validator';
import { PackageLoader } from '../../../lib/package-loader';
import { InstallationTracker } from '../../../lib/installation-tracker';
import { installLoadedLib } from '../../../lib/lib-installer';
import { clearDiscoverCache } from '../../../lib/discover-cache';
import { persistThonnasPackageLockAfterInstall } from '../../../lib/thonnas-package-lock';
import { PackageSourceConfigManager } from '../../../lib/package-source-config';
import { PaidInstallGate } from '../../../lib/project-link/paid-install-gate';

const mockedLock = LockManager as jest.Mocked<typeof LockManager>;
const mockedGit = GitValidator as jest.Mocked<typeof GitValidator>;

describe('LibInstallCommand global mode', () => {
  const globalRoot = path.join(os.tmpdir(), 'thonnas-global-install-test');
  let savedGlobalHome: string | undefined;
  let logSpy: jest.SpyInstance;

  function loaded(name: string, type: 'lib' | 'component' = 'lib', dependencies: Record<string, string> = {}) {
    return {
      name,
      version: '1.0.0',
      metadata: {},
      manifest: { version: '1.0', package: name, package_version: '1.0.0', patches: [] },
      extractedPath: `/mock/extracted/${name}`,
      thonnasPackage: {
        name,
        version: '1.0.0',
        dependencies,
        thonnas: { package_type: type, key: name.replace('@thonnas/', '') },
      },
    };
  }

  function wireLoader(packages: Record<string, ReturnType<typeof loaded>>) {
    const loadPackage = jest.fn(async (name: string) => packages[name]);
    (PackageLoader as unknown as jest.Mock).mockImplementation(() => ({ loadPackage }));
    return loadPackage;
  }

  function wireTracker() {
    const recordInstallation = jest.fn().mockResolvedValue(undefined);
    const getInstalled = jest.fn().mockResolvedValue(null);
    (InstallationTracker as unknown as jest.Mock).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      getInstalled,
      recordInstallation,
    }));
    return { recordInstallation, getInstalled };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    savedGlobalHome = process.env.THONNAS_GLOBAL_HOME;
    process.env.THONNAS_GLOBAL_HOME = globalRoot;
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    mockedLock.acquireLock.mockResolvedValue(undefined);
    const { VersionResolver } = require('../../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockImplementation(
      async (...args: unknown[]) => args[1] as string,
    );
    (installLoadedLib as jest.Mock).mockImplementation(async (pkg: any) => ({
      name: pkg.name,
      version: pkg.version,
      key: pkg.name.replace('@thonnas/', ''),
      path: path.join(globalRoot, '.thonnas', 'libs', pkg.name.replace('@thonnas/', '')),
    }));
  });

  afterEach(() => {
    logSpy.mockRestore();
    if (savedGlobalHome === undefined) delete process.env.THONNAS_GLOBAL_HOME;
    else process.env.THONNAS_GLOBAL_HOME = savedGlobalHome;
  });

  it('installs under the global root, ignoring options.projectRoot, with a global lock and no git checks', async () => {
    wireLoader({ '@thonnas/sdk': loaded('@thonnas/sdk') });
    wireTracker();

    const command = new LibInstallCommand(
      { global: true, quiet: true, projectRoot: '/some/project' } as any,
      ['@thonnas/sdk@1.0.0'],
    );
    await command.execute();

    expect(installLoadedLib).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        projectRoot: path.resolve(globalRoot),
        updateRootDependency: false,
        global: true,
      }),
    );
    expect(mockedLock.acquireLock).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ root: path.resolve(globalRoot), waitMs: 30000 }),
    );
    expect(mockedGit.ensureGitRepository).not.toHaveBeenCalled();
    expect(mockedGit.ensureCleanWorkingDirectory).not.toHaveBeenCalled();
    expect(persistThonnasPackageLockAfterInstall).not.toHaveBeenCalled();
    expect(clearDiscoverCache).toHaveBeenCalledWith(path.resolve(globalRoot));
  });

  it('records requested libs as direct and dependencies as not direct', async () => {
    wireLoader({
      '@thonnas/sdk': loaded('@thonnas/sdk', 'lib', { '@thonnas/helper': '^1.0.0' }),
      '@thonnas/helper': loaded('@thonnas/helper'),
    });
    const { recordInstallation } = wireTracker();

    await new LibInstallCommand({ global: true, quiet: true } as any, ['@thonnas/sdk@1.0.0']).execute();

    const byName = Object.fromEntries(recordInstallation.mock.calls.map(([p]) => [p.name, p.direct]));
    expect(byName).toEqual({ '@thonnas/helper': false, '@thonnas/sdk': true });
  });

  it('rejects a component before installing anything', async () => {
    wireLoader({ '@thonnas/comp': loaded('@thonnas/comp', 'component') });
    wireTracker();

    await expect(
      new LibInstallCommand({ global: true, quiet: true } as any, ['@thonnas/comp@1.0.0']).execute(),
    ).rejects.toThrow(/Only libs can be installed globally/);
    expect(installLoadedLib).not.toHaveBeenCalled();
  });

  it('rejects a non-lib in the dependency graph before installing any lib', async () => {
    wireLoader({
      '@thonnas/sdk': loaded('@thonnas/sdk', 'lib', { '@thonnas/comp': '^1.0.0' }),
      '@thonnas/comp': loaded('@thonnas/comp', 'component'),
    });
    wireTracker();

    await expect(
      new LibInstallCommand({ global: true, quiet: true } as any, ['@thonnas/sdk@1.0.0']).execute(),
    ).rejects.toThrow(/@thonnas\/comp.*component/);
    expect(installLoadedLib).not.toHaveBeenCalled();
  });

  it('errors without a package name', async () => {
    wireLoader({});
    wireTracker();
    await expect(new LibInstallCommand({ global: true, quiet: true } as any, []).execute()).rejects.toThrow(
      /Name a lib to install globally/,
    );
  });

  it('dry-run installs and records nothing, and --json reports the plan', async () => {
    wireLoader({ '@thonnas/sdk': loaded('@thonnas/sdk') });
    const { recordInstallation } = wireTracker();

    await new LibInstallCommand(
      { global: true, dryRun: true, json: true } as any,
      ['@thonnas/sdk@1.0.0'],
    ).execute();

    expect(installLoadedLib).not.toHaveBeenCalled();
    expect(recordInstallation).not.toHaveBeenCalled();
    expect(clearDiscoverCache).not.toHaveBeenCalled();
    const payload = JSON.parse(logSpy.mock.calls[0][0]);
    expect(payload).toMatchObject({ ok: true, dryRun: true, scope: 'global', count: 1 });
    expect(payload.libs).toEqual([{ name: '@thonnas/sdk', version: '1.0.0' }]);
  });

  it('--json success output carries scope and home', async () => {
    wireLoader({ '@thonnas/sdk': loaded('@thonnas/sdk') });
    wireTracker();

    await new LibInstallCommand({ global: true, json: true } as any, ['@thonnas/sdk@1.0.0']).execute();

    const payload = JSON.parse(logSpy.mock.calls[0][0]);
    expect(payload).toMatchObject({ ok: true, scope: 'global', count: 1 });
    expect(payload.home).toBe(path.join(path.resolve(globalRoot), '.thonnas'));
  });

  it('refuses under NODE_ENV=test when no global home override is set', async () => {
    delete process.env.THONNAS_GLOBAL_HOME;
    wireLoader({});
    wireTracker();
    await expect(
      new LibInstallCommand({ global: true, quiet: true } as any, ['@thonnas/sdk@1.0.0']).execute(),
    ).rejects.toThrow(/Refusing to touch the real home/);
  });

  describe('paid-package gate (remote source)', () => {
    function useRemoteSource() {
      (PackageSourceConfigManager.getInstance as jest.Mock).mockReturnValue({
        useLocalPackages: jest.fn(),
        isRemote: () => true,
        getRegistryUrl: () => 'https://registry.example.test',
      });
    }

    afterEach(() => {
      (PackageSourceConfigManager.getInstance as jest.Mock).mockReturnValue({
        useLocalPackages: jest.fn(),
        isRemote: () => false,
        getRegistryUrl: () => 'https://registry.example.test',
      });
    });

    it('passes a download guard that refuses a paid package', async () => {
      useRemoteSource();
      const classify = jest.fn().mockResolvedValue({ kind: 'paid', monetizationType: 'one_time_install' });
      (PaidInstallGate as unknown as jest.Mock).mockImplementation(() => ({ classify }));
      wireLoader({});
      wireTracker();

      new LibInstallCommand({ global: true, quiet: true } as any, ['@thonnas/sdk@1.0.0']);

      const guard = (PackageLoader as unknown as jest.Mock).mock.calls.at(-1)?.[2];
      expect(typeof guard).toBe('function');
      await expect(guard('@thonnas/sdk', '1.0.0')).rejects.toThrow(/paid package.*linked project/);
    });

    it('lets a free package (and an unreachable marketplace) through', async () => {
      useRemoteSource();
      const classify = jest
        .fn()
        .mockResolvedValueOnce({ kind: 'free', monetizationType: 'free' })
        .mockResolvedValueOnce({ kind: 'unknown', monetizationType: null });
      (PaidInstallGate as unknown as jest.Mock).mockImplementation(() => ({ classify }));
      wireLoader({});
      wireTracker();

      new LibInstallCommand({ global: true, quiet: true } as any, ['@thonnas/sdk@1.0.0']);

      const guard = (PackageLoader as unknown as jest.Mock).mock.calls.at(-1)?.[2];
      await expect(guard('@thonnas/sdk', '1.0.0')).resolves.toBeUndefined();
      await expect(guard('@thonnas/other', '1.0.0')).resolves.toBeUndefined();
    });

    it('installs no guard for a local source', () => {
      wireLoader({});
      wireTracker();
      new LibInstallCommand({ global: true, quiet: true } as any, ['@thonnas/sdk@1.0.0']);
      expect((PackageLoader as unknown as jest.Mock).mock.calls.at(-1)?.[2]).toBeUndefined();
    });
  });
});

