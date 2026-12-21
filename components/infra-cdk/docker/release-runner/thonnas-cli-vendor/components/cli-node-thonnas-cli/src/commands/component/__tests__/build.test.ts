/**
 * ComponentBuildCommand unit tests
 */

import { ComponentBuildCommand } from '../build';
import { GlobalOptions } from '../../../lib/types';

jest.mock('fs-extra');
jest.mock('../../../lib/prev-baseline');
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
import { acquire, resolveBaseline } from '../../../lib/prev-baseline';
import type { BaselineHandle, BaselinePlan } from '../../../lib/prev-baseline';
import { BaselineUnresolvedError } from '../../../lib/errors';

const mockedFs = fs as jest.Mocked<typeof fs>;
const MockedModeGuard = ModeGuard as jest.MockedClass<typeof ModeGuard>;
const mockedConfigManager = ConfigManager as jest.Mocked<typeof ConfigManager>;
const MockedPackageValidator = PackageValidator as jest.MockedClass<typeof PackageValidator>;
const MockedExternalReferenceFinder = ExternalReferenceFinder as jest.MockedClass<typeof ExternalReferenceFinder>;
const MockedPackageGenerator = PackageGenerator as jest.MockedClass<typeof PackageGenerator>;
const mockedHostAiProvider = HostAiProvider as jest.Mocked<typeof HostAiProvider>;
const mockedOutput = OutputFormatter as jest.Mocked<typeof OutputFormatter>;
const mockedLogger = Logger as jest.Mocked<typeof Logger>;
const mockedResolveBaseline = resolveBaseline as jest.MockedFunction<typeof resolveBaseline>;
const mockedAcquire = acquire as jest.MockedFunction<typeof acquire>;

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

    // @intent No baseline by default; individual tests opt in to a tag, ref or path baseline
    mockedResolveBaseline.mockResolvedValue({ source: 'none' });
    mockedAcquire.mockResolvedValue({ source: 'none', owned: false, release: jest.fn(async () => undefined) });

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

  describe('previous-release baseline (FEAT-014 phase 3)', () => {
    const tagPlan = {
      source: 'tag', tag: '0.9.0', version: '0.9.0', commit: 'abc1234def', subpath: 'components/api-nest',
    } as unknown as BaselinePlan;

    function ownedHandle(over: Partial<BaselineHandle> = {}): BaselineHandle {
      return {
        source: 'tag', owned: true, path: '/project-root/.thonnas/tmp/prev-baseline/api-nest-0.9.0-1-ab/tree',
        ownerDir: '/project-root/.thonnas/tmp/prev-baseline/api-nest-0.9.0-1-ab',
        version: '0.9.0', tag: '0.9.0', commit: 'abc1234def',
        release: jest.fn(async () => undefined), ...over,
      };
    }

    let stderr: jest.SpyInstance;
    beforeEach(() => {
      stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    });
    afterEach(() => stderr.mockRestore());

    it('resolves the baseline with the component name and version by default', async () => {
      await new ComponentBuildCommand(defaultOpts, componentPath).execute();
      expect(mockedResolveBaseline).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'component', packageName: '@acme/api-nest', unscopedName: 'api-nest',
          currentVersion: '1.0.0', prevRef: undefined, noUpdateSet: undefined,
        }),
      );
      expect(process.exitCode).toBe(0);
    });

    it('passes --prev-ref and --no-update-set through to the resolver', async () => {
      await new ComponentBuildCommand(defaultOpts, componentPath, { prevRef: '0.8.0' }).execute();
      expect(mockedResolveBaseline).toHaveBeenLastCalledWith(expect.objectContaining({ prevRef: '0.8.0' }));
      await new ComponentBuildCommand(defaultOpts, componentPath, { noUpdateSet: true }).execute();
      expect(mockedResolveBaseline).toHaveBeenLastCalledWith(expect.objectContaining({ noUpdateSet: true }));
    });

    it('resolves the baseline before the external scan and AI module removal', async () => {
      const order: string[] = [];
      mockedResolveBaseline.mockImplementation(async () => { order.push('resolve'); return { source: 'none' }; });
      MockedExternalReferenceFinder.prototype.findReferences = jest.fn().mockImplementation(async () => {
        order.push('scan');
        return { found: [], suggested: [] };
      });
      await new ComponentBuildCommand(defaultOpts, componentPath).execute();
      expect(order).toEqual(['resolve', 'scan']);
    });

    it('keeps --skip-validation working: resolve still happens after the skipped validation', async () => {
      await new ComponentBuildCommand(defaultOpts, componentPath, { skipValidation: true }).execute();
      expect(MockedPackageValidator.prototype.validate).not.toHaveBeenCalled();
      expect(mockedResolveBaseline).toHaveBeenCalledTimes(1);
    });

    it('does not resolve when validation fails (validation errors keep precedence)', async () => {
      MockedPackageValidator.prototype.validate = jest.fn().mockResolvedValue({
        errors: [{ message: 'bad' }], warnings: [],
      });
      await new ComponentBuildCommand(defaultOpts, componentPath).execute();
      expect(mockedResolveBaseline).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(1);
    });

    it.each([
      [{ prevRef: 'r', prevVersion: 'p' }, '--prev-ref', '--prev-version'],
      [{ prevRef: 'r', noUpdateSet: true }, '--prev-ref', '--no-update-set'],
      [{ prevVersion: 'p', noUpdateSet: true }, '--prev-version', '--no-update-set'],
      [{ prevRef: '', noUpdateSet: true }, '--prev-ref', '--no-update-set'],
    ])('rejects %j before any work with exit 1 naming both flags', async (opts, a, b) => {
      await new ComponentBuildCommand(defaultOpts, componentPath, opts).execute();
      expect(process.exitCode).toBe(1);
      expect(mockedOutput.error).toHaveBeenCalledWith(expect.stringContaining(a));
      expect(mockedOutput.error).toHaveBeenCalledWith(expect.stringContaining(b));
      expect(MockedPackageValidator.prototype.validate).not.toHaveBeenCalled();
      expect(mockedResolveBaseline).not.toHaveBeenCalled();
    });

    it('exits with code 3 and the resolver message when the baseline is unresolved', async () => {
      mockedResolveBaseline.mockRejectedValue(BaselineUnresolvedError.noPreviousTag('1.0.0'));
      await new ComponentBuildCommand(defaultOpts, componentPath).execute();
      expect(process.exitCode).toBe(3);
      expect(mockedOutput.error).toHaveBeenCalledWith(expect.stringContaining('--no-update-set'));
      expect(MockedPackageGenerator.prototype.generateDistArtifacts).not.toHaveBeenCalled();
    });

    it('acquires the snapshot, builds against it and releases on success', async () => {
      const handle = ownedHandle();
      mockedResolveBaseline.mockResolvedValue(tagPlan);
      mockedAcquire.mockResolvedValue(handle);
      await new ComponentBuildCommand(defaultOpts, componentPath).execute();
      expect(mockedAcquire).toHaveBeenCalledWith(tagPlan, expect.objectContaining({ kind: 'component' }));
      expect(MockedPackageGenerator.prototype.generateDistArtifacts).toHaveBeenCalledWith(
        expect.objectContaining({ prevVersionPath: handle.path, fromVersion: '0.9.0' }),
      );
      expect(handle.release).toHaveBeenCalledWith(true);
      expect(stderr).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(0);
    });

    it('keeps the baseline and prints where it is when the generator fails', async () => {
      const handle = ownedHandle();
      mockedResolveBaseline.mockResolvedValue(tagPlan);
      mockedAcquire.mockResolvedValue(handle);
      MockedPackageGenerator.prototype.generateDistArtifacts = jest.fn().mockRejectedValue(new Error('boom'));
      await new ComponentBuildCommand(defaultOpts, componentPath).execute();
      expect(handle.release).toHaveBeenCalledWith(false);
      expect(stderr).toHaveBeenCalledWith(expect.stringContaining('kept at'));
      expect(process.exitCode).toBe(1);
    });

    it('adds a baseline object to --json output', async () => {
      mockedResolveBaseline.mockResolvedValue(tagPlan);
      mockedAcquire.mockResolvedValue(ownedHandle());
      await new ComponentBuildCommand({ yes: true, json: true }, componentPath).execute();
      expect(mockedOutput.success).toHaveBeenCalledWith(
        'Component build complete',
        expect.objectContaining({
          fromVersion: '0.9.0',
          baseline: expect.objectContaining({ source: 'tag', tag: '0.9.0', version: '0.9.0', retained: false }),
        }),
      );
    });

    it('keeps --prev-version behavior: the given path is the baseline and the output line is unchanged', async () => {
      mockedResolveBaseline.mockResolvedValue({ source: 'path', path: '/prev/api-nest' });
      mockedAcquire.mockResolvedValue({
        source: 'path', path: '/prev/api-nest', owned: false, release: jest.fn(async () => undefined),
      });
      await new ComponentBuildCommand(defaultOpts, componentPath, { prevVersion: '/prev/api-nest' }).execute();
      expect(MockedPackageGenerator.prototype.generateDistArtifacts).toHaveBeenCalledWith(
        expect.objectContaining({ prevVersionPath: '/prev/api-nest' }),
      );
      expect(mockedLogger.info).toHaveBeenCalledWith(expect.stringContaining('Update patches:'));
    });

    it('lets a missing thonnas-package.json keep its existing error instead of exit 3', async () => {
      (mockedFs.readJson as unknown as jest.Mock).mockRejectedValue(new Error('ENOENT'));
      await new ComponentBuildCommand(defaultOpts, componentPath).execute();
      expect(mockedResolveBaseline).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(1);
    });
  });
});

