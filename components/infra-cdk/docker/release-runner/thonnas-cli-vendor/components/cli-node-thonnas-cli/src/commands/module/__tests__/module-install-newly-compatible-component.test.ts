jest.mock('fs-extra');
jest.mock('../../../lib/package-loader');
jest.mock('../../../lib/installation-tracker');
jest.mock('../../../lib/patch-applier');
jest.mock('../../../lib/file-operations');
jest.mock('../../../lib/version-resolver');
jest.mock('../../../lib/package-source-config');
jest.mock('../../../lib/lock-manager');
jest.mock('../../../lib/git-validator');
jest.mock('../../../lib/lib-installer');
jest.mock('../../../lib/discovery');
jest.mock('../../../lib/thonnas-package-lock', () => ({
  persistThonnasPackageLockAfterInstall: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('inquirer');

import * as fs from 'fs-extra';
import { ModuleInstallCommand } from '../install';
import { CommandBase } from '../../../lib/command-base';
import { PackageLoader } from '../../../lib/package-loader';
import { InstallationTracker } from '../../../lib/installation-tracker';

// @intent Regression for: a module already tracked project-wide as "installed" (because it was
// applied when only ONE compatible component existed) must still pick up a SECOND component that
// became compatible only after the module's own install ran -- e.g. tm-mqtt installed into api-go
// before web-angular was added to the project. Before this fix, `module install` was a complete
// no-op in this situation (tracker.isInstalled short-circuited the whole command), silently
// leaving the newly-compatible component without the module forever.
describe('ModuleInstallCommand — newly-compatible component picked up on re-install', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks').mockResolvedValue(undefined);
    jest.spyOn(CommandBase.prototype as any, 'cleanup').mockResolvedValue(undefined);
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.ensureDir as unknown as jest.Mock).mockResolvedValue(undefined);
    (fs.writeJson as unknown as jest.Mock).mockResolvedValue(undefined);
  });

  it('applies to a newly-compatible component while skipping one that already has it', async () => {
    const loadPackageMock = jest.fn(async (name: string) => ({
      name,
      version: '0.1.0',
      metadata: {},
      manifest: {
        version: '1.0',
        package: name,
        package_version: '0.1.0',
        patches: [
          {
            file: 'initial/001-api-go-mqtt.patch',
            target_path: 'internal/modules/tm-mqtt/module.go',
            operation: 'create',
            component: 'api-go',
          },
          {
            file: 'initial/002-web-angular-mqtt.patch',
            target_path: 'src/app/modules/tm-mqtt/index.ts',
            operation: 'create',
            component: 'web-angular',
          },
        ],
        copy_files: [],
      },
      extractedPath: '/mock/extracted/tm-mqtt',
      thonnasPackage: {
        name,
        version: '0.1.0',
        dependencies: {},
        thonnas: {
          package_type: 'module',
          key: 'tm-mqtt',
          module_path: 'modules',
          installs_into_component_types: ['api', 'web'],
        },
      },
    }));

    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: loadPackageMock,
    }) as any);

    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(true),
      getInstalled: jest.fn().mockResolvedValue({ name: '@thonnas/tm-mqtt', version: '0.1.0' }),
      recordInstallation: jest.fn().mockResolvedValue(undefined),
      findInstalledOption: jest.fn().mockResolvedValue(null),
      removeInstallation: jest.fn().mockResolvedValue(undefined),
    }) as any);

    // @intent api-go already lists tm-mqtt as installed; web-angular does not (it was added to
    // the project after tm-mqtt's own install ran).
    (fs.readJsonSync as unknown as jest.Mock).mockImplementation((filePath: string) => {
      if (filePath.includes('api-go')) {
        return { thonnas: { installed_modules: ['@thonnas/tm-mqtt'] } };
      }
      return { thonnas: { installed_modules: [] } };
    });
    (fs.readJson as unknown as jest.Mock).mockImplementation(async (filePath: string) => {
      if (filePath.includes('api-go')) {
        return { thonnas: { installed_modules: ['@thonnas/tm-mqtt'] } };
      }
      return { thonnas: { installed_modules: [] } };
    });

    jest.spyOn(ModuleInstallCommand.prototype as any, 'discoverInstalledComponents').mockResolvedValue([
      {
        name: 'api-go',
        path: '/project/components/api-go',
        thonnasPackage: { name: '@thonnas/api-go' },
        modulePath: 'modules',
        wiringPaths: [],
      },
      {
        name: 'web-angular',
        path: '/project/components/web-angular',
        thonnasPackage: { name: '@thonnas/web-angular' },
        modulePath: 'modules',
        wiringPaths: [],
      },
    ]);

    const { VersionResolver } = require('../../../lib/version-resolver');
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockImplementation(
      async (...args: unknown[]) => args[1] as string,
    );

    const { PatchApplier } = require('../../../lib/patch-applier');
    const applySpy = jest.spyOn(PatchApplier.prototype, 'applyPatches').mockResolvedValue([]);

    const { FileOperations } = require('../../../lib/file-operations');
    jest.spyOn(FileOperations.prototype, 'readFile').mockImplementation(async (...args: unknown[]) => {
      const filePath = String(args[0] ?? '');
      if (filePath.endsWith('intent.md')) return '# intent\n';
      return `diff --git a/src/app/modules/generated.ts b/src/app/modules/generated.ts
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/src/app/modules/generated.ts
@@ -0,0 +1 @@
+export {}
`;
    });

    const updatePackageJsonSpy = jest
      .spyOn(ModuleInstallCommand.prototype as any, 'updateComponentPackageJson')
      .mockResolvedValue(undefined);

    const command = new ModuleInstallCommand(
      { verbose: false, yes: true, quiet: true } as any,
      ['@thonnas/tm-mqtt@0.1.0'],
    );
    await command.execute();

    // @intent Only web-angular should have had patches applied -- api-go already had the module.
    expect(applySpy).toHaveBeenCalledTimes(1);
    const patchedTargetPaths = (applySpy.mock.calls[0][0] as any[]).map((p: any) => p.target_path);
    expect(patchedTargetPaths).toEqual(['components/web-angular/src/app/modules/tm-mqtt/index.ts']);

    const updatedComponentNames = updatePackageJsonSpy.mock.calls.map(([component]) => (component as any).name);
    expect(updatedComponentNames).toEqual(['web-angular']);
  });
});

