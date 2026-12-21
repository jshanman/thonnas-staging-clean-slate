/**
 * Lib remove command - remove an installed lib (project scope or global).
 */
import * as path from 'path';
import { CommandBase } from '../../lib/command-base';
import { readGlobalSyncManifest, runGlobalSync, type GlobalSyncResult } from '../../lib/ai-sync/global-sync';
import type { RulesyncFeature } from '../../lib/ai-sync/rulesync-aggregator';
import { clearDiscoverCache } from '../../lib/discover-cache';
import { removeInstalledLib } from '../../lib/lib-installer';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { setDidEmitJson } from '../../lib/cli-output-options';
import { assertGlobalRootIsolatedInTests, getGlobalRoot } from '../../lib/thonnas-paths';
import { findThonnasProjectRoot } from '../../lib/thonnas-project-root';
import { GlobalOptions } from '../../lib/types';

export interface LibRemoveOptions extends GlobalOptions {
  /** Remove from the global root (`~/.thonnas/libs`) instead of the project (FEAT-017). */
  global?: boolean;
  /** Global scope: run the global AI sync after removal when a manifest exists (`--no-sync` sets false). Default true. */
  sync?: boolean;
}

/** What happened to the global AI outputs after `lib remove -g`. */
export interface LibRemoveSyncSummary {
  ran: boolean;
  /** Why the sync did not run (no manifest, --no-sync, dry-run). */
  skippedReason?: string;
  status?: GlobalSyncResult['status'];
  cleaned?: string[];
  keptEdited?: string[];
  warnings?: string[];
  error?: string;
}

// @usecase GlobalLibRemove@1.0.0
export class LibRemoveCommand extends CommandBase {
  private transactionId: string;
  private isGlobal: boolean;
  private syncEnabled: boolean;
  private root: string;

  constructor(options: LibRemoveOptions, private args: string[]) {
    super(options);
    this.transactionId = `lib-remove-${Date.now()}`;
    this.isGlobal = options.global === true;
    this.syncEnabled = options.sync !== false;
    // @intent Global mode ignores options.projectRoot (getGlobalOpts() sets it to the cwd project)
    this.root = this.isGlobal
      ? getGlobalRoot()
      : options.projectRoot ?? findThonnasProjectRoot(process.cwd());
  }

  getCommandName(): string {
    return this.isGlobal ? 'lib:remove -g' : 'lib:remove';
  }

  getTransactionId(): string {
    return this.transactionId;
  }

  // @intent After a global removal, clean the lib's global outputs when a global sync happened before (AC-2.3)
  private async syncAfterRemoval(dryRun: boolean): Promise<LibRemoveSyncSummary> {
    if (!this.isGlobal) return { ran: false, skippedReason: 'project scope' };
    if (dryRun) return { ran: false, skippedReason: 'dry-run' };
    if (!this.syncEnabled) return { ran: false, skippedReason: '--no-sync' };
    const { manifest, untrusted } = await readGlobalSyncManifest(this.root);
    if (!manifest) {
      return {
        ran: false,
        skippedReason: untrusted ? `the global sync manifest is untrusted (${untrusted})` : 'no global outputs were synced yet',
      };
    }
    try {
      // The command's own preflight holds the global lock; reuse the previous sync's targets and features
      const sync = await runGlobalSync({
        holdsLock: true,
        cleanupOnly: true,
        targets: manifest.targets,
        features: manifest.features as RulesyncFeature[],
        quiet: this.options.quiet || this.options.json,
      });
      return {
        ran: true,
        status: sync.status,
        cleaned: sync.cleaned,
        keptEdited: sync.keptEdited,
        warnings: sync.warnings,
      };
    } catch (error) {
      return { ran: true, error: (error as Error).message };
    }
  }

  // @intent Remove the lib (and orphaned sibling deps), clear the discover cache, report the result
  async execute(): Promise<void> {
    const key = this.args[0];
    if (!key) {
      throw new Error('Name the lib to remove, e.g. `thonnas lib remove sdk-thonnas`.');
    }

    try {
      if (this.isGlobal) {
        assertGlobalRootIsolatedInTests();
        await this.runPreflightChecks({
          requiresGitRepo: false,
          requiresCleanGit: false,
          requiresLock: true,
          checkNodeVersion: true,
          lockRoot: this.root,
          lockWaitMs: 30_000,
        });
      } else {
        await this.runPreflightChecks({
          requiresCleanGit: !this.options.dryRun,
          requiresLock: !this.options.dryRun,
          checkNodeVersion: true,
        });
      }

      const result = await removeInstalledLib(key, {
        root: this.root,
        global: this.isGlobal,
        dryRun: this.options.dryRun === true,
        force: this.options.force === true,
      });

      if (!result.dryRun) {
        await clearDiscoverCache(this.root);
      }
      const sync = await this.syncAfterRemoval(result.dryRun);

      if (this.options.json) {
        setDidEmitJson();
        console.log(
          JSON.stringify({
            ok: true,
            dryRun: result.dryRun,
            scope: this.isGlobal ? 'global' : 'project',
            ...(this.isGlobal ? { home: path.join(this.root, '.thonnas') } : {}),
            removed: result.removed,
            kept: result.kept,
            ...(this.isGlobal ? { sync } : {}),
          }),
        );
        if (sync.error) process.exitCode = 1;
        return;
      }

      if (sync.error) process.exitCode = 1;
      if (this.options.quiet) {
        if (sync.error) Logger.error(`Removed, but the global AI sync failed: ${sync.error}`);
        return;
      }

      const verb = result.dryRun ? 'Would remove' : 'Removed';
      OutputFormatter.success(`${verb} ${result.removed.length} lib(s)`);
      result.removed.forEach((entry) =>
        Logger.info(
          `  - ${entry.name} (${entry.key})${entry.reason === 'orphan-dependency' ? ' [no longer needed]' : ''}`,
        ),
      );
      result.kept.forEach((entry) => Logger.info(`  kept ${entry.key}: ${entry.reason}`));
      if (this.isGlobal && !result.dryRun) {
        if (sync.error) {
          Logger.error(`The lib was removed, but the global AI sync failed: ${sync.error}`);
        } else if (sync.ran) {
          Logger.info(
            `Global AI sync: ${sync.cleaned?.length ?? 0} output(s) removed` +
              (sync.keptEdited?.length ? `, ${sync.keptEdited.length} left in place because you edited them` : '') +
              '.',
          );
        } else if (sync.skippedReason === 'no global outputs were synced yet') {
          Logger.info('No global AI outputs were synced yet, so there is nothing to clean up.');
        } else if (sync.skippedReason === '--no-sync') {
          Logger.info('Skipped the global AI sync (--no-sync); run it later to clean up this lib\'s outputs.');
        }
      }
    } finally {
      await this.cleanup();
    }
  }
}

