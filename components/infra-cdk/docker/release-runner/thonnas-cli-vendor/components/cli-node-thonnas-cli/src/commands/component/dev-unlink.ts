/**
 * Component Dev-Unlink Command — remove symlink/junction and dev-links entry.
 * Workspace mode only. Optionally updates managed .gitignore section.
 */

import { CommandBase } from '../../lib/command-base';
import { ConfigManager } from '../../lib/config-manager';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import * as path from 'path';
import {
  loadDevLinks,
  saveDevLinks,
  validateComponentName,
  parseDevLinkEntry,
  getDevLinkGitignorePath,
} from '../../lib/dev-links-file';
import {
  readGitignoreDevLinksSection,
  writeGitignoreDevLinksSection,
} from '../../lib/gitignore-dev-links-section';
import { removeDevLink } from '../../lib/dev-link-symlink';
import { findThonnasProjectRoot } from '../../lib/thonnas-project-root';
import { ensureWorktreeClean } from '../../lib/dev-link-worktree';

export interface DevUnlinkOptions {
  component: string;
  path?: string;
  skipGitignore?: boolean;
}

export class ComponentDevUnlinkCommand extends CommandBase {
  private readonly devUnlinkOptions: DevUnlinkOptions;

  constructor(globalOpts: GlobalOptions, options: DevUnlinkOptions) {
    super(globalOpts);
    this.devUnlinkOptions = options;
  }

  getCommandName(): string {
    return 'component dev-unlink';
  }

  getTransactionId(): string {
    return `component-dev-unlink-${this.devUnlinkOptions.component}-${Date.now()}`;
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
      requiresGitRepo: false,
    });

    validateComponentName(this.devUnlinkOptions.component);

    const repoRoot = path.resolve(findThonnasProjectRoot(process.cwd()));
    const componentsDir = (await ConfigManager.getPreference('componentsDir')) || './components';
    const gitignorePath = path.join(repoRoot, '.gitignore');
    const devLinks = await loadDevLinks(repoRoot);
    const entryRaw = devLinks.dev_links[this.devUnlinkOptions.component];
    const entry = entryRaw ? parseDevLinkEntry(entryRaw) : undefined;
    const subPath = this.devUnlinkOptions.path?.replace(/^[/\\]+|[/\\]+$/g, '') || entry?.path;

    const linkPath = subPath
      ? path.join(repoRoot, componentsDir, this.devUnlinkOptions.component, subPath)
      : path.join(repoRoot, componentsDir, this.devUnlinkOptions.component);

    if (entry?.worktree && entry.worktree_path) {
      const worktreeRoot = path.resolve(repoRoot, entry.worktree_path);
      ensureWorktreeClean(worktreeRoot);
    }

    await removeDevLink(linkPath);

    if (entryRaw !== undefined) {
      delete devLinks.dev_links[this.devUnlinkOptions.component];
      await saveDevLinks(repoRoot, devLinks);
    }

    if (!this.devUnlinkOptions.skipGitignore) {
      const { managedLines } = await readGitignoreDevLinksSection(gitignorePath);
      const ignorePath = getDevLinkGitignorePath(
        componentsDir,
        this.devUnlinkOptions.component,
        subPath,
      );
      const updated = managedLines.filter((p) => p !== ignorePath);
      await writeGitignoreDevLinksSection(gitignorePath, updated);
    }

    if (this.options.json) {
      OutputFormatter.success('Dev-link removed', { component: this.devUnlinkOptions.component });
    } else if (!this.options.quiet) {
      OutputFormatter.success(`Dev-link removed: ${this.devUnlinkOptions.component}`);
    }
  }
}

