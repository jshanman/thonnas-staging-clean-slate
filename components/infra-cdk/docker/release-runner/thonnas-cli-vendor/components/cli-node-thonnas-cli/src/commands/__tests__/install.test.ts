/**
 * InstallCommand tests — package argument delegation and output (T-7.9)
 */

jest.mock('fs-extra');
jest.mock('../../lib/package-loader');
jest.mock('../../lib/installation-tracker');
jest.mock('../../lib/patch-applier');
jest.mock('../../lib/file-operations');
jest.mock('../../lib/version-resolver');
jest.mock('../../lib/package-source-config');
jest.mock('../../lib/lock-manager');
jest.mock('../../lib/git-validator');
jest.mock('../../lib/lib-installer');
jest.mock('../../lib/thonnas-package-lock', () => ({
  persistThonnasPackageLockAfterInstall: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('inquirer');

const mockRunAiRulesync = jest.fn().mockResolvedValue({
  aggregation: { sources: [], warnings: [] },
  rulesync: {},
});

jest.mock('../../lib/ai-sync/rulesync-runner', () => ({
  runAiRulesync: mockRunAiRulesync,
}));

import { InstallCommand } from '../install';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { CommandBase } from '../../lib/command-base';
import { PackageLoader } from '../../lib/package-loader';
import { InstallationTracker } from '../../lib/installation-tracker';
import { persistThonnasPackageLockAfterInstall } from '../../lib/thonnas-package-lock';

const persistLockMock = persistThonnasPackageLockAfterInstall as jest.MockedFunction<
  typeof persistThonnasPackageLockAfterInstall
>;
import { installLoadedLib } from '../../lib/lib-installer';
import { Logger } from '../../lib/logger';

jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks').mockResolvedValue(undefined);
jest.spyOn(CommandBase.prototype as any, 'cleanup').mockResolvedValue(undefined);

describe('InstallCommand — --json/--quiet output (AC-PM-2.1)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRunAiRulesync.mockClear();
    jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks').mockResolvedValue(undefined);
    jest.spyOn(CommandBase.prototype as any, 'cleanup').mockResolvedValue(undefined);
  });

  it('fails on missing thonnas-package.json', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(false);

    const cmd = new InstallCommand({ verbose: false });

    await expect(cmd.execute()).rejects.toThrow(/thonnas-package.json/);
  });

  it('reads thonnas-package.json from options.projectRoot', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(false);
    const projectRoot = path.join(os.tmpdir(), 'thonnas-install-explicit-root');
    const cmd = new InstallCommand({ verbose: false, projectRoot });

    await expect(cmd.execute()).rejects.toThrow(/thonnas-package.json/);
    expect(fs.pathExists).toHaveBeenCalledWith(path.join(projectRoot, 'thonnas-package.json'));
  });

  it('outputs JSON for zero-dependency project when --json is set', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      dependencies: {},
    });

    const consoleSpy = jest.spyOn(console, 'log').mockImplementation();

    const cmd = new InstallCommand({ verbose: false, json: true } as any);
    await cmd.execute();

    const output = consoleSpy.mock.calls.find(
      (call) => typeof call[0] === 'string' && call[0].includes('"ok":true')
    );
    expect(output).toBeDefined();
    const parsed = JSON.parse(output![0]);
    expect(parsed).toEqual({ ok: true, installed: [], count: 0 });
    expect(mockRunAiRulesync).not.toHaveBeenCalled();

    consoleSpy.mockRestore();
  });

  it('emits exactly one JSON line on success when --json (no extra output)', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      dependencies: {},
    });

    const consoleSpy = jest.spyOn(console, 'log').mockImplementation();

    const cmd = new InstallCommand({ verbose: false, json: true } as any);
    await cmd.execute();

    const jsonCalls = consoleSpy.mock.calls.filter(
      (call) => typeof call[0] === 'string' && (call[0].includes('"ok":true') || call[0].startsWith('{'))
    );
    expect(jsonCalls.length).toBe(1);
    const parsed = JSON.parse(jsonCalls[0][0]);
    expect(parsed.ok).toBe(true);

    consoleSpy.mockRestore();
  });
});

