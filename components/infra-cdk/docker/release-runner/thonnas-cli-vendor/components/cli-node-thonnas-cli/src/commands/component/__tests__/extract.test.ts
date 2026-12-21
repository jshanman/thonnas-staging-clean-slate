/**
 * ComponentExtractCommand unit tests
 */

import * as path from 'path';
import { ComponentExtractCommand } from '../extract';
import { GlobalOptions } from '../../../lib/types';

jest.mock('fs-extra');
jest.mock('../../../lib/copy-with-gitignore', () => ({
  copyWithGitignore: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../../lib/mode-guard');
jest.mock('../../../lib/output-formatter');
jest.mock('../../../lib/logger');
jest.mock('../../../lib/git-validator');
jest.mock('../../../lib/ai-provider-host/host-ai-provider');
jest.mock('../../../lib/lock-manager');
jest.mock('../../../lib/discovery', () => ({
  discoverComponents: jest.fn(),
  discoverModules: jest.fn(),
  discoverModuleRelevantFiles: jest.fn(),
}));
jest.mock('../../../lib/resolve-effective-wiring-paths', () => ({
  resolveEffectiveWiringPaths: jest.fn(),
  filterReferencingFilesToEffectiveWiring: jest.fn((refs: unknown[]) => refs),
}));
jest.mock('../../../lib/scan-module-contamination', () => ({
  scanModuleContamination: jest.fn().mockResolvedValue([]),
  formatContaminationError: jest.fn((hits: unknown[]) => `contamination: ${hits.length}`),
}));

import * as fs from 'fs-extra';
import { ModeGuard } from '../../../lib/mode-guard';
import { OutputFormatter } from '../../../lib/output-formatter';
import {
  discoverComponents,
  discoverModules,
  discoverModuleRelevantFiles,
} from '../../../lib/discovery';
import {
  filterReferencingFilesToEffectiveWiring,
  resolveEffectiveWiringPaths,
} from '../../../lib/resolve-effective-wiring-paths';
import { scanModuleContamination } from '../../../lib/scan-module-contamination';
import { HostAiProvider } from '../../../lib/ai-provider-host/host-ai-provider';

const mockedFs = fs as jest.Mocked<typeof fs>;
const mockedDiscoverComponents = discoverComponents as jest.MockedFunction<typeof discoverComponents>;
const mockedDiscoverModules = discoverModules as jest.MockedFunction<typeof discoverModules>;
const mockedDiscoverModuleRelevant = discoverModuleRelevantFiles as jest.MockedFunction<
  typeof discoverModuleRelevantFiles
>;
const mockedResolveWiringPaths = resolveEffectiveWiringPaths as jest.MockedFunction<
  typeof resolveEffectiveWiringPaths
>;
const mockedFilterWiringRefs = filterReferencingFilesToEffectiveWiring as jest.MockedFunction<
  typeof filterReferencingFilesToEffectiveWiring
>;
const mockedScanContamination = scanModuleContamination as jest.MockedFunction<
  typeof scanModuleContamination
>;
const MockedModeGuard = ModeGuard as jest.MockedClass<typeof ModeGuard>;
const mockedOutput = OutputFormatter as jest.Mocked<typeof OutputFormatter>;
const mockedHostAiProvider = HostAiProvider as jest.Mocked<typeof HostAiProvider>;

describe('ComponentExtractCommand', () => {
  const defaultOpts: GlobalOptions = { yes: true };

  beforeEach(() => {
    jest.clearAllMocks();

    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockResolvedValue(undefined);
    mockedResolveWiringPaths.mockResolvedValue({
      wiringPaths: [],
      wiringGlobs: [],
      nonWiringDenylist: [],
      usedDefaultGlobs: false,
    });
    mockedFilterWiringRefs.mockImplementation((refs) => refs);
    mockedScanContamination.mockResolvedValue([]);
  });

  function setupValidSource(): void {
    const cwd = process.cwd();
    const sourcePath = path.resolve(cwd, 'source-component');

    (mockedFs.pathExists as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p);
      if (s.includes('thonnas-package.json')) return true;
      if (s.includes('source-component')) return true;
      if (s.includes('target-parent')) return true;
      if (s.includes('thonnas-component-extract-')) return true;
      return false;
    });
    (mockedFs.ensureDir as unknown as jest.Mock).mockResolvedValue(undefined);
    (mockedFs.copy as unknown as jest.Mock).mockResolvedValue(undefined);
    (mockedFs.readdir as unknown as jest.Mock).mockResolvedValue(['thonnas-package.json']);
    (mockedFs.remove as unknown as jest.Mock).mockResolvedValue(undefined);
    (mockedFs.appendFile as unknown as jest.Mock).mockResolvedValue(undefined);
    const pkg = {
      name: '@thonnas/api-nest',
      version: '1.0.0',
      thonnas: { package_type: 'component', component_type: 'api' },
    };
    (mockedFs.readFile as unknown as jest.Mock).mockImplementation(async (p: string) => {
      if (String(p).includes('thonnas-package.json')) return JSON.stringify(pkg);
      return '{}';
    });
    (mockedFs.readJson as unknown as jest.Mock).mockResolvedValue(pkg);
    (mockedFs.writeJson as unknown as jest.Mock).mockResolvedValue(undefined);

    mockedDiscoverComponents.mockResolvedValue([
      { path: sourcePath, name: '@thonnas/api-nest', package: { thonnas: {} } },
    ] as any);
    mockedDiscoverModules.mockResolvedValue([]);
    mockedDiscoverModuleRelevant.mockResolvedValue({
      moduleOwnedFiles: [],
      referencingFiles: [],
      modules: [],
    });
  }

  it('should copy component to temp then to target', async () => {
    setupValidSource();
    const { copyWithGitignore } = require('../../../lib/copy-with-gitignore');

    const cmd = new ComponentExtractCommand(
      defaultOpts,
      'source-component',
      { to: 'target-parent/extracted' }
    );
    await cmd.execute();

    expect(copyWithGitignore).toHaveBeenCalledWith(
      expect.stringContaining('source-component'),
      expect.stringContaining('thonnas-component-extract-'),
      expect.objectContaining({ thonnasIgnoreRoot: expect.stringContaining('source-component') })
    );
    expect(mockedFs.copy).toHaveBeenCalled();
  });

  it('should normalize thonnas-package.json for standalone use', async () => {
    (mockedFs.pathExists as unknown as jest.Mock).mockImplementation(async (p: string) => {
      return true;
    });
    (mockedFs.copy as unknown as jest.Mock).mockResolvedValue(undefined);
    (mockedFs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: '@thonnas/api-nest',
      version: '1.0.0',
      thonnas: {
        package_type: 'component',
        component_type: 'api',
        monorepo_root: '../..',
        workspace_path: 'components/api-nest',
      },
    });
    (mockedFs.writeJson as unknown as jest.Mock).mockResolvedValue(undefined);

    const cmd = new ComponentExtractCommand(
      defaultOpts,
      'source-component',
      { to: 'target-parent/extracted' }
    );
    await cmd.execute();

    const writeJsonCalls = (mockedFs.writeJson as unknown as jest.Mock).mock.calls;
    const normCall = writeJsonCalls.find(
      (c: any[]) => String(c[0]).includes('thonnas-package.json')
    );

    expect(normCall).toBeDefined();
    const normalized = normCall![1];
    expect(normalized.thonnas.monorepo_root).toBeUndefined();
    expect(normalized.thonnas.workspace_path).toBeUndefined();
  });

  it('should NOT modify source directory (only copies)', async () => {
    setupValidSource();

    const cmd = new ComponentExtractCommand(
      defaultOpts,
      'source-component',
      { to: 'target-parent/extracted' }
    );
    await cmd.execute();

    const writeJsonCalls = (mockedFs.writeJson as unknown as jest.Mock).mock.calls;
    const sourceWrites = writeJsonCalls.filter(
      (c: any[]) => String(c[0]).includes('source-component')
    );
    expect(sourceWrites.length).toBe(0);
  });

  it('should validate source has thonnas-package.json', async () => {
    (mockedFs.pathExists as unknown as jest.Mock).mockImplementation(async (p: string) => {
      if (String(p).includes('thonnas-package.json')) return false;
      return true;
    });

    const cmd = new ComponentExtractCommand(
      defaultOpts,
      'source-component',
      { to: 'target-parent/extracted' }
    );
    await expect(cmd.execute()).rejects.toThrow('does not contain thonnas-package.json');
  });

  it('should create target directory if needed (via fs.copy)', async () => {
    setupValidSource();

    const cmd = new ComponentExtractCommand(
      defaultOpts,
      'source-component',
      { to: 'target-parent/new-dir' }
    );
    await cmd.execute();

    expect(mockedFs.copy).toHaveBeenCalled();
  });

  it('should reject when not in workspace mode', async () => {
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockRejectedValue(
      new Error('Command "component extract" requires workspace mode')
    );

    const cmd = new ComponentExtractCommand(
      defaultOpts,
      'source-component',
      { to: 'target' }
    );
    await expect(cmd.execute()).rejects.toThrow('requires workspace mode');
  });

  it('should reject when target has dirty git', async () => {
    setupValidSource();
    const { GitValidator } = require('../../../lib/git-validator');
    (GitValidator.ensureCleanWorkingDirectoryAt as jest.Mock).mockImplementationOnce(() => {
      throw new Error('Working directory has uncommitted changes');
    });
    const cmd = new ComponentExtractCommand(
      defaultOpts,
      'source-component',
      { to: 'target-parent/extracted' }
    );
    await expect(cmd.execute()).rejects.toThrow(/clean|dirty|uncommitted/i);
  });

  it('should reject when source path does not exist', async () => {
    (mockedFs.pathExists as unknown as jest.Mock).mockResolvedValue(false);

    const cmd = new ComponentExtractCommand(
      defaultOpts,
      'nonexistent-path',
      { to: 'target' }
    );
    await expect(cmd.execute()).rejects.toThrow('Source path does not exist');
  });

  it('should produce JSON output with --json flag', async () => {
    setupValidSource();

    const cmd = new ComponentExtractCommand(
      { yes: true, json: true },
      'source-component',
      { to: 'target-parent/extracted' }
    );
    await cmd.execute();

    expect(mockedOutput.success).toHaveBeenCalledWith(
      'Component extracted',
      expect.objectContaining({
        source: expect.stringContaining('source-component'),
        target: expect.stringContaining('extracted'),
      })
    );
  });

  it('with --ai-provider inline defers wiring, omits wiring files from copy, and skips installed AI', async () => {
    const cwd = process.cwd();
    const sourcePath = path.resolve(cwd, 'source-component');
    const wiringRef = {
      path: path.join(sourcePath, 'src', 'app.ts'),
      componentName: 'source-component',
      relativePath: 'src/app.ts',
      isRoot: false,
    };

    (mockedFs.pathExists as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p);
      // TASKS.md must appear absent until written (broad temp-dir match would skip header write)
      if (s.includes('component-extract-inline') && s.includes('TASKS.md')) return false;
      if (s.includes('thonnas-package.json')) return true;
      if (s.includes('source-component')) return true;
      if (s.includes('target-parent')) return true;
      if (s.includes('thonnas-component-extract-')) return true;
      return false;
    });
    (mockedFs.ensureDir as unknown as jest.Mock).mockResolvedValue(undefined);
    (mockedFs.copy as unknown as jest.Mock).mockResolvedValue(undefined);
    (mockedFs.readdir as unknown as jest.Mock).mockResolvedValue(['thonnas-package.json']);
    (mockedFs.remove as unknown as jest.Mock).mockResolvedValue(undefined);
    (mockedFs.appendFile as unknown as jest.Mock).mockResolvedValue(undefined);
    const pkg = {
      name: '@thonnas/api-nest',
      version: '1.0.0',
      thonnas: { package_type: 'component', component_type: 'api', module_path: 'modules' },
    };
    (mockedFs.readFile as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p);
      if (s.includes('thonnas-package.json')) return JSON.stringify(pkg);
      if (s.includes('app.ts') && s.includes('thonnas-component-extract')) {
        return 'import { TmDemo } from "./x";';
      }
      return '{}';
    });
    (mockedFs.readJson as unknown as jest.Mock).mockResolvedValue(pkg);
    (mockedFs.writeJson as unknown as jest.Mock).mockResolvedValue(undefined);
    (mockedFs.writeFile as unknown as jest.Mock).mockResolvedValue(undefined);

    mockedDiscoverComponents.mockResolvedValue([
      { path: sourcePath, name: '@thonnas/api-nest', package: { thonnas: {} } },
    ] as any);
    mockedDiscoverModules.mockResolvedValue([
      { path: path.join(sourcePath, 'modules', 'tm-demo'), parentComponentPath: sourcePath },
    ] as any);
    mockedDiscoverModuleRelevant.mockImplementation(async (_root: string, shortName: string) => {
      if (shortName === 'tm-demo') {
        return {
          referencingFiles: [wiringRef],
          moduleOwnedFiles: [],
          modules: [],
        };
      }
      return { referencingFiles: [], moduleOwnedFiles: [], modules: [] };
    });

    (mockedHostAiProvider.create as jest.Mock).mockClear();

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});

    const cmd = new ComponentExtractCommand(
      defaultOpts,
      'source-component',
      { to: 'target-parent/extracted', aiProvider: 'inline' },
    );
    await cmd.execute();

    logSpy.mockRestore();

    expect(mockedHostAiProvider.create).not.toHaveBeenCalled();
    expect(mockedFs.remove).toHaveBeenCalledWith(
      expect.stringMatching(/thonnas-component-extract-.*[/\\]src[/\\]app\.ts$/),
    );
    const inlineWrites = (mockedFs.writeFile as unknown as jest.Mock).mock.calls.filter((c: string[]) =>
      String(c[0]).includes('component-extract-inline'),
    );
    expect(inlineWrites.length).toBeGreaterThanOrEqual(2);
  });

  it('does not emit inline TASKS for denylisted env-layer-generator even when referenced', async () => {
    setupValidSource();
    const envLayerRef = {
      path: path.join(process.cwd(), 'source-component', 'scripts', 'env-layer-generator.go'),
      componentName: 'source-component',
      relativePath: 'scripts/env-layer-generator.go',
      isRoot: false,
    };
    const wiringRef = {
      path: path.join(process.cwd(), 'source-component', 'internal', 'app', 'modules.go'),
      componentName: 'source-component',
      relativePath: 'internal/app/modules.go',
      isRoot: false,
    };

    mockedDiscoverModules.mockResolvedValue([
      { path: path.join(process.cwd(), 'source-component', 'modules', 'tm-demo'), parentComponentPath: path.join(process.cwd(), 'source-component') },
    ] as any);
    mockedDiscoverModuleRelevant.mockImplementation(async (_root: string, shortName: string) => {
      if (shortName === 'tm-demo') {
        return {
          referencingFiles: [envLayerRef, wiringRef],
          moduleOwnedFiles: [],
          modules: [],
        };
      }
      return { referencingFiles: [], moduleOwnedFiles: [], modules: [] };
    });
    mockedFilterWiringRefs.mockImplementation((refs) =>
      refs.filter((ref) => ref.relativePath.replace(/\\/g, '/') !== 'scripts/env-layer-generator.go'),
    );

    const cmd = new ComponentExtractCommand(
      defaultOpts,
      'source-component',
      { to: 'target-parent/extracted', aiProvider: 'inline' },
    );
    await cmd.execute();

    expect(mockedFilterWiringRefs).toHaveBeenCalled();
    const removeCalls = (mockedFs.remove as unknown as jest.Mock).mock.calls.map((call) => String(call[0]));
    expect(removeCalls.some((target) => target.includes('env-layer-generator.go'))).toBe(false);
    expect(removeCalls.some((target) => target.includes('modules.go'))).toBe(true);
  });

  it('fails pre-extract when contamination scan reports non-wiring hits', async () => {
    setupValidSource();
    mockedScanContamination.mockResolvedValue([
      {
        relativePath: 'scripts/aggregate-configs.go',
        line: 3,
        match: 'tm-user',
        reason: 'non-wiring',
      },
    ]);

    const cmd = new ComponentExtractCommand(
      defaultOpts,
      'source-component',
      { to: 'target-parent/extracted', aiProvider: 'inline' },
    );

    await expect(cmd.execute()).rejects.toThrow(/contamination|EXTRACTION FAILED/i);
  });
});

