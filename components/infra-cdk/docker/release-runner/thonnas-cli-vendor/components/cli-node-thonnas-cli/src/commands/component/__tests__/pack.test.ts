/**
 * ComponentPackCommand unit tests
 */

import { ComponentPackCommand } from '../pack';
import { GlobalOptions } from '../../../lib/types';

jest.mock('fs-extra');
jest.mock('../../../lib/mode-guard');
jest.mock('../../../lib/package-validator');
jest.mock('../../../lib/package-generator');
jest.mock('../../../lib/output-formatter');
jest.mock('../../../lib/logger');
jest.mock('../../../lib/git-validator');
jest.mock('../../../lib/lock-manager');

import * as fs from 'fs-extra';
import * as path from 'path';
import { ModeGuard } from '../../../lib/mode-guard';
import { PackageValidator } from '../../../lib/package-validator';
import { PackageGenerator } from '../../../lib/package-generator';
import { OutputFormatter } from '../../../lib/output-formatter';
import { Logger } from '../../../lib/logger';

const mockedFs = fs as jest.Mocked<typeof fs>;
const MockedModeGuard = ModeGuard as jest.MockedClass<typeof ModeGuard>;
const MockedPackageValidator = PackageValidator as jest.MockedClass<typeof PackageValidator>;
const MockedPackageGenerator = PackageGenerator as jest.MockedClass<typeof PackageGenerator>;
const mockedOutput = OutputFormatter as jest.Mocked<typeof OutputFormatter>;
const mockedLogger = Logger as jest.Mocked<typeof Logger>;

