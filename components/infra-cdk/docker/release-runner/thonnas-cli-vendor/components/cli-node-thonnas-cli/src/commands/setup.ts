/**
 * Setup Command — run scripts/setup.sh or scripts/setup.<env>.sh for discoverable libs, components, and modules
 *
 * Uses the same discovery and ordering as thonnas build (libs first). For each unit runs setup script:
 * with --env: scripts/setup.<env>.sh if present, else scripts/setup.sh; without --env: scripts/setup.sh only.
 */

import { CommandBase } from '../lib/command-base';
import { Logger } from '../lib/logger';
import { GlobalOptions } from '../lib/types';
import { findThonnasProjectRoot } from '../lib/thonnas-project-root';
import {
  discoverSetupWithOptions,
  getRootDependencyOrder,
  computeBuildOrderForUnits,
  runSetupScript,
  collectResults,
  formatLifecycleUnitLabel,
  BuildResult,
  BuildReport,
} from '../lib/build-orchestrator';

export interface SetupCommandOptions extends GlobalOptions {
  env?: string;
  continueOnError?: boolean;
  component?: string;
  module?: string;
  /** Run setup only for this installed lib key under .thonnas/libs */
  lib?: string;
  skipIfMissing?: boolean;
  /** Glob patterns for component, module, or lib names to skip (e.g. "mobile*", "tm-health-check") */
  skip?: string[];
  /** Non-interactive: pass --ni to component/module/lib setup scripts */
  ni?: boolean;
}

// @intent Orchestrate script-driven setup via scripts/setup.sh or scripts/setup.<env>.sh per component/module
export class SetupCommand extends CommandBase {
  private readonly transactionId: string;
  private readonly setupOpts: SetupCommandOptions;

  constructor(options: SetupCommandOptions = {}) {
    super(options);
    this.setupOpts = options;
    this.transactionId = `setup-${Date.now()}`;
  }

  getCommandName(): string {
    return 'setup';
  }

  getTransactionId(): string {
    return this.transactionId;
  }

  async execute(): Promise<void> {
    // @intent Allow setup in any mode — used to prepare repo before config/build (workspace or project)
    await this.runPreflightChecks({
      requiresGitRepo: false,
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: true,
    });

    const projectRoot = this.setupOpts.projectRoot ?? findThonnasProjectRoot(process.cwd());
    const startTime = Date.now();

    if (this.setupOpts.lib && (this.setupOpts.component || this.setupOpts.module)) {
      throw new Error('--lib cannot be combined with --component or --module');
    }

    await this.runSetupAiSync(projectRoot);

    const units = await discoverSetupWithOptions(projectRoot, {
      env: this.setupOpts.env,
      componentKey: this.setupOpts.component,
      moduleKey: this.setupOpts.module,
      libKey: this.setupOpts.lib,
      skipIfMissing: this.setupOpts.skipIfMissing ?? true,
      skip: this.setupOpts.skip,
    });

    if (units.length === 0) {
      Logger.info('No components, modules, or libs with scripts/setup.sh or scripts/setup.<env>.sh found.');
      Logger.info('Add scripts/setup.sh (or scripts/setup.<env>.sh when using --env) to run setup.');
    } else {
      const dependencyOrder = await getRootDependencyOrder(projectRoot);
      const ordered = computeBuildOrderForUnits(units, dependencyOrder ?? undefined);
      const continueOnError = this.setupOpts.continueOnError ?? false;
      const results: BuildResult[] = [];
      let nextIndex = 0;

      for (const unit of ordered) {
        const label = formatLifecycleUnitLabel(unit);
        if (!this.options.quiet) {
          Logger.info(`\n=== Setup ${label} ===`);
        }
        const out = await runSetupScript(unit, projectRoot, this.setupOpts.env, {
          ni: this.setupOpts.ni,
          verbose: this.options.verbose,
        });
        results.push({
          componentKey: unit.componentKey,
          moduleAlias: unit.moduleAlias,
          status: out.status,
          durationMs: out.durationMs,
          error: out.error,
          stdout: out.stdout,
          stderr: out.stderr,
          path: unit.path,
          isLib: unit.isLib,
        });
        nextIndex++;
        if (out.status === 'failed' && out.error) {
          Logger.error(`Setup failed: ${out.error}`);
          if (out.stdout && out.stdout.trim()) {
            Logger.info(`--- stdout ---`);
            Logger.info(out.stdout.trim());
          }
          if (out.stderr && out.stderr.trim()) {
            Logger.info(`--- stderr ---`);
            Logger.info(out.stderr.trim());
          }
          if (!continueOnError) {
            for (let i = nextIndex; i < ordered.length; i++) {
              const u = ordered[i];
              results.push({
                componentKey: u.componentKey,
                moduleAlias: u.moduleAlias,
                status: 'skipped',
                path: u.path,
                isLib: u.isLib,
              });
            }
            const totalDurationMs = Date.now() - startTime;
            const report = collectResults(results, totalDurationMs);
            this.reportSummary(report);
            process.exitCode = 1;
            return;
          }
        }
      }

      const totalDurationMs = Date.now() - startTime;
      const report = collectResults(results, totalDurationMs);
      this.reportSummary(report);
      if (report.failed > 0) {
        process.exitCode = 1;
      }
    }
  }

  private async runSetupAiSync(projectRoot: string): Promise<void> {
    try {
      const { runAiRulesync } = await import('../lib/ai-sync/rulesync-runner');
      await runAiRulesync({
        projectRoot,
        targets: ['agentsmd', 'cursor'],
        profile: 'project',
        quiet: true,
      });
      if (!this.options.quiet) Logger.info('✓ Synced AI workflow files');
    } catch (error: any) {
      Logger.warn(`AI workflow sync skipped during setup: ${error.message}`);
      Logger.warn('Run `thonnas ai sync` after install/setup to retry.');
    }
  }

  /** @intent Format setup report for terminal or JSON output */
  private reportSummary(report: BuildReport): void {
    if (this.options.json) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    Logger.info('\n=== Setup summary ===');
    Logger.info(
      `Total: ${report.total} | Success: ${report.success} | Failed: ${report.failed} | Skipped: ${report.skipped} | ${(report.durationMs / 1000).toFixed(1)}s`,
    );
    for (const r of report.results) {
      const icon = r.status === 'success' ? '✅' : r.status === 'failed' ? '❌' : '⏭️';
      const label = formatLifecycleUnitLabel(r);
      const time = r.durationMs != null ? ` (${(r.durationMs / 1000).toFixed(1)}s)` : '';
      const suffix = r.status === 'skipped' ? ' (skipped: previous failure)' : r.error ? ` - ${r.error}` : '';
      Logger.info(`${icon} ${label}${time}${suffix}`);
    }
  }
}

