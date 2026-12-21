/**
 * ModuleDevUnlinkCommand unit tests
 */

import { ModuleDevUnlinkCommand } from '../dev-unlink';
import { GlobalOptions } from '../../../lib/types';

jest.mock('../../../lib/mode-guard');
jest.mock('../../../lib/output-formatter');
jest.mock('../../../lib/logger');
jest.mock('../../../lib/module-dev-links-file');
jest.mock('../../../lib/dev-link-worktree');
jest.mock('../../../lib/dev-link-symlink');

import { ModeGuard } from '../../../lib/mode-guard';
import * as moduleDevLinksFile from '../../../lib/module-dev-links-file';
import * as devLinkWorktree from '../../../lib/dev-link-worktree';
import * as devLinkSymlink from '../../../lib/dev-link-symlink';

const MockedModeGuard = ModeGuard as jest.MockedClass<typeof ModeGuard>;

describe('ModuleDevUnlinkCommand', () => {
  const defaultOpts: GlobalOptions = {};
  const repoRoot = '/workspace';
  const entry = {
    worktree_path: '../worktrees/thonnas-cli-tm-example',
    branch: 'worktrees/thonnas-cli-tm-example',
    linked_paths: ['components/dummy-api/modules/tm-example'],
    restore: 'git' as const,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockResolvedValue(undefined);
    (moduleDevLinksFile.loadModuleDevLinks as jest.Mock).mockResolvedValue({
      schema_version: '1.0',
      module_dev_links: { 'tm-example': entry },
    });
    (moduleDevLinksFile.removeModuleDevLinkEntry as jest.Mock).mockResolvedValue(undefined);
    (devLinkWorktree.getWorktreeStatus as jest.Mock).mockReturnValue({ clean: true });
    (devLinkSymlink.isSymlink as jest.Mock).mockResolvedValue(true);
    (devLinkSymlink.removeDevLink as jest.Mock).mockResolvedValue(undefined);
    const execSync = jest.requireActual('child_process').execSync;
    jest.spyOn(require('child_process'), 'execSync').mockImplementation(execSync);
  });

  it('loads state, removes symlinks, restores via git checkout, removes entry', async () => {
    const cmd = new ModuleDevUnlinkCommand(defaultOpts, 'tm-example', {});
    await cmd.execute();
    expect(moduleDevLinksFile.loadModuleDevLinks).toHaveBeenCalled();
    expect(devLinkSymlink.removeDevLink).toHaveBeenCalled();
    expect(moduleDevLinksFile.removeModuleDevLinkEntry).toHaveBeenCalledWith(expect.any(String), 'tm-example');
  });

  it('exits non-zero when no dev-link found for module', async () => {
    (moduleDevLinksFile.loadModuleDevLinks as jest.Mock).mockResolvedValue({
      schema_version: '1.0',
      module_dev_links: {},
    });
    const cmd = new ModuleDevUnlinkCommand(defaultOpts, 'tm-example', {});
    await cmd.execute();
    expect(process.exitCode).toBe(1);
  });

  it('rejects module name without tm- prefix', async () => {
    const cmd = new ModuleDevUnlinkCommand(defaultOpts, 'example', {});
    await cmd.execute();
    expect(process.exitCode).toBe(1);
  });
});

