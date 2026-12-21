/**
 * Component Dev-Link Command — create dev-link via git worktree only (no direct symlink fallback).
 * Creates worktree under ../worktrees/<component>-<targetSlug>, symlinks componentsDir/<name> to it.
 * Workspace mode only. State in .thonnas/dev-links.json; optional managed .gitignore section.
 */

import { CommandBase } from '../../lib/command-base';
import { ConfigManager } from '../../lib/config-manager';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import * as path from 'path';
import {
  loadDevLinks,
  saveDevLinks,
  validateComponentName,
  validateSourcePath,
  parseDevLinkEntry,
  getDevLinkGitignorePath,
} from '../../lib/dev-links-file';
import {
  readGitignoreDevLinksSection,
  writeGitignoreDevLinksSection,
} from '../../lib/gitignore-dev-links-section';
import { createDevLink, isSymlink } from '../../lib/dev-link-symlink';
import { findThonnasProjectRoot } from '../../lib/thonnas-project-root';
import {
  isSourceRepoRoot,
  getGitRoot,
  ensureSourceRepoClean,
  createWorktree,
  isExistingWorktree,
  getTargetProjectSlug,
  getWorktreeName,
  getWorktreeBranchName,
  getWorktreePathAbsolute,
  getWorktreePathRelative,
  getWorktreeCurrentBranch,
  getSourceCurrentBranch,
} from '../../lib/dev-link-worktree';
import * as fs from 'fs-extra';

export interface DevLinkOptions {
  component?: string;
  source?: string;
  path?: string;
  list?: boolean;
  apply?: boolean;
  skipGitignore?: boolean;
}

export class ComponentDevLinkCommand extends CommandBase {
  private readonly devLinkOptions: DevLinkOptions;

  constructor(globalOpts: GlobalOptions, options: DevLinkOptions) {
    super(globalOpts);
    this.devLinkOptions = options;
  }

  getCommandName(): string {
    return 'component dev-link';
  }

