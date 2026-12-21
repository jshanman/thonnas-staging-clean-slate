/**
 * ComponentDevUnlinkCommand unit tests
 */

import { ComponentDevUnlinkCommand } from '../dev-unlink';
import { GlobalOptions } from '../../../lib/types';

jest.mock('../../../lib/config-manager');
jest.mock('../../../lib/mode-guard');
jest.mock('../../../lib/output-formatter');
jest.mock('../../../lib/logger');
jest.mock('../../../lib/git-validator');
jest.mock('../../../lib/lock-manager');
jest.mock('../../../lib/dev-links-file', () => ({
  ...jest.requireActual('../../../lib/dev-links-file'),
  loadDevLinks: jest.fn(),
  saveDevLinks: jest.fn(),
  validateComponentName: jest.fn(),
}));
jest.mock('../../../lib/gitignore-dev-links-section');
jest.mock('../../../lib/dev-link-symlink');
jest.mock('../../../lib/dev-link-worktree');

import { ConfigManager } from '../../../lib/config-manager';
import { ModeGuard } from '../../../lib/mode-guard';
import { OutputFormatter } from '../../../lib/output-formatter';
import * as devLinksFile from '../../../lib/dev-links-file';
import * as gitignoreSection from '../../../lib/gitignore-dev-links-section';
import * as devLinkSymlink from '../../../lib/dev-link-symlink';
import * as devLinkWorktree from '../../../lib/dev-link-worktree';

const mockedConfigManager = ConfigManager as jest.Mocked<typeof ConfigManager>;
const MockedModeGuard = ModeGuard as jest.MockedClass<typeof ModeGuard>;

describe('ComponentDevUnlinkCommand', () => {
  const defaultOpts: GlobalOptions = { yes: true };

  beforeEach(() => {
    jest.clearAllMocks();
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockResolvedValue(undefined);
    mockedConfigManager.getPreference = jest.fn().mockResolvedValue('./components');
    (devLinksFile.loadDevLinks as jest.Mock).mockResolvedValue({
      schema_version: '1.0',
      dev_links: { 'api-nest': '../api-nest' },
    });
    (devLinksFile.saveDevLinks as jest.Mock).mockResolvedValue(undefined);
    (devLinksFile.validateComponentName as jest.Mock).mockImplementation(() => {});
    (gitignoreSection.readGitignoreDevLinksSection as jest.Mock).mockResolvedValue({
      managedLines: ['components/api-nest'],
    });
    (gitignoreSection.writeGitignoreDevLinksSection as jest.Mock).mockResolvedValue(undefined);
    (devLinkSymlink.removeDevLink as jest.Mock).mockResolvedValue(undefined);
  });

  it('removes link and updates dev-links and .gitignore', async () => {
    const cmd = new ComponentDevUnlinkCommand(defaultOpts, {
      component: 'api-nest',
    });
    await cmd.execute();
    expect(devLinkSymlink.removeDevLink).toHaveBeenCalled();
    expect(devLinksFile.saveDevLinks).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ dev_links: {} }),
    );
    expect(gitignoreSection.writeGitignoreDevLinksSection).toHaveBeenCalledWith(
      expect.any(String),
      [],
    );
  });

  it('with --skip-gitignore does not call writeGitignoreDevLinksSection', async () => {
    const cmd = new ComponentDevUnlinkCommand(defaultOpts, {
      component: 'api-nest',
      skipGitignore: true,
    });
    await cmd.execute();
    expect(gitignoreSection.writeGitignoreDevLinksSection).not.toHaveBeenCalled();
  });

  it('when entry is worktree, calls ensureWorktreeClean then removeDevLink', async () => {
    (devLinksFile.loadDevLinks as jest.Mock).mockResolvedValue({
      schema_version: '1.0',
      dev_links: {
        'architecture-thonnas': {
          source: '../thonnas',
          worktree: true,
          worktree_path: '../worktrees/architecture-thonnas-thonnas-cli',
          branch: 'feature/dev-link-architecture-thonnas-thonnas-cli',
        },
      },
    });
    (devLinkWorktree.ensureWorktreeClean as jest.Mock).mockImplementation(() => {});
    const cmd = new ComponentDevUnlinkCommand(defaultOpts, { component: 'architecture-thonnas' });
    await cmd.execute();
    expect(devLinkWorktree.ensureWorktreeClean).toHaveBeenCalledWith(
      expect.stringMatching(/worktrees[\\/]architecture-thonnas-thonnas-cli/),
    );
    expect(devLinkSymlink.removeDevLink).toHaveBeenCalled();
    expect(devLinksFile.saveDevLinks).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ dev_links: {} }),
    );
  });
});

