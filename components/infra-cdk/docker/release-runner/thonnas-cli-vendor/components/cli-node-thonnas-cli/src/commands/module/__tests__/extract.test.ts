/**
 * ModuleExtractCommand unit tests
 */

import * as path from 'path';
import { ModuleExtractCommand } from '../extract';
import { GlobalOptions } from '../../../lib/types';
import { DiscoveredModule } from '../../../lib/discovery';
import { copyWithGitignore } from '../../../lib/copy-with-gitignore';

jest.mock('fs-extra');
jest.mock('../../../lib/copy-with-gitignore', () => ({
  copyWithGitignore: jest.fn((src: string, dest: string, _opts?: { gitignoreRoot?: string }) =>
    require('fs-extra').copy(src, dest, { overwrite: false, errorOnExist: false })
  ),
}));
jest.mock('../../../lib/discovery', () => ({
  ...jest.requireActual('../../../lib/discovery'),
  discoverModuleRelevantFiles: jest.fn(),
}));
jest.mock('../../../lib/mode-guard');
jest.mock('../../../lib/output-formatter');
jest.mock('../../../lib/logger');
jest.mock('../../../lib/git-validator', () => ({
  GitValidator: {
    ensureCleanWorkingDirectoryAt: jest.fn(),
  },
}));
jest.mock('../../../lib/registry-baseline', () => {
  const fetchComponentFileAtVersion = jest.fn();
  return {
    fetchComponentFileAtVersion,
    applyPatchToBaseline: jest.fn(),
    ComponentBaselineCache: jest.fn().mockImplementation(() => ({
      readFile: fetchComponentFileAtVersion,
      cleanup: jest.fn().mockResolvedValue(undefined),
    })),
  };
});
jest.mock('../../../lib/ai-provider-host/host-ai-provider');
jest.mock('../../../lib/module-remover', () => ({
  ModuleRemover: {
    create: jest.fn(),
  },
}));
jest.mock('../../../lib/lock-manager');
jest.mock('../../../lib/scan-module-contamination', () => ({
  validateAndFilterReferencingFiles: jest.fn(async (_root: string, refs: unknown[]) => refs),
  formatContaminationError: jest.fn(),
}));

import * as fs from 'fs-extra';
import { discoverModuleRelevantFiles } from '../../../lib/discovery';
import { ModeGuard } from '../../../lib/mode-guard';
import { OutputFormatter } from '../../../lib/output-formatter';
import { fetchComponentFileAtVersion } from '../../../lib/registry-baseline';
import { ModuleRemover } from '../../../lib/module-remover';
import { HostAiProvider } from '../../../lib/ai-provider-host/host-ai-provider';

const mockedFs = fs as jest.Mocked<typeof fs>;
const MockedModeGuard = ModeGuard as jest.MockedClass<typeof ModeGuard>;
const mockedOutput = OutputFormatter as jest.Mocked<typeof OutputFormatter>;
const mockedDiscover = discoverModuleRelevantFiles as jest.MockedFunction<typeof discoverModuleRelevantFiles>;
const mockedFetchBaseline = fetchComponentFileAtVersion as jest.MockedFunction<typeof fetchComponentFileAtVersion>;
const mockedModuleRemover = ModuleRemover as jest.Mocked<typeof ModuleRemover>;
const mockedHostAiProvider = HostAiProvider as jest.Mocked<typeof HostAiProvider>;