describe('InstallCommand — dependencies from root only', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRunAiRulesync.mockClear();
    jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks').mockResolvedValue(undefined);
    jest.spyOn(CommandBase.prototype as any, 'cleanup').mockResolvedValue(undefined);
  });

  it('ignores thonnas.dependencies and thonnas.dependencies-one-of (reads only from file root)', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      version: '1.0.0',
      dependencies: { '@thonnas/only-root-dep': '^1.0.0' },
    });

    const loadPackageMock = jest.fn().mockResolvedValue({
      name: '@thonnas/only-root-dep',
      version: '1.0.0',
      metadata: {},
      manifest: { version: '1.0', package: '@thonnas/only-root-dep', package_version: '1.0.0', patches: [] },
      extractedPath: '/mock/extracted',
      thonnasPackage: {
        name: '@thonnas/only-root-dep',
        version: '1.0.0',
        dependencies: {}, // root: no deps
        thonnas: {
          dependencies: { '@thonnas/ignored-transitive': '1.0.0' },
          'dependencies-one-of': { storage: ['@thonnas/storage-a'] },
        },
      },
    });
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);

    jest.spyOn(InstallationTracker.prototype, 'isInstalled').mockResolvedValue(false);
    jest.spyOn(InstallationTracker.prototype, 'getInstalled').mockResolvedValue(null);
    jest.spyOn(InstallationTracker.prototype, 'recordInstallation').mockResolvedValue();

    const { PatchApplier } = require('../../lib/patch-applier');
    jest.spyOn(PatchApplier.prototype, 'applyPatches').mockResolvedValue([]);
    const { FileOperations } = require('../../lib/file-operations');
    jest.spyOn(FileOperations.prototype, 'readFile').mockResolvedValue('# intent\n');
    const { VersionResolver } = require('../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockResolvedValue('1.0.0');

    const cmd = new InstallCommand({ verbose: false, yes: true });
    await cmd.execute();

    // Root dep is loaded; transitive under thonnas.dependencies must be ignored (never loaded)
    expect(loadPackageMock).toHaveBeenCalledWith('@thonnas/only-root-dep', '1.0.0');
    expect(loadPackageMock).not.toHaveBeenCalledWith('@thonnas/ignored-transitive', expect.any(String));
  });

  it('routes lib packages to .thonnas/libs install strategy without applying patches', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      version: '1.0.0',
      dependencies: { '@thonnas/sdk-thonnas': '^1.0.0' },
    });

    const loadedLib = {
      name: '@thonnas/sdk-thonnas',
      version: '1.0.0',
      metadata: {},
      manifest: { version: '1.0', package: '@thonnas/sdk-thonnas', package_version: '1.0.0', patches: [] },
      extractedPath: '/mock/extracted/sdk-thonnas',
      thonnasPackage: {
        name: '@thonnas/sdk-thonnas',
        version: '1.0.0',
        dependencies: {},
        thonnas: {
          package_type: 'lib',
          key: 'sdk-thonnas',
          lib_type: 'sdk',
        },
      },
    };
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: jest.fn().mockResolvedValue(loadedLib),
    }) as any);

    jest.spyOn(InstallationTracker.prototype, 'isInstalled').mockResolvedValue(false);
    jest.spyOn(InstallationTracker.prototype, 'getInstalled').mockResolvedValue(null);
    jest.spyOn(InstallationTracker.prototype, 'recordInstallation').mockResolvedValue();
    const { VersionResolver } = require('../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockResolvedValue('1.0.0');
    (installLoadedLib as jest.Mock).mockResolvedValue({
      name: '@thonnas/sdk-thonnas',
      version: '1.0.0',
      key: 'sdk-thonnas',
      path: '/project/.thonnas/libs/sdk-thonnas',
    });

    const { PatchApplier } = require('../../lib/patch-applier');
    const applySpy = jest.spyOn(PatchApplier.prototype, 'applyPatches').mockResolvedValue([]);

    const cmd = new InstallCommand({ verbose: false, yes: true, quiet: true });
    await cmd.execute();

    expect(installLoadedLib).toHaveBeenCalledWith(
      loadedLib,
      expect.objectContaining({ updateRootDependency: false }),
    );
    expect(applySpy).not.toHaveBeenCalled();
  });

  it('installs component, module, and one-of dependencies declared by lib packages', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      version: '1.0.0',
      dependencies: { '@thonnas/sdk-thonnas': '^1.0.0' },
    });

    const loadedLib = {
      name: '@thonnas/sdk-thonnas',
      version: '1.0.0',
      metadata: {},
      manifest: { version: '1.0', package: '@thonnas/sdk-thonnas', package_version: '1.0.0', patches: [] },
      extractedPath: '/mock/extracted/sdk-thonnas',
      thonnasPackage: {
        name: '@thonnas/sdk-thonnas',
        version: '1.0.0',
        dependencies: {
          '@thonnas/lib-helper': '^1.0.0',
          '@thonnas/api-nest': '^1.0.0',
          '@thonnas/tm-health': '^1.0.0',
        },
        'dependencies-one-of': {
          storage: ['@thonnas/storage-a', '@thonnas/storage-b'],
        },
        thonnas: { package_type: 'lib', key: 'sdk-thonnas' },
      },
    };
    const loadedLibHelper = {
      name: '@thonnas/lib-helper',
      version: '1.0.0',
      metadata: {},
      manifest: { version: '1.0', package: '@thonnas/lib-helper', package_version: '1.0.0', patches: [] },
      extractedPath: '/mock/extracted/lib-helper',
      thonnasPackage: {
        name: '@thonnas/lib-helper',
        version: '1.0.0',
        dependencies: {},
        thonnas: { package_type: 'lib', key: 'lib-helper' },
      },
    };
    const loadedComponent = {
      name: '@thonnas/api-nest',
      version: '1.0.0',
      metadata: {},
      manifest: { version: '1.0', package: '@thonnas/api-nest', package_version: '1.0.0', patches: [] },
      extractedPath: '/mock/extracted/api-nest',
      thonnasPackage: {
        name: '@thonnas/api-nest',
        version: '1.0.0',
        dependencies: {},
        thonnas: { package_type: 'component', key: 'api-nest' },
      },
    };
    const loadedModule = {
      name: '@thonnas/tm-health',
      version: '1.0.0',
      metadata: {},
      manifest: { version: '1.0', package: '@thonnas/tm-health', package_version: '1.0.0', patches: [] },
      extractedPath: '/mock/extracted/tm-health',
      thonnasPackage: {
        name: '@thonnas/tm-health',
        version: '1.0.0',
        dependencies: {},
        thonnas: { package_type: 'module', key: 'tm-health' },
      },
    };

    const loadedStorageA = {
      name: '@thonnas/storage-a',
      version: '1.0.0',
      metadata: {},
      manifest: { version: '1.0', package: '@thonnas/storage-a', package_version: '1.0.0', patches: [] },
      extractedPath: '/mock/extracted/storage-a',
      thonnasPackage: {
        name: '@thonnas/storage-a',
        version: '1.0.0',
        dependencies: {},
        thonnas: { package_type: 'component', key: 'storage-a' },
      },
    };

    const loadPackageMock = jest.fn(async (name: string) => {
      if (name === '@thonnas/sdk-thonnas') return loadedLib;
      if (name === '@thonnas/lib-helper') return loadedLibHelper;
      if (name === '@thonnas/api-nest') return loadedComponent;
      if (name === '@thonnas/tm-health') return loadedModule;
      if (name === '@thonnas/storage-a') return loadedStorageA;
      throw new Error(`Unexpected package ${name}`);
    });
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);

    jest.spyOn(InstallationTracker.prototype, 'isInstalled').mockResolvedValue(false);
    jest.spyOn(InstallationTracker.prototype, 'getInstalled').mockResolvedValue(null);
    jest.spyOn(InstallationTracker.prototype, 'recordInstallation').mockResolvedValue();
    jest.spyOn(InstallationTracker.prototype, 'findInstalledOption').mockResolvedValue(null);
    const { VersionResolver } = require('../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockResolvedValue('1.0.0');
    (installLoadedLib as jest.Mock).mockImplementation(async (loaded: any) => ({
      name: loaded.name,
      version: loaded.version,
      key: loaded.thonnasPackage.thonnas.key,
      path: `/project/.thonnas/libs/${loaded.thonnasPackage.thonnas.key}`,
    }));
    const { PatchApplier } = require('../../lib/patch-applier');
    jest.spyOn(PatchApplier.prototype, 'applyPatches').mockResolvedValue([]);
    const { FileOperations } = require('../../lib/file-operations');
    jest.spyOn(FileOperations.prototype, 'readFile').mockResolvedValue('');

    const cmd = new InstallCommand({ verbose: false, yes: true, quiet: true });
    await cmd.execute();

    const libNames = (installLoadedLib as jest.Mock).mock.calls.map((call) => call[0].name);
    expect(libNames).toEqual(['@thonnas/lib-helper', '@thonnas/sdk-thonnas']);
    expect(loadPackageMock).toHaveBeenCalledWith('@thonnas/api-nest', expect.any(String));
    expect(loadPackageMock).toHaveBeenCalledWith('@thonnas/tm-health', expect.any(String));
    expect(loadPackageMock).toHaveBeenCalledWith('@thonnas/storage-a', expect.any(String));
    expect(PatchApplier.prototype.applyPatches).toHaveBeenCalled();
  });

  it('runs AI sync when all dependencies are already installed', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      version: '1.0.0',
      dependencies: { '@thonnas/already-installed': '^1.0.0' },
    });

    const { VersionResolver } = require('../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockResolvedValue('1.0.0');
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: jest.fn().mockResolvedValue({
        name: '@thonnas/already-installed',
        version: '1.0.0',
        metadata: {},
        manifest: { version: '1.0', package: '@thonnas/already-installed', package_version: '1.0.0', patches: [] },
        extractedPath: '/mock/extracted',
        thonnasPackage: {
          name: '@thonnas/already-installed',
          version: '1.0.0',
          dependencies: {},
          thonnas: { package_type: 'component' },
        },
      }),
    } as any));
    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(true),
      getInstalled: jest.fn().mockResolvedValue({ name: '@thonnas/pkg', version: '1.0.0' }),
    } as any));

    const cmd = new InstallCommand({ verbose: false, yes: true, quiet: true });
    await cmd.execute();

    expect(mockRunAiRulesync).toHaveBeenCalledWith(expect.objectContaining({ profile: 'project' }));
    // no explicit targets: the runner's defaults apply (agentsmd, cursor, claudecode)
    expect(mockRunAiRulesync.mock.calls[0][0]).not.toHaveProperty('targets');
  });
});

