/**
 * Journeys Impact Command — map a diff's changed lines to journeys via AST containment (US-8).
 */

import { CommandBase } from '../../lib/command-base';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { findThonnasProjectRoot } from '../../lib/thonnas-project-root';
import { computeJourneysImpact, JourneysImpactReport } from '../../lib/journeys/journeys-impact';
import { IncludeHooksMode } from '../../lib/journeys/journeys-impact-handler-registry';

const VALID_INCLUDE_HOOKS: IncludeHooksMode[] = ['all', 'component-scoped', 'none'];

export interface JourneysImpactCommandOptions extends GlobalOptions {
  base?: string;
  waive?: boolean;
  component?: string;
  module?: string;
  lib?: string;
  /** --include-hooks (US-9 AC-9.5); defaults to 'all' for this command (unlike `test impacted`'s 'component-scoped' default) */
  includeHooks?: string;
  /** --strict (US-9 AC-9.4): a failed/timed-out hook propagates as a command failure */
  strict?: boolean;
}

// @intent Run computeJourneysImpact against the project's current diff and report the result
// @usecase JourneyDeclaration@1.0.0
export class JourneysImpactCommand extends CommandBase {
  private readonly transactionId: string;
  private readonly impactOpts: JourneysImpactCommandOptions;

  constructor(options: JourneysImpactCommandOptions = {}) {
    super(options);
    this.impactOpts = options;
    this.transactionId = `journeys-impact-${Date.now()}`;
  }

  getCommandName(): string {
    return 'journeys impact';
  }

  getTransactionId(): string {
    return this.transactionId;
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresGitRepo: true,
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: true,
    });

    // @intent Validate --include-hooks the same way test/impacted.ts already does (US-9 AC-9.5)
    const includeHooks = this.impactOpts.includeHooks ?? 'all';
    if (!VALID_INCLUDE_HOOKS.includes(includeHooks as IncludeHooksMode)) {
      throw new Error(
        `Invalid --include-hooks "${includeHooks}" — must be one of: ${VALID_INCLUDE_HOOKS.join(', ')}`,
      );
    }

    const projectRoot = this.impactOpts.projectRoot ?? findThonnasProjectRoot(process.cwd());

    let report: JourneysImpactReport;
    try {
      report = await computeJourneysImpact(projectRoot, {
        base: this.impactOpts.base,
        componentKey: this.impactOpts.component,
        moduleKey: this.impactOpts.module,
        libKey: this.impactOpts.lib,
        includeHooks: includeHooks as IncludeHooksMode,
        strict: this.impactOpts.strict,
      });
    } catch (error: unknown) {
      // @intent --strict propagation (AC-9.4): a failed/timed-out hook surfaces as a command
      // failure via the same OutputFormatter.error convention reportText already uses below,
      // not a new ad-hoc error path
      OutputFormatter.error((error as Error).message);
      process.exitCode = 1;
      return;
    }

    if (this.options.json) {
      console.log(JSON.stringify(report));
    } else {
      this.reportText(report);
    }

    if (report.undeclared.length > 0 && !this.impactOpts.waive) {
      process.exitCode = 1;
    }
  }

  // @intent Format the impact report for terminal output
  private reportText(report: JourneysImpactReport): void {
    if (report.directly_touched.length === 0 && report.undeclared.length === 0) {
      if (!this.options.quiet) {
        Logger.success('No journey impact detected for this diff.');
      }
      return;
    }

    if (report.directly_touched.length > 0) {
      Logger.info(`\n=== Directly touched (${report.directly_touched.length}) ===`);
      for (const id of report.directly_touched) {
        const sources = report.detected_by[id]?.join(', ') ?? '';
        Logger.info(`  ${id} [${sources}]`);
        // @intent FEAT-015 AC-2.1 — list touched steps under their journey
        const steps = report.touched_steps?.[id];
        if (steps && steps.length > 0) Logger.info(`    steps: ${steps.join(', ')}`);
      }
    }
    if (report.touched_domains && report.touched_domains.length > 0) {
      Logger.info(`
=== Touched domains (${report.touched_domains.length}) ===`);
      Logger.info(`  ${report.touched_domains.join(', ')}`);
    }

    if (report.indirectly_touched.length > 0) {
      Logger.info(`\n=== Indirectly touched (${report.indirectly_touched.length}) ===`);
      for (const id of report.indirectly_touched) {
        Logger.info(`  ${id}`);
      }
    }

    if (report.undeclared.length > 0) {
      Logger.info(`\n=== Undeclared (${report.undeclared.length}) ===`);
      for (const entry of report.undeclared) {
        Logger.info(`  ${entry}`);
      }
      OutputFormatter.error(
        `Journeys impact found ${report.undeclared.length} undeclared change(s) with no owning journey.`,
      );
    }
  }
}

