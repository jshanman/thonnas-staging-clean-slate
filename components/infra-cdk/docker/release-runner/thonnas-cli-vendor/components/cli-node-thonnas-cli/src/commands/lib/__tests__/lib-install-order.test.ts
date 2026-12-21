jest.mock('../../../lib/package-loader');
jest.mock('../../../lib/installation-tracker');
jest.mock('../../../lib/version-resolver');
jest.mock('../../../lib/package-source-config', () => ({
  PackageSourceConfigManager: {
    getInstance: jest.fn(() => ({
      useLocalPackages: jest.fn(),
    })),
  },
}));
jest.mock('../../../lib/lib-installer');
jest.mock('../../../lib/lock-manager');
jest.mock('../../../lib/git-validator');
jest.mock('../../component/install', () => ({
  ComponentInstallCommand: jest.fn().mockImplementation(() => ({
    execute: jest.fn().mockResolvedValue(undefined),
  })),
}));
jest.mock('../../module/install', () => ({
  ModuleInstallCommand: jest.fn().mockImplementation(() => ({
    execute: jest.fn().mockResolvedValue(undefined),
  })),
}));
jest.mock('../../../lib/thonnas-package-lock', () => ({
  persistThonnasPackageLockAfterInstall: jest.fn().mockResolvedValue(undefined),
}));

import { LibInstallCommand } from '../install';
import { CommandBase } from '../../../lib/command-base';
import { PackageLoader } from '../../../lib/package-loader';
import { InstallationTracker } from '../../../lib/installation-tracker';
import { installLoadedLib } from '../../../lib/lib-installer';
import { persistThonnasPackageLockAfterInstall } from '../../../lib/thonnas-package-lock';
import { Logger } from '../../../lib/logger';
import { OutputFormatter } from '../../../lib/output-formatter';
import { PackageSourceConfigManager } from '../../../lib/package-source-config';

