/**
 * Module Dev-Link Command — link module repo into workspace via worktree + symlinks.
 * Run from workspace root. Creates worktree from --source (module repo), symlinks each
 * component's module_path/<tm-name> to the worktree. State in .thonnas/module-dev-links.json.
 */

import { CommandBase } from '../../lib/command-base';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { ModeGuard } from '../../lib/mode-guard';
import { findThonnasProjectRoot } from '../../lib/thonnas-project-root';
import { discoverComponentsWithModule } from '../../lib/discovery';
import {
  getTargetProjectSlug,
  getModuleWorktreeName,
  getModuleWorktreeBranchName,
  getWorktreePathAbsolute,
  getWorktreePathRelative,
  createWorktree,
  isExistingWorktree,
  getWorktreeCurrentBranch,
} from '../../lib/dev-link-worktree';
import { createDevLink } from '../../lib/dev-link-symlink';
import { setModuleDevLinkEntry } from '../../lib/module-dev-links-file';
import { validateSourcePath } from '../../lib/dev-links-file';
import * as path from 'path';
import * as fs from 'fs-extra';

export interface ModuleDevLinkOptions {
  source?: string;
  yes?: boolean;
}

// @intent Run from workspace; create worktree from module repo and symlink each component module path
export class ModuleDevLinkCommand extends CommandBase {
  private readonly moduleNameOrPath: string;
  private readonly devLinkOptions: ModuleDevLinkOptions;

  constructor(
    options: GlobalOptions,
    moduleNameOrPath: string,
    devLinkOptions: ModuleDevLinkOptions = {},
  ) {
    super(options);
    this.moduleNameOrPath = moduleNameOrPath;
    this.devLinkOptions = devLinkOptions;
  }

  getCommandName(): string {
    return 'module dev-link';
  }

  getTransactionId(): string {
    return `module-dev-link-${this.moduleNameOrPath}-${Date.now()}`;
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

    if (!this.devLinkOptions.source) {
      OutputFormatter.error('Required option: --source <module-repo-path>');
      process.exitCode = 1;
      return;
    }

    const sourceResolved = await validateSourcePath(repoRoot, this.devLinkOptions.source);
    const tmName = path.basename(this.moduleNameOrPath);
    if (!tmName.startsWith('tm-')) {
      OutputFormatter.error(`Module name must start with "tm-": ${tmName}`);
      process.exitCode = 1;
      return;
    }

    const modules = await discoverComponentsWithModule(repoRoot, tmName);
    if (modules.length === 0) {
      OutputFormatter.error(`No components in this workspace contain module "${tmName}".`);
      process.exitCode = 1;
      return;
    }

    const targetSlug = getTargetProjectSlug(repoRoot);
    const worktreeName = getModuleWorktreeName(targetSlug, tmName);
    const branch = getModuleWorktreeBranchName(targetSlug, tmName);
    const worktreePathAbs = getWorktreePathAbsolute(repoRoot, worktreeName);
    const worktreePathRelative = getWorktreePathRelative(worktreeName);

    let branchUsed = branch;
    const exists = await isExistingWorktree(worktreePathAbs);
    if (!exists) {
      if (await fs.pathExists(worktreePathAbs)) {
        OutputFormatter.error(
          `Path already exists and is not a git worktree: ${worktreePathAbs}. Remove it or choose another path.`,
        );
        process.exitCode = 1;
        return;
      }
      await fs.ensureDir(path.dirname(worktreePathAbs));
      createWorktree(sourceResolved, worktreePathAbs, branch);
      branchUsed = getWorktreeCurrentBranch(worktreePathAbs);
    }

    const linkedPaths: string[] = [];
    for (const mod of modules) {
      const linkPath = mod.path;
      const targetPath = path.join(worktreePathAbs, path.relative(repoRoot, linkPath));
      if (await fs.pathExists(linkPath)) {
        await fs.remove(linkPath);
      }
      await createDevLink(linkPath, targetPath);
      linkedPaths.push(path.relative(repoRoot, linkPath));
    }

    await setModuleDevLinkEntry(repoRoot, tmName, {
      worktree_path: worktreePathRelative,
      branch: branchUsed,
      linked_paths: linkedPaths,
      restore: 'git',
    });

    if (this.options.json) {
      OutputFormatter.success('Module dev-link created', {
        module: tmName,
        worktree_path: worktreePathAbs,
        worktree_path_relative: worktreePathRelative,
        branch: branchUsed,
        linked_paths: linkedPaths,
      });
      return;
    }
    if (!this.options.quiet) {
      Logger.info(
        `Module dev-link created: ${tmName} → worktree ${worktreePathRelative} (${linkedPaths.length} path(s))`,
      );
    }
  }
}

