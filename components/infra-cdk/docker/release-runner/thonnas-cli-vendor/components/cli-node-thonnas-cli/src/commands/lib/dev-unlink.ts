/**
 * Lib dest-unlink — remove the dest-link at .thonnas/libs/{key}. Keeps the worktree by default.
 */
import * as fs from 'fs-extra';
import * as path from 'path';
import { execSync } from 'child_process';
import { CommandBase } from '../../lib/command-base';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { findThonnasProjectRoot } from '../../lib/thonnas-project-root';
import { loadLibDevLinks, removeLibDevLinkEntry } from '../../lib/lib-dev-links-file';
import { removeDevLink, isSymlink } from '../../lib/dev-link-symlink';
import { ensureWorktreeClean, getWorktreeStatus } from '../../lib/dev-link-worktree';
import { getLibsDir } from '../../lib/thonnas-paths';
import { setDidEmitJson } from '../../lib/cli-output-options';

export interface LibDevUnlinkOptions {
  lib?: string;
  name?: string;
  deleteWorktree?: boolean;
  yes?: boolean;
}

export class LibDevUnlinkCommand extends CommandBase {
  private readonly unlinkOptions: LibDevUnlinkOptions;

  constructor(options: GlobalOptions, unlinkOptions: LibDevUnlinkOptions = {}) {
    super(options);
    this.unlinkOptions = unlinkOptions;
  }

  getCommandName(): string {
    return 'lib dest-unlink';
  }

  getTransactionId(): string {
    return `lib-dest-unlink-${Date.now()}`;
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
      requiresGitRepo: false,
    });

    const repoRoot = path.resolve(
      this.options.projectRoot ? this.options.projectRoot : findThonnasProjectRoot(process.cwd()),
    );
    const key = this.unlinkOptions.lib || this.unlinkOptions.name;
    if (!key) {
      throw new Error('Required option: --lib <key> (or --name <key>)');
    }
    if (this.unlinkOptions.lib && this.unlinkOptions.name && this.unlinkOptions.lib !== this.unlinkOptions.name) {
      throw new Error('--lib and --name must match');
    }

    const data = await loadLibDevLinks(repoRoot);
    const entry = data.lib_dev_links[key];
    const linkPath = entry
      ? path.join(repoRoot, entry.linked_path)
      : path.join(getLibsDir(repoRoot), key);

    if (entry?.worktree_path && this.unlinkOptions.deleteWorktree) {
      const worktreeRoot = path.resolve(repoRoot, entry.worktree_path);
      const status = getWorktreeStatus(worktreeRoot);
      if (!status.clean) {
        throw new Error(
          `Worktree has uncommitted changes (${status.detail ?? 'dirty'}). Commit/stash, or omit --delete-worktree.`,
        );
      }
      ensureWorktreeClean(worktreeRoot);
      if (!this.unlinkOptions.yes && !this.options.yes) {
        throw new Error('Pass --yes with --delete-worktree to confirm removing the worktree.');
      }
    }

    if (await isSymlink(linkPath)) {
      await removeDevLink(linkPath);
    } else if (await fs.pathExists(linkPath)) {
      Logger.warn(`Destination ${linkPath} is not a dest-link; leaving it in place.`);
    }

    if (entry) {
      await removeLibDevLinkEntry(repoRoot, key);
    }

    if (entry?.worktree_path && this.unlinkOptions.deleteWorktree) {
      const worktreeRoot = path.resolve(repoRoot, entry.worktree_path);
      execSync(`git worktree remove "${worktreeRoot}"`, {
        cwd: entry.source || repoRoot,
        stdio: 'inherit',
      });
    }

    if (this.options.json) {
      setDidEmitJson();
      console.log(JSON.stringify({ ok: true, key, worktree_kept: !this.unlinkOptions.deleteWorktree }));
      return;
    }
    if (!this.options.quiet) {
      OutputFormatter.success(`Lib dest-link removed: ${key}`);
    }
  }
}