describe('InstallCommand — package arguments', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRunAiRulesync.mockClear();
    jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks').mockResolvedValue(undefined);
    jest.spyOn(CommandBase.prototype as any, 'cleanup').mockResolvedValue(undefined);
  });

  function loadedComponent(name: string) {
    return {
      name,
      version: '1.0.0',
      metadata: {},
      manifest: { version: '1.0', package: name, package_version: '1.0.0', patches: [] },
      extractedPath: `/mock/extracted/${name.replace('@thonnas/', '')}`,
      thonnasPackage: {
        name,
        version: '1.0.0',
        dependencies: {},
        thonnas: { package_type: 'component' },
      },
    };
  }

  it('installs multiple package args through the aggregate install plan', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });

    const loadPackageMock = jest.fn(async (name: string) => loadedComponent(name));
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);

    const recordInstallationMock = jest.fn().mockResolvedValue(undefined);
    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      getInstalled: jest.fn().mockResolvedValue(null),
      recordInstallation: recordInstallationMock,
      findInstalledOption: jest.fn().mockResolvedValue(null),
      removeInstallation: jest.fn().mockResolvedValue(undefined),
    }) as any);
    const { VersionResolver } = require('../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockImplementation(
      async (...args: unknown[]) => args[1] as string,
    );
    const { PatchApplier } = require('../../lib/patch-applier');
    jest.spyOn(PatchApplier.prototype, 'applyPatches').mockResolvedValue([]);
    const infoSpy = jest.spyOn(Logger, 'info').mockImplementation();

    const cmd = new InstallCommand({
      verbose: false,
      yes: true,
      packageArgs: ['@thonnas/api-nest@1.0.0', '@thonnas/web-angular@1.0.0'],
    } as any);
    await cmd.execute();

    expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining('Installation plan (2 package(s))'));
    expect(loadPackageMock).toHaveBeenCalledWith('@thonnas/api-nest', '1.0.0');
    expect(loadPackageMock).toHaveBeenCalledWith('@thonnas/web-angular', '1.0.0');
    expect(recordInstallationMock).toHaveBeenCalledWith(
      expect.objectContaining({ name: '@thonnas/api-nest', version: '1.0.0' }),
    );
    expect(recordInstallationMock).toHaveBeenCalledWith(
      expect.objectContaining({ name: '@thonnas/web-angular', version: '1.0.0' }),
    );
  });

  it('applies module package patches to component-scoped paths during top-level install', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });

    const loadedModule = {
      name: '@thonnas/tm-user',
      version: '1.0.0',
      metadata: {},
      manifest: {
        version: '1.0',
        package: '@thonnas/tm-user',
        package_version: '1.0.0',
        patches: [
          {
            file: 'initial/001-api-nest-src-app.module.ts.patch',
            target_path: 'src/app.module.ts',
            operation: 'modify',
            component: 'api-nest',
          },
          {
            file: 'initial/002-web-angular-src-app-modules-tm-user-index.ts.patch',
            target_path: 'src/app/modules/tm-user/index.ts',
            operation: 'create',
            component: 'web-angular',
          },
        ],
      },
      extractedPath: '/mock/extracted/tm-user',
      thonnasPackage: {
        name: '@thonnas/tm-user',
        version: '1.0.0',
        dependencies: {},
        thonnas: { package_type: 'module' },
      },
    };

    const loadPackageMock = jest.fn(async (name: string) => {
      if (name === '@thonnas/tm-user') return loadedModule;
      return loadedComponent(name);
    });
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);

    const recordInstallationMock = jest.fn().mockResolvedValue(undefined);
    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      getInstalled: jest.fn().mockResolvedValue(null),
      recordInstallation: recordInstallationMock,
      findInstalledOption: jest.fn().mockResolvedValue(null),
      removeInstallation: jest.fn().mockResolvedValue(undefined),
    }) as any);
    const { VersionResolver } = require('../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockResolvedValue('1.0.0');
    const { FileOperations } = require('../../lib/file-operations');
    jest.spyOn(FileOperations.prototype, 'readFile').mockImplementation(async (...args: unknown[]) => {
      const normalized = String(args[0]).replace(/\\/g, '/');
      if (normalized.endsWith('intent.md')) return '# intent\n';
      if (normalized.includes('web-angular')) {
        return '--- /dev/null\n+++ b/src/app/modules/tm-user/index.ts\n@@ -0,0 +1,1 @@\n+export {}\n';
      }
      return 'diff --git a/src/app.module.ts b/src/app.module.ts\n--- a/src/app.module.ts\n+++ b/src/app.module.ts\n@@ -1 +1 @@\n-old\n+new\n';
    });
    const { PatchApplier } = require('../../lib/patch-applier');
    const applySpy = jest.spyOn(PatchApplier.prototype, 'applyPatches').mockResolvedValue([
      {
        success: true,
        file_path: 'components/api-nest/src/app.module.ts',
        patch_file: 'initial/001-api-nest-src-app.module.ts.patch',
        operation: 'modify',
        applied: true,
        status: 'success',
      },
      {
        success: true,
        file_path: 'components/web-angular/src/app/modules/tm-user/index.ts',
        patch_file: 'initial/002-web-angular-src-app-modules-tm-user-index.ts.patch',
        operation: 'create',
        applied: true,
        status: 'success',
      },
    ]);

    const cmd = new InstallCommand({
      verbose: false,
      yes: true,
      quiet: true,
      packageArgs: ['@thonnas/api-nest@1.0.0', '@thonnas/web-angular@1.0.0', '@thonnas/tm-user@1.0.0'],
    } as any);
    await cmd.execute();

    const moduleApplyCall = applySpy.mock.calls.find(([patchFiles]) =>
      Array.isArray(patchFiles) &&
      patchFiles.some((patch) => String(patch.target_path).includes('tm-user')),
    );
    expect(moduleApplyCall).toBeDefined();
    const [patchFiles, patchContents] = moduleApplyCall as [any[], Map<string, string>, string];
    expect(patchFiles).toEqual(expect.arrayContaining([
      expect.objectContaining({ target_path: 'components/api-nest/src/app.module.ts' }),
      expect.objectContaining({ target_path: 'components/web-angular/src/app/modules/tm-user/index.ts' }),
    ]));
    expect(patchContents.get('initial/001-api-nest-src-app.module.ts.patch')).toContain(
      'diff --git a/components/api-nest/src/app.module.ts b/components/api-nest/src/app.module.ts',
    );
    expect(patchContents.get('initial/002-web-angular-src-app-modules-tm-user-index.ts.patch')).toContain(
      '+++ b/components/web-angular/src/app/modules/tm-user/index.ts',
    );
    expect(recordInstallationMock).toHaveBeenCalledWith(
      expect.objectContaining({ name: '@thonnas/tm-user', version: '1.0.0' }),
    );
  });

  it('does not record top-level module installs when a patch requires unresolved AI work', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });

    const loadedModule = {
      ...loadedComponent('@thonnas/tm-user'),
      manifest: {
        version: '1.0',
        package: '@thonnas/tm-user',
        package_version: '1.0.0',
        patches: [{
          file: 'initial/001-api-nest-src-app.module.ts.patch',
          target_path: 'components/api-nest/src/app.module.ts',
          operation: 'modify',
          component: 'api-nest',
        }],
      },
      thonnasPackage: {
        name: '@thonnas/tm-user',
        version: '1.0.0',
        dependencies: {},
        thonnas: { package_type: 'module' },
      },
    };
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: jest.fn(async (name: string) => {
        if (name === '@thonnas/tm-user') return loadedModule;
        return loadedComponent(name);
      }),
    }) as any);

    const recordInstallationMock = jest.fn().mockResolvedValue(undefined);
    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      getInstalled: jest.fn().mockResolvedValue(null),
      recordInstallation: recordInstallationMock,
      findInstalledOption: jest.fn().mockResolvedValue(null),
      removeInstallation: jest.fn().mockResolvedValue(undefined),
    }) as any);
    const { VersionResolver } = require('../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockResolvedValue('1.0.0');
    const { FileOperations } = require('../../lib/file-operations');
    jest.spyOn(FileOperations.prototype, 'readFile').mockResolvedValue('# intent\n');
    const { PatchApplier } = require('../../lib/patch-applier');
    jest.spyOn(PatchApplier.prototype, 'applyPatches').mockResolvedValue([
      {
        success: false,
        file_path: 'components/api-nest/src/app.module.ts',
        patch_file: 'initial/001-api-nest-src-app.module.ts.patch',
        operation: 'modify',
        applied: false,
        status: 'requires_ai',
        error: 'Patch application failed, requires AI assistance',
      },
    ]);
    jest.spyOn(Logger, 'error').mockImplementation();

    const cmd = new InstallCommand({
      verbose: false,
      yes: true,
      quiet: true,
      packageArgs: ['@thonnas/api-nest@1.0.0', '@thonnas/tm-user@1.0.0'],
    } as any);

    await expect(cmd.execute()).rejects.toThrow(/Failed to apply 1 patch/);
    expect(recordInstallationMock).not.toHaveBeenCalled();
  });

  it('reports which package arg failed during aggregate install', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });

    const loadCounts = new Map<string, number>();
    const loadPackageMock = jest.fn(async (name: string) => {
      const count = loadCounts.get(name) ?? 0;
      loadCounts.set(name, count + 1);
      if (name === '@thonnas/bad-package' && count > 0) {
        throw new Error('mock install failure');
      }
      return loadedComponent(name);
    });
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);

    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      getInstalled: jest.fn().mockResolvedValue(null),
      recordInstallation: jest.fn().mockResolvedValue(undefined),
      findInstalledOption: jest.fn().mockResolvedValue(null),
      removeInstallation: jest.fn().mockResolvedValue(undefined),
    }) as any);
    const { VersionResolver } = require('../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockImplementation(
      async (...args: unknown[]) => args[1] as string,
    );
    const { PatchApplier } = require('../../lib/patch-applier');
    jest.spyOn(PatchApplier.prototype, 'applyPatches').mockResolvedValue([]);
    jest.spyOn(Logger, 'info').mockImplementation();
    jest.spyOn(Logger, 'error').mockImplementation();

    const cmd = new InstallCommand({
      verbose: false,
      yes: true,
      packageArgs: ['@thonnas/api-nest@1.0.0', '@thonnas/bad-package@1.0.0'],
    } as any);

    await expect(cmd.execute()).rejects.toThrow(
      /Failed to install @thonnas\/bad-package@1\.0\.0: mock install failure/,
    );
  });

  it('uses planned canonical packages for legacy one-of option aliases', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });

    const loadPackageMock = jest.fn(async (name: string) => {
      if (name === '@thonnas/tm-user') {
        return {
          ...loadedComponent(name),
          thonnasPackage: {
            name,
            version: '1.0.0',
            dependencies: {},
            'dependencies-one-of': {
              'api-backend': ['@thonnas/component-api-nest'],
            },
            thonnas: { package_type: 'module' },
          },
        };
      }
      return loadedComponent(name);
    });
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);

    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      getInstalled: jest.fn().mockResolvedValue(null),
      recordInstallation: jest.fn().mockResolvedValue(undefined),
      findInstalledOption: jest.fn().mockResolvedValue(null),
      removeInstallation: jest.fn().mockResolvedValue(undefined),
    }) as any);
    const { VersionResolver } = require('../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockImplementation(
      async (...args: unknown[]) => args[1] as string,
    );
    const { PatchApplier } = require('../../lib/patch-applier');
    jest.spyOn(PatchApplier.prototype, 'applyPatches').mockResolvedValue([]);
    const infoSpy = jest.spyOn(Logger, 'info').mockImplementation();

    const cmd = new InstallCommand({
      verbose: false,
      yes: true,
      packageArgs: ['@thonnas/api-nest@1.0.0', '@thonnas/tm-user@1.0.0'],
    } as any);
    await cmd.execute();

    expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining('satisfies @thonnas/component-api-nest'));
    expect(loadPackageMock).not.toHaveBeenCalledWith('@thonnas/component-api-nest', expect.any(String));
  });

  it('does not transitively install optional component dependencies from modules', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });

    const loadPackageMock = jest.fn(async (name: string) => {
      if (name === '@thonnas/tm-user') {
        return {
          ...loadedComponent(name),
          thonnasPackage: {
            name,
            version: '1.0.0',
            dependencies: {
              '@thonnas/sdk-thonnas': '^0.1.0',
            },
            optionalDependencies: {
              '@thonnas/api-nest': '^1.0.0',
              '@thonnas/web-angular': '^1.0.0',
              '@thonnas/mobile-flutter': '^1.0.0',
            },
            thonnas: { package_type: 'module' },
          },
        };
      }
      if (name === '@thonnas/sdk-thonnas') {
        return {
          ...loadedComponent(name),
          thonnasPackage: {
            name,
            version: '0.1.0',
            dependencies: {},
            thonnas: { package_type: 'lib' },
          },
        };
      }
      return loadedComponent(name);
    });
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);

    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      getInstalled: jest.fn().mockResolvedValue(null),
      recordInstallation: jest.fn().mockResolvedValue(undefined),
      findInstalledOption: jest.fn().mockResolvedValue(null),
      removeInstallation: jest.fn().mockResolvedValue(undefined),
    }) as any);
    const { VersionResolver } = require('../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockImplementation(
      async (...args: unknown[]) => args[1] as string,
    );
    const { PatchApplier } = require('../../lib/patch-applier');
    jest.spyOn(PatchApplier.prototype, 'applyPatches').mockResolvedValue([]);
    const infoSpy = jest.spyOn(Logger, 'info').mockImplementation();

    const cmd = new InstallCommand({
      verbose: false,
      yes: true,
      packageArgs: ['@thonnas/api-nest@1.0.0', '@thonnas/web-angular@1.0.0', '@thonnas/tm-user@1.0.0'],
    } as any);
    await cmd.execute();

    expect(loadPackageMock).not.toHaveBeenCalledWith('@thonnas/mobile-flutter', expect.any(String));
    expect(infoSpy).not.toHaveBeenCalledWith(expect.stringContaining('@thonnas/mobile-flutter@'));
  });

  it('skips module patches for components not in the install plan', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });

    const loadedModule = {
      name: '@thonnas/tm-user',
      version: '1.0.0',
      metadata: {},
      manifest: {
        version: '1.0',
        package: '@thonnas/tm-user',
        package_version: '1.0.0',
        patches: [
          {
            file: 'initial/001-web-angular-src-app-modules-tm-user-index.ts.patch',
            target_path: 'src/app/modules/tm-user/index.ts',
            operation: 'create',
            component: 'web-angular',
          },
          {
            file: 'initial/002-mobile-flutter-lib-modules-tm-user-user.dart.patch',
            target_path: 'lib/modules/tm-user/user.dart',
            operation: 'create',
            component: 'mobile-flutter',
          },
        ],
      },
      extractedPath: '/mock/extracted/tm-user',
      thonnasPackage: {
        name: '@thonnas/tm-user',
        version: '1.0.0',
        dependencies: {},
        optionalDependencies: {
          '@thonnas/web-angular': '^1.0.0',
          '@thonnas/mobile-flutter': '^1.0.0',
        },
        thonnas: { package_type: 'module' },
      },
    };

    const loadPackageMock = jest.fn(async (name: string) => {
      if (name === '@thonnas/tm-user') return loadedModule;
      return loadedComponent(name);
    });
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);

    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      getInstalled: jest.fn().mockResolvedValue(null),
      recordInstallation: jest.fn().mockResolvedValue(undefined),
      findInstalledOption: jest.fn().mockResolvedValue(null),
      removeInstallation: jest.fn().mockResolvedValue(undefined),
    }) as any);
    const { VersionResolver } = require('../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockResolvedValue('1.0.0');
    const { FileOperations } = require('../../lib/file-operations');
    jest.spyOn(FileOperations.prototype, 'readFile').mockImplementation(async (...args: unknown[]) => {
      const normalized = String(args[0]).replace(/\\/g, '/');
      if (normalized.endsWith('intent.md')) return '# intent\n';
      if (normalized.includes('web-angular')) {
        return '--- /dev/null\n+++ b/src/app/modules/tm-user/index.ts\n@@ -0,0 +1,1 @@\n+export {}\n';
      }
      return '--- /dev/null\n+++ b/lib/modules/tm-user/user.dart\n@@ -0,0 +1,1 @@\n+class User {}\n';
    });
    const { PatchApplier } = require('../../lib/patch-applier');
    const applySpy = jest.spyOn(PatchApplier.prototype, 'applyPatches').mockResolvedValue([
      {
        success: true,
        file_path: 'components/web-angular/src/app/modules/tm-user/index.ts',
        patch_file: 'initial/001-web-angular-src-app-modules-tm-user-index.ts.patch',
        operation: 'create',
        applied: true,
        status: 'success',
      },
    ]);

    const cmd = new InstallCommand({
      verbose: false,
      yes: true,
      quiet: true,
      packageArgs: ['@thonnas/web-angular@1.0.0', '@thonnas/tm-user@1.0.0'],
    } as any);
    await cmd.execute();

    const moduleApplyCall = applySpy.mock.calls.find(([patchFiles]) =>
      Array.isArray(patchFiles) &&
      patchFiles.some((patch) => String(patch.target_path).includes('tm-user')),
    );
    expect(moduleApplyCall).toBeDefined();
    const [patchFiles] = moduleApplyCall as [any[]];
    expect(patchFiles).toHaveLength(1);
    expect(patchFiles[0].target_path).toBe('components/web-angular/src/app/modules/tm-user/index.ts');
  });

  it('pulls a module\'s per-host nested dependencies (component-manifests.json) into the aggregate install plan', async () => {
    // @intent Regression test for the bug this fix addresses: `thonnas install @thonnas/api-go
    // @thonnas/tm-user-count` used to silently drop tm-user-count's real, host-specific
    // dependencies (e.g. worker-manager-temporal) because this command's graph-building step
    // only ever read root thonnas-package.json `dependencies` -- never the per-host nested
    // manifest shipped in component-manifests.json. Asserts the previously-missing dependency
    // now gets installed alongside its host and module.
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readJson as unknown as jest.Mock).mockImplementation(async (filePath: string) => {
      const normalized = String(filePath).replace(/\\/g, '/');
      if (normalized.endsWith('component-manifests.json')) {
        if (normalized.includes('tm-user-count')) {
          return { 'api-go': { dependencies: { '@thonnas/worker-manager-temporal': '1.0.0' } } };
        }
        const err: any = new Error('ENOENT');
        err.code = 'ENOENT';
        throw err;
      }
      return { name: 'test-project', version: '1.0.0', thonnas: { package_type: 'project' } };
    });

    const loadedTmUserCount = {
      name: '@thonnas/tm-user-count',
      version: '1.0.0',
      metadata: {},
      manifest: { version: '1.0', package: '@thonnas/tm-user-count', package_version: '1.0.0', patches: [] },
      extractedPath: '/mock/extracted/tm-user-count',
      thonnasPackage: {
        name: '@thonnas/tm-user-count',
        version: '1.0.0',
        dependencies: {},
        thonnas: { package_type: 'module' },
      },
    };

    const loadPackageMock = jest.fn(async (name: string) => {
      if (name === '@thonnas/tm-user-count') return loadedTmUserCount;
      return loadedComponent(name);
    });
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);

    const recordInstallationMock = jest.fn().mockResolvedValue(undefined);
    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      getInstalled: jest.fn().mockResolvedValue(null),
      recordInstallation: recordInstallationMock,
      findInstalledOption: jest.fn().mockResolvedValue(null),
      removeInstallation: jest.fn().mockResolvedValue(undefined),
    }) as any);
    const { VersionResolver } = require('../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockImplementation(
      async (...args: unknown[]) => args[1] as string,
    );
    const { PatchApplier } = require('../../lib/patch-applier');
    jest.spyOn(PatchApplier.prototype, 'applyPatches').mockResolvedValue([]);

    const cmd = new InstallCommand({
      verbose: false,
      yes: true,
      quiet: true,
      packageArgs: ['@thonnas/api-go@1.0.0', '@thonnas/tm-user-count@1.0.0'],
    } as any);
    await cmd.execute();

    expect(loadPackageMock).toHaveBeenCalledWith('@thonnas/worker-manager-temporal', '1.0.0');
    expect(recordInstallationMock).toHaveBeenCalledWith(
      expect.objectContaining({ name: '@thonnas/worker-manager-temporal', version: '1.0.0' }),
    );
  });
});

