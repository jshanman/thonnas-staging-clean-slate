/**
 * ComponentDevLinkCommand unit tests
 */

import { ComponentDevLinkCommand } from '../dev-link';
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
  validateSourcePath: jest.fn(),
}));
jest.mock('../../../lib/gitignore-dev-links-section');
jest.mock('../../../lib/dev-link-symlink');
jest.mock('../../../lib/dev-link-worktree', () => ({
  isSourceRepoRoot: jest.fn(),
  getGitRoot: jest.fn(() => null),
  ensureSourceRepoClean: jest.fn(),
  createWorktree: jest.fn(),
  isExistingWorktree: jest.fn(),
  getTargetProjectSlug: jest.fn(() => 'thonnas-cli'),
  getWorktreeName: jest.fn((c: string, s: string) => `${c}-${s}`),
  getWorktreeBranchName: jest.fn((c: string, s: string) => `worktree/${c}-${s}`),
  getWorktreePathAbsolute: jest.fn((root: string, name: string) => `${root}/../worktrees/${name}`),
  getWorktreePathRelative: jest.fn((name: string) => `../worktrees/${name}`),
  getWorktreeCurrentBranch: jest.fn((_root: string) => 'worktree/architecture-thonnas-thonnas-cli'),
  getSourceCurrentBranch: jest.fn(() => 'main'),
}));

import { ConfigManager } from '../../../lib/config-manager';
import { ModeGuard } from '../../../lib/mode-guard';
import { OutputFormatter } from '../../../lib/output-formatter';
import * as devLinksFile from '../../../lib/dev-links-file';
import * as gitignoreSection from '../../../lib/gitignore-dev-links-section';
import * as devLinkSymlink from '../../../lib/dev-link-symlink';
import * as devLinkWorktree from '../../../lib/dev-link-worktree';

const mockedConfigManager = ConfigManager as jest.Mocked<typeof ConfigManager>;
const MockedModeGuard = ModeGuard as jest.MockedClass<typeof ModeGuard>;
const mockedOutput = OutputFormatter as jest.Mocked<typeof OutputFormatter>;

