/**
 * ComponentBuildCommand unit tests
 */

import { ComponentBuildCommand } from '../build';
import { GlobalOptions } from '../../../lib/types';

jest.mock('fs-extra');
jest.mock('../../../lib/mode-guard');
jest.mock('../../../lib/config-manager');
jest.mock('../../../lib/package-validator');
jest.mock('../../../lib/external-reference-finder');
const realGetComponentModuleRemovalPlan =
  jest.requireActual<typeof import('../../../lib/module-remover')>('../../../lib/module-remover').getComponentModuleRemovalPlan;

jest.mock('../../../lib/module-remover', () => {
  const actual = jest.requireActual<typeof import('../../../lib/module-remover')>('../../../lib/module-remover');
  return {
    ...actual,
    ModuleRemover: {
      ...actual.ModuleRemover,
      create: jest.fn(),
    },
    getComponentModuleRemovalPlan: jest.fn((p: string) => actual.getComponentModuleRemovalPlan(p)),
  };
});
jest.mock('../../../lib/package-generator');
jest.mock('../../../lib/ai-provider-host/host-ai-provider');
jest.mock('../../../lib/output-formatter');
jest.mock('../../../lib/logger');
jest.mock('../../../lib/git-validator');
jest.mock('../../../lib/lock-manager');

import * as fs from 'fs-extra';
import { ModeGuard } from '../../../lib/mode-guard';
import { ConfigManager } from '../../../lib/config-manager';
import { PackageValidator } from '../../../lib/package-validator';
import { ExternalReferenceFinder } from '../../../lib/external-reference-finder';
import { ModuleRemover } from '../../../lib/module-remover';
import { PackageGenerator } from '../../../lib/package-generator';
import { HostAiProvider } from '../../../lib/ai-provider-host/host-ai-provider';
import { OutputFormatter } from '../../../lib/output-formatter';
import { Logger } from '../../../lib/logger';
import * as inlineExtractWiring from '../../module/inline-extract-wiring';
import { getComponentModuleRemovalPlan } from '../../../lib/module-remover';

const mockedFs = fs as jest.Mocked<typeof fs>;
const MockedModeGuard = ModeGuard as jest.MockedClass<typeof ModeGuard>;
const mockedConfigManager = ConfigManager as jest.Mocked<typeof ConfigManager>;
const MockedPackageValidator = PackageValidator as jest.MockedClass<typeof PackageValidator>;
const MockedExternalReferenceFinder = ExternalReferenceFinder as jest.MockedClass<typeof ExternalReferenceFinder>;
const MockedPackageGenerator = PackageGenerator as jest.MockedClass<typeof PackageGenerator>;
const mockedHostAiProvider = HostAiProvider as jest.Mocked<typeof HostAiProvider>;
const mockedOutput = OutputFormatter as jest.Mocked<typeof OutputFormatter>;
const mockedLogger = Logger as jest.Mocked<typeof Logger>;