describe('InstallCommand — dependencies-one-of resolution', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRunAiRulesync.mockClear();
    jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks').mockResolvedValue(undefined);
    jest.spyOn(CommandBase.prototype as any, 'cleanup').mockResolvedValue(undefined);
  });

  function loadedComponent(name: string, extras: Record<string, unknown> = {}) {
    return {
      name,
      version: '0.1.0',
      metadata: {},
      manifest: { version: '1.0', package: name, package_version: '0.1.0', patches: [] },
      extractedPath: `/mock/extracted/${name.replace('@thonnas/', '')}`,
      thonnasPackage: {
        name,
        version: '0.1.0',
        dependencies: {},
        thonnas: { package_type: 'component', key: name.replace('@thonnas/', '') },
        ...extras,
      },
    };
  }

  it('installs api-go from dependencies-one-of.api when installing tm-user-count', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readdir as unknown as jest.Mock).mockResolvedValue([]);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });

    const loadPackageMock = jest.fn(async (name: string) => {
      if (name === '@thonnas/tm-user-count') {
        return {
          ...loadedComponent(name, {
            dependencies: {
              '@thonnas/queue-mqtt': '^0.1.0',
            },
            'dependencies-one-of': {
              api: ['@thonnas/api-go'],
            },
            thonnas: {
              package_type: 'module',
              supported_components: ['api-go'],
            },
          }),
          manifest: {
            version: '1.0',
            package: name,
            package_version: '0.1.0',
            patches: [
              {
                file: 'initial/001-api-go-module.patch',
                target_path: 'internal/modules/tm-user-count/module.go',
                operation: 'create',
                component: 'api-go',
              },
            ],
          },
        };
      }
      if (name === '@thonnas/queue-mqtt') {
        return loadedComponent(name);
      }
      return loadedComponent(name);
    });
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);

    const recordInstallationMock = jest.fn().mockResolvedValue(undefined);
    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      getInstalled: jest.fn().mockResolvedValue(null),
      recordInstallation: recordInstallationMock,
      findInstalledOption: jest.fn().mockResolvedValue(null),
      removeInstallation: jest.fn().mockResolvedValue(undefined),
    }) as any);
    const { VersionResolver } = require('../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockImplementation(
      async (...args: unknown[]) => args[1] as string,
    );
    const { PatchApplier } = require('../../lib/patch-applier');
    jest.spyOn(PatchApplier.prototype, 'applyPatches').mockResolvedValue([]);
    const { FileOperations } = require('../../lib/file-operations');
    jest.spyOn(FileOperations.prototype, 'readFile').mockResolvedValue('# intent\n');
    jest.spyOn(Logger, 'info').mockImplementation();

    const cmd = new InstallCommand({
      verbose: false,
      yes: true,
      quiet: true,
      packageArgs: ['@thonnas/tm-user-count@0.1.0'],
    } as any);
    await cmd.execute();

    expect(loadPackageMock).toHaveBeenCalledWith('@thonnas/api-go', expect.any(String));
    expect(recordInstallationMock).toHaveBeenCalledWith(
      expect.objectContaining({ name: '@thonnas/api-go' }),
    );
  });

  it('does not satisfy api-go one-of with installed api-nest when supported_components is api-go', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readdir as unknown as jest.Mock).mockResolvedValue([
      { isDirectory: () => true, name: 'api-nest' },
    ]);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });

    const loadPackageMock = jest.fn(async (name: string) => {
      if (name === '@thonnas/tm-user-count') {
        return {
          ...loadedComponent(name, {
            'dependencies-one-of': {
              api: ['@thonnas/api-go', '@thonnas/api-nest'],
            },
            thonnas: {
              package_type: 'module',
              supported_components: ['api-go'],
            },
          }),
          manifest: {
            version: '1.0',
            package: name,
            package_version: '0.1.0',
            patches: [
              {
                file: 'initial/001-api-go-module.patch',
                target_path: 'internal/modules/tm-user-count/module.go',
                operation: 'create',
                component: 'api-go',
              },
              {
                file: 'initial/002-web-angular-module.patch',
                target_path: 'src/app/modules/tm-user-count/page.ts',
                operation: 'create',
                component: 'web-angular',
              },
            ],
          },
        };
      }
      return loadedComponent(name);
    });
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);

    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockImplementation(async (pkgName: string) => pkgName === '@thonnas/api-nest'),
      getInstalled: jest.fn().mockImplementation(async (pkgName: string) =>
        pkgName === '@thonnas/api-nest' ? { name: pkgName, version: '0.1.0' } : null,
      ),
      recordInstallation: jest.fn().mockResolvedValue(undefined),
      findInstalledOption: jest.fn().mockImplementation(async (options: string[]) =>
        options.find((option) => option === '@thonnas/api-nest') ?? null,
      ),
      removeInstallation: jest.fn().mockResolvedValue(undefined),
    }) as any);
    const { VersionResolver } = require('../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockImplementation(
      async (...args: unknown[]) => args[1] as string,
    );
    const { PatchApplier } = require('../../lib/patch-applier');
    const applySpy = jest.spyOn(PatchApplier.prototype, 'applyPatches').mockResolvedValue([]);
    const { FileOperations } = require('../../lib/file-operations');
    jest.spyOn(FileOperations.prototype, 'readFile').mockResolvedValue('# intent\n');
    const infoSpy = jest.spyOn(Logger, 'info').mockImplementation();

    const cmd = new InstallCommand({
      verbose: false,
      yes: true,
      quiet: true,
      packageArgs: ['@thonnas/web-angular@0.1.0', '@thonnas/tm-user-count@0.1.0'],
    } as any);
    await cmd.execute();

    expect(loadPackageMock).toHaveBeenCalledWith('@thonnas/api-go', expect.any(String));
    expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining('Auto-selected @thonnas/api-go'));

    const moduleApplyCall = applySpy.mock.calls.find(([patchFiles]) =>
      Array.isArray(patchFiles) &&
      patchFiles.some((patch) => String(patch.target_path).includes('api-go')),
    );
    expect(moduleApplyCall).toBeDefined();
  });

  it('normalizes object-map dependencies-one-of groups without skipping', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readdir as unknown as jest.Mock).mockResolvedValue([]);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });

    const loadPackageMock = jest.fn(async (name: string) => {
      if (name === '@thonnas/api-nest') {
        return loadedComponent(name, {
          'dependencies-one-of': {
            metrics: {
              '@thonnas/metrics-otel-signoz': '^0.1.0',
              '@thonnas/metrics-otel-datadog': '^0.1.0',
            },
          },
        });
      }
      return loadedComponent(name);
    });
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);

    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      getInstalled: jest.fn().mockResolvedValue(null),
      recordInstallation: jest.fn().mockResolvedValue(undefined),
      findInstalledOption: jest.fn().mockResolvedValue(null),
      removeInstallation: jest.fn().mockResolvedValue(undefined),
    }) as any);
    const { VersionResolver } = require('../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockImplementation(
      async (...args: unknown[]) => args[1] as string,
    );
    const { PatchApplier } = require('../../lib/patch-applier');
    jest.spyOn(PatchApplier.prototype, 'applyPatches').mockResolvedValue([]);
    const warnSpy = jest.spyOn(Logger, 'warn').mockImplementation();
    jest.spyOn(Logger, 'info').mockImplementation();

    const cmd = new InstallCommand({
      verbose: false,
      yes: true,
      quiet: true,
      packageArgs: ['@thonnas/api-nest@0.1.0'],
    } as any);
    await cmd.execute();

    expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('expected an array of package names'));
    expect(loadPackageMock).toHaveBeenCalledWith('@thonnas/metrics-otel-signoz', '^0.1.0');
    warnSpy.mockRestore();
  });
});

