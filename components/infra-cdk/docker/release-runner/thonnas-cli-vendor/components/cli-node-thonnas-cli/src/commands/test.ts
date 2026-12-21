/**
 * Test Command — run scripts/test.<suite>.sh or scripts/test.sh for discoverable components,
 * modules, and libs (US-6). Mirrors build.ts's discovery/filtering/ordering/report shape
 * exactly, parameterized by suite instead of env (AC-6.1).
 */

import { CommandBase } from '../lib/command-base';
import { Logger } from '../lib/logger';
import { GlobalOptions } from '../lib/types';
import { findThonnasProjectRoot } from '../lib/thonnas-project-root';
import {
  discoverTestableWithOptions,
  getRootDependencyOrder,
  computeBuildOrderForUnits,
  runTestScript,
  collectResults,
  formatLifecycleUnitLabel,
  BuildResult,
  BuildReport,
} from '../lib/build-orchestrator';

export interface TestCommandOptions extends GlobalOptions {
  suite?: string;
  continueOnError?: boolean;
  component?: string;
  module?: string;
  lib?: string;
  skipIfMissing?: boolean;
  skip?: string[];
  /** --journey <id> / --grep <pattern>, passed through unchanged (AC-6.3) */
  extraArgs?: string[];
  /**
   * When true, skip this instance's own reportSummary() emission (no JSON blob, no text
   * summary) without touching this.options.json/quiet — a caller composing TestCommand inside
   * a larger command (e.g. TestImpactedCommand, one instance per impacted journey) needs to
   * suppress only ITS OWN final report, not flip the global Logger/OutputFormatter jsonMode
   * for the whole call (that previously let this instance's own error logging bypass the
   * outer command's --json purity contract — found via a real CLI run under `test impacted
   * --json` where a failing journey leaked plain text onto stderr).
   */
  suppressReport?: boolean;
}

// @intent Orchestrate script-driven tests via scripts/test.sh per component/module — mirrors BuildCommand exactly, parameterized by suite (AC-6.1)
export class TestCommand extends CommandBase {
  private readonly transactionId: string;
  private readonly testOpts: TestCommandOptions;

  constructor(options: TestCommandOptions = {}) {
    super(options);
    this.testOpts = options;
    this.transactionId = `test-${Date.now()}`;
  }

  getCommandName(): string {
    return 'test';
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

    const projectRoot = this.testOpts.projectRoot ?? findThonnasProjectRoot(process.cwd());
    const startTime = Date.now();

    if (this.testOpts.lib && (this.testOpts.component || this.testOpts.module)) {
      throw new Error('--lib cannot be combined with --component or --module');
    }

    const units = await discoverTestableWithOptions(projectRoot, {
      suite: this.testOpts.suite,
      componentKey: this.testOpts.component,
      moduleKey: this.testOpts.module,
      libKey: this.testOpts.lib,
      skipIfMissing: this.testOpts.skipIfMissing,
      skip: this.testOpts.skip,
    });

    if (units.length === 0) {
      Logger.info(
        `No components, modules, or libs with scripts/test${this.testOpts.suite ? `.${this.testOpts.suite}` : ''}.sh or scripts/test.sh found.`,
      );
      Logger.info('Add scripts/test.sh or scripts/test.<suite>.sh in component, module, or lib directories to test.');
      return;
    }

    const dependencyOrder = await getRootDependencyOrder(projectRoot);
    const ordered = computeBuildOrderForUnits(units, dependencyOrder ?? undefined);
    const continueOnError = this.testOpts.continueOnError ?? false;
    const results: BuildResult[] = [];
    let nextIndex = 0;

    for (const unit of ordered) {
      const label = formatLifecycleUnitLabel(unit);
      if (!this.options.quiet) {
        Logger.info(`\n=== Testing ${label} ===`);
      }
      const out = await runTestScript(unit, projectRoot, this.testOpts.suite, {
        verbose: this.options.verbose,
        extraArgs: this.testOpts.extraArgs,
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
        Logger.error(`Test failed: ${out.error}`);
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
          if (!this.testOpts.suppressReport) this.reportSummary(report);
          process.exitCode = 1;
          return;
        }
      }
    }

    const totalDurationMs = Date.now() - startTime;
    const report = collectResults(results, totalDurationMs);
    if (!this.testOpts.suppressReport) this.reportSummary(report);
    if (report.failed > 0) {
      process.exitCode = 1;
    }
  }

  /** @intent Format test report for terminal or JSON output — identical shape to BuildCommand's report */
  private reportSummary(report: BuildReport): void {
    if (this.options.json) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    Logger.info('\n=== Test summary ===');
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

