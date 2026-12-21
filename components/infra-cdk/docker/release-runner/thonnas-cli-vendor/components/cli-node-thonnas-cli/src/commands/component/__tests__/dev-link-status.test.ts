/**
 * ComponentDevLinkStatusCommand unit tests
 */

import { ComponentDevLinkStatusCommand } from '../dev-link-status';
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
}));
jest.mock('../../../lib/dev-link-worktree', () => {
  const actual = jest.requireActual('../../../lib/dev-link-worktree');
  return {
    ...actual,
    getWorktreeStatus: jest.fn(),
    getWorktreeCommitsAhead: jest.fn(),
    resolveBaseBranch: jest.fn(),
    getGitRoot: jest.fn().mockReturnValue(null),
    scanSourceRepoDevLinkWorktrees: jest.fn(),
  };
});
jest.mock('fs-extra', () => {
  const actual = jest.requireActual<typeof import('fs-extra')>('fs-extra');
  return {
    ...actual,
    pathExists: jest.fn().mockResolvedValue(true),
  };
});

import { ModeGuard } from '../../../lib/mode-guard';
import { OutputFormatter } from '../../../lib/output-formatter';
import * as devLinksFile from '../../../lib/dev-links-file';
import * as devLinkWorktree from '../../../lib/dev-link-worktree';

const MockedModeGuard = ModeGuard as jest.MockedClass<typeof ModeGuard>;
const mockedOutput = OutputFormatter as jest.Mocked<typeof OutputFormatter>;