describe('InstallCommand — phase-aware install ordering', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRunAiRulesync.mockClear();
    jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks').mockResolvedValue(undefined);
    jest.spyOn(CommandBase.prototype as any, 'cleanup').mockResolvedValue(undefined);
  });

  function loadedPackage(
    name: string,
    packageType: 'component' | 'module',
    options: {
      dependencies?: Record<string, string>;
      patches?: Array<Record<string, unknown>>;
      key?: string;
      supportedComponents?: string[];
    } = {},
  ) {
    const bareName = options.key ?? name.replace('@thonnas/', '');
    return {
      name,
      version: '0.1.0',
      metadata: {},
      manifest: {
        version: '1.0',
        package: name,
        package_version: '0.1.0',
        patches: options.patches ?? [],
      },
      extractedPath: `/mock/extracted/${bareName}`,
      thonnasPackage: {
        name,
        version: '0.1.0',
        dependencies: options.dependencies ?? {},
        thonnas: {
          package_type: packageType,
          key: bareName,
          ...(options.supportedComponents ? { supported_components: options.supportedComponents } : {}),
        },
      },
    };
  }

  it('places components before modules even when module dependencies are declared first', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readdir as unknown as jest.Mock).mockResolvedValue([]);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });

    const loadPackageMock = jest.fn(async (name: string) => {
      if (name === '@thonnas/tm-user-count') {
        return loadedPackage(name, 'module', {
          dependencies: {
            '@thonnas/queue-mqtt': '^0.1.0',
            '@thonnas/tm-worker-temporal': '^0.1.0',
            '@thonnas/api-go': '^0.1.0',
          },
          patches: [
            {
              file: 'initial/002-user-count.patch',
              target_path: 'internal/modules/tm-user-count/module.go',
              operation: 'create',
              component: 'api-go',
            },
          ],
          supportedComponents: ['api-go'],
        });
      }
      if (name === '@thonnas/tm-worker-temporal') {
        return loadedPackage(name, 'module', {
          patches: [
            {
              file: 'initial/001-worker.patch',
              target_path: 'internal/modules/tm-worker-temporal/module.go',
              operation: 'create',
              component: 'api-go',
            },
          ],
          supportedComponents: ['api-go'],
        });
      }
      return loadedPackage(name, 'component');
    });
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);

    const recordInstallationMock = jest.fn().mockResolvedValue(undefined);
    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      getInstalled: jest.fn().mockResolvedValue(null),
      recordInstallation: recordInstallationMock,
      findInstalledOption: jest.fn().mockResolvedValue(null),
      removeInstallation: jest.fn().mockResolvedValue(undefined),
    }) as any);
    const { VersionResolver } = require('../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockImplementation(
      async (...args: unknown[]) => args[1] as string,
    );
    const { PatchApplier } = require('../../lib/patch-applier');
    const applySpy = jest.spyOn(PatchApplier.prototype, 'applyPatches').mockResolvedValue([]);
    const { FileOperations } = require('../../lib/file-operations');
    jest.spyOn(FileOperations.prototype, 'readFile').mockResolvedValue('# intent\n');
    const infoSpy = jest.spyOn(Logger, 'info').mockImplementation();

    const cmd = new InstallCommand({
      verbose: false,
      yes: true,
      quiet: true,
      packageArgs: ['@thonnas/tm-user-count@0.1.0'],
    } as any);
    await cmd.execute();

    const installedOrder = recordInstallationMock.mock.calls.map(([payload]) => payload.name);
    expect(installedOrder).toEqual([
      '@thonnas/queue-mqtt',
      '@thonnas/api-go',
      '@thonnas/tm-worker-temporal',
      '@thonnas/tm-user-count',
    ]);

    const planLines = infoSpy.mock.calls
      .map(([message]) => String(message))
      .filter((line) => /^\s+\d+\.\s/.test(line));
    const queuePlanIndex = planLines.findIndex((line) => line.includes('@thonnas/queue-mqtt@'));
    const apiGoPlanIndex = planLines.findIndex((line) => line.includes('@thonnas/api-go@'));
    const workerPlanIndex = planLines.findIndex((line) => line.includes('@thonnas/tm-worker-temporal@'));
    const rootPlanIndex = planLines.findIndex((line) => line.includes('@thonnas/tm-user-count@0.1.0'));

    expect(queuePlanIndex).toBeGreaterThanOrEqual(0);
    expect(apiGoPlanIndex).toBeGreaterThanOrEqual(0);
    expect(workerPlanIndex).toBeGreaterThanOrEqual(0);
    expect(rootPlanIndex).toBeGreaterThanOrEqual(0);
    expect(queuePlanIndex).toBeLessThan(workerPlanIndex);
    expect(apiGoPlanIndex).toBeLessThan(workerPlanIndex);
    expect(apiGoPlanIndex).toBeLessThan(rootPlanIndex);

    const apiGoRecordIndex = recordInstallationMock.mock.calls.findIndex(
      ([payload]) => payload.name === '@thonnas/api-go',
    );
    const workerApplyIndex = applySpy.mock.calls.findIndex(([patchFiles]) =>
      Array.isArray(patchFiles)
      && patchFiles.some((patch) =>
        String(patch.target_path).includes('components/api-go/internal/modules/tm-worker-temporal/module.go'),
      ),
    );

    expect(apiGoRecordIndex).toBeGreaterThanOrEqual(0);
    expect(workerApplyIndex).toBeGreaterThanOrEqual(0);
    expect(recordInstallationMock.mock.invocationCallOrder[apiGoRecordIndex]).toBeLessThan(
      applySpy.mock.invocationCallOrder[workerApplyIndex],
    );
  });
});

