/**
 * Unit tests for dev-link worktree helpers.
 */

import * as path from 'path';
import * as fs from 'fs-extra';
import {
  getTargetProjectSlug,
  getWorktreeName,
  getWorktreeBranchName,
  getWorktreePathAbsolute,
  getWorktreePathRelative,
  getGitRoot,
  isSourceRepoRoot,
  ensureSourceRepoClean,
  createWorktree,
  isExistingWorktree,
  ensureWorktreeClean,
  getWorktreeStatus,
  getWorktreeCommitsAhead,
  resolveBaseBranch,
  parseGitWorktreeListPorcelain,
  getPorcelainChangeCounts,
  isDevLinkStyleWorktreeBranch,
  formatPorcelainCountsSummary,
  scanSourceRepoDevLinkWorktrees,
} from '../dev-link-worktree';

jest.mock('child_process', () => ({
  execSync: jest.fn(),
  execFileSync: jest.fn(),
}));
jest.mock('fs-extra', () => {
  const actual = jest.requireActual<typeof import('fs-extra')>('fs-extra');
  return {
    ...actual,
    pathExists: jest.fn(),
    stat: jest.fn(),
  };
});

const execSync = require('child_process').execSync as jest.Mock;
const execFileSync = require('child_process').execFileSync as jest.Mock;

