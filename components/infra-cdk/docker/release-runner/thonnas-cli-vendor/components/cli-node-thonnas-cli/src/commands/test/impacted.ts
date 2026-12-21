/**
 * Test Impacted Command — compose journeys impact with per-journey thonnas test runs (US-7).
 */

import { CommandBase } from '../../lib/command-base';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { applyGlobalLogLevel, applyGlobalOutputOptions } from '../../lib/cli-output-options';
import { GlobalOptions } from '../../lib/types';
import { findThonnasProjectRoot } from '../../lib/thonnas-project-root';
import { computeJourneysImpactDetailed } from '../../lib/journeys/journeys-impact';
import { resolveMergeBase } from '../../lib/journeys/merge-base-detection';
import { JourneyRecord } from '../../lib/journeys/journey-validator';
import { TestCommand } from '../test';

export type IncludeHooksMode = 'all' | 'component-scoped' | 'none';
const VALID_INCLUDE_HOOKS: IncludeHooksMode[] = ['all', 'component-scoped', 'none'];

export interface TestImpactedCommandOptions extends GlobalOptions {
  base?: string;
  suite?: string;
  /** Validated but currently a no-op pass-through — journeys impact has no hook registry yet (Phase 4) */
  includeHooks?: string;
}

// @intent Compose computeJourneysImpact (Phase 2) with per-journey `thonnas test` runs (AC-7.1).
// Does not take --component/--module/--lib of its own — see Phase 3's tasks.md Design Decision
// section (Phase 2 learnings L-8): journeys impact's own scoping narrows journey-matching only,
// not diff scope, and that ambiguity is not inherited here by adding more scoping flags.
export class TestImpactedCommand extends CommandBase {
  private readonly transactionId: string;
  private readonly impactedOpts: TestImpactedCommandOptions;

  constructor(options: TestImpactedCommandOptions = {}) {
    super(options);
    this.impactedOpts = options;
    this.transactionId = `test-impacted-${Date.now()}`;
  }

  getCommandName(): string {
    return 'test impacted';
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

    const includeHooks = this.impactedOpts.includeHooks ?? 'component-scoped';
    if (!VALID_INCLUDE_HOOKS.includes(includeHooks as IncludeHooksMode)) {
      throw new Error(
        `Invalid --include-hooks "${includeHooks}" — must be one of: ${VALID_INCLUDE_HOOKS.join(', ')}`,
      );
    }
    const projectRoot = this.impactedOpts.projectRoot ?? findThonnasProjectRoot(process.cwd());
    const base = await resolveMergeBase(projectRoot, this.impactedOpts.base);
    // @intent Use the detailed variant, not computeJourneysImpact + a separate listJourneys()
    // call — the journeys list is already fetched while computing the report; calling
    // listJourneys() again here would duplicate that discovery work (found during code review,
    // same category as Phase 1's F-014). includeHooks now has real effect (US-9, Phase 4) —
    // threaded through instead of being validated-but-discarded as in Phase 3.
    const { report, journeys: allJourneys } = await computeJourneysImpactDetailed(projectRoot, {
      base,
      includeHooks: includeHooks as IncludeHooksMode,
    });

    const touchedJourneyIds = [...new Set([...report.directly_touched, ...report.indirectly_touched])];

    if (touchedJourneyIds.length === 0) {
      if (!this.options.quiet) {
        Logger.success('No journeys impacted by this diff — nothing to test.');
      }
      return;
    }

    if (!this.options.quiet) {
      Logger.info(`\nImpacted journeys (base: ${base}): ${touchedJourneyIds.join(', ')}`);
    }

    // @intent --journey is a pure pass-through arg to the script (AC-6.3) — it does not scope
    // which components' scripts run. Without explicitly scoping each invocation to the
    // journey's OWNING component/module, every per-journey run would re-run every testable
    // unit's script, defeating "run only the tests for impacted journeys" entirely. Found via
    // a real two-component mixed-fixture test (L-6) — a single-component fixture never
    // exercises this path.
    const journeyById = new Map<string, JourneyRecord>(allJourneys.map((r) => [r.journey.id, r]));

    let anyFailed = false;
    const perJourneyResults: Array<{ journeyId: string; success: boolean }> = [];
    for (const journeyId of touchedJourneyIds) {
      const record = journeyById.get(journeyId);
      if (!record) {
        // @intent Should not happen (touchedJourneyIds comes from the same journey set), but
        // never silently skip — report as failed rather than pretend success
        perJourneyResults.push({ journeyId, success: false });
        anyFailed = true;
        continue;
      }
      if (!this.options.quiet) {
        Logger.info(`\n=== thonnas test --journey ${journeyId} (component: ${record.unit.filterKey}) ===`);
      }
      // @intent Inner per-journey runs must stay quiet and must not emit their own report —
      // only the final aggregated summary below should emit JSON, not N interleaved
      // per-journey blobs (found via a real test: logSpy captured the wrong JSON call when the
      // outer `json` option leaked into each inner TestCommand's own reportSummary). Achieved
      // via `suppressReport`, NOT by forcing `json: false` — forcing json:false here used to
      // flip the global Logger/OutputFormatter jsonMode false for this inner command's own
      // duration, which let its own error logging (Logger.error isn't quiet-gated by design)
      // leak plain text onto stderr even when the OUTER command demanded --json purity (found
      // via a real CLI run: `test impacted --json` against a failing journey). Inheriting the
      // outer's real `json` value here keeps jsonMode consistent throughout, so Logger.error
      // stays correctly suppressed whenever the outer command actually wants --json.
      const testCmd = new TestCommand({
        ...this.options,
        quiet: true,
        suppressReport: true,
        suite: this.impactedOpts.suite,
        component: record.unit.kind === 'component' ? record.unit.filterKey : record.unit.parentFilterKey,
        module: record.unit.kind === 'module' ? record.unit.filterKey : undefined,
        lib: record.unit.kind === 'lib' ? record.unit.filterKey : undefined,
        extraArgs: ['--journey', journeyId],
      });
      process.exitCode = undefined;
      await testCmd.execute();
      // @intent CommandBase's constructor applies its options (json/quiet/verbose/debug) to the
      // Logger/OutputFormatter singletons globally, not per-instance — constructing testCmd above
      // with {json: false, quiet: true} just overwrote that global state for the rest of this
      // process. Restore the OUTER command's own options immediately after each inner run, or
      // this command's own final summary (Logger.info) silently goes quiet, and its own --json
      // purity (L-64) breaks, after the very first impacted journey. Found via a real CLI run
      // against a two-component fixture — no unit test constructs TestCommand without
      // immediately asserting on it, so this leak across sequential real invocations was
      // invisible until driven end-to-end.
      applyGlobalLogLevel({
        debug: this.options.debug,
        verbose: this.options.verbose,
        quiet: this.options.quiet,
      });
      applyGlobalOutputOptions({ json: this.options.json, quiet: this.options.quiet });
      const succeeded = process.exitCode !== 1;
      perJourneyResults.push({ journeyId, success: succeeded });
      if (!succeeded) anyFailed = true;
    }

    if (this.options.json) {
      console.log(JSON.stringify({ base, touched_journeys: touchedJourneyIds, results: perJourneyResults }));
    } else if (!this.options.quiet) {
      Logger.info('\n=== test impacted summary ===');
      for (const r of perJourneyResults) {
        Logger.info(`${r.success ? '✅' : '❌'} ${r.journeyId}`);
      }
    }

    if (anyFailed) {
      OutputFormatter.error('One or more impacted journeys failed their tests.');
      process.exitCode = 1;
    } else {
      process.exitCode = 0;
    }
  }
}