describe('ModuleExtractCommand', () => {
  const defaultOpts: GlobalOptions = { yes: true };

  /** Two components with tm-health in different module_paths (api: src/modules, web: src/modules default). */
  function makeDiscoveries(): DiscoveredModule[] {
    const base = process.cwd();
    return [
      {
        name: '@thonnas/tm-health',
        version: '1.0.0',
        path: path.join(base, 'workspace-root/components/api-nest/src/modules/tm-health'),
        packagePath: path.join(base, 'workspace-root/components/api-nest/src/modules/tm-health/thonnas-package.json'),
        package: { name: '@thonnas/tm-health', version: '1.0.0', thonnas: { package_type: 'module' } },
        parentComponent: 'api-nest',
        parentComponentPath: path.join(base, 'workspace-root/components/api-nest'),
        parentComponentType: 'api',
      },
      {
        name: '@thonnas/tm-health',
        version: '1.0.0',
        path: path.join(base, 'workspace-root/components/web-angular/src/modules/tm-health'),
        packagePath: path.join(base, 'workspace-root/components/web-angular/src/modules/tm-health/thonnas-package.json'),
        package: { name: '@thonnas/tm-health', version: '1.0.0', thonnas: { package_type: 'module' } },
        parentComponent: 'web-angular',
        parentComponentPath: path.join(base, 'workspace-root/components/web-angular'),
        parentComponentType: 'web',
      },
    ];
  }

  beforeEach(() => {
    jest.clearAllMocks();
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockResolvedValue(undefined);
    (mockedFs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (mockedFs.ensureDir as unknown as jest.Mock).mockResolvedValue(undefined);
    (mockedFs.copy as unknown as jest.Mock).mockResolvedValue(undefined);
    (mockedFs.writeFile as unknown as jest.Mock).mockResolvedValue(undefined);
    (mockedFs.writeJson as unknown as jest.Mock).mockResolvedValue(undefined);
    (mockedFs.readJson as unknown as jest.Mock).mockResolvedValue({});
    (mockedFs.readdir as unknown as jest.Mock).mockResolvedValue([]);
    (mockedFs.remove as unknown as jest.Mock).mockResolvedValue(undefined);
    (mockedFs.readFile as unknown as jest.Mock).mockImplementation((p: string) => {
      if (typeof p === 'string' && p.includes('thonnas-package.json')) {
        return Promise.resolve(JSON.stringify({
          name: '@thonnas/api-nest',
          version: '1.0.0',
          thonnas: { package_type: 'component', module_path: 'src/modules' },
        }));
      }
      return Promise.resolve('');
    });
    mockedDiscover.mockResolvedValue({
      moduleOwnedFiles: [],
      referencingFiles: [],
      modules: makeDiscoveries(),
    });
    mockedFetchBaseline.mockResolvedValue('');
    (mockedHostAiProvider.create as jest.Mock).mockResolvedValue({
      name: 'ai-provider-mock',
      isAvailable: jest.fn().mockResolvedValue(true),
      generate: jest.fn().mockResolvedValue(''),
    });
    (mockedModuleRemover.create as jest.Mock).mockResolvedValue({
      cleanFile: jest.fn(async (filePath: string) => ({
        originalContent: await mockedFs.readFile(filePath, 'utf8'),
        cleanedContent: await mockedFs.readFile(filePath, 'utf8'),
        removedImports: [],
        removedModules: [],
        linesRemoved: 0,
      })),
    });
  });

  it('should use discoverModuleRelevantFiles and copy into same module_path per component', async () => {
    const cmd = new ModuleExtractCommand(
      defaultOpts,
      'tm-health',
      { to: 'target-parent/tm-health-pkg' }
    );
    await cmd.execute();

    expect(mockedDiscover).toHaveBeenCalledWith(path.resolve(process.cwd()), 'tm-health');
    expect(copyWithGitignore).toHaveBeenCalledTimes(2);
    const copyCalls = (copyWithGitignore as jest.Mock).mock.calls;
    const dests = copyCalls.map((c: string[]) => c[1].replace(/\\/g, '/'));
    expect(dests.some((d: string) => d.includes('api-nest') && d.includes('src/modules/tm-health'))).toBe(true);
    expect(dests.some((d: string) => d.includes('web-angular') && d.includes('src/modules/tm-health'))).toBe(true);
  });

  it('should copy only module-owned files per component', async () => {
    const cmd = new ModuleExtractCommand(
      defaultOpts,
      'tm-health',
      { to: 'target-parent/tm-health-pkg' }
    );
    await cmd.execute();

    const copyCalls = (copyWithGitignore as jest.Mock).mock.calls;
    for (const call of copyCalls) {
      const dest = String(call[1]).replace(/\\/g, '/');
      expect(dest).toContain('components');
    }
  });

  it('should generate thonnas-package.json with package_type module and installs_into_component_types', async () => {
    const cmd = new ModuleExtractCommand(
      defaultOpts,
      'tm-health',
      { to: 'target-parent/tm-health-pkg' }
    );
    await cmd.execute();

    const writeJsonCalls = (mockedFs.writeJson as unknown as jest.Mock).mock.calls;
    const thonnasPkgCall = writeJsonCalls.find(
      (c: any[]) => String(c[0]).includes('thonnas-package.json')
    );

    expect(thonnasPkgCall).toBeDefined();
    expect(thonnasPkgCall![1]).toMatchObject({
      name: '@thonnas/tm-health',
      thonnas: {
        package_type: 'module',
        installs_into_component_types: expect.arrayContaining(['api', 'web']),
      },
    });
  });

  it('should generate component compatibility metadata', async () => {
    const cmd = new ModuleExtractCommand(
      defaultOpts,
      'tm-health',
      { to: 'target-parent/tm-health-pkg' }
    );
    await cmd.execute();

    const writeJsonCalls = (mockedFs.writeJson as unknown as jest.Mock).mock.calls;
    const metaCall = writeJsonCalls.find(
      (c: any[]) => String(c[0]).includes('component-compatibility.json')
    );

    expect(metaCall).toBeDefined();
    expect(metaCall![1].module).toBe('tm-health');
    expect(metaCall![1].discovered_in).toHaveLength(2);
  });

  it('preserves direct dependencies from module thonnas-package.json in extracted root package', async () => {
    const discoveries = makeDiscoveries();
    discoveries[0].package = {
      ...discoveries[0].package,
      dependencies: {
        '@thonnas/tm-notification': '^0.1.0',
      },
    } as any;
    mockedDiscover.mockResolvedValue({
      moduleOwnedFiles: [],
      referencingFiles: [],
      modules: discoveries,
    });

    const cmd = new ModuleExtractCommand(
      defaultOpts,
      'tm-health',
      { to: 'target-parent/tm-health-pkg' }
    );
    await cmd.execute();

    const writeJsonCalls = (mockedFs.writeJson as unknown as jest.Mock).mock.calls;
    const rootPkgCall = writeJsonCalls.find(
      (c: any[]) => String(c[0]).replace(/\\/g, '/').endsWith('/thonnas-package.json')
    );
    expect(rootPkgCall![1].dependencies).toEqual({
      '@thonnas/tm-notification': '^0.1.0',
    });

    const moduleLocalPkgWrites = writeJsonCalls.filter(
      (c: any[]) => String(c[0]).replace(/\\/g, '/').includes('/components/') &&
        String(c[0]).endsWith('thonnas-package.json')
    );
    expect(moduleLocalPkgWrites).toHaveLength(0);
  });

  it('writes filtered wiring for missing baseline and marks manual review', async () => {
    const discoveries = [
      {
        name: '@thonnas/tm-user',
        version: '1.0.0',
        path: path.join(process.cwd(), 'workspace-root/components/web-angular/src/app/modules/tm-user'),
        packagePath: path.join(process.cwd(), 'workspace-root/components/web-angular/src/app/modules/tm-user/thonnas-package.json'),
        package: {
          name: '@thonnas/tm-user',
          version: '1.0.0',
          thonnas: { package_type: 'module' },
          dependencies: { '@thonnas/tm-notification': '^0.1.0' },
        } as any,
        parentComponent: 'web-angular',
        parentComponentPath: path.join(process.cwd(), 'workspace-root/components/web-angular'),
        parentComponentType: 'web',
      },
    ] as DiscoveredModule[];
    const wiringPath = path.join(process.cwd(), 'workspace-root/components/web-angular/src/app/app.module.ts');
    const rawWiring = `
import '@thonnas/tm-user';
import '@thonnas/tm-notification';
import '@thonnas/tm-error-reporting';
import '@thonnas/tm-feature-flags';
import '@thonnas/tm-user-count';
`;
    const filteredWiring = `
import '@thonnas/tm-user';
import '@thonnas/tm-notification';
`;
    const cleanFile = jest.fn(async () => ({
      originalContent: rawWiring,
      cleanedContent: filteredWiring,
      removedImports: [],
      removedModules: ['tm-error-reporting', 'tm-feature-flags', 'tm-user-count'],
      linesRemoved: 3,
    }));
    (mockedModuleRemover.create as jest.Mock).mockResolvedValue({ cleanFile });
    mockedFetchBaseline.mockRejectedValue(new Error('File not found in package: src/app/app.module.ts'));
    mockedDiscover.mockResolvedValue({
      moduleOwnedFiles: [],
      referencingFiles: [{
        path: wiringPath,
        componentName: 'web-angular',
        relativePath: 'src/app/app.module.ts',
      }],
      modules: discoveries,
    });
    (mockedFs.readFile as unknown as jest.Mock).mockImplementation((p: string) => {
      if (typeof p === 'string' && p === wiringPath) return Promise.resolve(rawWiring);
      if (typeof p === 'string' && p.includes('thonnas-package.json')) {
        return Promise.resolve(JSON.stringify({ name: '@thonnas/web-angular', version: '1.0.0', thonnas: { package_type: 'component' } }));
      }
      return Promise.resolve('');
    });

    const cmd = new ModuleExtractCommand(
      defaultOpts,
      'tm-user',
      { to: 'target-parent/tm-user-pkg', aiProvider: 'mock' }
    );
    await cmd.execute();

    expect(cleanFile).toHaveBeenCalledWith(wiringPath, {
      removeModules: ['tm-error-reporting', 'tm-feature-flags', 'tm-user-count'],
      keepModules: ['tm-user', 'tm-notification'],
    });
    const writeFileCalls = (mockedFs.writeFile as unknown as jest.Mock).mock.calls;
    const wiringWrite = writeFileCalls.find(
      (c: any[]) => String(c[0]).replace(/\\/g, '/').endsWith('/components/web-angular/src/app/app.module.ts')
    );
    expect(wiringWrite?.[1]).toBe(filteredWiring);
    expect(wiringWrite?.[1]).toContain('tm-user');
    expect(wiringWrite?.[1]).toContain('tm-notification');
    expect(wiringWrite?.[1]).not.toContain('tm-error-reporting');
    expect(wiringWrite?.[1]).not.toContain('tm-feature-flags');
    expect(wiringWrite?.[1]).not.toContain('tm-user-count');

    const writeJsonCalls = (mockedFs.writeJson as unknown as jest.Mock).mock.calls;
    const metaCall = writeJsonCalls.find(
      (c: any[]) => String(c[0]).includes('component-compatibility.json')
    );
    expect(metaCall![1].manual_review_wiring_files).toContain('components/web-angular/src/app/app.module.ts');
  });

  it('ignores unrelated module-owned files before baseline validation', async () => {
    const modulePath = path.join(process.cwd(), 'workspace-root/components/api-nest/src/modules/tm-user');
    const unrelatedWiringPath = path.join(
      process.cwd(),
      'workspace-root/components/api-nest/src/modules/tm-email/email-thonnas-mailer.adapter.ts',
    );
    mockedDiscover.mockResolvedValue({
      moduleOwnedFiles: [],
      referencingFiles: [{
        path: unrelatedWiringPath,
        componentName: 'api-nest',
        relativePath: 'src/modules/tm-email/email-thonnas-mailer.adapter.ts',
      }],
      modules: [{
        name: '@thonnas/tm-user',
        version: '1.0.0',
        path: modulePath,
        packagePath: path.join(modulePath, 'thonnas-package.json'),
        package: { name: '@thonnas/tm-user', version: '1.0.0', thonnas: { package_type: 'module' } },
        parentComponent: 'api-nest',
        parentComponentPath: path.join(process.cwd(), 'workspace-root/components/api-nest'),
        parentComponentType: 'api',
      }],
    });
    mockedFetchBaseline.mockRejectedValue(
      new Error('File not found in package: src/modules/tm-email/email-thonnas-mailer.adapter.ts'),
    );
    (mockedFs.readFile as unknown as jest.Mock).mockImplementation((p: string) => {
      if (typeof p === 'string' && p.includes('thonnas-package.json')) {
        return Promise.resolve(JSON.stringify({
          name: '@thonnas/api-nest',
          version: '1.0.0',
          thonnas: { package_type: 'component', module_path: 'src/modules' },
        }));
      }
      if (p === unrelatedWiringPath) {
        return Promise.resolve("import '@thonnas/tm-user';\n");
      }
      return Promise.resolve('');
    });

    const cmd = new ModuleExtractCommand(
      defaultOpts,
      'tm-user',
      { to: 'target-parent/tm-user-pkg', aiProvider: 'inline' },
    );
    await expect(cmd.execute()).resolves.not.toThrow();

    expect(mockedFetchBaseline).not.toHaveBeenCalled();
  });

  it('baseline-validates target module-owned referencing files', async () => {
    const modulePath = path.join(process.cwd(), 'workspace-root/components/api-nest/src/modules/tm-user');
    const targetWiringPath = path.join(modulePath, 'user.module.ts');
    mockedDiscover.mockResolvedValue({
      moduleOwnedFiles: [],
      referencingFiles: [{
        path: targetWiringPath,
        componentName: 'api-nest',
        relativePath: 'src/modules/tm-user/user.module.ts',
      }],
      modules: [{
        name: '@thonnas/tm-user',
        version: '1.0.0',
        path: modulePath,
        packagePath: path.join(modulePath, 'thonnas-package.json'),
        package: { name: '@thonnas/tm-user', version: '1.0.0', thonnas: { package_type: 'module' } },
        parentComponent: 'api-nest',
        parentComponentPath: path.join(process.cwd(), 'workspace-root/components/api-nest'),
        parentComponentType: 'api',
      }],
    });
    (mockedFs.readFile as unknown as jest.Mock).mockImplementation((p: string) => {
      if (typeof p === 'string' && p.includes('thonnas-package.json')) {
        return Promise.resolve(JSON.stringify({
          name: '@thonnas/api-nest',
          version: '1.0.0',
          thonnas: { package_type: 'component', module_path: 'src/modules' },
        }));
      }
      if (p === targetWiringPath) {
        return Promise.resolve("import '@thonnas/tm-user';\n");
      }
      return Promise.resolve('');
    });

    const cmd = new ModuleExtractCommand(
      defaultOpts,
      'tm-user',
      { to: 'target-parent/tm-user-pkg', aiProvider: 'inline' },
    );
    await cmd.execute();

    expect(mockedFetchBaseline).toHaveBeenCalledWith(
      '@thonnas/api-nest',
      '1.0.0',
      'src/modules/tm-user/user.module.ts',
    );
  });

  it('baseline-validates declared dependency module-owned referencing files', async () => {
    const modulePath = path.join(process.cwd(), 'workspace-root/components/api-nest/src/modules/tm-user');
    const dependencyWiringPath = path.join(
      process.cwd(),
      'workspace-root/components/api-nest/src/modules/tm-email/email.module.ts',
    );
    mockedDiscover.mockResolvedValue({
      moduleOwnedFiles: [],
      referencingFiles: [{
        path: dependencyWiringPath,
        componentName: 'api-nest',
        relativePath: 'src/modules/tm-email/email.module.ts',
      }],
      modules: [{
        name: '@thonnas/tm-user',
        version: '1.0.0',
        path: modulePath,
        packagePath: path.join(modulePath, 'thonnas-package.json'),
        package: {
          name: '@thonnas/tm-user',
          version: '1.0.0',
          dependencies: { '@thonnas/tm-email': '^1.0.0' },
          thonnas: { package_type: 'module' },
        } as any,
        parentComponent: 'api-nest',
        parentComponentPath: path.join(process.cwd(), 'workspace-root/components/api-nest'),
        parentComponentType: 'api',
      }],
    });
    (mockedFs.readFile as unknown as jest.Mock).mockImplementation((p: string) => {
      if (typeof p === 'string' && p.includes('thonnas-package.json')) {
        return Promise.resolve(JSON.stringify({
          name: '@thonnas/api-nest',
          version: '1.0.0',
          thonnas: { package_type: 'component', module_path: 'src/modules' },
        }));
      }
      if (p === dependencyWiringPath) {
        return Promise.resolve("import '@thonnas/tm-user';\nimport '@thonnas/tm-email';\n");
      }
      return Promise.resolve('');
    });

    const cmd = new ModuleExtractCommand(
      defaultOpts,
      'tm-user',
      { to: 'target-parent/tm-user-pkg', aiProvider: 'inline' },
    );
    await cmd.execute();

    expect(mockedFetchBaseline).toHaveBeenCalledWith(
      '@thonnas/api-nest',
      '1.0.0',
      'src/modules/tm-email/email.module.ts',
    );
  });

  it('baseline-validates common component wiring outside module-owned subtrees', async () => {
    const modulePath = path.join(process.cwd(), 'workspace-root/components/api-nest/src/modules/tm-user');
    const commonWiringPath = path.join(process.cwd(), 'workspace-root/components/api-nest/src/app.module.ts');
    mockedDiscover.mockResolvedValue({
      moduleOwnedFiles: [],
      referencingFiles: [{
        path: commonWiringPath,
        componentName: 'api-nest',
        relativePath: 'src/app.module.ts',
      }],
      modules: [{
        name: '@thonnas/tm-user',
        version: '1.0.0',
        path: modulePath,
        packagePath: path.join(modulePath, 'thonnas-package.json'),
        package: { name: '@thonnas/tm-user', version: '1.0.0', thonnas: { package_type: 'module' } },
        parentComponent: 'api-nest',
        parentComponentPath: path.join(process.cwd(), 'workspace-root/components/api-nest'),
        parentComponentType: 'api',
      }],
    });
    (mockedFs.readFile as unknown as jest.Mock).mockImplementation((p: string) => {
      if (typeof p === 'string' && p.includes('thonnas-package.json')) {
        return Promise.resolve(JSON.stringify({
          name: '@thonnas/api-nest',
          version: '1.0.0',
          thonnas: { package_type: 'component', module_path: 'src/modules' },
        }));
      }
      if (p === commonWiringPath) {
        return Promise.resolve("import '@thonnas/tm-user';\n");
      }
      return Promise.resolve('');
    });

    const cmd = new ModuleExtractCommand(
      defaultOpts,
      'tm-user',
      { to: 'target-parent/tm-user-pkg', aiProvider: 'inline' },
    );
    await cmd.execute();

    expect(mockedFetchBaseline).toHaveBeenCalledWith(
      '@thonnas/api-nest',
      '1.0.0',
      'src/app.module.ts',
    );
  });

  it('should NOT modify source files (only copies)', async () => {
    const cmd = new ModuleExtractCommand(
      defaultOpts,
      'tm-health',
      { to: 'target-parent/tm-health-pkg' }
    );
    await cmd.execute();

    const writeJsonCalls = (mockedFs.writeJson as unknown as jest.Mock).mock.calls;
    const sourceWrites = writeJsonCalls.filter(
      (c: any[]) =>
        String(c[0]).includes('workspace-root') && String(c[0]).includes('components')
    );
    expect(sourceWrites.length).toBe(0);
  });

  it('should reject names without tm- prefix', async () => {
    const cmd = new ModuleExtractCommand(
      defaultOpts,
      'health',
      { to: 'target' }
    );
    await expect(cmd.execute()).rejects.toThrow('must start with "tm-"');
  });

  it('should reject when not in workspace mode', async () => {
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockRejectedValue(
      new Error('Command "module extract" requires workspace mode')
    );

    const cmd = new ModuleExtractCommand(
      defaultOpts,
      'tm-health',
      { to: 'target' }
    );
    await expect(cmd.execute()).rejects.toThrow('requires workspace mode');
  });

  it('should handle case where module not found in any component', async () => {
    mockedDiscover.mockResolvedValue({ moduleOwnedFiles: [], referencingFiles: [], modules: [] });

    const cmd = new ModuleExtractCommand(
      defaultOpts,
      'tm-nonexistent',
      { to: 'target-parent/out' }
    );
    await expect(cmd.execute()).rejects.toThrow('not found in any component');
  });

  it('should produce JSON output with --json flag', async () => {
    const cmd = new ModuleExtractCommand(
      { yes: true, json: true },
      'tm-health',
      { to: 'target-parent/tm-health-pkg' }
    );
    await cmd.execute();

    expect(mockedOutput.success).toHaveBeenCalledWith(
      'Module extracted',
      expect.objectContaining({
        name: 'tm-health',
        components: expect.arrayContaining(['api-nest', 'web-angular']),
      })
    );
  });

  it('should run cleanup (remove temp dir) when extraction throws', async () => {
    (copyWithGitignore as jest.Mock).mockImplementationOnce(() => {
      throw new Error('Simulated failure during copy');
    });

    const cmd = new ModuleExtractCommand(defaultOpts, 'tm-health', { to: 'target-parent/tm-health-pkg' });

    await expect(cmd.execute()).rejects.toThrow('Simulated failure during copy');

    expect(mockedFs.remove).toHaveBeenCalled();
    const removeCalls = (mockedFs.remove as unknown as jest.Mock).mock.calls;
    const tempPath = removeCalls.find((call: string[]) => call[0]?.includes?.('thonnas-extract-'))?.[0];
    expect(tempPath).toBeDefined();
  });
});