describe('InstallCommand — thonnas-package-lock persistence (T-1.10)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    persistLockMock.mockResolvedValue(undefined);
    jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks').mockResolvedValue(undefined);
    jest.spyOn(CommandBase.prototype as any, 'cleanup').mockResolvedValue(undefined);
  });

  it('replaces the lock after a successful no-arg install', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      dependencies: {},
    });

    const cmd = new InstallCommand({ verbose: false, json: true } as any);
    await cmd.execute();

    expect(persistLockMock).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'replace',
        graph: [],
      }),
    );
  });

  it('merges the lock after a successful named install', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });

    const loadPackageMock = jest.fn(async (name: string) => ({
      name,
      version: '1.0.0',
      metadata: {},
      manifest: { version: '1.0', package: name, package_version: '1.0.0', patches: [] },
      extractedPath: `/mock/extracted/${name}`,
      thonnasPackage: {
        name,
        version: '1.0.0',
        dependencies: {},
        thonnas: { package_type: 'component' },
      },
    }));
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);
    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      getInstalled: jest.fn().mockResolvedValue(null),
      recordInstallation: jest.fn().mockResolvedValue(undefined),
      findInstalledOption: jest.fn().mockResolvedValue(null),
      removeInstallation: jest.fn().mockResolvedValue(undefined),
    }) as any);
    const { VersionResolver } = require('../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockImplementation(
      async (...args: unknown[]) => args[1] as string,
    );
    const { PatchApplier } = require('../../lib/patch-applier');
    jest.spyOn(PatchApplier.prototype, 'applyPatches').mockResolvedValue([]);
    jest.spyOn(Logger, 'info').mockImplementation();

    const cmd = new InstallCommand({
      verbose: false,
      yes: true,
      packageArgs: ['@thonnas/api-nest@1.0.0'],
    } as any);
    await cmd.execute();

    expect(persistLockMock).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'merge',
        dryRun: undefined,
      }),
    );
    const graph = persistLockMock.mock.calls[0][0].graph;
    expect(graph.some((node) => node.name === '@thonnas/api-nest')).toBe(true);
  });

  it('does not persist the lock during --dry-run', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      dependencies: {},
    });

    const cmd = new InstallCommand({ verbose: false, json: true, dryRun: true } as any);
    await cmd.execute();

    expect(persistLockMock).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }));
  });

  it('does not persist the lock when named install throws', async () => {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });

    const loadPackageMock = jest.fn(async () => {
      throw new Error('mock install failure');
    });
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);
    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
      getInstalled: jest.fn().mockResolvedValue(null),
      recordInstallation: jest.fn().mockResolvedValue(undefined),
      findInstalledOption: jest.fn().mockResolvedValue(null),
      removeInstallation: jest.fn().mockResolvedValue(undefined),
    }) as any);
    const { VersionResolver } = require('../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockImplementation(
      async (...args: unknown[]) => args[1] as string,
    );
    jest.spyOn(Logger, 'info').mockImplementation();
    jest.spyOn(Logger, 'error').mockImplementation();

    const cmd = new InstallCommand({
      verbose: false,
      yes: true,
      packageArgs: ['@thonnas/bad-package@1.0.0'],
    } as any);

    await expect(cmd.execute()).rejects.toThrow(/mock install failure/);
    expect(persistLockMock).not.toHaveBeenCalled();
  });
});

