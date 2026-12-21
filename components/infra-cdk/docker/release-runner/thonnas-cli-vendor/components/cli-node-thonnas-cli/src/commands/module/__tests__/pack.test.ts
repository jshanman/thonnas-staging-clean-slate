/**
 * ModulePackCommand unit tests
 */

import { ModulePackCommand } from '../pack';
import { GlobalOptions } from '../../../lib/types';

jest.mock('fs-extra');
jest.mock('../../../lib/mode-guard');
jest.mock('../../../lib/package-parser');
jest.mock('../../../lib/module-package-generator');
jest.mock('../../../lib/output-formatter');
jest.mock('../../../lib/logger');
jest.mock('../../../lib/git-validator');
jest.mock('../../../lib/lock-manager');

import * as fs from 'fs-extra';
import * as path from 'path';
import { ModeGuard } from '../../../lib/mode-guard';
import { PackageParser } from '../../../lib/package-parser';
import { ModulePackageGenerator } from '../../../lib/module-package-generator';
import { OutputFormatter } from '../../../lib/output-formatter';
import { Logger } from '../../../lib/logger';

const mockedFs = fs as jest.Mocked<typeof fs>;
const MockedModeGuard = ModeGuard as jest.MockedClass<typeof ModeGuard>;
const MockedPackageParser = PackageParser as jest.Mocked<typeof PackageParser>;
const MockedModulePackageGenerator = ModulePackageGenerator as jest.MockedClass<typeof ModulePackageGenerator>;
const mockedOutput = OutputFormatter as jest.Mocked<typeof OutputFormatter>;
const mockedLogger = Logger as jest.Mocked<typeof Logger>;