describe('dev-link-worktree', () => {
  describe('getTargetProjectSlug', () => {
    it('returns basename of repo root', () => {
      expect(getTargetProjectSlug('/Users/j/source/thonnas-cli')).toBe('thonnas-cli');
      expect(getTargetProjectSlug('/a/b/c')).toBe('c');
    });

    it('returns "project" when basename is empty', () => {
      expect(getTargetProjectSlug('/')).toBe('project');
    });
  });

  describe('getWorktreeName', () => {
    it('returns component-targetSlug', () => {
      expect(getWorktreeName('architecture-thonnas', 'thonnas-cli')).toBe('architecture-thonnas-thonnas-cli');
      expect(getWorktreeName('infra-cdk', 'thonnas-cli')).toBe('infra-cdk-thonnas-cli');
    });
  });

  describe('getWorktreeBranchName', () => {
    it('returns worktree/<component>-<targetSlug>', () => {
      expect(getWorktreeBranchName('architecture-thonnas', 'thonnas-cli')).toBe(
        'worktree/architecture-thonnas-thonnas-cli',
      );
    });
  });

  describe('getWorktreePathAbsolute', () => {
    it('returns sibling worktrees path', () => {
      const target = '/Users/j/source/thonnas-cli';
      expect(getWorktreePathAbsolute(target, 'architecture-thonnas-thonnas-cli')).toBe(
        path.resolve(target, '..', 'worktrees', 'architecture-thonnas-thonnas-cli'),
      );
    });
  });

  describe('getWorktreePathRelative', () => {
    it('returns ../worktrees/<name> with forward slashes', () => {
      expect(getWorktreePathRelative('architecture-thonnas-thonnas-cli')).toMatch(
        /\.\.\/worktrees\/architecture-thonnas-thonnas-cli/,
      );
    });
  });

  describe('getGitRoot', () => {
    it('returns git root when path is inside a repo', () => {
      execSync.mockReturnValue('/repo/root\n');
      expect(getGitRoot('/repo/root/components/infra-cdk')).toBe('/repo/root');
    });

    it('returns null when not in a git repo', () => {
      execSync.mockImplementation(() => {
        throw new Error('not a git repository');
      });
      expect(getGitRoot('/tmp/foo')).toBe(null);
    });
  });

  describe('isSourceRepoRoot', () => {
    it('returns false when .git does not exist', async () => {
      (fs.pathExists as jest.Mock)
        .mockResolvedValueOnce(false)
        .mockResolvedValue(true);
      expect(await isSourceRepoRoot('/src/thonnas', 'architecture-thonnas')).toBe(false);
    });

    it('returns false when components/<component> does not exist', async () => {
      (fs.pathExists as jest.Mock)
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false);
      expect(await isSourceRepoRoot('/src/thonnas', 'architecture-thonnas')).toBe(false);
    });

    it('returns false when components/<component> is not a directory', async () => {
      (fs.pathExists as jest.Mock).mockResolvedValue(true);
      (fs.stat as unknown as jest.Mock).mockResolvedValue({ isDirectory: () => false });
      expect(await isSourceRepoRoot('/src/thonnas', 'architecture-thonnas')).toBe(false);
    });

    it('returns true when .git and components/<component> directory exist', async () => {
      (fs.pathExists as jest.Mock).mockResolvedValue(true);
      (fs.stat as unknown as jest.Mock).mockResolvedValue({ isDirectory: () => true });
      expect(await isSourceRepoRoot('/src/thonnas', 'architecture-thonnas')).toBe(true);
    });
  });

  describe('ensureSourceRepoClean', () => {
    it('does not throw when status is clean', () => {
      execSync.mockReturnValue('');
      expect(() => ensureSourceRepoClean('/src/thonnas')).not.toThrow();
      expect(execSync).toHaveBeenCalledWith('git status --porcelain', expect.any(Object));
    });

    it('throws when status has output', () => {
      execSync.mockReturnValue(' M foo.ts\n?? bar.js');
      expect(() => ensureSourceRepoClean('/src/thonnas')).toThrow(/Source repo is not clean/);
    });
  });

  describe('createWorktree', () => {
    it('calls git worktree add -b with path and branch', () => {
      execSync.mockReturnValue('');
      createWorktree('/src/thonnas', '/src/worktrees/architecture-thonnas-cli', 'worktree/architecture-thonnas-thonnas-cli');
      expect(execSync).toHaveBeenCalledWith(
        expect.stringContaining('git worktree add -b'),
        expect.any(Object),
      );
      expect(execSync.mock.calls[0][0]).toContain('worktree/architecture-thonnas-thonnas-cli');
      expect(execSync.mock.calls[0][0]).toContain('/src/worktrees/architecture-thonnas-cli');
    });
  });

  describe('isExistingWorktree', () => {
    it('returns false when path does not exist', async () => {
      (fs.pathExists as jest.Mock).mockResolvedValue(false);
      expect(await isExistingWorktree('/worktrees/architecture-thonnas-cli')).toBe(false);
    });

    it('returns false when path is not a directory', async () => {
      (fs.pathExists as jest.Mock).mockResolvedValue(true);
      (fs.stat as unknown as jest.Mock).mockResolvedValue({ isDirectory: () => false });
      expect(await isExistingWorktree('/worktrees/architecture-thonnas-cli')).toBe(false);
    });

    it('returns false when .git does not exist inside', async () => {
      (fs.pathExists as jest.Mock)
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false);
      (fs.stat as unknown as jest.Mock).mockResolvedValue({ isDirectory: () => true });
      expect(await isExistingWorktree('/worktrees/architecture-thonnas-cli')).toBe(false);
    });

    it('returns true when .git exists as file', async () => {
      (fs.pathExists as jest.Mock)
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(true);
      (fs.stat as unknown as jest.Mock)
        .mockResolvedValueOnce({ isDirectory: () => true })
        .mockResolvedValueOnce({ isFile: () => true, isDirectory: () => false });
      expect(await isExistingWorktree('/worktrees/architecture-thonnas-cli')).toBe(true);
    });
  });

  describe('ensureWorktreeClean', () => {
    it('does not throw when status is clean', () => {
      execSync.mockReturnValue('');
      expect(() => ensureWorktreeClean('/worktrees/architecture-thonnas-cli')).not.toThrow();
    });

    it('throws when worktree has changes', () => {
      execSync.mockReturnValue(' M package.json');
      expect(() => ensureWorktreeClean('/worktrees/architecture-thonnas-cli')).toThrow(
        /Worktree has uncommitted changes/,
      );
    });
  });

  describe('getWorktreeStatus', () => {
    it('returns clean when no output', () => {
      execSync.mockReturnValue('');
      expect(getWorktreeStatus('/worktrees/architecture-thonnas-cli')).toEqual({ clean: true });
    });

    it('returns unclean with detail when changes exist', () => {
      execSync.mockReturnValue(' M foo.ts\n?? bar.js\n M baz.ts');
      expect(getWorktreeStatus('/worktrees/architecture-thonnas-cli')).toEqual({
        clean: false,
        detail: '2 modified, 1 untracked',
      });
    });
  });

  describe('getWorktreeCommitsAhead', () => {
    it('returns count when ahead', () => {
      execSync.mockReturnValue('4');
      expect(getWorktreeCommitsAhead('/src/thonnas', 'worktree/pm-cli', 'main')).toBe(4);
    });

    it('returns 0 when up to date', () => {
      execSync.mockReturnValue('0');
      expect(getWorktreeCommitsAhead('/src/thonnas', 'worktree/pm-cli', 'main')).toBe(0);
    });

    it('returns -1 on error', () => {
      execSync.mockImplementation(() => {
        throw new Error('invalid ref');
      });
      expect(getWorktreeCommitsAhead('/src/thonnas', 'worktree/pm-cli', 'main')).toBe(-1);
    });
  });

  describe('resolveBaseBranch', () => {
    it('returns entry base when provided', () => {
      execSync.mockReturnValue('');
      expect(resolveBaseBranch('/src/thonnas', 'feature/my-branch')).toBe('feature/my-branch');
    });

    it('returns main when it exists', () => {
      execSync.mockReturnValue('');
      expect(resolveBaseBranch('/src/thonnas')).toBe('main');
    });

    it('returns dev when main does not exist', () => {
      execSync
        .mockImplementationOnce(() => {
          throw new Error();
        })
        .mockReturnValue('');
      expect(resolveBaseBranch('/src/thonnas')).toBe('dev');
    });

    it('returns main as fallback when neither main nor dev exist', () => {
      execSync.mockImplementation(() => {
        throw new Error();
      });
      expect(resolveBaseBranch('/src/thonnas')).toBe('main');
    });
  });

  describe('parseGitWorktreeListPorcelain', () => {
    it('parses main and linked worktrees, skipping prunable', () => {
      const out = [
        'worktree /repo/main',
        'HEAD abcdef1',
        'branch refs/heads/main',
        '',
        'worktree /repo/wt',
        'HEAD abcdef2',
        'branch refs/heads/worktree/foo-bar',
        '',
        'worktree /repo/old',
        'HEAD abcdef3',
        'prunable',
        '',
      ].join('\n');

      const rows = parseGitWorktreeListPorcelain(out);
      expect(rows).toHaveLength(3);
      expect(rows[0]).toMatchObject({
        path: '/repo/main',
        branch: 'main',
        prunable: false,
      });
      expect(rows[1]).toMatchObject({
        path: '/repo/wt',
        branch: 'worktree/foo-bar',
        prunable: false,
      });
      expect(rows[2]).toMatchObject({ path: '/repo/old', prunable: true });
    });
  });

  describe('getPorcelainChangeCounts', () => {
    it('counts untracked, modified, added, deleted, renamed', () => {
      const out = ['?? u.ts', ' M a.ts', 'M  b.ts', 'A  c.ts', ' D d.ts', 'R  e.ts -> e2.ts'].join('\n');
      const c = getPorcelainChangeCounts(out);
      expect(c.untracked).toBe(1);
      expect(c.modified).toBe(2);
      expect(c.added).toBe(1);
      expect(c.deleted).toBe(1);
      expect(c.renamed).toBe(1);
      expect(c.total_entries).toBe(6);
    });
  });

  describe('isDevLinkStyleWorktreeBranch', () => {
    it('matches worktree/ and worktrees/ prefixes', () => {
      expect(isDevLinkStyleWorktreeBranch('worktree/x-y')).toBe(true);
      expect(isDevLinkStyleWorktreeBranch('worktrees/slug-tm')).toBe(true);
      expect(isDevLinkStyleWorktreeBranch('feature/foo')).toBe(false);
    });
  });

  describe('formatPorcelainCountsSummary', () => {
    it('omits zero buckets', () => {
      expect(
        formatPorcelainCountsSummary({
          modified: 1,
          added: 0,
          deleted: 0,
          renamed: 0,
          untracked: 2,
          unmerged: 0,
          other: 0,
          total_entries: 3,
        }),
      ).toBe('1 modified, 2 untracked');
    });
  });

  describe('scanSourceRepoDevLinkWorktrees', () => {
    it('returns dirty rows only for dev-link branches with porcelain changes', () => {
      const porcelainList = [
        'worktree /repo',
        'HEAD a1',
        'branch refs/heads/main',
        '',
        'worktree /wt/clean',
        'HEAD a2',
        'branch refs/heads/worktree/clean-proj',
        '',
        'worktree /wt/dirty',
        'HEAD a3',
        'branch refs/heads/worktree/dirty-proj',
        '',
      ].join('\n');

      execSync.mockReturnValue(porcelainList);
      execFileSync.mockImplementation((cmd: string, args: string[]) => {
        expect(cmd).toBe('git');
        const p = args[1];
        if (p === '/wt/clean') return '';
        if (p === '/wt/dirty') return ' M x.ts\n?? y.ts';
        return '';
      });

      const result = scanSourceRepoDevLinkWorktrees('/repo');
      expect(result.matching_count).toBe(2);
      expect(result.dirty).toHaveLength(1);
      expect(result.dirty[0].path).toBe('/wt/dirty');
      expect(result.dirty[0].counts.modified).toBe(1);
      expect(result.dirty[0].counts.untracked).toBe(1);
    });

    it('filters by component prefix on worktree/ branches', () => {
      const porcelainList = [
        'worktree /repo',
        'HEAD a1',
        'branch refs/heads/main',
        '',
        'worktree /wt/a',
        'HEAD a2',
        'branch refs/heads/worktree/foo-bar',
        '',
        'worktree /wt/b',
        'HEAD a3',
        'branch refs/heads/worktree/baz-qux',
        '',
      ].join('\n');

      execSync.mockReturnValue(porcelainList);
      execFileSync.mockReturnValue(' M f');

      const result = scanSourceRepoDevLinkWorktrees('/repo', 'foo');
      expect(result.matching_count).toBe(1);
      expect(result.dirty).toHaveLength(1);
      expect(result.dirty[0].branch).toBe('worktree/foo-bar');
    });
  });
});

