/**
 * ModuleDevLinkCommand unit tests
 */

import * as os from 'os';
import * as path from 'path';
import { ModuleDevLinkCommand } from '../dev-link';
import { GlobalOptions } from '../../../lib/types';

jest.mock('../../../lib/mode-guard');
jest.mock('../../../lib/output-formatter');
jest.mock('../../../lib/logger');
jest.mock('../../../lib/discovery');
jest.mock('../../../lib/dev-link-worktree');
jest.mock('../../../lib/dev-link-symlink');
jest.mock('../../../lib/module-dev-links-file');
jest.mock('../../../lib/dev-links-file', () => ({
  ...jest.requireActual('../../../lib/dev-links-file'),
  validateSourcePath: jest.fn(),
}));
jest.mock('../../../lib/thonnas-project-root', () => ({
  findThonnasProjectRoot: jest.fn(),
}));

import { ModeGuard } from '../../../lib/mode-guard';
import { findThonnasProjectRoot } from '../../../lib/thonnas-project-root';
import { discoverComponentsWithModule } from '../../../lib/discovery';
import * as devLinkWorktree from '../../../lib/dev-link-worktree';
import * as devLinkSymlink from '../../../lib/dev-link-symlink';
import * as moduleDevLinksFile from '../../../lib/module-dev-links-file';
import * as devLinksFile from '../../../lib/dev-links-file';

const MockedModeGuard = ModeGuard as jest.MockedClass<typeof ModeGuard>;

describe('ModuleDevLinkCommand', () => {
  const defaultOpts: GlobalOptions = {};
  const repoRoot = '/workspace';
  const sourcePath = '/module-repo';
  const worktreeAbs = path.join(os.tmpdir(), `thonnas-mod-devlink-${process.pid}`);
  const modules = [
    {
      name: '@thonnas/tm-example',
      path: '/workspace/components/dummy-api/modules/tm-example',
      parentComponent: 'dummy-api',
      parentComponentPath: '/workspace/components/dummy-api',
    } as any,
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    (findThonnasProjectRoot as jest.Mock).mockReturnValue(repoRoot);
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockResolvedValue(undefined);
    (devLinksFile.validateSourcePath as jest.Mock).mockResolvedValue(sourcePath);
    (discoverComponentsWithModule as jest.Mock).mockResolvedValue(modules);
    (devLinkWorktree.getTargetProjectSlug as jest.Mock).mockReturnValue('thonnas-cli');
    (devLinkWorktree.getModuleWorktreeName as jest.Mock).mockReturnValue('thonnas-cli-tm-example');
    (devLinkWorktree.getModuleWorktreeBranchName as jest.Mock).mockReturnValue('worktrees/thonnas-cli-tm-example');
    (devLinkWorktree.getWorktreePathAbsolute as jest.Mock).mockReturnValue(worktreeAbs);
    (devLinkWorktree.getWorktreePathRelative as jest.Mock).mockReturnValue('../worktrees/thonnas-cli-tm-example');
    (devLinkWorktree.isExistingWorktree as jest.Mock).mockResolvedValue(false);
    (devLinkWorktree.getWorktreeCurrentBranch as jest.Mock).mockReturnValue('worktrees/thonnas-cli-tm-example');
    (devLinkSymlink.createDevLink as jest.Mock).mockResolvedValue(undefined);
    (moduleDevLinksFile.setModuleDevLinkEntry as jest.Mock).mockResolvedValue(undefined);
  });

  it('requires --source and exits non-zero when missing', async () => {
    const cmd = new ModuleDevLinkCommand(defaultOpts, 'tm-example', {});
    await cmd.execute();
    expect(process.exitCode).toBe(1);
  });

  it('discovers components with module, creates worktree and symlinks, saves state', async () => {
    const cmd = new ModuleDevLinkCommand(defaultOpts, 'tm-example', { source: sourcePath });
    await cmd.execute();
    expect(discoverComponentsWithModule).toHaveBeenCalledWith(expect.any(String), 'tm-example');
    expect(devLinkWorktree.createWorktree).toHaveBeenCalledWith(
      sourcePath,
      worktreeAbs,
      'worktrees/thonnas-cli-tm-example',
    );
    expect(devLinkSymlink.createDevLink).toHaveBeenCalledWith(
      '/workspace/components/dummy-api/modules/tm-example',
      expect.stringContaining('tm-example'),
    );
    expect(moduleDevLinksFile.setModuleDevLinkEntry).toHaveBeenCalledWith(
      expect.any(String),
      'tm-example',
      expect.objectContaining({
        worktree_path: '../worktrees/thonnas-cli-tm-example',
        linked_paths: expect.arrayContaining([expect.stringMatching(/components[\\/]dummy-api[\\/]modules[\\/]tm-example/)]),
        restore: 'git',
      }),
    );
  });

  it('rejects module name without tm- prefix', async () => {
    (discoverComponentsWithModule as jest.Mock).mockResolvedValue(modules);
    const cmd = new ModuleDevLinkCommand(defaultOpts, 'example', { source: sourcePath });
    await cmd.execute();
    expect(process.exitCode).toBe(1);
  });
});

