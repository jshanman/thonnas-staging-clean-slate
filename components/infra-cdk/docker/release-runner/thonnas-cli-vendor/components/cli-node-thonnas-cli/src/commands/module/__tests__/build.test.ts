/**
 * ModuleBuildCommand unit tests
 */

import * as path from 'path';
import * as os from 'os';
import { isSiblingOfBuildRoot, ModuleBuildCommand } from '../build';
import { GlobalOptions } from '../../../lib/types';

jest.mock('fs-extra', () => {
  const actual = jest.requireActual<typeof import('fs-extra')>('fs-extra');
  return {
    ...actual,
    pathExists: jest.fn().mockResolvedValue(true),
    readJson: jest.fn().mockResolvedValue({}),
    readFile: jest.fn().mockResolvedValue('content'),
    readdir: jest.fn(actual.readdir),
  };
});
jest.mock('../../../lib/mode-guard');
jest.mock('../../../lib/git-validator');
jest.mock('../../../lib/discovery');
jest.mock('../../../lib/module-package-generator');
jest.mock('../../../lib/ai-provider-host/host-ai-provider');
jest.mock('../../../lib/ai-module-wiring-extractor');
jest.mock('../../../lib/output-formatter');
jest.mock('../../../lib/logger');
jest.mock('../../../lib/prev-baseline');

import * as fs from 'fs-extra';
import { ModeGuard } from '../../../lib/mode-guard';
import { GitValidator } from '../../../lib/git-validator';
import {
  contentHasExactModuleReference,
  discoverModuleRelevantFiles,
  validateModuleDependencies,
} from '../../../lib/discovery';
import { ModulePackageGenerator } from '../../../lib/module-package-generator';
import { HostAiProvider } from '../../../lib/ai-provider-host/host-ai-provider';
import { AIModuleWiringExtractor } from '../../../lib/ai-module-wiring-extractor';
import { OutputFormatter } from '../../../lib/output-formatter';
import { Logger } from '../../../lib/logger';
import { BaselineUnresolvedError } from '../../../lib/errors';
import { acquire, resolveBaseline } from '../../../lib/prev-baseline';
import type { BaselineHandle, BaselinePlan } from '../../../lib/prev-baseline';
import { ComponentBaselineCache } from '../../../lib/registry-baseline';
import type { DiscoveredModule } from '../../../lib/discovery';
import type { ModuleGeneratorInput } from '../../../lib/module-package-generator';
import * as inlineExtractWiring from '../inline-extract-wiring';

const MockedModeGuard = ModeGuard as jest.MockedClass<typeof ModeGuard>;
const mockedGitValidator = GitValidator as jest.Mocked<typeof GitValidator>;
const mockedDiscoverModuleRelevantFiles = discoverModuleRelevantFiles as jest.MockedFunction<
  typeof discoverModuleRelevantFiles
>;
const mockedContentHasExactModuleReference = contentHasExactModuleReference as jest.MockedFunction<
  typeof contentHasExactModuleReference
>;
const mockedValidateModuleDependencies = validateModuleDependencies as jest.MockedFunction<
  typeof validateModuleDependencies
>;
const MockedModulePackageGenerator = ModulePackageGenerator as jest.MockedClass<
  typeof ModulePackageGenerator
>;
const mockedHostAiProvider = HostAiProvider as jest.Mocked<typeof HostAiProvider>;
const MockedAIModuleWiringExtractor = AIModuleWiringExtractor as jest.MockedClass<
  typeof AIModuleWiringExtractor
>;
const mockedOutput = OutputFormatter as jest.Mocked<typeof OutputFormatter>;
const mockedResolveBaseline = resolveBaseline as jest.MockedFunction<typeof resolveBaseline>;
const mockedAcquire = acquire as jest.MockedFunction<typeof acquire>;

/** @intent Build a baseline handle whose release can be asserted */
function fakeHandle(plan: BaselinePlan, extra: Partial<BaselineHandle> = {}): BaselineHandle & { release: jest.Mock } {
  return {
    source: plan.source,
    path: plan.source === 'path' ? plan.path : undefined,
    owned: false,
    release: jest.fn().mockResolvedValue(undefined),
    ...extra,
  } as BaselineHandle & { release: jest.Mock };
}
const mockedFs = fs as jest.Mocked<typeof fs>;

const defaultDiscoveredModules: DiscoveredModule[] = [
  {
    name: '@thonnas/tm-health',
    version: '1.0.0',
    path: '/workspace/components/api-nest/src/modules/tm-health',
    packagePath: '/workspace/components/api-nest/src/modules/tm-health/thonnas-package.json',
    package: {
      name: '@thonnas/tm-health',
      version: '1.0.0',
      thonnas: { package_type: 'module' },
    },
    parentComponent: '@thonnas/api-nest',
    parentComponentPath: '/workspace/components/api-nest',
  },
  {
    name: '@thonnas/tm-health',
    version: '1.0.0',
    path: '/workspace/components/api-go/internal/modules/tm-health',
    packagePath: '/workspace/components/api-go/internal/modules/tm-health/thonnas-package.json',
    package: {
      name: '@thonnas/tm-health',
      version: '1.0.0',
      thonnas: { package_type: 'module' },
    },
    parentComponent: '@thonnas/api-go',
    parentComponentPath: '/workspace/components/api-go',
  },
];

const defaultGeneratorInputs: ModuleGeneratorInput[] = [
  {
    componentKey: 'api-nest',
    componentPath: '/workspace/components/api-nest',
    modulePath: '/workspace/components/api-nest/src/modules/tm-health',
    thonnasPackage: defaultDiscoveredModules[0].package,
  },
  {
    componentKey: 'api-go',
    componentPath: '/workspace/components/api-go',
    modulePath: '/workspace/components/api-go/internal/modules/tm-health',
    thonnasPackage: defaultDiscoveredModules[1].package,
  },
];

const defaultDiscoveryResult = {
  modules: defaultDiscoveredModules,
  moduleOwnedFiles: [],
  referencingFiles: [] as Array<{ path: string; componentName: string; relativePath: string }>,
};

const baselineReadFileSpy = jest.spyOn(ComponentBaselineCache.prototype, 'readFile');

