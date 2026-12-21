import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { execSync } from 'child_process';
import { CommandBase } from '../../../lib/command-base';
import { Logger } from '../../../lib/logger';
import { OutputFormatter } from '../../../lib/output-formatter';
import * as linksFile from '../../../lib/lib-dev-links-file';
import * as symlink from '../../../lib/dev-link-symlink';
import * as worktree from '../../../lib/dev-link-worktree';
import { LibDevUnlinkCommand } from '../dev-unlink';

jest.mock('child_process', () => ({
  execSync: jest.fn(),
}));
jest.mock('../../../lib/dev-link-symlink');
jest.mock('../../../lib/dev-link-worktree');

describe('LibDevUnlinkCommand', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-lib-dest-unlink-'));
    jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks').mockResolvedValue(undefined);
    jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    jest.spyOn(OutputFormatter, 'success').mockImplementation(() => undefined);
    (symlink.isSymlink as jest.Mock).mockResolvedValue(true);
    (symlink.removeDevLink as jest.Mock).mockResolvedValue(undefined);
    (worktree.getWorktreeStatus as jest.Mock).mockReturnValue({ clean: true });
    (worktree.ensureWorktreeClean as jest.Mock).mockImplementation(() => undefined);
    (execSync as jest.Mock).mockImplementation(() => '');
  });

  afterEach(async () => {
    await fs.remove(tempDir);
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('requires --lib', async () => {
    await expect(
      new LibDevUnlinkCommand({ projectRoot: tempDir, quiet: true } as any, {}).execute(),
    ).rejects.toThrow(/--lib/);
  });

  it('rejects mismatched --lib and --name', async () => {
    await expect(
      new LibDevUnlinkCommand({ projectRoot: tempDir, quiet: true } as any, {
        lib: 'sdk-thonnas',
        name: 'other',
      }).execute(),
    ).rejects.toThrow(/must match/);
  });

  it('removes a dest-link and its record', async () => {
    await linksFile.setLibDevLinkEntry(tempDir, 'sdk-thonnas', {
      source: '/src',
      worktree_path: '.thonnas/worktrees/sdk-thonnas',
      branch: 'b',
      package_root: '.',
      linked_path: '.thonnas/libs/sdk-thonnas',
    });

    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    await new LibDevUnlinkCommand({ json: true, projectRoot: tempDir } as any, {
      lib: 'sdk-thonnas',
    }).execute();

    expect(symlink.removeDevLink).toHaveBeenCalled();
    expect(await linksFile.getRecordedLibDevLinkKeys(tempDir)).toEqual(new Set());
    expect(JSON.parse(String(logSpy.mock.calls[0][0]))).toEqual({
      ok: true,
      key: 'sdk-thonnas',
      worktree_kept: true,
    });
  });

  it('leaves a real directory in place and still drops the record', async () => {
    await linksFile.setLibDevLinkEntry(tempDir, 'sdk-thonnas', {
      source: '/src',
      worktree_path: '.thonnas/worktrees/sdk-thonnas',
      branch: 'b',
      package_root: '.',
      linked_path: '.thonnas/libs/sdk-thonnas',
    });
    await fs.ensureDir(path.join(tempDir, '.thonnas', 'libs', 'sdk-thonnas'));
    (symlink.isSymlink as jest.Mock).mockResolvedValue(false);

    await new LibDevUnlinkCommand({ quiet: true, projectRoot: tempDir } as any, {
      lib: 'sdk-thonnas',
    }).execute();
    expect(symlink.removeDevLink).not.toHaveBeenCalled();
    expect(Logger.warn).toHaveBeenCalledWith(expect.stringMatching(/not a dest-link/));
    expect(await linksFile.getRecordedLibDevLinkKeys(tempDir)).toEqual(new Set());
  });

  it('refuses --delete-worktree when the worktree is dirty', async () => {
    await linksFile.setLibDevLinkEntry(tempDir, 'sdk-thonnas', {
      source: '/src',
      worktree_path: '.thonnas/worktrees/sdk-thonnas',
      branch: 'b',
      package_root: '.',
      linked_path: '.thonnas/libs/sdk-thonnas',
    });
    (worktree.getWorktreeStatus as jest.Mock).mockReturnValue({ clean: false, detail: '1 modified' });
    await expect(
      new LibDevUnlinkCommand({ quiet: true, projectRoot: tempDir } as any, {
        lib: 'sdk-thonnas',
        deleteWorktree: true,
        yes: true,
      }).execute(),
    ).rejects.toThrow(/uncommitted changes/);
  });

  it('requires --yes with --delete-worktree', async () => {
    await linksFile.setLibDevLinkEntry(tempDir, 'sdk-thonnas', {
      source: '/src',
      worktree_path: '.thonnas/worktrees/sdk-thonnas',
      branch: 'b',
      package_root: '.',
      linked_path: '.thonnas/libs/sdk-thonnas',
    });
    await expect(
      new LibDevUnlinkCommand({ quiet: true, projectRoot: tempDir } as any, {
        lib: 'sdk-thonnas',
        deleteWorktree: true,
      }).execute(),
    ).rejects.toThrow(/--yes/);
  });

  it('removes the worktree when --delete-worktree --yes is passed', async () => {
    await linksFile.setLibDevLinkEntry(tempDir, 'sdk-thonnas', {
      source: '/src',
      worktree_path: '.thonnas/worktrees/sdk-thonnas',
      branch: 'b',
      package_root: '.',
      linked_path: '.thonnas/libs/sdk-thonnas',
    });
    await new LibDevUnlinkCommand({ quiet: true, projectRoot: tempDir } as any, {
      lib: 'sdk-thonnas',
      deleteWorktree: true,
      yes: true,
    }).execute();
    expect(execSync).toHaveBeenCalledWith(
      expect.stringMatching(/git worktree remove/),
      expect.objectContaining({ cwd: '/src' }),
    );
  });

  it('exposes command metadata and prints a text success', async () => {
    const cmd = new LibDevUnlinkCommand({ projectRoot: tempDir } as any, { lib: 'sdk-thonnas' });
    expect(cmd.getCommandName()).toBe('lib dest-unlink');
    expect(cmd.getTransactionId()).toMatch(/^lib-dest-unlink-/);
    await cmd.execute();
    expect(OutputFormatter.success).toHaveBeenCalledWith(expect.stringMatching(/removed/));
  });

  it('falls back to a generic dirty label when worktree status has no detail', async () => {
    await linksFile.setLibDevLinkEntry(tempDir, 'sdk-thonnas', {
      source: '/src',
      worktree_path: '.thonnas/worktrees/sdk-thonnas',
      branch: 'b',
      package_root: '.',
      linked_path: '.thonnas/libs/sdk-thonnas',
    });
    (worktree.getWorktreeStatus as jest.Mock).mockReturnValue({ clean: false });
    await expect(
      new LibDevUnlinkCommand({ quiet: true, projectRoot: tempDir } as any, {
        lib: 'sdk-thonnas',
        deleteWorktree: true,
        yes: true,
      }).execute(),
    ).rejects.toThrow(/dirty/);
  });

  it('removes a worktree using the repo root when the recorded source is empty', async () => {
    await linksFile.setLibDevLinkEntry(tempDir, 'sdk-thonnas', {
      source: '',
      worktree_path: '.thonnas/worktrees/sdk-thonnas',
      branch: 'b',
      package_root: '.',
      linked_path: '.thonnas/libs/sdk-thonnas',
    });
    await new LibDevUnlinkCommand({ quiet: true, projectRoot: tempDir } as any, {
      lib: 'sdk-thonnas',
      deleteWorktree: true,
      yes: true,
    }).execute();
    expect(execSync).toHaveBeenCalledWith(
      expect.stringMatching(/git worktree remove/),
      expect.objectContaining({ cwd: tempDir }),
    );
  });

  it('uses constructor defaults when unlink options are omitted', () => {
    const cmd = new LibDevUnlinkCommand({ quiet: true } as any);
    expect(cmd.getCommandName()).toBe('lib dest-unlink');
    expect(cmd.getTransactionId()).toMatch(/^lib-dest-unlink-/);
  });
});

