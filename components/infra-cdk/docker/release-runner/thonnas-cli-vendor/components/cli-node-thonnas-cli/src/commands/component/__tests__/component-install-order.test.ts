jest.mock('../../../lib/package-loader');
jest.mock('../../../lib/installation-tracker');
jest.mock('../../../lib/patch-applier');
jest.mock('../../../lib/file-operations');
jest.mock('../../../lib/version-resolver');
jest.mock('../../../lib/package-source-config');
jest.mock('../../../lib/lock-manager');
jest.mock('../../../lib/git-validator');
jest.mock('../../../lib/lib-installer');
jest.mock('../../../lib/thonnas-package-lock', () => ({
  persistThonnasPackageLockAfterInstall: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('inquirer');

import { ComponentInstallCommand } from '../install';
import { CommandBase } from '../../../lib/command-base';
import { PackageLoader } from '../../../lib/package-loader';
import { InstallationTracker } from '../../../lib/installation-tracker';
import { persistThonnasPackageLockAfterInstall } from '../../../lib/thonnas-package-lock';
import { Logger } from '../../../lib/logger';

describe('ComponentInstallCommand — phase-aware install ordering', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks').mockResolvedValue(undefined);
    jest.spyOn(CommandBase.prototype as any, 'cleanup').mockResolvedValue(undefined);
  });

  // @intent Build lightweight loaded-package fixtures for mixed install graphs
  function loadedPackage(
    name: string,
    packageType: 'component' | 'module',
    options: {
      dependencies?: Record<string, string>;
      patches?: Array<Record<string, unknown>>;
      key?: string;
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
        },
      },
    };
  }

  it('places components before modules when the component subcommand resolves a mixed graph', async () => {
    const loadPackageMock = jest.fn(async (name: string) => {
      if (name === '@thonnas/app-shell') {
        return loadedPackage(name, 'component', {
          dependencies: {
            '@thonnas/queue-mqtt': '^0.1.0',
            '@thonnas/tm-worker-temporal': '^0.1.0',
            '@thonnas/api-go': '^0.1.0',
          },
        });
      }

      if (name === '@thonnas/tm-worker-temporal') {
        return loadedPackage(name, 'module', {
          patches: [
            {
              file: 'initial/001-worker.patch',
              target_path: 'components/api-go/internal/modules/tm-worker-temporal/module.go',
              operation: 'create',
            },
          ],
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

    const { VersionResolver } = require('../../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockImplementation(
      async (...args: unknown[]) => args[1] as string,
    );

    const { PatchApplier } = require('../../../lib/patch-applier');
    const applySpy = jest.spyOn(PatchApplier.prototype, 'applyPatches').mockResolvedValue([]);

    const { FileOperations } = require('../../../lib/file-operations');
    jest.spyOn(FileOperations.prototype, 'readFile').mockImplementation(async (...args: unknown[]) => {
      const filePath = String(args[0] ?? '');
      if (filePath.endsWith('intent.md')) {
        return '# intent\n';
      }
      return `diff --git a/components/api-go/internal/modules/tm-worker-temporal/module.go b/components/api-go/internal/modules/tm-worker-temporal/module.go
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/components/api-go/internal/modules/tm-worker-temporal/module.go
@@ -0,0 +1 @@
+package temporal
`;
    });

    const infoSpy = jest.spyOn(Logger, 'info').mockImplementation();

    const command = new ComponentInstallCommand(
      {
        verbose: false,
        yes: true,
        quiet: true,
      } as any,
      ['@thonnas/app-shell@0.1.0'],
    );
    await command.execute();

    expect(recordInstallationMock.mock.calls.map(([payload]) => payload.name)).toEqual([
      '@thonnas/queue-mqtt',
      '@thonnas/api-go',
      '@thonnas/app-shell',
      '@thonnas/tm-worker-temporal',
    ]);

    const planLines = infoSpy.mock.calls
      .map(([message]) => String(message))
      .filter((line) => /^\s+\d+\.\s/.test(line));
    const apiGoPlanIndex = planLines.findIndex((line) => line.includes('@thonnas/api-go@'));
    const workerPlanIndex = planLines.findIndex((line) => line.includes('@thonnas/tm-worker-temporal@'));

    expect(apiGoPlanIndex).toBeGreaterThanOrEqual(0);
    expect(workerPlanIndex).toBeGreaterThanOrEqual(0);
    expect(apiGoPlanIndex).toBeLessThan(workerPlanIndex);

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
    expect(persistThonnasPackageLockAfterInstall).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'merge' }),
    );
  });
});