describe('ModuleBuildCommand', () => {
  const defaultOpts: GlobalOptions = { yes: true };

  beforeEach(() => {
    jest.resetAllMocks();
    baselineReadFileSpy.mockRejectedValue(new Error('Registry unavailable in unit test'));
    process.exitCode = undefined as unknown as number;
    const actualFs = jest.requireActual<typeof import('fs-extra')>('fs-extra');

    // @intent Default: no tag auto-detection in unit tests; --prev-version still yields a path baseline
    mockedResolveBaseline.mockImplementation(async (req) =>
      req.prevVersionPath ? { source: 'path', path: req.prevVersionPath } : { source: 'none' },
    );
    mockedAcquire.mockImplementation(async (plan) => fakeHandle(plan));
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockResolvedValue(undefined);
    mockedGitValidator.ensureCleanWorkingDirectoryAt = jest.fn();
    (mockedFs.pathExists as jest.Mock).mockImplementation(async (filePath: string) => {
      const normalized = String(filePath).replace(/\\/g, '/');
      if (normalized.includes('.thonnas/tmp/module-build-inline/results/')) {
        return false;
      }
      return true;
    });
    (mockedFs.readdir as unknown as jest.Mock).mockImplementation(actualFs.readdir);
    mockedContentHasExactModuleReference.mockImplementation((content: string, moduleName: string) =>
      content.includes(moduleName),
    );
    mockedDiscoverModuleRelevantFiles.mockResolvedValue(defaultDiscoveryResult);
    mockedValidateModuleDependencies.mockResolvedValue(undefined);
    MockedModulePackageGenerator.prototype.generateDistArtifacts = jest
      .fn()
      .mockResolvedValue({ packageDir: 'dist/@thonnas/tm-health-1.0.0', patchCount: 5 });
    (mockedHostAiProvider.create as jest.Mock).mockResolvedValue({
      name: 'ai-provider-mock',
      isAvailable: jest.fn().mockResolvedValue(true),
      generate: jest.fn().mockResolvedValue(''),
    });
    MockedAIModuleWiringExtractor.prototype.extractModuleWiringPatch = jest
      .fn()
      .mockResolvedValue({ patchContent: 'patch', confidence: 0.9 });
    // @intent Mock fs.readJson to return component thonnas-package.json with wiring_file
    (mockedFs.readJson as jest.Mock).mockImplementation(async (filePath: string) => {
      const normalized = filePath.replace(/\\/g, '/');
      if (normalized.endsWith('api-nest/thonnas-package.json')) {
        return { thonnas: { wiring_file: 'src/app.module.ts' } };
      }
      if (normalized.endsWith('api-go/thonnas-package.json')) {
        return { thonnas: { wiring_file: 'internal/app/wiring.go' } };
      }
      return {};
    });
  });

  afterEach(() => {
    process.exitCode = undefined as unknown as number;
  });

  it('should discover module-relevant files via discoverModuleRelevantFiles (module repo root)', async () => {
    const cmd = new ModuleBuildCommand(defaultOpts, 'tm-health');
    await cmd.execute();

    expect(mockedGitValidator.ensureCleanWorkingDirectoryAt).toHaveBeenCalled();
    expect(mockedDiscoverModuleRelevantFiles).toHaveBeenCalledWith(
      expect.stringMatching(/.*/),
      'tm-health'
    );
    expect(mockedDiscoverModuleRelevantFiles).toHaveBeenCalledTimes(1);
  });

  it('should validate dependencies via validateModuleDependencies', async () => {
    const cmd = new ModuleBuildCommand(defaultOpts, 'tm-health');
    await cmd.execute();

    expect(mockedValidateModuleDependencies).toHaveBeenCalledWith(defaultDiscoveredModules);
    expect(mockedValidateModuleDependencies).toHaveBeenCalledTimes(1);
  });

  it('should prefer discovered module package name over module-repo root thonnas-package.json', async () => {
    (mockedFs.readJson as jest.Mock).mockImplementation(async (filePath: string) => {
      const normalized = filePath.replace(/\\/g, '/');
      if (normalized.endsWith('api-nest/thonnas-package.json')) {
        return { thonnas: { wiring_file: 'src/app.module.ts' } };
      }
      if (normalized.endsWith('api-go/thonnas-package.json')) {
        return { thonnas: { wiring_file: 'internal/app/wiring.go' } };
      }
      if (normalized.endsWith('/thonnas-package.json')) {
        return { name: '@thonnas/root', version: '2.0.0' };
      }
      return {};
    });

    const cmd = new ModuleBuildCommand(defaultOpts, 'tm-health');
    await cmd.execute();

    expect(MockedModulePackageGenerator.prototype.generateDistArtifacts).toHaveBeenCalledWith(
      expect.objectContaining({
        moduleName: 'tm-health',
        modulePackageName: '@thonnas/tm-health',
        moduleVersion: '2.0.0',
      }),
    );
  });

  it('should generate dist artifacts with per-component patches', async () => {
    const cmd = new ModuleBuildCommand(defaultOpts, 'tm-health');
    await cmd.execute();

    expect(MockedModulePackageGenerator.prototype.generateDistArtifacts).toHaveBeenCalledWith(
      expect.objectContaining({
        moduleName: 'tm-health',
        moduleVersion: '1.0.0',
        useAiExtractor: false,
        projectRoot: expect.any(String),
        components: expect.arrayContaining([
          expect.objectContaining({ componentKey: 'api-nest' }),
          expect.objectContaining({ componentKey: 'api-go' }),
        ]),
      })
    );
    const genCall = (MockedModulePackageGenerator.prototype.generateDistArtifacts as jest.Mock)
      .mock.calls[0][0];
    expect(genCall.components).toHaveLength(2);
  });

  it('should trigger AIModuleWiringExtractor per referencing file when --use-ai-extractor', async () => {
    mockedDiscoverModuleRelevantFiles.mockResolvedValue({
      ...defaultDiscoveryResult,
      referencingFiles: [
        { path: '/repo/components/api-nest/src/app.module.ts', componentName: 'api-nest', relativePath: 'src/app.module.ts' },
        { path: '/repo/components/api-go/internal/app/wiring.go', componentName: 'api-go', relativePath: 'internal/app/wiring.go' },
      ],
    });
    const cmd = new ModuleBuildCommand(defaultOpts, 'tm-health', {
      useAiExtractor: true,
    });
    await cmd.execute();

    expect(mockedHostAiProvider.create).toHaveBeenCalledWith(expect.any(String), 'wiring_extraction');
    expect(MockedAIModuleWiringExtractor.prototype.extractModuleWiringPatch).toHaveBeenCalled();
    const extractCalls = (MockedAIModuleWiringExtractor.prototype
      .extractModuleWiringPatch as jest.Mock).mock.calls;
    const wiringPaths = extractCalls.map(
      (c: unknown[]) => (c[0] as { wiringFilePath: string }).wiringFilePath
    );
    const normalized = wiringPaths.map((p: string) => p.replace(/\\/g, '/'));
    expect(normalized.some((p) => p.endsWith('api-nest/src/app.module.ts') || p.includes('app.module.ts'))).toBe(true);
    expect(normalized.some((p) => p.endsWith('api-go/internal/app/wiring.go') || p.includes('wiring.go'))).toBe(true);
  });

  it('should warn and skip AI when no provider configured with --use-ai-extractor', async () => {
    (mockedHostAiProvider.create as jest.Mock).mockResolvedValue(undefined);
    mockedDiscoverModuleRelevantFiles.mockResolvedValue({
      ...defaultDiscoveryResult,
      referencingFiles: [{ path: '/repo/components/api-nest/src/app.module.ts', componentName: 'api-nest', relativePath: 'src/app.module.ts' }],
    });

    const cmd = new ModuleBuildCommand(defaultOpts, 'tm-health', {
      useAiExtractor: true,
    });
    await cmd.execute();

    expect(Logger.warn).toHaveBeenCalledWith(
      expect.stringMatching(/No AI provider configured.*skipping wiring/)
    );
    expect(MockedAIModuleWiringExtractor.prototype.extractModuleWiringPatch).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(0);
  });

  it('should skip AI for wiring when useAiExtractor is false', async () => {
    mockedDiscoverModuleRelevantFiles.mockResolvedValue({
      ...defaultDiscoveryResult,
      referencingFiles: [{ path: '/repo/components/api-nest/src/app.module.ts', componentName: 'api-nest', relativePath: 'src/app.module.ts' }],
    });
    const cmd = new ModuleBuildCommand(defaultOpts, 'tm-health', { useAiExtractor: false });
    await cmd.execute();

    expect(mockedHostAiProvider.create).not.toHaveBeenCalled();
    expect(MockedAIModuleWiringExtractor.prototype.extractModuleWiringPatch).not.toHaveBeenCalled();
  });

  it('should reject module names without tm- prefix', async () => {
    const cmd = new ModuleBuildCommand(defaultOpts, 'health');
    await cmd.execute();

    expect(mockedOutput.error).toHaveBeenCalledWith(
      expect.stringMatching(/Module name must start with "tm-" prefix/)
    );
    expect(process.exitCode).toBe(1);
    expect(mockedDiscoverModuleRelevantFiles).not.toHaveBeenCalled();
  });

  it('should reject a build missing docs/package-overview.md or docs/changelog.<version>.md', async () => {
    const projectRoot = path.resolve(process.cwd());
    const rootPkgPath = path.join(projectRoot, 'thonnas-package.json').replace(/\\/g, '/');
    (mockedFs.readJson as jest.Mock).mockImplementation(async (filePath: string) => {
      const normalized = filePath.replace(/\\/g, '/');
      if (normalized === rootPkgPath) {
        return { name: '@thonnas/tm-health', version: '1.0.0' };
      }
      return {};
    });
    (mockedFs.pathExists as jest.Mock).mockImplementation(async (filePath: string) => {
      const normalized = String(filePath).replace(/\\/g, '/');
      if (normalized.endsWith('docs/package-overview.md') || normalized.endsWith('docs/changelog.1.0.0.md')) {
        return false;
      }
      return true;
    });

    const cmd = new ModuleBuildCommand(defaultOpts, 'tm-health');
    await cmd.execute();

    expect(mockedOutput.error).toHaveBeenCalledWith(
      expect.stringMatching(/Missing required package doc\(s\).*package-overview.md.*changelog\.1\.0\.0\.md/),
    );
    expect(process.exitCode).toBe(1);
    expect(mockedDiscoverModuleRelevantFiles).not.toHaveBeenCalled();
  });

  it('should reject if module not found in any component', async () => {
    mockedDiscoverModuleRelevantFiles.mockResolvedValue({
      modules: [],
      moduleOwnedFiles: [],
      referencingFiles: [],
    });

    const cmd = new ModuleBuildCommand(defaultOpts, 'tm-nonexistent');
    await cmd.execute();

    expect(mockedOutput.error).toHaveBeenCalledWith(
      expect.stringMatching(/Module "tm-nonexistent" not found.*module repo/)
    );
    expect(process.exitCode).toBe(1);
    expect(MockedModulePackageGenerator.prototype.generateDistArtifacts).not.toHaveBeenCalled();
  });

  it('discovers extracted module repos from component folders without component-root manifests', async () => {
    const actualFs = jest.requireActual<typeof import('fs-extra')>('fs-extra');
    const projectRoot = path.join(
      os.tmpdir(),
      `thonnas-build-extracted-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    );
    const componentRoot = path.join(projectRoot, 'components', 'api-nest');
    const moduleRoot = path.join(componentRoot, 'src', 'modules', 'tm-user');
    const baselineComponentRoot = path.join(
      os.tmpdir(),
      `thonnas-build-baseline-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    );
    await actualFs.ensureDir(moduleRoot);
    await actualFs.outputJson(path.join(projectRoot, 'thonnas-package.json'), {
      optionalDependencies: {
        '@thonnas/api-nest': '9.9.9',
      },
    });
    await actualFs.outputJson(path.join(projectRoot, 'thonnas-package.module.json'), {
      dependencies: {},
    });
    await actualFs.outputJson(path.join(moduleRoot, 'thonnas-package.json'), {
      name: '@thonnas/tm-user',
      version: '1.2.3',
      thonnas: { package_type: 'module' },
    });
    await actualFs.outputFile(path.join(moduleRoot, 'index.ts'), 'export const user = true;\n');
    await actualFs.outputFile(path.join(componentRoot, 'src', 'app.module.ts'), "import '@thonnas/tm-user';\n");
    await actualFs.outputJson(path.join(baselineComponentRoot, 'thonnas-package.json'), {
      name: '@thonnas/api-nest',
      version: '9.9.9',
      thonnas: {
        package_type: 'component',
        component_type: 'api',
        module_path: 'src/modules',
      },
    });

    mockedDiscoverModuleRelevantFiles.mockResolvedValue({
      modules: [],
      moduleOwnedFiles: [],
      referencingFiles: [],
    });
    const materializeSpy = jest
      .spyOn(ComponentBaselineCache.prototype, 'materializePackage')
      .mockResolvedValue({ dir: baselineComponentRoot, resolvedVersion: '9.9.9' });
    (mockedFs.pathExists as jest.Mock).mockImplementation(async (filePath: string) =>
      actualFs.pathExists(filePath),
    );
    (mockedFs.readJson as jest.Mock).mockImplementation(async (filePath: string) =>
      actualFs.readJson(filePath),
    );
    (mockedFs.readFile as unknown as jest.Mock).mockImplementation(async (filePath: string, encoding?: BufferEncoding) =>
      actualFs.readFile(filePath, encoding ?? 'utf8'),
    );

    try {
      const cmd = new ModuleBuildCommand({ ...defaultOpts, projectRoot }, 'tm-user', { aiProvider: 'inline' });
      await cmd.execute();

      expect(materializeSpy).toHaveBeenCalledWith('@thonnas/api-nest', '9.9.9', {
        applyInitialPatches: true,
      });
      expect(MockedModulePackageGenerator.prototype.generateDistArtifacts).toHaveBeenCalledWith(
        expect.objectContaining({
          moduleName: 'tm-user',
          modulePackageName: '@thonnas/tm-user',
          moduleVersion: '1.2.3',
          components: [
            expect.objectContaining({
              componentKey: 'api-nest',
              componentPath: componentRoot,
              modulePath: moduleRoot,
              thonnasPackage: expect.objectContaining({
                thonnas: expect.objectContaining({ package_type: 'component', module_path: 'src/modules' }),
              }),
              wiringFilePath: path.join(componentRoot, 'src', 'app.module.ts'),
            }),
          ],
        }),
      );
      expect(process.exitCode).toBe(0);
    } finally {
      materializeSpy.mockRestore();
      await actualFs.remove(projectRoot);
      await actualFs.remove(baselineComponentRoot);
    }
  });

  it('reports component resolution failures from folder-driven build discovery', async () => {
    mockedDiscoverModuleRelevantFiles.mockResolvedValue({
      modules: [],
      moduleOwnedFiles: [],
      referencingFiles: [],
    });
    (mockedFs.pathExists as jest.Mock).mockResolvedValue(true);
    (mockedFs.readdir as unknown as jest.Mock).mockResolvedValue([
      { name: 'api-nest', isDirectory: () => true },
    ]);
    (mockedFs.readJson as jest.Mock).mockImplementation(async (filePath: string) => {
      const normalized = filePath.replace(/\\/g, '/');
      if (normalized.endsWith('thonnas-package.json')) {
        return { optionalDependencies: { '@thonnas/api-nest': '1.0.0' } };
      }
      return {};
    });
    const materializeSpy = jest
      .spyOn(ComponentBaselineCache.prototype, 'materializePackage')
      .mockRejectedValue(new Error('Package not found'));

    try {
      const cmd = new ModuleBuildCommand(defaultOpts, 'tm-user');
      await cmd.execute();

      expect(mockedOutput.error).toHaveBeenCalledWith(
        expect.stringMatching(/Failed to resolve\/download compatible component "api-nest".*Package not found/),
      );
      expect(process.exitCode).toBe(1);
      expect(MockedModulePackageGenerator.prototype.generateDistArtifacts).not.toHaveBeenCalled();
    } finally {
      materializeSpy.mockRestore();
    }
  });

  it('reports schema errors when resolved compatible components lack module_path', async () => {
    mockedDiscoverModuleRelevantFiles.mockResolvedValue({
      modules: [],
      moduleOwnedFiles: [],
      referencingFiles: [],
    });
    const baselineComponentRoot = '/baseline/api-nest';
    (mockedFs.pathExists as jest.Mock).mockResolvedValue(true);
    (mockedFs.readdir as unknown as jest.Mock).mockResolvedValue([
      { name: 'api-nest', isDirectory: () => true },
    ]);
    (mockedFs.readJson as jest.Mock).mockImplementation(async (filePath: string) => {
      const normalized = filePath.replace(/\\/g, '/');
      if (normalized === `${baselineComponentRoot}/thonnas-package.json`) {
        return {
          name: '@thonnas/api-nest',
          version: '1.0.0',
          thonnas: { package_type: 'component', component_type: 'api' },
        };
      }
      if (normalized.endsWith('thonnas-package.json')) {
        return { optionalDependencies: { '@thonnas/api-nest': '1.0.0' } };
      }
      return {};
    });
    const materializeSpy = jest
      .spyOn(ComponentBaselineCache.prototype, 'materializePackage')
      .mockResolvedValue({ dir: baselineComponentRoot, resolvedVersion: '1.0.0' });

    try {
      const cmd = new ModuleBuildCommand(defaultOpts, 'tm-user');
      await cmd.execute();

      expect(mockedOutput.error).toHaveBeenCalledWith(
        expect.stringMatching(/Resolved component "api-nest".*missing required thonnas\.module_path/),
      );
      expect(process.exitCode).toBe(1);
      expect(MockedModulePackageGenerator.prototype.generateDistArtifacts).not.toHaveBeenCalled();
    } finally {
      materializeSpy.mockRestore();
    }
  });

  it('includes searched compatibility module paths when target module is absent', async () => {
    mockedDiscoverModuleRelevantFiles.mockResolvedValue({
      modules: [],
      moduleOwnedFiles: [],
      referencingFiles: [],
    });
    const baselineComponentRoot = '/baseline/api-nest';
    (mockedFs.readdir as unknown as jest.Mock).mockResolvedValue([
      { name: 'api-nest', isDirectory: () => true },
    ]);
    (mockedFs.pathExists as jest.Mock).mockImplementation(async (filePath: string) => {
      const normalized = String(filePath).replace(/\\/g, '/');
      if (normalized.endsWith('/components/api-nest/src/modules/tm-user')) return false;
      if (normalized.endsWith('/components/api-nest/src/modules/tm-user/thonnas-package.json')) return false;
      return true;
    });
    (mockedFs.readJson as jest.Mock).mockImplementation(async (filePath: string) => {
      const normalized = filePath.replace(/\\/g, '/');
      if (normalized === `${baselineComponentRoot}/thonnas-package.json`) {
        return {
          name: '@thonnas/api-nest',
          version: '1.0.0',
          thonnas: { package_type: 'component', component_type: 'api', module_path: 'src/modules' },
        };
      }
      if (normalized.endsWith('thonnas-package.json')) {
        return { optionalDependencies: { '@thonnas/api-nest': '1.0.0' } };
      }
      return {};
    });
    const materializeSpy = jest
      .spyOn(ComponentBaselineCache.prototype, 'materializePackage')
      .mockResolvedValue({ dir: baselineComponentRoot, resolvedVersion: '1.0.0' });

    try {
      const cmd = new ModuleBuildCommand(defaultOpts, 'tm-user');
      await cmd.execute();

      expect(mockedOutput.error).toHaveBeenCalledWith(
        expect.stringMatching(/Module "tm-user" not found.*components\/api-nest\/src\/modules\/tm-user/s),
      );
      expect(process.exitCode).toBe(1);
      expect(MockedModulePackageGenerator.prototype.generateDistArtifacts).not.toHaveBeenCalled();
    } finally {
      materializeSpy.mockRestore();
    }
  });

  it('should defer wiring patches with --ai-provider inline', async () => {
    mockedDiscoverModuleRelevantFiles.mockResolvedValue({
      ...defaultDiscoveryResult,
      referencingFiles: [
        {
          path: '/workspace/components/api-nest/src/app.module.ts',
          componentName: 'api-nest',
          relativePath: 'src/app.module.ts',
        },
      ],
    });
    (mockedFs.readFile as unknown as jest.Mock).mockResolvedValue('// wiring');
    const spy = jest.spyOn(inlineExtractWiring, 'writeInlineModuleBuildWiringPromptArtifact').mockResolvedValue();

    const cmd = new ModuleBuildCommand(defaultOpts, 'tm-health', {
      aiProvider: 'inline',
    });
    await cmd.execute();

    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        moduleName: 'tm-health',
        ref: expect.objectContaining({ componentName: 'api-nest' }),
      }),
    );
    expect(mockedHostAiProvider.create).not.toHaveBeenCalled();
    const genCall = (MockedModulePackageGenerator.prototype.generateDistArtifacts as jest.Mock).mock.calls[0][0];
    expect(genCall.wiringPatches?.get('api-nest')).toBeUndefined();
    spy.mockRestore();
  });

  it('should defer inline wiring even when useAiExtractor is false', async () => {
    mockedDiscoverModuleRelevantFiles.mockResolvedValue({
      ...defaultDiscoveryResult,
      referencingFiles: [
        {
          path: '/workspace/components/api-nest/src/app.module.ts',
          componentName: 'api-nest',
          relativePath: 'src/app.module.ts',
        },
      ],
    });
    (mockedFs.readFile as unknown as jest.Mock).mockResolvedValue('// wiring');
    const spy = jest.spyOn(inlineExtractWiring, 'writeInlineModuleBuildWiringPromptArtifact').mockResolvedValue();

    const cmd = new ModuleBuildCommand(defaultOpts, 'tm-health', {
      useAiExtractor: false,
      aiProvider: 'inline',
    });
    await cmd.execute();

    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('generates wiring patches from registry baseline without AI', async () => {
    baselineReadFileSpy.mockImplementation(async (_pkg: string, _ver: string, relativePath: string) => {
      if (relativePath === 'internal/common/thonnas/cache/provider.go') {
        return 'baseline provider\n';
      }
      throw new Error('File not found in package: missing');
    });
    (mockedFs.readFile as unknown as jest.Mock).mockImplementation(async (filePath: string) => {
      const normalized = String(filePath).replace(/\\/g, '/');
      if (normalized.endsWith('internal/common/thonnas/cache/provider.go')) {
        return 'target provider\n';
      }
      return 'content';
    });
    (mockedFs.readJson as jest.Mock).mockImplementation(async (filePath: string) => {
      const normalized = filePath.replace(/\\/g, '/');
      if (normalized.endsWith('/thonnas-package.json') && !normalized.includes('/components/')) {
        return { optionalDependencies: { '@thonnas/api-go': '0.1.0' } };
      }
      if (normalized.endsWith('api-go/thonnas-package.json')) {
        return { thonnas: { wiring_file: 'internal/app/wiring.go', module_path: 'internal/modules' } };
      }
      return {};
    });
    mockedDiscoverModuleRelevantFiles.mockResolvedValue({
      ...defaultDiscoveryResult,
      referencingFiles: [
        {
          path: '/repo/components/api-go/internal/common/thonnas/cache/provider.go',
          componentName: 'api-go',
          relativePath: 'internal/common/thonnas/cache/provider.go',
        },
      ],
    });

    const cmd = new ModuleBuildCommand(defaultOpts, 'tm-cache-redis', { aiProvider: 'inline' });
    await cmd.execute();

    expect(mockedHostAiProvider.create).not.toHaveBeenCalled();
    expect(MockedAIModuleWiringExtractor.prototype.extractModuleWiringPatch).not.toHaveBeenCalled();
    const genCall = (MockedModulePackageGenerator.prototype.generateDistArtifacts as jest.Mock).mock.calls[0][0];
    const wiringPatch = genCall.wiringPatches.get(
      'api-go:internal/common/thonnas/cache/provider.go',
    );
    expect(wiringPatch?.targetPath).toBe('components/api-go/internal/common/thonnas/cache/provider.go');
    expect(wiringPatch?.patchContent).toContain('-baseline provider');
    expect(wiringPatch?.patchContent).toContain('+target provider');
  });

  it('passes multiple wiring patches for the same component to the generator', async () => {
    mockedDiscoverModuleRelevantFiles.mockResolvedValue({
      ...defaultDiscoveryResult,
      referencingFiles: [
        { path: '/repo/components/api-nest/src/app.module.ts', componentName: 'api-nest', relativePath: 'src/app.module.ts' },
        { path: '/repo/components/api-nest/src/bootstrap.ts', componentName: 'api-nest', relativePath: 'src/bootstrap.ts' },
      ],
    });
    const cmd = new ModuleBuildCommand(defaultOpts, 'tm-health', {
      useAiExtractor: true,
    });
    await cmd.execute();

    const genCall = (MockedModulePackageGenerator.prototype.generateDistArtifacts as jest.Mock).mock.calls[0][0];
    expect(genCall.wiringPatches.get('api-nest:src/app.module.ts')).toMatchObject({
      targetPath: 'components/api-nest/src/app.module.ts',
      patchContent: 'patch',
    });
    expect(genCall.wiringPatches.get('api-nest:src/bootstrap.ts')).toMatchObject({
      targetPath: 'components/api-nest/src/bootstrap.ts',
      patchContent: 'patch',
    });
  });

  it('consumes completed inline wiring results without invoking AI', async () => {
    const inlinePatch = 'diff --git a/src/app.module.ts b/src/app.module.ts\n';
    mockedDiscoverModuleRelevantFiles.mockResolvedValue({
      ...defaultDiscoveryResult,
      referencingFiles: [
        { path: '/repo/components/api-nest/src/app.module.ts', componentName: 'api-nest', relativePath: 'src/app.module.ts' },
      ],
    });
    (mockedFs.pathExists as jest.Mock).mockImplementation(async (filePath: string) => {
      const normalized = String(filePath).replace(/\\/g, '/');
      if (normalized.includes('.thonnas/tmp/module-build-inline/results/')) return true;
      return true;
    });
    (mockedFs.readFile as unknown as jest.Mock).mockImplementation(async (filePath: string) => {
      const normalized = String(filePath).replace(/\\/g, '/');
      if (normalized.includes('.thonnas/tmp/module-build-inline/results/')) return inlinePatch;
      return 'module-present content';
    });

    const cmd = new ModuleBuildCommand(defaultOpts, 'tm-health', { aiProvider: 'inline' });
    await cmd.execute();

    expect(mockedHostAiProvider.create).not.toHaveBeenCalled();
    const genCall = (MockedModulePackageGenerator.prototype.generateDistArtifacts as jest.Mock).mock.calls[0][0];
    expect(genCall.wiringPatches.get('api-nest:src/app.module.ts')).toEqual({
      targetPath: 'components/api-nest/src/app.module.ts',
      patchContent: 'diff --git a/components/api-nest/src/app.module.ts b/components/api-nest/src/app.module.ts\n',
    });
  });

  it('should pass updateModuleOwnedPatches to generator when --prev-version is set', async () => {
    mockedDiscoverModuleRelevantFiles.mockResolvedValue({
      ...defaultDiscoveryResult,
      moduleOwnedFiles: [
        {
          path: '/repo/components/api-nest/src/modules/tm-health/index.ts',
          componentName: 'api-nest',
          relativePath: 'src/modules/tm-health/index.ts',
          module: defaultDiscoveredModules[0],
        },
      ],
    });
    (mockedFs.pathExists as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.includes('prev') && s.endsWith('index.ts')) return true;
      return true;
    });
    (mockedFs.readFile as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.includes('prev')) return '// old content';
      return '// content';
    });
    const cmd = new ModuleBuildCommand({ ...defaultOpts, projectRoot: '/repo' }, 'tm-health', {
      prevVersion: '/repo/prev',
    });
    await cmd.execute();

    expect(MockedModulePackageGenerator.prototype.generateDistArtifacts).toHaveBeenCalledWith(
      expect.objectContaining({
        moduleName: 'tm-health',
        updateModuleOwnedPatches: expect.any(Map),
        fromVersion: undefined,
      })
    );
    const callArg = (MockedModulePackageGenerator.prototype.generateDistArtifacts as jest.Mock).mock
      .calls[0][0];
    expect(callArg.updateModuleOwnedPatches).toBeDefined();
    expect(callArg.updateModuleOwnedPatches.get('api-nest')).toHaveLength(1);
    expect(callArg.updateModuleOwnedPatches.get('api-nest')![0]).toMatchObject({
      targetPath: expect.stringContaining('index.ts'),
      operation: expect.stringMatching(/add|diff/),
    });
    expect(callArg.moduleOwnedPatches).toBeUndefined();
  });

  it('should produce JSON output with --json', async () => {
    const cmd = new ModuleBuildCommand({ ...defaultOpts, json: true }, 'tm-health');
    await cmd.execute();

    expect(mockedOutput.success).toHaveBeenCalledWith(
      'Module build complete',
      expect.objectContaining({
        module: 'tm-health',
        version: '1.0.0',
        patchCount: 5,
        components: expect.arrayContaining(['api-nest', 'api-go']),
      })
    );
  });

  it('should set exit code 0 on success', async () => {
    const cmd = new ModuleBuildCommand(defaultOpts, 'tm-health');
    await cmd.execute();

    expect(process.exitCode).toBe(0);
  });

  it('should set exit code non-zero on failure', async () => {
    mockedValidateModuleDependencies.mockRejectedValue(new Error('Dependency validation failed'));

    const cmd = new ModuleBuildCommand(defaultOpts, 'tm-health');
    await cmd.execute();

    expect(mockedOutput.error).toHaveBeenCalledWith(
      expect.stringMatching(/Module build failed.*Dependency validation failed/)
    );
    expect(process.exitCode).toBe(1);
  });

  describe('previous-release baseline (FEAT-014)', () => {
    const tagPlan: BaselinePlan = {
      source: 'tag',
      tag: '1.9.0',
      version: '1.9.0',
      commit: 'a'.repeat(40),
      subpath: '',
      untaggedBetween: [],
    };

    it('resolves the baseline by default, passing module name, version and root', async () => {
      const cmd = new ModuleBuildCommand({ ...defaultOpts, projectRoot: '/repo' }, 'tm-health', { version: '2.0.0' });
      await cmd.execute();

      expect(mockedResolveBaseline).toHaveBeenCalledTimes(1);
      expect(mockedResolveBaseline).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'module',
          buildRoot: path.resolve('/repo'),
          unscopedName: 'tm-health',
          currentVersion: '2.0.0',
          prevVersionPath: undefined,
          noUpdateSet: undefined,
        }),
      );
    });

    it('builds the update set against the auto-detected tag and reports its version', async () => {
      mockedResolveBaseline.mockResolvedValue(tagPlan);
      mockedAcquire.mockImplementation(async (plan) =>
        fakeHandle(plan, { path: '/snap/tree', version: '1.9.0', source: 'tag', tag: '1.9.0', owned: true }),
      );
      const cmd = new ModuleBuildCommand({ ...defaultOpts, projectRoot: '/repo' }, 'tm-health', { version: '2.0.0' });
      await cmd.execute();

      expect(mockedAcquire).toHaveBeenCalledWith(tagPlan, expect.objectContaining({ unscopedName: 'tm-health' }));
      expect(MockedModulePackageGenerator.prototype.generateDistArtifacts).toHaveBeenCalledWith(
        expect.objectContaining({
          fromVersion: '1.9.0',
          updateModuleOwnedPatches: expect.any(Map),
          updateWiringPatches: expect.any(Map),
        }),
      );
      expect(process.exitCode).toBe(0);
    });

    it('--prev-version bypasses auto-detection and behaves as before (AC-5.1)', async () => {
      const cmd = new ModuleBuildCommand({ ...defaultOpts, projectRoot: '/repo' }, 'tm-health', {
        prevVersion: '/repo/prev',
      });
      await cmd.execute();

      expect(mockedResolveBaseline).toHaveBeenCalledWith(expect.objectContaining({ prevVersionPath: '/repo/prev' }));
      expect(MockedModulePackageGenerator.prototype.generateDistArtifacts).toHaveBeenCalledWith(
        expect.objectContaining({ updateModuleOwnedPatches: expect.any(Map) }),
      );
    });

    it('--no-update-set builds the create-all set only (AC-6.5)', async () => {
      const cmd = new ModuleBuildCommand({ ...defaultOpts, projectRoot: '/repo' }, 'tm-health', { noUpdateSet: true });
      await cmd.execute();

      expect(mockedResolveBaseline).toHaveBeenCalledWith(expect.objectContaining({ noUpdateSet: true }));
      const arg = (MockedModulePackageGenerator.prototype.generateDistArtifacts as jest.Mock).mock.calls[0][0];
      expect(arg.updateWiringPatches).toBeUndefined();
      expect(arg.updateModuleOwnedPatches).toBeUndefined();
      expect(arg.fromVersion).toBeUndefined();
      expect(process.exitCode).toBe(0);
    });

    it('rejects --prev-version together with --no-update-set before any work (AC-5.2)', async () => {
      const cmd = new ModuleBuildCommand(defaultOpts, 'tm-health', { prevVersion: '/repo/prev', noUpdateSet: true });
      await cmd.execute();

      expect(mockedOutput.error).toHaveBeenCalledWith(expect.stringContaining('mutually exclusive'));
      expect(process.exitCode).toBe(1);
      expect(mockedGitValidator.ensureCleanWorkingDirectoryAt).not.toHaveBeenCalled();
      expect(mockedResolveBaseline).not.toHaveBeenCalled();
      expect(mockedDiscoverModuleRelevantFiles).not.toHaveBeenCalled();
    });

    it('fails fast with exit code 3 and the raw message when no baseline can be resolved (AC-9.3)', async () => {
      const err = BaselineUnresolvedError.noPreviousTag('2.0.0');
      mockedResolveBaseline.mockRejectedValue(err);
      const cmd = new ModuleBuildCommand({ ...defaultOpts, projectRoot: '/repo' }, 'tm-health', { version: '2.0.0' });
      await cmd.execute();

      expect(process.exitCode).toBe(3);
      expect(mockedOutput.error).toHaveBeenCalledWith(err.message);
      expect(mockedOutput.error).not.toHaveBeenCalledWith(expect.stringContaining('Module build failed'));
      // Fail fast: nothing expensive ran and nothing was created.
      expect(mockedDiscoverModuleRelevantFiles).not.toHaveBeenCalled();
      expect(mockedAcquire).not.toHaveBeenCalled();
      expect(MockedModulePackageGenerator.prototype.generateDistArtifacts).not.toHaveBeenCalled();
    });

    it('maps a baseline error raised while acquiring (e.g. version mismatch) to exit code 3', async () => {
      mockedResolveBaseline.mockResolvedValue(tagPlan);
      mockedAcquire.mockRejectedValue(BaselineUnresolvedError.versionMismatch('1.9.0', '1.9.0', '1.8.0'));
      const cmd = new ModuleBuildCommand({ ...defaultOpts, projectRoot: '/repo' }, 'tm-health', { version: '2.0.0' });
      await cmd.execute();

      expect(process.exitCode).toBe(3);
      expect(MockedModulePackageGenerator.prototype.generateDistArtifacts).not.toHaveBeenCalled();
    });

    it('does not create a snapshot when the build returns early (module not found)', async () => {
      mockedResolveBaseline.mockResolvedValue(tagPlan);
      mockedDiscoverModuleRelevantFiles.mockResolvedValue({ modules: [], moduleOwnedFiles: [], referencingFiles: [] });
      const cmd = new ModuleBuildCommand({ ...defaultOpts, projectRoot: '/repo' }, 'tm-health', { version: '2.0.0' });
      await cmd.execute();

      expect(process.exitCode).toBe(1);
      expect(mockedResolveBaseline).toHaveBeenCalled();
      expect(mockedAcquire).not.toHaveBeenCalled();
    });

    it('releases the baseline with success=true after a good build (AC-3.1)', async () => {
      let handle!: BaselineHandle & { release: jest.Mock };
      mockedResolveBaseline.mockResolvedValue(tagPlan);
      mockedAcquire.mockImplementation(async (plan) => {
        handle = fakeHandle(plan, { path: '/snap/tree', version: '1.9.0', owned: true, source: 'tag' });
        return handle;
      });
      const cmd = new ModuleBuildCommand({ ...defaultOpts, projectRoot: '/repo' }, 'tm-health', { version: '2.0.0' });
      await cmd.execute();

      expect(handle.release).toHaveBeenCalledTimes(1);
      expect(handle.release).toHaveBeenCalledWith(true);
    });

    it('releases the baseline with success=false when the build fails after acquiring', async () => {
      let handle!: BaselineHandle & { release: jest.Mock };
      mockedResolveBaseline.mockResolvedValue(tagPlan);
      mockedAcquire.mockImplementation(async (plan) => {
        handle = fakeHandle(plan, { path: '/snap/tree', version: '1.9.0', owned: true, source: 'tag' });
        return handle;
      });
      (MockedModulePackageGenerator.prototype.generateDistArtifacts as jest.Mock).mockRejectedValue(new Error('disk full'));
      const cmd = new ModuleBuildCommand({ ...defaultOpts, projectRoot: '/repo' }, 'tm-health', { version: '2.0.0' });
      await cmd.execute();

      expect(process.exitCode).toBe(1);
      expect(handle.release).toHaveBeenCalledTimes(1);
      expect(handle.release).toHaveBeenCalledWith(false);
    });

    it('does not fail the build when baseline cleanup throws', async () => {
      mockedResolveBaseline.mockResolvedValue(tagPlan);
      mockedAcquire.mockImplementation(async (plan) =>
        fakeHandle(plan, {
          path: '/snap/tree',
          version: '1.9.0',
          owned: true,
          source: 'tag',
          release: jest.fn().mockRejectedValue(new Error('EBUSY')),
        }),
      );
      const cmd = new ModuleBuildCommand({ ...defaultOpts, projectRoot: '/repo' }, 'tm-health', { version: '2.0.0' });
      await cmd.execute();

      expect(process.exitCode).toBe(0);
      expect(Logger.warn).toHaveBeenCalledWith(expect.stringContaining('EBUSY'));
    });

    describe('--prev-ref and flag conflicts (phase 2)', () => {
      it('passes --prev-ref into the baseline request', async () => {
        const cmd = new ModuleBuildCommand({ ...defaultOpts, projectRoot: '/repo' }, 'tm-health', { prevRef: '1.2.3' });
        await cmd.execute();
        expect(mockedResolveBaseline).toHaveBeenCalledWith(expect.objectContaining({ prevRef: '1.2.3' }));
        expect(process.exitCode).toBe(0);
      });

      it.each([
        ['--prev-ref with --prev-version', { prevRef: '1.0.0', prevVersion: '/repo/prev' }, ['--prev-ref', '--prev-version']],
        ['--prev-ref with --no-update-set', { prevRef: '1.0.0', noUpdateSet: true }, ['--prev-ref', '--no-update-set']],
        ['--prev-version with --no-update-set', { prevVersion: '/p', noUpdateSet: true }, ['--prev-version', '--no-update-set']],
      ])('rejects %s before any work with exit 1 naming both flags', async (_label, opts, flags) => {
        const cmd = new ModuleBuildCommand(defaultOpts, 'tm-health', opts);
        await cmd.execute();
        for (const flag of flags) {
          expect(mockedOutput.error).toHaveBeenCalledWith(expect.stringContaining(flag));
        }
        expect(process.exitCode).toBe(1);
        expect(mockedGitValidator.ensureCleanWorkingDirectoryAt).not.toHaveBeenCalled();
        expect(mockedResolveBaseline).not.toHaveBeenCalled();
      });

      it('treats an empty --prev-ref as given, so it conflicts with --no-update-set', async () => {
        await new ModuleBuildCommand(defaultOpts, 'tm-health', { prevRef: '', noUpdateSet: true }).execute();
        expect(mockedOutput.error).toHaveBeenCalledWith(expect.stringContaining('--prev-ref'));
        expect(process.exitCode).toBe(1);
      });

      it('maps an unknown --prev-ref (exit-code-3 error) to exit 3 with the raw message', async () => {
        const err = BaselineUnresolvedError.refNotFound('9.9.9', ['tag tm-health-9.9.9', 'git ref 9.9.9']);
        mockedResolveBaseline.mockRejectedValue(err);
        const cmd = new ModuleBuildCommand({ ...defaultOpts, projectRoot: '/repo' }, 'tm-health', { prevRef: '9.9.9' });
        await cmd.execute();
        expect(process.exitCode).toBe(3);
        expect(mockedOutput.error).toHaveBeenCalledWith(err.message);
        expect(MockedModulePackageGenerator.prototype.generateDistArtifacts).not.toHaveBeenCalled();
      });

      it('keeps exit code 3 under --json (the error goes through OutputFormatter, which emits JSON)', async () => {
        mockedResolveBaseline.mockRejectedValue(BaselineUnresolvedError.noPreviousTag('2.0.0'));
        const cmd = new ModuleBuildCommand({ ...defaultOpts, json: true, projectRoot: '/repo' }, 'tm-health', {
          version: '2.0.0',
        });
        await cmd.execute();
        expect(process.exitCode).toBe(3);
        expect(mockedOutput.error).toHaveBeenCalledTimes(1);
      });
    });

    describe('sibling hint (AC-5.3)', () => {
      it.each([
        ['/work/tm-health-prev', '/work/tm-health', true],
        ['/work/tm-health-prev/', '/work/tm-health', true],
        ['/work/tm-health/prev', '/work/tm-health', false],
        ['/work/tm-health', '/work/tm-health', false],
        ['/elsewhere/tm-health', '/work/tm-health', false],
      ])('isSiblingOfBuildRoot(%s, %s) = %s', (prev, root, expected) => {
        expect(isSiblingOfBuildRoot(prev, root)).toBe(expected);
      });

      it('ignores case and separators for Windows paths with spaces', () => {
        // Backslash paths are drive paths only on Windows; on POSIX they are plain names that both
        // resolve into the current directory, so the case-insensitive check only applies on win32.
        if (process.platform !== 'win32') return;
        expect(isSiblingOfBuildRoot('C:\\My Work\\tm-health-prev', 'c:\\my work\\TM-health')).toBe(true);
      });

      it('prints a one-line hint for a sibling --prev-version path and still builds', async () => {
        const root = path.resolve('/repo/tm-health');
        const prev = path.resolve('/repo/tm-health-prev');
        mockedResolveBaseline.mockResolvedValue({ source: 'path', path: prev });
        const cmd = new ModuleBuildCommand({ ...defaultOpts, projectRoot: root }, 'tm-health', { prevVersion: prev });
        await cmd.execute();
        expect(Logger.info).toHaveBeenCalledWith(expect.stringContaining('sibling'));
        expect(process.exitCode).toBe(0);
      });

      it('prints no hint for a nested path or when quiet', async () => {
        const root = path.resolve('/repo/tm-health');
        mockedResolveBaseline.mockResolvedValue({ source: 'path', path: path.join(root, 'prev') });
        await new ModuleBuildCommand({ ...defaultOpts, projectRoot: root }, 'tm-health', { prevVersion: 'x' }).execute();
        expect(Logger.info).not.toHaveBeenCalledWith(expect.stringContaining('sibling'));

        const sibling = path.resolve('/repo/tm-health-prev');
        mockedResolveBaseline.mockResolvedValue({ source: 'path', path: sibling });
        await new ModuleBuildCommand({ ...defaultOpts, quiet: true, projectRoot: root }, 'tm-health', {
          prevVersion: sibling,
        }).execute();
        expect(Logger.info).not.toHaveBeenCalledWith(expect.stringContaining('sibling'));
      });
    });

    describe('retained baseline and --json baseline object (phase 2)', () => {
      let stderrSpy: jest.SpyInstance;
      beforeEach(() => {
        stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
      });
      afterEach(() => stderrSpy.mockRestore());

      const ownedHandle = (plan: BaselinePlan) =>
        fakeHandle(plan, {
          path: '/snap/x/tree',
          ownerDir: '/snap/x',
          version: '1.9.0',
          source: 'tag',
          tag: '1.9.0',
          commit: 'a'.repeat(40),
          owned: true,
        });

      it('prints where a failed build left its baseline, on stderr', async () => {
        mockedResolveBaseline.mockResolvedValue(tagPlan);
        mockedAcquire.mockImplementation(async (plan) => ownedHandle(plan));
        (MockedModulePackageGenerator.prototype.generateDistArtifacts as jest.Mock).mockRejectedValue(new Error('disk full'));
        await new ModuleBuildCommand({ ...defaultOpts, projectRoot: '/repo' }, 'tm-health', { version: '2.0.0' }).execute();
        const written = stderrSpy.mock.calls.map((c) => String(c[0])).join('');
        expect(written).toContain('/snap/x');
        expect(written).toContain('next successful build removes it');
      });

      it('prints no retained-path message after a successful build', async () => {
        mockedResolveBaseline.mockResolvedValue(tagPlan);
        mockedAcquire.mockImplementation(async (plan) => ownedHandle(plan));
        await new ModuleBuildCommand({ ...defaultOpts, projectRoot: '/repo' }, 'tm-health', { version: '2.0.0' }).execute();
        expect(stderrSpy).not.toHaveBeenCalled();
      });

      it('never claims a retained path for a user-supplied --prev-version directory', async () => {
        mockedResolveBaseline.mockResolvedValue({ source: 'path', path: '/repo/prev' });
        (MockedModulePackageGenerator.prototype.generateDistArtifacts as jest.Mock).mockRejectedValue(new Error('disk full'));
        await new ModuleBuildCommand({ ...defaultOpts, projectRoot: '/repo' }, 'tm-health', { prevVersion: '/repo/prev' }).execute();
        expect(stderrSpy).not.toHaveBeenCalled();
      });

      const successData = (): Record<string, unknown> => {
        const call = (mockedOutput.success as jest.Mock).mock.calls.find((c) => c[0] === 'Module build complete');
        return call![1] as Record<string, unknown>;
      };

      it('adds a baseline object for a tag source and keeps prevVersion', async () => {
        mockedResolveBaseline.mockResolvedValue(tagPlan);
        mockedAcquire.mockImplementation(async (plan) => ownedHandle(plan));
        await new ModuleBuildCommand({ ...defaultOpts, json: true, projectRoot: '/repo' }, 'tm-health', {
          version: '2.0.0',
        }).execute();
        const data = successData();
        expect(data.prevVersion).toBe(true);
        expect(data.baseline).toEqual({
          source: 'tag',
          version: '1.9.0',
          tag: '1.9.0',
          commit: 'a'.repeat(40),
          path: '/snap/x/tree',
          retained: false,
        });
      });

      it('describes a ref source without a tag', async () => {
        const plan: BaselinePlan = { source: 'ref', ref: 'main', commit: 'b'.repeat(40), subpath: '' };
        mockedResolveBaseline.mockResolvedValue(plan);
        mockedAcquire.mockImplementation(async (p) =>
          fakeHandle(p, { path: '/snap/y/tree', version: '1.8.0', source: 'ref', commit: 'b'.repeat(40), owned: true }),
        );
        await new ModuleBuildCommand({ ...defaultOpts, json: true, projectRoot: '/repo' }, 'tm-health', {
          prevRef: 'main',
        }).execute();
        const baseline = successData().baseline as Record<string, unknown>;
        expect(baseline).toMatchObject({ source: 'ref', version: '1.8.0', commit: 'b'.repeat(40), retained: false });
        expect(baseline).not.toHaveProperty('tag');
      });

      it('describes a path source and a none source', async () => {
        mockedResolveBaseline.mockResolvedValue({ source: 'path', path: '/repo/prev' });
        await new ModuleBuildCommand({ ...defaultOpts, json: true, projectRoot: '/repo' }, 'tm-health', {
          prevVersion: '/repo/prev',
        }).execute();
        expect(successData().baseline).toMatchObject({ source: 'path', path: '/repo/prev', retained: false });

        (mockedOutput.success as jest.Mock).mockClear();
        mockedResolveBaseline.mockResolvedValue({ source: 'none' });
        await new ModuleBuildCommand({ ...defaultOpts, json: true, projectRoot: '/repo' }, 'tm-health', {
          noUpdateSet: true,
        }).execute();
        expect(successData().baseline).toEqual({ source: 'none' });
        expect(successData().prevVersion).toBe(false);
      });
    });
  });
});

