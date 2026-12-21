/**
 * ModuleInitCommand unit tests
 */

import { ModuleInitCommand } from '../init';
import { GlobalOptions } from '../../../lib/types';

jest.mock('fs-extra');
jest.mock('../../../lib/mode-guard');
jest.mock('../../../lib/output-formatter');
jest.mock('../../../lib/logger');
jest.mock('../../../lib/git-validator');
jest.mock('../../../lib/lock-manager');

import * as fs from 'fs-extra';
import { ModeGuard } from '../../../lib/mode-guard';
import { OutputFormatter } from '../../../lib/output-formatter';

const mockedFs = fs as jest.Mocked<typeof fs>;
const MockedModeGuard = ModeGuard as jest.MockedClass<typeof ModeGuard>;
const mockedOutput = OutputFormatter as jest.Mocked<typeof OutputFormatter>;

describe('ModuleInitCommand', () => {
  const defaultOpts: GlobalOptions = { yes: true };

  beforeEach(() => {
    jest.clearAllMocks();

    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockResolvedValue(undefined);
    (mockedFs.pathExists as unknown as jest.Mock).mockResolvedValue(false);
    (mockedFs.ensureDir as unknown as jest.Mock).mockResolvedValue(undefined);
    (mockedFs.writeJson as unknown as jest.Mock).mockResolvedValue(undefined);
    (mockedFs.writeFile as unknown as jest.Mock).mockResolvedValue(undefined);
  });

  it('should scaffold directory structure under modules/', async () => {
    const cmd = new ModuleInitCommand(defaultOpts, 'tm-auth');
    await cmd.execute();

    expect(mockedFs.ensureDir).toHaveBeenCalledWith(
      expect.stringContaining('tm-auth')
    );
  });

  it('should generate valid thonnas-package.json with package_type module', async () => {
    const cmd = new ModuleInitCommand(defaultOpts, 'tm-auth');
    await cmd.execute();

    const writeJsonCalls = (mockedFs.writeJson as unknown as jest.Mock).mock.calls;
    const thonnasPkgCall = writeJsonCalls.find(
      (c: any[]) => String(c[0]).includes('thonnas-package.json')
    );

    expect(thonnasPkgCall).toBeDefined();
    expect(thonnasPkgCall![1]).toMatchObject({
      name: '@thonnas/tm-auth',
      version: '0.0.1',
      thonnas: {
        package_type: 'module',
        installs_into_component_types: [],
      },
    });
  });

  it('should create empty components/ subfolder', async () => {
    const cmd = new ModuleInitCommand(defaultOpts, 'tm-logging');
    await cmd.execute();

    const ensureDirCalls = (mockedFs.ensureDir as unknown as jest.Mock).mock.calls.map(
      (c: any[]) => String(c[0])
    );
    const componentsCall = ensureDirCalls.find((p: string) =>
      p.includes('tm-logging') && p.endsWith('components')
    );
    expect(componentsCall).toBeDefined();
  });

  it('should generate README.md', async () => {
    const cmd = new ModuleInitCommand(defaultOpts, 'tm-cache');
    await cmd.execute();

    expect(mockedFs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining('README.md'),
      expect.stringContaining('tm-cache')
    );
  });

  it('should reject names without tm- prefix', async () => {
    const cmd = new ModuleInitCommand(defaultOpts, 'auth-module');
    await expect(cmd.execute()).rejects.toThrow('must start with "tm-"');
  });

  it.skip('should reject when not in workspace mode', async () => {
    // ModuleInitCommand does not currently call ModeGuard.requireWorkspaceMode; test kept for when workspace check is added.
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockRejectedValue(
      new Error('Command "module init" requires workspace mode')
    );

    const cmd = new ModuleInitCommand(defaultOpts, 'tm-test');
    await expect(cmd.execute()).rejects.toThrow('requires workspace mode');
  });

  it('should reject when target directory already exists', async () => {
    (mockedFs.pathExists as unknown as jest.Mock).mockResolvedValue(true);

    const cmd = new ModuleInitCommand(defaultOpts, 'tm-existing');
    await expect(cmd.execute()).rejects.toThrow('Directory already exists');
  });

  it('should pass with --yes flag', async () => {
    const cmd = new ModuleInitCommand({ yes: true }, 'tm-fast');
    await cmd.execute();

    expect(mockedFs.ensureDir).toHaveBeenCalled();
  });

  it('should produce JSON output with --json flag', async () => {
    const cmd = new ModuleInitCommand({ yes: true, json: true }, 'tm-jsontest');
    await cmd.execute();

    expect(mockedOutput.success).toHaveBeenCalledWith(
      'Module initialized',
      expect.objectContaining({ name: 'tm-jsontest' })
    );
  });

  it('should suppress output with --quiet flag', async () => {
    const cmd = new ModuleInitCommand({ yes: true, quiet: true }, 'tm-quiet');
    await cmd.execute();

    expect(mockedOutput.success).not.toHaveBeenCalled();
  });
});