describe('ModulePackCommand', () => {
  const defaultOpts: GlobalOptions = { yes: true };
  const moduleName = 'tm-health';

  beforeEach(() => {
    jest.resetAllMocks();
    process.exitCode = undefined as unknown as number;

    // ModeGuard mock
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockResolvedValue(undefined);

    // fs mocks (L-29: precise path matchers)
    (mockedFs.pathExists as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.endsWith('/dist/@thonnas')) return true;
      if (s.endsWith('/dist/@thonnas/tm-health-1.0.0')) return true;
      if (s.endsWith('/tm-health-1.0.0/patches/manifest.json')) return true;
      if (s.endsWith('/tm-health-1.0.0/thonnas-package.json')) return true;
      if (s.endsWith('/tm-health-1.0.0')) return true;
      return false;
    });

    (mockedFs.readdir as unknown as jest.Mock).mockImplementation(async (dir: string, opts?: any) => {
      const s = String(dir).replace(/\\/g, '/');
      if (s.endsWith('/dist/@thonnas')) {
        return [{ name: 'tm-health-1.0.0', isDirectory: () => true }];
      }
      return [];
    });

    (mockedFs.readJson as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.endsWith('/tm-health-1.0.0/thonnas-package.json')) {
        return { name: '@thonnas/tm-health', version: '1.0.0', thonnas: { package_type: 'module' } };
      }
      if (s.endsWith('/thonnas-package.json')) {
        return { name: '@thonnas/tm-health', version: '1.0.0', thonnas: { package_type: 'module' } };
      }
      if (s.endsWith('.meta.json')) {
        return { checksums: { sha256: 'abc123', sha512: 'def456' } };
      }
      return {};
    });

    (mockedFs.stat as unknown as jest.Mock).mockResolvedValue({ size: 512 });

    // PackageParser mock — passes strict validation
    (MockedPackageParser.parseThonnasPackage as unknown as jest.Mock) = jest.fn().mockResolvedValue({
      name: '@thonnas/tm-health',
      version: '1.0.0',
      package_type: 'module',
    });

    // ModulePackageGenerator mock
    MockedModulePackageGenerator.prototype.createTarball = jest.fn().mockImplementation(
      async (pkgDir: string, modName: string, modVersion: string) => ({
        tarballPath: `${pkgDir}.tgz`,
        metaPath: `${pkgDir}.meta.json`,
      })
    );

    // OutputFormatter/Logger mocks
    (mockedOutput.error as unknown as jest.Mock).mockImplementation(() => {});
    (mockedOutput.success as unknown as jest.Mock).mockImplementation(() => {});
    (mockedLogger.info as unknown as jest.Mock).mockImplementation(() => {});
    (mockedLogger.warn as unknown as jest.Mock).mockImplementation(() => {});
  });

  afterEach(() => {
    process.exitCode = undefined as unknown as number;
  });

  it('should orchestrate full pack pipeline: discover dist, validate strict, tarball', async () => {
    const cmd = new ModulePackCommand(defaultOpts, moduleName);
    await cmd.execute();

    expect(process.exitCode).toBe(0);
    expect(MockedModeGuard.prototype.requireWorkspaceMode).toHaveBeenCalledWith('module pack');
    expect(MockedPackageParser.parseThonnasPackage).toHaveBeenCalled();
    expect(MockedModulePackageGenerator.prototype.createTarball).toHaveBeenCalledWith(
      expect.stringContaining('tm-health-1.0.0'),
      'tm-health',
      '1.0.0',
      '@thonnas/tm-health',
      undefined, // no monetization hint in the publisher repo
    );
  });

  it('should fail with clear error when dist/ not found', async () => {
    (mockedFs.pathExists as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.endsWith('/dist/@thonnas')) return false;
      return false;
    });

    const cmd = new ModulePackCommand(defaultOpts, moduleName);
    await cmd.execute();

    expect(process.exitCode).toBe(1);
    expect(mockedOutput.error).toHaveBeenCalledWith(
      expect.stringContaining('No dist/ artifacts found')
    );
  });

  it('should fail when dist/ is missing required artifacts', async () => {
    (mockedFs.pathExists as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.endsWith('/dist/@thonnas')) return true;
      if (s.endsWith('/tm-health-1.0.0')) return true;
      if (s.endsWith('/tm-health-1.0.0/patches/manifest.json')) return false;
      if (s.endsWith('/tm-health-1.0.0/thonnas-package.json')) return false;
      return false;
    });

    const cmd = new ModulePackCommand(defaultOpts, moduleName);
    await cmd.execute();

    expect(process.exitCode).toBe(1);
    expect(mockedOutput.error).toHaveBeenCalledWith(
      expect.stringContaining('missing required artifacts')
    );
  });

  it('should fail when thonnas-package.json fails strict validation (L-35)', async () => {
    (MockedPackageParser.parseThonnasPackage as unknown as jest.Mock).mockRejectedValue(
      new Error('Invalid version format: must be semver')
    );

    const cmd = new ModulePackCommand(defaultOpts, moduleName);
    await cmd.execute();

    expect(process.exitCode).toBe(1);
    expect(mockedOutput.error).toHaveBeenCalledWith(
      expect.stringContaining('Module package validation failed')
    );
    expect(MockedModulePackageGenerator.prototype.createTarball).not.toHaveBeenCalled();
  });

  it('should reject if not in workspace mode', async () => {
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockRejectedValue(
      new Error('Workspace mode required')
    );

    const cmd = new ModulePackCommand(defaultOpts, moduleName);
    await expect(cmd.execute()).rejects.toThrow('Workspace mode required');
  });

  it('should reject module names without tm- prefix', async () => {
    const cmd = new ModulePackCommand(defaultOpts, 'health');
    await cmd.execute();

    expect(process.exitCode).toBe(1);
    expect(mockedOutput.error).toHaveBeenCalledWith(
      expect.stringContaining('Module names must start with "tm-"')
    );
  });

  it('should use --dist-dir override when provided', async () => {
    (mockedFs.pathExists as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.endsWith('/custom/dist/tm-health-2.0.0')) return true;
      if (s.endsWith('/tm-health-2.0.0/patches/manifest.json')) return true;
      if (s.endsWith('/tm-health-2.0.0/thonnas-package.json')) return true;
      return false;
    });

    (mockedFs.readJson as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.endsWith('/thonnas-package.json')) {
        return { name: '@thonnas/tm-health', version: '2.0.0', package_type: 'module' };
      }
      if (s.endsWith('.meta.json')) {
        return { checksums: { sha256: 'abc', sha512: 'def' } };
      }
      return {};
    });

    const cmd = new ModulePackCommand(defaultOpts, moduleName, { distDir: '/custom/dist/tm-health-2.0.0' });
    await cmd.execute();

    expect(process.exitCode).toBe(0);
    expect(MockedModulePackageGenerator.prototype.createTarball).toHaveBeenCalled();
  });

  it('should produce JSON output with --json flag', async () => {
    const jsonOpts: GlobalOptions = { yes: true, json: true };
    const cmd = new ModulePackCommand(jsonOpts, moduleName);
    await cmd.execute();

    expect(process.exitCode).toBe(0);
    expect(mockedOutput.success).toHaveBeenCalledWith(
      'Module packed successfully',
      expect.objectContaining({
        module: 'tm-health',
        version: '1.0.0',
        checksums: expect.any(Object),
      })
    );
  });

  it('should output "thonnas publish" instruction on success', async () => {
    const cmd = new ModulePackCommand(defaultOpts, moduleName);
    await cmd.execute();

    expect(process.exitCode).toBe(0);
    expect(mockedLogger.info).toHaveBeenCalledWith(
      expect.stringContaining('thonnas publish')
    );
  });

  it('should not import or use any AI provider', async () => {
    const cmd = new ModulePackCommand(defaultOpts, moduleName);
    await cmd.execute();

    expect(process.exitCode).toBe(0);
    const packSource = require('fs').readFileSync(
      require('path').resolve(__dirname, '../pack.ts'),
      'utf8'
    );
    expect(packSource).not.toContain('AIProviderFactory');
    expect(packSource).not.toContain('AIProviderResolver');
    expect(packSource).not.toContain('ModuleRemover');
    expect(packSource).not.toContain('AIModuleWiringExtractor');
  });

  it('should set exit code 0 on success and 1 on failure', async () => {
    // Success case
    const cmd = new ModulePackCommand(defaultOpts, moduleName);
    await cmd.execute();
    expect(process.exitCode).toBe(0);

    // Failure case
    jest.resetAllMocks();
    process.exitCode = undefined as unknown as number;
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockResolvedValue(undefined);
    (mockedFs.pathExists as unknown as jest.Mock).mockResolvedValue(false);
    (mockedOutput.error as unknown as jest.Mock).mockImplementation(() => {});

    const cmd2 = new ModulePackCommand(defaultOpts, moduleName);
    await cmd2.execute();
    expect(process.exitCode).toBe(1);
  });
});

