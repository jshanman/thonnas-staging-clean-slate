/**
 * Install preflight tests for fresh init dirty-state allowance.
 */

import { ComponentInstallCommand } from '../component/install';
import { ModuleInstallCommand } from '../module/install';
import { CommandBase } from '../../lib/command-base';
import { Logger } from '../../lib/logger';

describe('install command preflight', () => {
  const stopAfterPreflight = new Error('stop after preflight');

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Logger, 'info').mockImplementation();
    jest.spyOn(Logger, 'error').mockImplementation();
    jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks').mockRejectedValue(stopAfterPreflight);
    jest.spyOn(CommandBase.prototype as any, 'cleanup').mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // @intent Keep top-level package installs usable immediately after thonnas init.
  it('allows init-only dirty state for component package installs', async () => {
    const preflightSpy = jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks');
    const cmd = new ComponentInstallCommand({ verbose: false, quiet: true } as any, ['@thonnas/api-nest']);

    await expect(cmd.execute()).rejects.toBe(stopAfterPreflight);

    expect(preflightSpy).toHaveBeenCalledWith({
      requiresCleanGit: true,
      allowInitOnlyDirty: true,
      requiresLock: true,
      checkNodeVersion: true,
    });
  });

  // @intent Keep module installs protected while allowing the fresh init workflow.
  it('allows init-only dirty state for module package installs', async () => {
    const preflightSpy = jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks');
    const cmd = new ModuleInstallCommand({ verbose: false, quiet: true } as any, ['@thonnas/tm-user']);

    await expect(cmd.execute()).rejects.toBe(stopAfterPreflight);

    expect(preflightSpy).toHaveBeenCalledWith({
      requiresCleanGit: true,
      allowInitOnlyDirty: true,
      requiresLock: true,
      checkNodeVersion: true,
    });
  });
});

