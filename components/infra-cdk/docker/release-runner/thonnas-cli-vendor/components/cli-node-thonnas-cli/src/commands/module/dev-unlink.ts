/**
 * Module Dev-Unlink Command — remove module dev-link symlinks and restore from git.
 * Run from workspace root. Reads .thonnas/module-dev-links.json; warns if worktree has
 * uncommitted changes; removes symlinks and runs git checkout to restore.
 */

import { CommandBase } from '../../lib/command-base';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { ModeGuard } from '../../lib/mode-guard';
import { findThonnasProjectRoot } from '../../lib/thonnas-project-root';
import { loadModuleDevLinks, removeModuleDevLinkEntry } from '../../lib/module-dev-links-file';
import { getWorktreeStatus } from '../../lib/dev-link-worktree';
import { removeDevLink, isSymlink } from '../../lib/dev-link-symlink';
import * as path from 'path';
import { execSync } from 'child_process';

export interface ModuleDevUnlinkOptions {
  yes?: boolean;
}

// @intent Remove module dev-link symlinks and restore module paths from git
export class ModuleDevUnlinkCommand extends CommandBase {
  private readonly moduleNameOrPath: string;
  private readonly devUnlinkOptions: ModuleDevUnlinkOptions;

  constructor(
    options: GlobalOptions,
    moduleNameOrPath: string,
    devUnlinkOptions: ModuleDevUnlinkOptions = {},
  ) {
    super(options);
    this.moduleNameOrPath = moduleNameOrPath;
    this.devUnlinkOptions = devUnlinkOptions;
  }

  getCommandName(): string {
    return 'module dev-unlink';
  }

  getTransactionId(): string {
    return `module-dev-unlink-${this.moduleNameOrPath}-${Date.now()}`;
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
      requiresGitRepo: false,
    });

    const modeGuard = new ModeGuard();
    await modeGuard.requireWorkspaceMode(this.getCommandName());

    const repoRoot = path.resolve(
      this.options.projectRoot ? this.options.projectRoot : findThonnasProjectRoot(process.cwd()),
    );

    const tmName = path.basename(this.moduleNameOrPath);
    if (!tmName.startsWith('tm-')) {
      OutputFormatter.error(`Module name must start with "tm-": ${tmName}`);
      process.exitCode = 1;
      return;
    }

    const data = await loadModuleDevLinks(repoRoot);
    const entry = data.module_dev_links[tmName];
    if (!entry) {
      OutputFormatter.error(`No dev-link found for module "${tmName}".`);
      process.exitCode = 1;
      return;
    }

    const worktreeRoot = path.resolve(repoRoot, entry.worktree_path);
    const status = getWorktreeStatus(worktreeRoot);
    if (!status.clean && !this.devUnlinkOptions.yes) {
      OutputFormatter.error(
        `Worktree has uncommitted changes (${status.detail ?? 'unknown'}). Commit or stash, or run with --yes to unlink anyway (changes in worktree are not discarded).`,
      );
      process.exitCode = 1;
      return;
    }
    if (status.clean === false && this.devUnlinkOptions.yes && !this.options.quiet) {
      Logger.warn(`Worktree has uncommitted changes; unlinking anyway (--yes). Worktree at ${entry.worktree_path} is unchanged.`);
    }

    const restored: string[] = [];
    for (const rel of entry.linked_paths) {
      const linkPath = path.join(repoRoot, rel);
      if (await isSymlink(linkPath)) {
        await removeDevLink(linkPath);
        try {
          execSync(`git checkout -- "${rel}"`, {
            encoding: 'utf-8',
            cwd: repoRoot,
            stdio: ['pipe', 'pipe', 'pipe'],
          });
        } catch (e) {
          if (!this.options.quiet) {
            Logger.warn(`git checkout -- ${rel} failed (path may not be tracked): ${(e as Error).message}`);
          }
        }
        restored.push(rel);
      }
    }

    await removeModuleDevLinkEntry(repoRoot, tmName);

    if (this.options.json) {
      OutputFormatter.success('Module dev-unlink complete', {
        module: tmName,
        restored_paths: restored,
      });
      return;
    }
    if (!this.options.quiet) {
      Logger.info(`Module dev-unlink complete: ${tmName} (${restored.length} path(s) restored).`);
    }
  }
}

