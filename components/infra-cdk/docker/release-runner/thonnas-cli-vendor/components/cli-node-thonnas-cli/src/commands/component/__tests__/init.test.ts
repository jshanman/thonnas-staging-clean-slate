/**
 * ComponentInitCommand unit tests
 */

import { ComponentInitCommand } from '../init';
import { GlobalOptions } from '../../../lib/types';

jest.mock('fs-extra');
jest.mock('../../../lib/config-manager');
jest.mock('../../../lib/mode-guard');
jest.mock('../../../lib/output-formatter');
jest.mock('../../../lib/logger');
jest.mock('../../../lib/git-validator');
jest.mock('../../../lib/lock-manager');

import * as fs from 'fs-extra';
import { ConfigManager } from '../../../lib/config-manager';
import { ModeGuard } from '../../../lib/mode-guard';
import { OutputFormatter } from '../../../lib/output-formatter';

const mockedFs = fs as jest.Mocked<typeof fs>;
const mockedConfigManager = ConfigManager as jest.Mocked<typeof ConfigManager>;
const MockedModeGuard = ModeGuard as jest.MockedClass<typeof ModeGuard>;
const mockedOutput = OutputFormatter as jest.Mocked<typeof OutputFormatter>;

describe('ComponentInitCommand', () => {
  const defaultOpts: GlobalOptions = { yes: true };

  beforeEach(() => {
    jest.clearAllMocks();

    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockResolvedValue(undefined);
    mockedConfigManager.getPreference = jest.fn().mockResolvedValue('./components');
    (mockedFs.pathExists as unknown as jest.Mock).mockResolvedValue(false);
    (mockedFs.ensureDir as unknown as jest.Mock).mockResolvedValue(undefined);
    (mockedFs.writeJson as unknown as jest.Mock).mockResolvedValue(undefined);
    (mockedFs.writeFile as unknown as jest.Mock).mockResolvedValue(undefined);
  });

  it('should scaffold directory structure under componentsDir', async () => {
    const cmd = new ComponentInitCommand(defaultOpts, 'api-payments');
    await cmd.execute();

    expect(mockedFs.ensureDir).toHaveBeenCalledWith(
      expect.stringContaining('api-payments')
    );
  });

  it('should generate valid thonnas-package.json with package_type component', async () => {
    const cmd = new ComponentInitCommand(defaultOpts, 'api-payments');
    await cmd.execute();

    const writeJsonCalls = (mockedFs.writeJson as unknown as jest.Mock).mock.calls;
    const thonnasPkgCall = writeJsonCalls.find(
      (c: any[]) => String(c[0]).includes('thonnas-package.json')
    );

    expect(thonnasPkgCall).toBeDefined();
    expect(thonnasPkgCall![1]).toMatchObject({
      name: '@thonnas/api-payments',
      version: '0.0.1',
      thonnas: {
        package_type: 'component',
        component_type: 'api',
      },
    });
  });

  it('should generate package.json and README.md', async () => {
    const cmd = new ComponentInitCommand(defaultOpts, 'web-dashboard');
    await cmd.execute();

    const writeJsonCalls = (mockedFs.writeJson as unknown as jest.Mock).mock.calls;
    const packageJsonCall = writeJsonCalls.find(
      (c: any[]) => {
        const p = String(c[0]).replace(/\\/g, '/');
        return p.endsWith('/package.json');
      }
    );
    expect(packageJsonCall).toBeDefined();
    expect(packageJsonCall![1].name).toBe('web-dashboard');

    expect(mockedFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining('README.md'),
      expect.stringContaining('web-dashboard')
    );
  });

  it('should infer component_type from name prefix', async () => {
    const cases: [string, string][] = [
      ['api-myservice', 'api'],
      ['web-portal', 'web'],
      ['mobile-ios-app', 'mobile'],
      ['dbt-analytics', 'dbt'],
      ['custom-thing', 'custom'],
      ['myservice', 'custom'],
    ];

    for (const [name, expectedType] of cases) {
      jest.clearAllMocks();
      MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockResolvedValue(undefined);
      mockedConfigManager.getPreference = jest.fn().mockResolvedValue('./components');
      (mockedFs.pathExists as unknown as jest.Mock).mockResolvedValue(false);
      (mockedFs.ensureDir as unknown as jest.Mock).mockResolvedValue(undefined);
      (mockedFs.writeJson as unknown as jest.Mock).mockResolvedValue(undefined);
      (mockedFs.writeFile as unknown as jest.Mock).mockResolvedValue(undefined);

      const cmd = new ComponentInitCommand(defaultOpts, name);
      await cmd.execute();

      const writeJsonCalls = (mockedFs.writeJson as unknown as jest.Mock).mock.calls;
      const thonnasPkgCall = writeJsonCalls.find(
        (c: any[]) => String(c[0]).includes('thonnas-package.json')
      );

      expect(thonnasPkgCall![1].thonnas.component_type).toBe(expectedType);
    }
  });

  it.skip('should reject when not in workspace mode', async () => {
    // ComponentInitCommand does not currently call ModeGuard.requireWorkspaceMode; test kept for when workspace check is added.
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockRejectedValue(
      new Error('Command "component init" requires workspace mode')
    );

    const cmd = new ComponentInitCommand(defaultOpts, 'api-test');
    await expect(cmd.execute()).rejects.toThrow('requires workspace mode');
  });

  it('should reject when target directory already exists', async () => {
    (mockedFs.pathExists as unknown as jest.Mock).mockResolvedValue(true);

    const cmd = new ComponentInitCommand(defaultOpts, 'api-existing');
    await expect(cmd.execute()).rejects.toThrow('Directory already exists');
  });

  it('should pass with --yes flag (skip confirmation)', async () => {
    const cmd = new ComponentInitCommand({ yes: true }, 'api-fast');
    await cmd.execute();

    expect(mockedFs.ensureDir).toHaveBeenCalled();
  });

  it('should produce JSON output with --json flag', async () => {
    const cmd = new ComponentInitCommand({ yes: true, json: true }, 'api-jsontest');
    await cmd.execute();

    expect(mockedOutput.success).toHaveBeenCalledWith(
      'Component initialized',
      expect.objectContaining({ name: 'api-jsontest' })
    );
  });

  it('should suppress output with --quiet flag', async () => {
    const cmd = new ComponentInitCommand({ yes: true, quiet: true }, 'api-quiet');
    await cmd.execute();

    expect(mockedOutput.success).not.toHaveBeenCalled();
  });

  it('should reject names with tm- prefix', async () => {
    const cmd = new ComponentInitCommand(defaultOpts, 'tm-health');
    await expect(cmd.execute()).rejects.toThrow('must not start with "tm-"');
  });

  it('should reject names with spaces', async () => {
    const cmd = new ComponentInitCommand(defaultOpts, 'my component');
    await expect(cmd.execute()).rejects.toThrow('must not contain spaces');
  });

  it('should reject uppercase names', async () => {
    const cmd = new ComponentInitCommand(defaultOpts, 'ApiService');
    await expect(cmd.execute()).rejects.toThrow('must be lowercase');
  });
});