describe('ComponentDevLinkStatusCommand', () => {
  const defaultOpts: GlobalOptions = { yes: true };

  beforeEach(() => {
    jest.clearAllMocks();
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockResolvedValue(undefined);
    const fs = require('fs-extra');
    fs.pathExists.mockResolvedValue(true);
    (devLinkWorktree.getGitRoot as jest.Mock).mockReturnValue(null);
    (devLinkWorktree.scanSourceRepoDevLinkWorktrees as jest.Mock).mockReturnValue({
      matching_count: 0,
      dirty: [],
    });
  });


  it('outputs message when no worktree dev-links', async () => {
    (devLinksFile.loadDevLinks as jest.Mock).mockResolvedValue({
      schema_version: '1.0',
      dev_links: { 'api-nest': '../api-nest' },
    });
    const cmd = new ComponentDevLinkStatusCommand(defaultOpts, {});
    await cmd.execute();
    expect(mockedOutput.info).toHaveBeenCalledWith(
      expect.stringContaining('No worktree dev-links'),
    );
  });

  it('outputs JSON with empty worktrees when none', async () => {
    (devLinksFile.loadDevLinks as jest.Mock).mockResolvedValue({
      schema_version: '1.0',
      dev_links: {},
    });
    const cmd = new ComponentDevLinkStatusCommand({ ...defaultOpts, json: true }, {});
    await cmd.execute();
    expect(mockedOutput.success).toHaveBeenCalledWith('Dev-link worktrees', {
      worktrees: [],
      source_repo_dev_link_worktrees: { matching_count: 0, dirty: [] },
    });
  });

  it('shows status for worktree entries', async () => {
    (devLinksFile.loadDevLinks as jest.Mock).mockResolvedValue({
      schema_version: '1.0',
      dev_links: {
        'architecture-thonnas': {
          source: '../thonnas',
          worktree: true,
          worktree_path: '../worktrees/architecture-thonnas-thonnas-cli',
          branch: 'worktree/architecture-thonnas-thonnas-cli',
          base_branch: 'main',
        },
      },
    });
    (devLinkWorktree.getWorktreeStatus as jest.Mock).mockReturnValue({
      clean: false,
      detail: '2 modified, 1 untracked',
    });
    (devLinkWorktree.getWorktreeCommitsAhead as jest.Mock).mockReturnValue(4);
    (devLinkWorktree.resolveBaseBranch as jest.Mock).mockReturnValue('main');

    const cmd = new ComponentDevLinkStatusCommand(defaultOpts, {});
    await cmd.execute();

    expect(mockedOutput.info).toHaveBeenCalledWith('Dev-link worktrees:');
    expect(mockedOutput.info).toHaveBeenCalledWith(
      expect.stringMatching(/architecture-thonnas/),
    );
    expect(mockedOutput.info).toHaveBeenCalledWith(
      expect.stringContaining('unclean'),
    );
    expect(mockedOutput.info).toHaveBeenCalledWith(
      expect.stringContaining('4 commit(s) ahead'),
    );
  });

  it('outputs JSON with worktree status', async () => {
    (devLinksFile.loadDevLinks as jest.Mock).mockResolvedValue({
      schema_version: '1.0',
      dev_links: {
        'infra-cdk': {
          source: '../thonnas',
          worktree: true,
          worktree_path: '../worktrees/infra-cdk-thonnas-cli',
          branch: 'worktree/infra-cdk-thonnas-cli',
          base_branch: 'main',
        },
      },
    });
    (devLinkWorktree.getWorktreeStatus as jest.Mock).mockReturnValue({
      clean: true,
    });
    (devLinkWorktree.getWorktreeCommitsAhead as jest.Mock).mockReturnValue(0);
    (devLinkWorktree.resolveBaseBranch as jest.Mock).mockReturnValue('main');

    const cmd = new ComponentDevLinkStatusCommand({ ...defaultOpts, json: true }, {});
    await cmd.execute();

    expect(mockedOutput.success).toHaveBeenCalledWith(
      'Dev-link worktrees',
      expect.objectContaining({
        worktrees: expect.arrayContaining([
          expect.objectContaining({
            component: 'infra-cdk',
            git_status: 'clean',
            merge_status: 'up_to_date',
            commits_ahead: 0,
          }),
        ]),
        source_repo_dev_link_worktrees: { matching_count: 0, dirty: [] },
      }),
    );
  });

  it('filters by --component', async () => {
    (devLinksFile.loadDevLinks as jest.Mock).mockResolvedValue({
      schema_version: '1.0',
      dev_links: {
        'architecture-thonnas': {
          source: '../thonnas',
          worktree: true,
          worktree_path: '../worktrees/architecture-thonnas-thonnas-cli',
          branch: 'worktree/architecture-thonnas-thonnas-cli',
        },
        'infra-cdk': {
          source: '../thonnas',
          worktree: true,
          worktree_path: '../worktrees/infra-cdk-thonnas-cli',
          branch: 'worktree/infra-cdk-thonnas-cli',
        },
      },
    });
    (devLinkWorktree.getWorktreeStatus as jest.Mock).mockReturnValue({ clean: true });
    (devLinkWorktree.getWorktreeCommitsAhead as jest.Mock).mockReturnValue(0);
    (devLinkWorktree.resolveBaseBranch as jest.Mock).mockReturnValue('main');

    const cmd = new ComponentDevLinkStatusCommand(defaultOpts, {
      component: 'infra-cdk',
    });
    await cmd.execute();

    expect(mockedOutput.info).toHaveBeenCalledWith(
      expect.stringMatching(/infra-cdk/),
    );
    expect(mockedOutput.info).not.toHaveBeenCalledWith(
      expect.stringMatching(/architecture-thonnas/),
    );
  });

  it('prints source-repo worktree section when git root has dirty dev-link worktrees', async () => {
    (devLinksFile.loadDevLinks as jest.Mock).mockResolvedValue({
      schema_version: '1.0',
      dev_links: {},
    });
    (devLinkWorktree.getGitRoot as jest.Mock).mockReturnValue('/src/monorepo');
    (devLinkWorktree.scanSourceRepoDevLinkWorktrees as jest.Mock).mockReturnValue({
      matching_count: 1,
      dirty: [
        {
          path: '/wt/architecture-thonnas-cli',
          branch: 'worktree/architecture-thonnas-thonnas-cli',
          counts: {
            modified: 2,
            added: 0,
            deleted: 0,
            renamed: 0,
            untracked: 1,
            unmerged: 0,
            other: 0,
            total_entries: 3,
          },
        },
      ],
    });

    const cmd = new ComponentDevLinkStatusCommand(defaultOpts, {});
    await cmd.execute();

    expect(devLinkWorktree.scanSourceRepoDevLinkWorktrees).toHaveBeenCalledWith('/src/monorepo', undefined);
    expect(mockedOutput.info).toHaveBeenCalledWith(
      expect.stringContaining('Source repo dev-link worktrees'),
    );
    expect(mockedOutput.info).toHaveBeenCalledWith(
      expect.stringContaining('/wt/architecture-thonnas-cli'),
    );
    expect(mockedOutput.info).toHaveBeenCalledWith(expect.stringContaining('2 modified'));
    expect(mockedOutput.info).toHaveBeenCalledWith(expect.stringContaining('1 untracked'));
  });

  it('passes --component to source-repo worktree scan', async () => {
    (devLinksFile.loadDevLinks as jest.Mock).mockResolvedValue({
      schema_version: '1.0',
      dev_links: {},
    });
    (devLinkWorktree.getGitRoot as jest.Mock).mockReturnValue('/src/monorepo');

    const cmd = new ComponentDevLinkStatusCommand(defaultOpts, { component: 'infra-cdk' });
    await cmd.execute();

    expect(devLinkWorktree.scanSourceRepoDevLinkWorktrees).toHaveBeenCalledWith('/src/monorepo', 'infra-cdk');
  });
});