describe('LibInstallCommand — shared install-plan ordering reuse', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks').mockResolvedValue(undefined);
    jest.spyOn(CommandBase.prototype as any, 'cleanup').mockResolvedValue(undefined);
  });

  // @intent Build lightweight loaded-package fixtures for lib-only dependency graphs
  function loadedPackage(
    name: string,
    dependencies: Record<string, string> = {},
  ) {
    return {
      name,
      version: '1.0.0',
      metadata: {},
      manifest: {
        version: '1.0',
        package: name,
        package_version: '1.0.0',
        patches: [],
      },
      extractedPath: `/mock/extracted/${name.replace('@thonnas/', '')}`,
      thonnasPackage: {
        name,
        version: '1.0.0',
        dependencies,
        thonnas: {
          package_type: 'lib',
          key: name.replace('@thonnas/', ''),
          lib_type: 'sdk',
        },
      },
    };
  }

  it('preserves lib dependency install order when routed through the shared planner', async () => {
    const loadPackageMock = jest.fn(async (name: string) => {
      if (name === '@thonnas/sdk-thonnas') {
        return loadedPackage(name, {
          '@thonnas/lib-helper': '^1.0.0',
        });
      }
      return loadedPackage(name);
    });

    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);

    const recordInstallationMock = jest.fn().mockResolvedValue(undefined);
    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      recordInstallation: recordInstallationMock,
    }) as any);

    const { VersionResolver } = require('../../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockImplementation(
      async (...args: unknown[]) => args[1] as string,
    );

    (installLoadedLib as jest.Mock).mockImplementation(async (loaded: any) => ({
      name: loaded.name,
      version: loaded.version,
      key: loaded.name.replace('@thonnas/', ''),
      path: `/mock/libs/${loaded.name.replace('@thonnas/', '')}`,
    }));

    const command = new LibInstallCommand(
      {
        verbose: false,
        yes: true,
        quiet: true,
      } as any,
      ['@thonnas/sdk-thonnas@1.0.0'],
    );
    await command.execute();

    expect(recordInstallationMock.mock.calls.map(([payload]) => payload.name)).toEqual([
      '@thonnas/lib-helper',
      '@thonnas/sdk-thonnas',
    ]);
    expect(persistThonnasPackageLockAfterInstall).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'merge' }),
    );
  });

  it('installs declared root libs when no package argument is given', async () => {
    const fs = require('fs-extra');
    jest.spyOn(fs, 'pathExists').mockResolvedValue(true);
    jest.spyOn(fs, 'readJson').mockResolvedValue({
      dependencies: {
        '@thonnas/sdk-thonnas': '^1.0.0',
        '@thonnas/api-nest': '^1.0.0',
      },
    });

    const loadPackageMock = jest.fn(async (name: string) => {
      if (name === '@thonnas/api-nest') {
        return {
          ...loadedPackage(name),
          thonnasPackage: {
            name,
            version: '1.0.0',
            dependencies: {},
            thonnas: { package_type: 'component', key: 'api-nest' },
          },
        };
      }
      return loadedPackage(name);
    });
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);
    const recordInstallationMock = jest.fn().mockResolvedValue(undefined);
    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      recordInstallation: recordInstallationMock,
    }) as any);
    const { VersionResolver } = require('../../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockImplementation(
      async (...args: unknown[]) => args[1] as string,
    );
    (installLoadedLib as jest.Mock).mockImplementation(async (loaded: any) => ({
      name: loaded.name,
      version: loaded.version,
      key: loaded.name.replace('@thonnas/', ''),
      path: `/mock/libs/${loaded.name.replace('@thonnas/', '')}`,
    }));

    const command = new LibInstallCommand({ yes: true, quiet: true } as any, []);
    await command.execute();

    expect(recordInstallationMock.mock.calls.map(([payload]) => payload.name)).toEqual([
      '@thonnas/sdk-thonnas',
    ]);
  });

  it('rejects a named package that is not a lib', async () => {
    const loadPackageMock = jest.fn(async (name: string) => ({
      ...loadedPackage(name),
      thonnasPackage: {
        name,
        version: '1.0.0',
        dependencies: {},
        thonnas: { package_type: 'component', key: 'api-nest' },
      },
    }));
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);
    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      recordInstallation: jest.fn(),
    }) as any);
    const { VersionResolver } = require('../../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockResolvedValue('1.0.0');

    const command = new LibInstallCommand({ yes: true, quiet: true } as any, ['@thonnas/api-nest']);
    await expect(command.execute()).rejects.toThrow(/not a lib/);
  });

  it('installs nested component and module deps from a lib graph and skips dest-linked libs', async () => {
    const loadPackageMock = jest.fn(async (name: string) => {
      if (name === '@thonnas/sdk-thonnas') {
        return loadedPackage(name, {
          '@thonnas/api-nest': '^1.0.0',
          '@thonnas/tm-auth': '^1.0.0',
        });
      }
      if (name === '@thonnas/tm-auth') {
        return {
          ...loadedPackage(name),
          thonnasPackage: {
            name,
            version: '1.0.0',
            dependencies: {},
            thonnas: { package_type: 'module', key: 'tm-auth' },
          },
        };
      }
      return {
        ...loadedPackage(name),
        thonnasPackage: {
          name,
          version: '1.0.0',
          dependencies: {},
          thonnas: { package_type: 'component', key: 'api-nest' },
        },
      };
    });
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);
    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      recordInstallation: jest.fn().mockResolvedValue(undefined),
    }) as any);
    const { VersionResolver } = require('../../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockImplementation(
      async (...args: unknown[]) => args[1] as string,
    );
    (installLoadedLib as jest.Mock).mockResolvedValue({
      name: '@thonnas/sdk-thonnas',
      version: '1.0.0',
      key: 'sdk-thonnas',
      path: '/mock/libs/sdk-thonnas',
      skipped: true,
      skipReason: 'dest-linked',
    });

    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    const command = new LibInstallCommand({ yes: true, quiet: true, json: true } as any, [
      '@thonnas/sdk-thonnas@1.0.0',
    ]);
    await command.execute();
    const { ComponentInstallCommand } = require('../../component/install');
    const { ModuleInstallCommand } = require('../../module/install');
    expect(ComponentInstallCommand).toHaveBeenCalled();
    expect(ModuleInstallCommand).toHaveBeenCalled();
    const payload = JSON.parse(String(logSpy.mock.calls[0][0]));
    expect(payload.skipped).toContain('sdk-thonnas');
    expect(payload.components[0]).toContain('@thonnas/api-nest');
    expect(payload.modules[0]).toContain('@thonnas/tm-auth');
  });

  it('emits empty JSON when no-arg install finds no libs', async () => {
    const fsExtra = require('fs-extra');
    jest.spyOn(fsExtra, 'pathExists').mockResolvedValue(true);
    jest.spyOn(fsExtra, 'readJson').mockResolvedValue({ dependencies: {} });
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: jest.fn(),
    }) as any);
    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      recordInstallation: jest.fn(),
    }) as any);
    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    await new LibInstallCommand({ yes: true, json: true } as any, []).execute();
    expect(JSON.parse(String(logSpy.mock.calls[0][0]))).toMatchObject({ ok: true, count: 0 });
  });

  it('skips already-installed graph nodes', async () => {
    const loadPackageMock = jest.fn(async (name: string) => loadedPackage(name));
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);
    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(true),
      recordInstallation: jest.fn(),
    }) as any);
    const { VersionResolver } = require('../../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockResolvedValue('1.0.0');
    await new LibInstallCommand({ yes: true, quiet: true } as any, ['@thonnas/sdk-thonnas']).execute();
    expect(installLoadedLib).not.toHaveBeenCalled();
  });

  it('fails when the project manifest is missing and accepts useLocalPackages', async () => {
    const fsExtra = require('fs-extra');
    jest.spyOn(fsExtra, 'pathExists').mockResolvedValue(false);
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: jest.fn(),
    }) as any);
    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      recordInstallation: jest.fn(),
    }) as any);
    await expect(
      new LibInstallCommand({ yes: true, quiet: true } as any, []).execute(),
    ).rejects.toThrow(/thonnas-package.json/);
  });

  it('configures local package sources from a boolean or a path', () => {
    const useLocal = jest.fn();
    (PackageSourceConfigManager.getInstance as jest.Mock).mockReturnValue({
      useLocalPackages: useLocal,
    });

    new LibInstallCommand({ yes: true, json: true, useLocalPackages: true } as any, []);
    expect(useLocal).toHaveBeenCalledWith(undefined);

    new LibInstallCommand(
      { yes: true, json: true, useLocalPackages: '/tmp/local-pkgs' } as any,
      [],
    );
    expect(useLocal).toHaveBeenCalledWith('/tmp/local-pkgs');
  });

  it('prints a text success when no-arg install finds no libs', async () => {
    const fsExtra = require('fs-extra');
    jest.spyOn(fsExtra, 'pathExists').mockResolvedValue(true);
    jest.spyOn(fsExtra, 'readJson').mockResolvedValue({ name: 'demo' });
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: jest.fn(),
    }) as any);
    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      recordInstallation: jest.fn(),
    }) as any);
    jest.spyOn(OutputFormatter, 'success').mockImplementation(() => undefined);
    await new LibInstallCommand({ yes: true } as any, []).execute();
    expect(OutputFormatter.success).toHaveBeenCalledWith('No libs to install');
  });

  it('logs skipped dest-linked libs in text mode', async () => {
    const loadPackageMock = jest.fn(async (name: string) => {
      if (name === '@thonnas/sdk-thonnas') {
        return loadedPackage(name, {
          '@thonnas/api-nest': '^1.0.0',
          '@thonnas/tm-auth': '^1.0.0',
        });
      }
      if (name === '@thonnas/tm-auth') {
        return {
          ...loadedPackage(name),
          thonnasPackage: {
            name,
            version: '1.0.0',
            dependencies: {},
            thonnas: { package_type: 'module', key: 'tm-auth' },
          },
        };
      }
      return {
        ...loadedPackage(name),
        thonnasPackage: {
          name,
          version: '1.0.0',
          dependencies: {},
          thonnas: { package_type: 'component', key: 'api-nest' },
        },
      };
    });
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);
    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      recordInstallation: jest.fn().mockResolvedValue(undefined),
    }) as any);
    const { VersionResolver } = require('../../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockImplementation(
      async (...args: unknown[]) => args[1] as string,
    );
    (installLoadedLib as jest.Mock).mockResolvedValue({
      name: '@thonnas/sdk-thonnas',
      version: '1.0.0',
      key: 'sdk-thonnas',
      path: '/mock/libs/sdk-thonnas',
      skipped: true,
      skipReason: 'dest-linked',
    });
    jest.spyOn(Logger, 'info').mockImplementation(() => undefined);
    jest.spyOn(OutputFormatter, 'success').mockImplementation(() => undefined);
    await new LibInstallCommand({ yes: true } as any, ['@thonnas/sdk-thonnas@1.0.0']).execute();
    expect(Logger.info).toHaveBeenCalledWith(expect.stringMatching(/Skipped:.*sdk-thonnas/));
  });

  // @intent Guard against reintroducing the clean-tree requirement for lib installs
  it('does not require a clean git working tree (hooks run on dirty trees)', async () => {
    const preflightSpy = jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks');

    // @intent FEAT-017: a lib install without a package name installs the declared libs, so the old "Package name required" guard is gone; the clean-tree rule is checked with a named package
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: jest.fn(),
    }) as any);
    const { VersionResolver } = require('../../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockRejectedValue(new Error('stop'));
    const cmd2 = new LibInstallCommand({ quiet: true, yes: true } as any, ['@thonnas/sdk-thonnas@1.0.0']);
    await expect(cmd2.execute()).rejects.toThrow();

    expect(preflightSpy).toHaveBeenCalledWith({
      requiresCleanGit: false,
      requiresLock: true,
      checkNodeVersion: true,
    });
    const arg = preflightSpy.mock.calls[0][0] as Record<string, unknown>;
    expect(arg).not.toHaveProperty('allowInitOnlyDirty');
  });
});