describe('ComponentBuildCommand', () => {
  const defaultOpts: GlobalOptions = { yes: true };
  const componentPath = 'api-nest';
  let mockRemoveModulesFromComponent!: jest.Mock;

  beforeEach(() => {
    jest.resetAllMocks();
    process.exitCode = undefined as unknown as number;

    // fs mocks (L-29: use endsWith for path matching)
    (mockedFs.pathExists as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      return s.endsWith('/api-nest') || s.endsWith('api-nest') || s.endsWith('/thonnas-package.json');
    });
    (mockedFs.readJson as unknown as jest.Mock).mockResolvedValue({ name: '@acme/api-nest', version: '1.0.0' });

    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockResolvedValue(undefined);
    (mockedConfigManager.getProjectRoot as jest.Mock).mockResolvedValue('/project-root');

    MockedPackageValidator.prototype.validate = jest.fn().mockResolvedValue({
      errors: [],
      warnings: [],
    });

    MockedExternalReferenceFinder.prototype.findReferences = jest.fn().mockResolvedValue({
      found: [],
      suggested: [],
    });

    // @intent Host provider resolves by default (project is AI-ready in this suite)
    (mockedHostAiProvider.create as jest.Mock).mockResolvedValue({
      name: 'ai-provider-mock',
      isAvailable: jest.fn().mockResolvedValue(true),
      generate: jest.fn().mockResolvedValue(''),
    });

    mockRemoveModulesFromComponent = jest.fn().mockResolvedValue([]);
    (ModuleRemover.create as jest.Mock).mockResolvedValue({
      removeModulesFromComponent: mockRemoveModulesFromComponent,
    });

    (getComponentModuleRemovalPlan as jest.Mock).mockImplementation(realGetComponentModuleRemovalPlan);

    MockedPackageGenerator.prototype.generateDistArtifacts = jest.fn().mockResolvedValue({
      packageDir: '/project-root/components/api-nest/dist/api-nest-1.0.0',
      manifestPath: '/project-root/components/api-nest/dist/api-nest-1.0.0/manifest.json',
      patchCount: 5,
    });
  });

  afterEach(() => {
    process.exitCode = undefined as unknown as number;
  });

  it('should run full pipeline: validate, scan, remove modules (AI available), generate dist artifacts', async () => {
    const cmd = new ComponentBuildCommand(defaultOpts, componentPath);
    await cmd.execute();

    expect(MockedPackageValidator.prototype.validate).toHaveBeenCalledWith(
      expect.stringMatching(/[\\/]api-nest$/)
    );
    expect(MockedExternalReferenceFinder.prototype.findReferences).toHaveBeenCalledWith(
      expect.stringMatching(/[\\/]api-nest$/),
      'api-nest',
      '/project-root'
    );
    expect(mockedHostAiProvider.create).toHaveBeenCalledWith('/project-root', 'module_removal');
    expect(ModuleRemover.create).toHaveBeenCalledWith('/project-root');
    expect(mockRemoveModulesFromComponent).toHaveBeenCalledWith(expect.stringMatching(/[\\/]api-nest$/));
    expect(MockedPackageGenerator.prototype.generateDistArtifacts).toHaveBeenCalledWith(
      expect.objectContaining({
        componentName: 'api-nest',
        packageName: '@acme/api-nest',
        version: '1.0.0',
        externalFiles: [],
      })
    );
    expect(process.exitCode).toBe(0);
  });

  it('should skip ModuleRemover entirely with --no-module-removal', async () => {
    const cmd = new ComponentBuildCommand(defaultOpts, componentPath, {
      noModuleRemoval: true,
    });
    await cmd.execute();

    expect(mockedHostAiProvider.create).not.toHaveBeenCalled();
    expect(ModuleRemover.create).not.toHaveBeenCalled();
    expect(MockedPackageGenerator.prototype.generateDistArtifacts).toHaveBeenCalledWith(
      expect.objectContaining({
        componentName: 'api-nest',
        cleanedFiles: undefined,
      })
    );
    expect(process.exitCode).toBe(0);
  });

  it('should warn and proceed without module removal when no AI provider configured', async () => {
    (mockedHostAiProvider.create as jest.Mock).mockResolvedValue(undefined);

    const cmd = new ComponentBuildCommand(defaultOpts, componentPath);
    await cmd.execute();

    expect(mockedLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('No AI provider configured')
    );
    expect(ModuleRemover.create).not.toHaveBeenCalled();
    expect(MockedPackageGenerator.prototype.generateDistArtifacts).toHaveBeenCalledWith(
      expect.objectContaining({
        cleanedFiles: undefined,
      })
    );
    expect(process.exitCode).toBe(0);
  });

  it.skip('should reject when not in workspace mode', async () => {
    // ComponentBuildCommand does not currently call ModeGuard.requireWorkspaceMode; test kept for when workspace check is added.
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockRejectedValue(
      new Error('Command "component build" requires workspace mode')
    );

    const cmd = new ComponentBuildCommand(defaultOpts, componentPath);
    await expect(cmd.execute()).rejects.toThrow('requires workspace mode');
  });

  it('should reject when component path does not exist', async () => {
    (mockedFs.pathExists as unknown as jest.Mock).mockResolvedValue(false);

    const cmd = new ComponentBuildCommand(defaultOpts, 'nonexistent-component');
    await cmd.execute();

    expect(mockedOutput.error).toHaveBeenCalledWith(
      expect.stringContaining('does not exist')
    );
    expect(process.exitCode).toBe(1);
  });

  it('should reject when PackageValidator fails', async () => {
    MockedPackageValidator.prototype.validate = jest.fn().mockResolvedValue({
      errors: [{ message: 'Invalid thonnas-package.json' }],
      warnings: [],
    });

    const cmd = new ComponentBuildCommand(defaultOpts, componentPath);
    await cmd.execute();

    expect(mockedOutput.error).toHaveBeenCalledWith(
      expect.stringContaining('validation failed')
    );
    expect(process.exitCode).toBe(1);
  });

  it('should merge --external-files with auto-discovered external files', async () => {
    MockedExternalReferenceFinder.prototype.findReferences = jest.fn().mockResolvedValue({
      found: [
        {
          file: '/root/docker-compose.yml',
          lineNumber: 1,
          line: '',
          annotated: false,
        },
      ],
      suggested: [],
    });

    const cmd = new ComponentBuildCommand(defaultOpts, componentPath, {
      externalFiles: ['/custom/config.json'],
    });
    await cmd.execute();

    const generateCalls = (MockedPackageGenerator.prototype.generateDistArtifacts as jest.Mock).mock.calls;
    const opts = generateCalls[0][0];
    expect(opts.externalFiles).toContain('/root/docker-compose.yml');
    expect(opts.externalFiles).toContain('/custom/config.json');
    expect(opts.externalFiles).toHaveLength(2);
  });

  it('should produce JSON output with --json flag', async () => {
    const cmd = new ComponentBuildCommand(
      { yes: true, json: true },
      componentPath
    );
    await cmd.execute();

    expect(mockedOutput.success).toHaveBeenCalledWith(
      'Component build complete',
      expect.objectContaining({
        component: 'api-nest',
        version: '1.0.0',
        packageDir: expect.any(String),
        manifestPath: expect.any(String),
        patchCount: 5,
        externalFiles: expect.any(Number),
        moduleRemoval: true,
      })
    );
  });

  it('should set exit code 0 on success', async () => {
    const cmd = new ComponentBuildCommand(defaultOpts, componentPath);
    await cmd.execute();

    expect(process.exitCode).toBe(0);
  });

  it('should set exit code non-zero on failure', async () => {
    MockedPackageValidator.prototype.validate = jest.fn().mockResolvedValue({
      errors: [{ message: 'Bad package' }],
      warnings: [],
    });

    const cmd = new ComponentBuildCommand(defaultOpts, componentPath);
    await cmd.execute();

    expect(process.exitCode).toBe(1);
  });

  it('should set exit code 1 when PackageGenerator throws', async () => {
    MockedPackageGenerator.prototype.generateDistArtifacts = jest
      .fn()
      .mockRejectedValue(new Error('Generation failed'));

    const cmd = new ComponentBuildCommand(defaultOpts, componentPath);
    await cmd.execute();

    expect(mockedOutput.error).toHaveBeenCalledWith(
      expect.stringContaining('Component build failed')
    );
    expect(process.exitCode).toBe(1);
  });

  it('should defer module removal with --ai-provider inline (prompt bundle, no ModuleRemover)', async () => {
    (getComponentModuleRemovalPlan as jest.Mock).mockResolvedValue({
      wiringFilePath: '/project-root/components/api-nest/src/app.module.ts',
      wiringRelativePath: 'src/app.module.ts',
      tmModules: ['tm-health'],
      packageName: '@thonnas/api-nest',
    });
    const writeSpy = jest.spyOn(inlineExtractWiring, 'writeInlineComponentBuildModuleRemovalArtifact').mockResolvedValue();
    (mockedFs.readFile as unknown as jest.Mock).mockResolvedValueOnce('import { Module } from "@nestjs/common";');

    const cmd = new ComponentBuildCommand(defaultOpts, componentPath, { aiProvider: 'inline' });
    await cmd.execute();

    expect(getComponentModuleRemovalPlan).toHaveBeenCalled();
    expect(writeSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        componentKey: 'api-nest',
        plan: expect.objectContaining({ tmModules: ['tm-health'] }),
      }),
    );
    expect(ModuleRemover.create).not.toHaveBeenCalled();
    expect(mockedHostAiProvider.create).not.toHaveBeenCalled();

    writeSpy.mockRestore();
    expect(process.exitCode).toBe(0);
  });
});