describe('ComponentDevLinkCommand', () => {
  const defaultOpts: GlobalOptions = { yes: true };

  beforeEach(() => {
    jest.clearAllMocks();
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockResolvedValue(undefined);
    mockedConfigManager.getPreference = jest.fn().mockResolvedValue('./components');
    (devLinksFile.loadDevLinks as jest.Mock).mockResolvedValue({
      schema_version: '1.0',
      dev_links: {},
    });
    (devLinksFile.saveDevLinks as jest.Mock).mockResolvedValue(undefined);
    (devLinksFile.validateComponentName as jest.Mock).mockImplementation(() => {});
    (devLinksFile.validateSourcePath as jest.Mock).mockResolvedValue('/abs/path/to/source');
    (gitignoreSection.readGitignoreDevLinksSection as jest.Mock).mockResolvedValue({
      beforeSection: '',
      managedLines: [],
      afterSection: '',
    });
    (gitignoreSection.writeGitignoreDevLinksSection as jest.Mock).mockResolvedValue(undefined);
    (devLinkSymlink.createDevLink as jest.Mock).mockResolvedValue(undefined);
    (devLinkSymlink.isSymlink as jest.Mock).mockResolvedValue(true);
  });

  it('--list outputs when no dev-links', async () => {
    const cmd = new ComponentDevLinkCommand(defaultOpts, { list: true });
    await cmd.execute();
    expect(mockedOutput.info).toHaveBeenCalledWith(
      expect.stringContaining('No dev-links'),
    );
  });

  it('--list outputs entries from dev-links.json', async () => {
    (devLinksFile.loadDevLinks as jest.Mock).mockResolvedValue({
      schema_version: '1.0',
      dev_links: { 'api-nest': '../api-nest' },
    });
    const cmd = new ComponentDevLinkCommand(defaultOpts, { list: true });
    await cmd.execute();
    expect(mockedOutput.info).toHaveBeenCalledWith(
      expect.stringMatching(/api-nest.*\.\.\/api-nest/),
    );
  });

  it('requires --component and --source when not --list or --apply', async () => {
    const cmd = new ComponentDevLinkCommand(defaultOpts, {});
    await expect(cmd.execute()).rejects.toThrow('Usage:');
  });

  it('throws when source is not a repo root and cannot resolve to one (worktree required)', async () => {
    (devLinkWorktree.isSourceRepoRoot as jest.Mock).mockResolvedValue(false);
    (devLinkWorktree.getGitRoot as jest.Mock).mockReturnValue(null);
    const cmd = new ComponentDevLinkCommand(defaultOpts, {
      component: 'api-nest',
      source: '../api-nest',
    });
    await expect(cmd.execute()).rejects.toThrow(/Dev-link requires a git worktree/);
    expect(devLinkSymlink.createDevLink).not.toHaveBeenCalled();
  });

  describe('worktree flow', () => {
    beforeEach(() => {
      (devLinkWorktree.isSourceRepoRoot as jest.Mock).mockResolvedValue(true);
      (devLinkWorktree.ensureSourceRepoClean as jest.Mock).mockImplementation(() => {});
      (devLinkWorktree.isExistingWorktree as jest.Mock).mockResolvedValue(false);
      (devLinkWorktree.createWorktree as jest.Mock).mockImplementation(() => {});
      (devLinkWorktree.getWorktreePathAbsolute as jest.Mock).mockImplementation(
        (root: string, name: string) => `${root}/../worktrees/${name}`,
      );
      (devLinkWorktree.getWorktreePathRelative as jest.Mock).mockImplementation(
        (name: string) => `../worktrees/${name}`,
      );
      const fs = require('fs-extra');
      fs.ensureDir = jest.fn().mockResolvedValue(undefined);
    });

    it('creates worktree, symlink, and saves worktree entry', async () => {
      (devLinkWorktree.isExistingWorktree as jest.Mock).mockResolvedValue(false);
      const fs = require('fs-extra');
      fs.pathExists = jest.fn().mockImplementation((p: string) => {
        if (p.includes('worktrees/architecture-thonnas-thonnas-cli') && !p.endsWith('components/architecture-thonnas')) {
          return Promise.resolve(false);
        }
        return Promise.resolve(true);
      });
      const cmd = new ComponentDevLinkCommand(defaultOpts, {
        component: 'architecture-thonnas',
        source: '../thonnas',
      });
      await cmd.execute();
      expect(devLinkWorktree.isSourceRepoRoot).toHaveBeenCalled();
      expect(devLinkWorktree.ensureSourceRepoClean).toHaveBeenCalled();
      expect(devLinkWorktree.createWorktree).toHaveBeenCalled();
      expect(devLinkSymlink.createDevLink).toHaveBeenCalled();
      expect(devLinksFile.saveDevLinks).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          dev_links: expect.objectContaining({
            'architecture-thonnas': expect.objectContaining({
              source: expect.any(String),
              worktree: true,
              worktree_path: expect.stringMatching(/worktrees\/architecture-thonnas-thonnas-cli/),
              branch: 'worktree/architecture-thonnas-thonnas-cli',
              base_branch: 'main',
            }),
          }),
        }),
      );
    });

    it('reuses existing worktree when path already exists as worktree', async () => {
      (devLinkWorktree.isExistingWorktree as jest.Mock).mockResolvedValue(true);
      (devLinkWorktree.getWorktreeCurrentBranch as jest.Mock).mockReturnValue('worktree/architecture-thonnas-thonnas-cli');
      require('fs-extra').pathExists = jest.fn().mockResolvedValue(true);
      const cmd = new ComponentDevLinkCommand(defaultOpts, {
        component: 'architecture-thonnas',
        source: '../thonnas',
      });
      await cmd.execute();
      expect(devLinkWorktree.createWorktree).not.toHaveBeenCalled();
      expect(devLinkWorktree.getWorktreeCurrentBranch).toHaveBeenCalled();
      expect(devLinkSymlink.createDevLink).toHaveBeenCalled();
    });

    it('uses worktree when --source is component subpath (resolves to repo root)', async () => {
      const componentSubpath = '/repo/baseline-cursor-v3/components/infra-cdk';
      const repoRoot = '/repo/baseline-cursor-v3';
      (devLinksFile.validateSourcePath as jest.Mock).mockResolvedValue(componentSubpath);
      (devLinkWorktree.isSourceRepoRoot as jest.Mock)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true);
      (devLinkWorktree.getGitRoot as jest.Mock).mockReturnValue(repoRoot);
      (devLinkWorktree.ensureSourceRepoClean as jest.Mock).mockImplementation(() => {});
      (devLinkWorktree.isExistingWorktree as jest.Mock).mockResolvedValue(false);
      (devLinkWorktree.createWorktree as jest.Mock).mockImplementation(() => {});
      const fs = require('fs-extra');
      fs.pathExists = jest.fn().mockImplementation((p: string) => {
        if (p.includes('worktrees/infra-cdk') && !p.endsWith('components/infra-cdk')) return Promise.resolve(false);
        return Promise.resolve(true);
      });
      const cmd = new ComponentDevLinkCommand(defaultOpts, {
        component: 'infra-cdk',
        source: componentSubpath,
      });
      await cmd.execute();
      expect(devLinkWorktree.getGitRoot).toHaveBeenCalledWith(componentSubpath);
      expect(devLinkWorktree.isSourceRepoRoot).toHaveBeenCalledWith(componentSubpath, 'infra-cdk');
      expect(devLinkWorktree.isSourceRepoRoot).toHaveBeenCalledWith(repoRoot, 'infra-cdk');
      expect(devLinkWorktree.createWorktree).toHaveBeenCalledWith(
        repoRoot,
        expect.stringContaining('worktrees/infra-cdk'),
        expect.any(String),
      );
      expect(devLinksFile.saveDevLinks).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          dev_links: expect.objectContaining({
            'infra-cdk': expect.objectContaining({ worktree: true }),
          }),
        }),
      );
    });
  });
});

