/**
 * Component Dev-Link Status Command — list worktree dev-links with git status and merge state.
 * Shows which worktrees have uncommitted changes or unmerged commits.
 * Workspace mode only.
 */

import { CommandBase } from '../../lib/command-base';
import { ConfigManager } from '../../lib/config-manager';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import * as path from 'path';
import { loadDevLinks, parseDevLinkEntry } from '../../lib/dev-links-file';
import { findThonnasProjectRoot } from '../../lib/thonnas-project-root';
import {
  formatPorcelainCountsSummary,
  getGitRoot,
  getWorktreeCommitsAhead,
  getWorktreeStatus,
  resolveBaseBranch,
  scanSourceRepoDevLinkWorktrees,
} from '../../lib/dev-link-worktree';
import * as fs from 'fs-extra';

export interface DevLinkStatusOptions {
  component?: string;
  base?: string;
}

export interface WorktreeStatusRow {
  component: string;
  worktree_path: string;
  branch: string;
  base_branch: string;
  git_status: 'clean' | 'unclean';
  git_status_detail?: string;
  merge_status: 'up_to_date' | 'ahead' | 'unknown';
  commits_ahead: number;
  source_path?: string;
}

export class ComponentDevLinkStatusCommand extends CommandBase {
  private readonly statusOptions: DevLinkStatusOptions;

  constructor(globalOpts: GlobalOptions, options: DevLinkStatusOptions) {
    super(globalOpts);
    this.statusOptions = options;
  }

  getCommandName(): string {
    return 'component dev-link-status';
  }

  getTransactionId(): string {
    return `component-dev-link-status-${Date.now()}`;
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
      requiresGitRepo: false,
    });

    const repoRoot = path.resolve(findThonnasProjectRoot(process.cwd()));
    const devLinks = await loadDevLinks(repoRoot);
    const entries = Object.entries(devLinks.dev_links)
      .filter(([, raw]) => {
        const entry = parseDevLinkEntry(raw);
        return entry.worktree && entry.worktree_path && entry.branch;
      })
      .filter(([name]) => !this.statusOptions.component || name === this.statusOptions.component);

    const rows: WorktreeStatusRow[] = [];

    for (const [component, entryRaw] of entries) {
      const entry = parseDevLinkEntry(entryRaw);
      const worktreeRoot = path.resolve(repoRoot, entry.worktree_path!);
      const sourceResolved = path.resolve(repoRoot, entry.source);

      if (!(await fs.pathExists(worktreeRoot))) {
        rows.push({
          component,
          worktree_path: entry.worktree_path!,
          branch: entry.branch!,
          base_branch: '-',
          git_status: 'unclean',
          git_status_detail: 'worktree path missing',
          merge_status: 'unknown',
          commits_ahead: -1,
          source_path: sourceResolved,
        });
        continue;
      }

      const { clean, detail } = getWorktreeStatus(worktreeRoot);
      const baseBranch = this.statusOptions.base ?? resolveBaseBranch(sourceResolved, entry.base_branch);
      const ahead = getWorktreeCommitsAhead(sourceResolved, entry.branch!, baseBranch);

      rows.push({
        component,
        worktree_path: entry.worktree_path!,
        branch: entry.branch!,
        base_branch: baseBranch,
        git_status: clean ? 'clean' : 'unclean',
        git_status_detail: detail,
        merge_status: ahead < 0 ? 'unknown' : ahead === 0 ? 'up_to_date' : 'ahead',
        commits_ahead: ahead < 0 ? -1 : ahead,
        source_path: sourceResolved,
      });
    }

    const gitRoot = getGitRoot(repoRoot);
    const sourceScan = gitRoot
      ? scanSourceRepoDevLinkWorktrees(gitRoot, this.statusOptions.component)
      : { matching_count: 0, dirty: [] };

    if (this.options.json) {
      OutputFormatter.success('Dev-link worktrees', {
        worktrees: rows,
        source_repo_dev_link_worktrees: {
          matching_count: sourceScan.matching_count,
          dirty: sourceScan.dirty,
        },
      });
      return;
    }

    if (!this.options.quiet) {
      if (rows.length === 0) {
        const msg = this.statusOptions.component
          ? `No worktree dev-link found for component: ${this.statusOptions.component}`
          : 'No worktree dev-links. Add one with: thonnas component dev-link --component <name> --source <path>';
        OutputFormatter.info(msg);
      } else {
        OutputFormatter.info('Dev-link worktrees:');
        for (const r of rows) {
          const statusLabel = r.git_status === 'clean' ? 'clean' : `unclean (${r.git_status_detail ?? 'changes'})`;
          const mergeLabel =
            r.merge_status === 'unknown'
              ? 'unknown merge target'
              : r.merge_status === 'up_to_date'
                ? `up to date with ${r.base_branch}`
                : `${r.commits_ahead} commit(s) ahead of ${r.base_branch} (not merged)`;
          OutputFormatter.info(
            `  ${r.component}\n    worktree: ${r.worktree_path}\n    branch:   ${r.branch}\n    status:   ${statusLabel}\n    merge:    ${mergeLabel}`,
          );
        }
      }

      if (gitRoot) {
        OutputFormatter.info('');
        OutputFormatter.info(
          'Source repo dev-link worktrees (branch prefix worktree/ or worktrees/ in this git repository):',
        );
        if (sourceScan.matching_count === 0) {
          OutputFormatter.info('  No matching worktrees.');
        } else if (sourceScan.dirty.length === 0) {
          OutputFormatter.info(
            `  All clean (${sourceScan.matching_count} worktree${sourceScan.matching_count === 1 ? '' : 's'}).`,
          );
        } else {
          for (const d of sourceScan.dirty) {
            const summary = formatPorcelainCountsSummary(d.counts);
            OutputFormatter.info(`  ${d.path}\n    branch: ${d.branch}\n    dirty:  ${summary}`);
          }
        }
      }
    }
  }
}