describe('ComponentPackCommand', () => {
  const defaultOpts: GlobalOptions = { yes: true };
  const componentPath = 'components/api-nest';

  beforeEach(() => {
    jest.resetAllMocks();
    process.exitCode = undefined as unknown as number;

    // ModeGuard mock
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockResolvedValue(undefined);

    // fs mocks (L-29: precise path matchers)
    (mockedFs.pathExists as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.endsWith('/api-nest')) return true;
      if (s.endsWith('/api-nest/dist')) return true;
      if (s.endsWith('/api-nest/dist/@thonnas/api-nest-1.0.0')) return true;
      if (s.endsWith('/api-nest/dist/@thonnas/api-nest-1.0.0/patches/manifest.json')) return true;
      if (s.endsWith('/api-nest/dist/@thonnas/api-nest-1.0.0/thonnas-package.json')) return true;
      if (s.endsWith('/api-nest/dist/@thonnas/api-nest-1.0.0/patches/intent.md')) return true;
      if (s.endsWith('/api-nest/dist/@thonnas/api-nest-1.0.0/patches/initial')) return false;
      if (s.endsWith('/api-nest-1.0.0/patches/manifest.json')) return true;
      if (s.endsWith('/api-nest-1.0.0/thonnas-package.json')) return true;
      if (s.endsWith('/api-nest-1.0.0/patches/intent.md')) return true;
      if (s.endsWith('/api-nest-1.0.0/patches/initial')) return false;
      return false;
    });

    (mockedFs.readdir as unknown as jest.Mock).mockImplementation(async (dir: string, opts?: any) => {
      const s = String(dir).replace(/\\/g, '/');
      if (s.endsWith('/api-nest/dist')) {
        return [{ name: 'api-nest-1.0.0', isDirectory: () => true }];
      }
      return [];
    });

    (mockedFs.readJson as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.endsWith('/api-nest/thonnas-package.json')) {
        return { name: '@thonnas/api-nest', version: '1.0.0', thonnas: { package_type: 'component' } };
      }
      if (s.endsWith('/api-nest-1.0.0/thonnas-package.json')) {
        return { name: '@thonnas/api-nest', version: '1.0.0', thonnas: { package_type: 'component' } };
      }
      if (s.endsWith('.meta.json')) {
        return { checksums: { sha256: 'abc123', sha512: 'def456' } };
      }
      return {};
    });

    (mockedFs.stat as unknown as jest.Mock).mockResolvedValue({ size: 1024 });

    // PackageValidator mock — passes by default
    MockedPackageValidator.prototype.validate = jest.fn().mockResolvedValue({
      valid: true,
      errors: [],
      warnings: [],
    });

    // PackageGenerator mock
    MockedPackageGenerator.prototype.createTarball = jest.fn().mockImplementation(
      async (pkgDir: string, outDir: string) => path.join(outDir, 'api-nest-1.0.0.tgz')
    );
    MockedPackageGenerator.prototype.createMetadata = jest.fn().mockImplementation(
      async (pkgDir: string, tarball: string) => tarball.replace('.tgz', '.meta.json')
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

  it('should orchestrate full pack pipeline: discover dist, validate, tarball, metadata', async () => {
    const cmd = new ComponentPackCommand(defaultOpts, componentPath);
    await cmd.execute();

    expect(process.exitCode).toBe(0);
    expect(MockedModeGuard.prototype.requireWorkspaceMode).toHaveBeenCalledWith('component pack');
    expect(MockedPackageValidator.prototype.validate).toHaveBeenCalled();
    expect(MockedPackageGenerator.prototype.createTarball).toHaveBeenCalled();
    expect(MockedPackageGenerator.prototype.createMetadata).toHaveBeenCalled();
  });

  it('should fail with clear error when dist/ not found', async () => {
    (mockedFs.pathExists as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.endsWith('/api-nest')) return true;
      if (s.endsWith('/api-nest/dist')) return false;
      return false;
    });

    const cmd = new ComponentPackCommand(defaultOpts, componentPath);
    await cmd.execute();

    expect(process.exitCode).toBe(1);
    expect(mockedOutput.error).toHaveBeenCalledWith(
      expect.stringContaining('No dist/ directory found')
    );
  });

  it('should fail when dist/ is missing required artifacts', async () => {
    (mockedFs.pathExists as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.endsWith('/api-nest')) return true;
      if (s.endsWith('/api-nest/dist')) return true;
      if (s.endsWith('/api-nest-1.0.0/patches/manifest.json')) return false;
      if (s.endsWith('/api-nest-1.0.0/thonnas-package.json')) return false;
      return false;
    });

    const cmd = new ComponentPackCommand(defaultOpts, componentPath);
    await cmd.execute();

    expect(process.exitCode).toBe(1);
    expect(mockedOutput.error).toHaveBeenCalledWith(
      expect.stringContaining('missing required artifacts')
    );
  });

  it('should fail when PackageValidator rejects the component (L-36 quality gate)', async () => {
    MockedPackageValidator.prototype.validate = jest.fn().mockResolvedValue({
      valid: false,
      errors: [{ message: 'README.md missing "Usage" section' }],
      warnings: [],
    });

    const cmd = new ComponentPackCommand(defaultOpts, componentPath);
    await cmd.execute();

    expect(process.exitCode).toBe(1);
    expect(mockedOutput.error).toHaveBeenCalledWith(
      expect.stringContaining('Component validation failed')
    );
    expect(MockedPackageGenerator.prototype.createTarball).not.toHaveBeenCalled();
  });

  it('should reject if not in workspace mode', async () => {
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockRejectedValue(
      new Error('Workspace mode required')
    );

    const cmd = new ComponentPackCommand(defaultOpts, componentPath);
    await expect(cmd.execute()).rejects.toThrow('Workspace mode required');
  });

  it('should fail if component path does not exist', async () => {
    (mockedFs.pathExists as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.endsWith('/api-nest')) return false;
      return false;
    });

    const cmd = new ComponentPackCommand(defaultOpts, componentPath);
    await cmd.execute();

    expect(process.exitCode).toBe(1);
    expect(mockedOutput.error).toHaveBeenCalledWith(
      expect.stringContaining('Component path does not exist')
    );
  });

  it('should produce JSON output with --json flag', async () => {
    const jsonOpts: GlobalOptions = { yes: true, json: true };
    const cmd = new ComponentPackCommand(jsonOpts, componentPath);
    await cmd.execute();

    expect(process.exitCode).toBe(0);
    expect(mockedOutput.success).toHaveBeenCalledWith(
      'Component packed successfully',
      expect.objectContaining({
        component: 'api-nest',
        version: '1.0.0',
        checksums: expect.any(Object),
      })
    );
  });

  it('should output "thonnas publish" instruction on success', async () => {
    const cmd = new ComponentPackCommand(defaultOpts, componentPath);
    await cmd.execute();

    expect(process.exitCode).toBe(0);
    expect(mockedLogger.info).toHaveBeenCalledWith(
      expect.stringContaining('thonnas publish')
    );
  });

  it('should not import or use any AI provider', async () => {
    const cmd = new ComponentPackCommand(defaultOpts, componentPath);
    await cmd.execute();

    expect(process.exitCode).toBe(0);
    // Verify no AI-related modules are referenced in the module's import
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
    const cmd = new ComponentPackCommand(defaultOpts, componentPath);
    await cmd.execute();
    expect(process.exitCode).toBe(0);

    // Failure case — reset and make dist/ not found
    jest.resetAllMocks();
    process.exitCode = undefined as unknown as number;
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockResolvedValue(undefined);
    (mockedFs.pathExists as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.endsWith('/api-nest')) return true;
      if (s.endsWith('/api-nest/dist')) return false;
      return false;
    });
    (mockedOutput.error as unknown as jest.Mock).mockImplementation(() => {});

    const cmd2 = new ComponentPackCommand(defaultOpts, componentPath);
    await cmd2.execute();
    expect(process.exitCode).toBe(1);
  });

  it('should handle empty dist/ directory', async () => {
    (mockedFs.pathExists as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.endsWith('/api-nest')) return true;
      if (s.endsWith('/api-nest/dist')) return true;
      if (s.endsWith('/api-nest/dist/@thonnas/api-nest-1.0.0')) return false;
      return false;
    });
    (mockedFs.readdir as unknown as jest.Mock).mockResolvedValue([]);

    const cmd = new ComponentPackCommand(defaultOpts, componentPath);
    await cmd.execute();

    expect(process.exitCode).toBe(1);
    expect(mockedOutput.error).toHaveBeenCalledWith(
      expect.stringContaining('dist/ directory is empty')
    );
  });
});

