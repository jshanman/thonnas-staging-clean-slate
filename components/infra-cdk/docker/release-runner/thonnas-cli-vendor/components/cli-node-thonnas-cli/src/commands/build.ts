/**
 * Build Command — run scripts/build.<env>.sh or scripts/build.sh for discoverable components and modules
 *
 * Discovers libs, components and modules; prefers scripts/build.<env>.sh, falls back to scripts/build.sh.
 */

import { CommandBase } from '../lib/command-base';
import { Logger } from '../lib/logger';
import { GlobalOptions } from '../lib/types';
import { findThonnasProjectRoot } from '../lib/thonnas-project-root';
import {
  discoverBuildableWithOptions,
  getRootDependencyOrder,
  computeBuildOrderForUnits,
  runBuildScript,
  collectResults,
  formatLifecycleUnitLabel,
  BuildResult,
  BuildReport,
} from '../lib/build-orchestrator';

export interface BuildCommandOptions extends GlobalOptions {
  env?: string;
  continueOnError?: boolean;
  component?: string;
  module?: string;
  /** Build only this installed lib key under .thonnas/libs */
  lib?: string;
  skipIfMissing?: boolean;
  /** Glob patterns for component, module, or lib names to skip (e.g. "mobile*", "tm-health-check") */
  skip?: string[];
}

// @intent Orchestrate script-driven builds via scripts/build.sh per component/module
export class BuildCommand extends CommandBase {
  private readonly transactionId: string;
  private readonly buildOpts: BuildCommandOptions;

  constructor(options: BuildCommandOptions = {}) {
    super(options);
    this.buildOpts = options;
    this.transactionId = `build-${Date.now()}`;
  }

  getCommandName(): string {
    return 'build';
  }

  getTransactionId(): string {
    return this.transactionId;
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresGitRepo: false,
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: true,
    });

    const projectRoot = this.buildOpts.projectRoot ?? findThonnasProjectRoot(process.cwd());
    const startTime = Date.now();

    if (this.buildOpts.lib && (this.buildOpts.component || this.buildOpts.module)) {
      throw new Error('--lib cannot be combined with --component or --module');
    }

    const effectiveEnv = this.buildOpts.env ?? process.env.THONNAS_ENV ?? 'development';
    const units = await discoverBuildableWithOptions(projectRoot, {
      env: effectiveEnv,
      componentKey: this.buildOpts.component,
      moduleKey: this.buildOpts.module,
      libKey: this.buildOpts.lib,
      skipIfMissing: this.buildOpts.skipIfMissing,
      skip: this.buildOpts.skip,
    });

    if (units.length === 0) {
      Logger.info(`No components, modules, or libs with scripts/build.${effectiveEnv}.sh or scripts/build.sh found.`);
      Logger.info('Add scripts/build.sh or scripts/build.<env>.sh in component, module, or lib directories to build.');
      return;
    }

    const dependencyOrder = await getRootDependencyOrder(projectRoot);
    const ordered = computeBuildOrderForUnits(units, dependencyOrder ?? undefined);
    const continueOnError = this.buildOpts.continueOnError ?? false;
    const results: BuildResult[] = [];
    let nextIndex = 0;

    for (const unit of ordered) {
      const label = formatLifecycleUnitLabel(unit);
      if (!this.options.quiet) {
        Logger.info(`\n=== Building ${label} ===`);
      }
      const out = await runBuildScript(unit, projectRoot, effectiveEnv, {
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
        Logger.error(`Build failed: ${out.error}`);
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

  /** @intent Format build report for terminal or JSON output */
  private reportSummary(report: BuildReport): void {
    if (this.options.json) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    Logger.info('\n=== Build summary ===');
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