  getTransactionId(): string {
    return `component-dev-link-${Date.now()}`;
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
      requiresGitRepo: false,
    });

    const repoRoot = path.resolve(findThonnasProjectRoot(process.cwd()));
    const componentsDir = (await ConfigManager.getPreference('componentsDir')) || './components';
    const gitignorePath = path.join(repoRoot, '.gitignore');

    if (this.devLinkOptions.list) {
      await this.runList(repoRoot, componentsDir);
      return;
    }

    if (this.devLinkOptions.apply) {
      await this.runApply(repoRoot, componentsDir, gitignorePath);
      return;
    }

    if (!this.devLinkOptions.component || !this.devLinkOptions.source) {
      throw new Error(
        'Usage: thonnas component dev-link --component <name> --source <path> [--skip-gitignore]',
      );
    }

    validateComponentName(this.devLinkOptions.component);
    let sourceResolved = await validateSourcePath(repoRoot, this.devLinkOptions.source);
    let useWorktree = await isSourceRepoRoot(sourceResolved, this.devLinkOptions.component);
    // When user passes .../components/<component>, resolve to repo root so worktree is created
    if (!useWorktree) {
      const candidateRoot = getGitRoot(sourceResolved);
      if (
        candidateRoot &&
        path.resolve(candidateRoot) !== path.resolve(sourceResolved) &&
        (await isSourceRepoRoot(candidateRoot, this.devLinkOptions.component))
      ) {
        sourceResolved = candidateRoot;
        useWorktree = true;
      }
    }
    if (useWorktree) {
      await this.runWorktreeLink(repoRoot, componentsDir, gitignorePath, sourceResolved);
      return;
    }

    throw new Error(
      `Dev-link requires a git worktree. Point --source to the other repo's root, or to a path inside it that contains components/${this.devLinkOptions.component}. ` +
        `Example: thonnas component dev-link --component ${this.devLinkOptions.component} --source /path/to/other-repo`,
    );
  }

  /** @intent Create dev-link via git worktree (one worktree per component + target project). */
  private async runWorktreeLink(
    repoRoot: string,
    componentsDir: string,
    gitignorePath: string,
    sourceResolved: string,
  ): Promise<void> {
    const component = this.devLinkOptions.component!;
    ensureSourceRepoClean(sourceResolved);

    const targetSlug = getTargetProjectSlug(repoRoot);
    const worktreeName = getWorktreeName(component, targetSlug);
    const worktreePathAbs = getWorktreePathAbsolute(repoRoot, worktreeName);
    let branch = getWorktreeBranchName(component, targetSlug);
    let baseBranch: string | undefined;

    const exists = await isExistingWorktree(worktreePathAbs);
    if (!exists) {
      baseBranch = getSourceCurrentBranch(sourceResolved);
      if (await fs.pathExists(worktreePathAbs)) {
        throw new Error(
          `Worktree path already exists and is not a git worktree: ${worktreePathAbs}. Remove it or choose another path.`,
        );
      }
      await fs.ensureDir(path.dirname(worktreePathAbs));
      createWorktree(sourceResolved, worktreePathAbs, branch);
    } else {
      branch = getWorktreeCurrentBranch(worktreePathAbs);
    }

    const linkPathAbs = path.resolve(repoRoot, componentsDir, component);
    const targetPathAbs = path.join(worktreePathAbs, 'components', component);
    if (!(await fs.pathExists(targetPathAbs))) {
      throw new Error(`Worktree missing components/${component} at ${targetPathAbs}`);
    }
    await fs.ensureDir(path.dirname(linkPathAbs));
    await createDevLink(linkPathAbs, targetPathAbs);

    const sourceRelative = path.relative(repoRoot, sourceResolved).replace(/\\/g, '/');
    const entryValue: {
      source: string;
      worktree: boolean;
      worktree_path: string;
      branch: string;
      base_branch?: string;
    } = {
      source: sourceRelative,
      worktree: true,
      worktree_path: getWorktreePathRelative(worktreeName),
      branch,
      ...(baseBranch !== undefined && { base_branch: baseBranch }),
    };
    const devLinks = await loadDevLinks(repoRoot);
    devLinks.dev_links[component] = entryValue;
    await saveDevLinks(repoRoot, devLinks);

    if (!this.devLinkOptions.skipGitignore) {
      const { managedLines } = await readGitignoreDevLinksSection(gitignorePath);
      const ignorePath = getDevLinkGitignorePath(componentsDir, component, undefined);
      const set = new Set(managedLines);
      set.add(ignorePath);
      await writeGitignoreDevLinksSection(gitignorePath, [...set]);
    }

    if (this.options.json) {
      OutputFormatter.success('Dev-link created (worktree)', {
        component,
        source: sourceResolved,
        worktree_path: worktreePathAbs,
        branch,
        linkPath: linkPathAbs,
      });
    } else if (!this.options.quiet) {
      OutputFormatter.success(
        `Dev-link created (worktree): ${component} → ${worktreePathAbs} (branch ${branch})`,
      );
    }
  }

  private async runList(repoRoot: string, componentsDir: string): Promise<void> {
    const devLinks = await loadDevLinks(repoRoot);
    const entries = Object.entries(devLinks.dev_links);

    if (entries.length === 0) {
      if (this.options.json) {
        OutputFormatter.success('No dev-links', { dev_links: [] });
      } else if (!this.options.quiet) {
        OutputFormatter.info('No dev-links. Add one with: thonnas component dev-link --component <name> --source <path>');
      }
      return;
    }

    const rows = await Promise.all(
      entries.map(async ([name, entryRaw]) => {
        const entry = parseDevLinkEntry(entryRaw);
        const linkPath = entry.path
          ? path.join(repoRoot, componentsDir, name, entry.path)
          : path.join(repoRoot, componentsDir, name);
        const isLink = await isSymlink(linkPath);
        return {
          component: name,
          source: entry.source,
          path: entry.path,
          worktree: entry.worktree,
          worktree_path: entry.worktree_path,
          branch: entry.branch,
          linkPath,
          isLink,
        };
      }),
    );

    if (this.options.json) {
      OutputFormatter.success('Dev-links', { dev_links: rows });
      return;
    }

    if (!this.options.quiet) {
      OutputFormatter.info('Dev-links:');
      for (const r of rows) {
        const status = r.isLink ? 'ok' : 'missing';
        const arrow = r.path ? `/${r.path}` : '';
        const target = r.worktree ? `worktree ${r.worktree_path} (${r.branch})` : `${r.source}${r.path ? `/${r.path}` : ''}`;
        OutputFormatter.info(`  ${r.component}${arrow} → ${target} (${status})`);
      }
    }
  }

  private async runApply(
    repoRoot: string,
    componentsDir: string,
    gitignorePath: string,
  ): Promise<void> {
    const devLinks = await loadDevLinks(repoRoot);
    const entries = Object.entries(devLinks.dev_links);
    if (entries.length === 0) {
      if (!this.options.quiet) OutputFormatter.info('No dev-links to apply.');
      return;
    }

    const pathsToIgnore: string[] = [];
    for (const [name, entryRaw] of entries) {
      const entry = parseDevLinkEntry(entryRaw);
      const linkPath = entry.path
        ? path.join(repoRoot, componentsDir, name, entry.path)
        : path.join(repoRoot, componentsDir, name);
      let targetPath: string;
      if (entry.worktree && entry.worktree_path) {
        const worktreeRoot = path.resolve(repoRoot, entry.worktree_path);
        targetPath = path.join(worktreeRoot, 'components', name);
        if (!(await fs.pathExists(targetPath))) {
          Logger.warn(`Skipping ${name}: worktree path missing components/${name} at ${targetPath}`);
          continue;
        }
      } else {
        const sourceResolved = path.resolve(repoRoot, entry.source);
        targetPath = entry.path ? path.join(sourceResolved, entry.path) : sourceResolved;
      }
      try {
        if (await fs.pathExists(linkPath)) {
          const stat = await fs.lstat(linkPath);
          if (!stat.isSymbolicLink()) {
            Logger.debug(`Skipping ${name}: path exists and is not a link`);
            continue;
          }
          await fs.remove(linkPath);
        }
        await createDevLink(linkPath, targetPath);
        pathsToIgnore.push(getDevLinkGitignorePath(componentsDir, name, entry.path));
      } catch (e) {
        Logger.warn(`Failed to apply dev-link ${name}: ${(e as Error).message}`);
      }
    }

    if (!this.devLinkOptions.skipGitignore && pathsToIgnore.length > 0) {
      const { managedLines } = await readGitignoreDevLinksSection(gitignorePath);
      const set = new Set([...managedLines, ...pathsToIgnore]);
      await writeGitignoreDevLinksSection(gitignorePath, [...set]);
    }

    if (this.options.json) {
      OutputFormatter.success('Dev-links applied', { count: entries.length });
    } else if (!this.options.quiet) {
      OutputFormatter.success(`Applied ${entries.length} dev-link(s).`);
    }
  }
}

