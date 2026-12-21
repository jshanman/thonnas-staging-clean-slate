/**
 * Journeys e2e Command — journey-scoped e2e runner, optionally filtered to specific journey
 * ids, reporting unit-scoped results separately from project-scoped ones (US-15).
 */

import * as fs from 'fs-extra';
import { CommandBase } from '../../lib/command-base';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { findThonnasProjectRoot } from '../../lib/thonnas-project-root';
import { JourneyValidator, JourneyRecord, resolveE2ESpecPath } from '../../lib/journeys/journey-validator';
import { runTestScript, BuildUnit } from '../../lib/build-orchestrator';

export interface JourneysE2ECommandOptions extends GlobalOptions {
  /** Repeatable — scope execution to specific journey ids instead of the full discovered set
   * (AC-15.2), e.g. composed with `thonnas journeys impact`'s touched-journey output.
   * @intent Named `only`, not `journey` — `thonnas test --journey <id>` already exists as an
   * opaque, CLI-uninterpreted pass-through arg (AC-6.3); this option IS interpreted by the CLI
   * to filter which journeys run, a different meaning under the same `test` command group.
   * Reusing the name `journey` here would be exactly the "flag reused with different behavior"
   * collision this codebase's own review checklist flags as CRITICAL (code review finding). */
  only?: string[];
  component?: string;
  module?: string;
  lib?: string;
  waive?: boolean;
}

export interface JourneysE2EResultEntry {
  journeyId: string;
  /** The exact path resolveE2ESpecPath looked for — always reported, found or not (mitigates
   * the "spec present but misnamed" risk by never collapsing this to a bare pass/fail). */
  path: string;
  /** false means no spec file exists at all — distinct from `passed: false`, which means the
   * spec ran and failed. A reviewer needs to tell these apart from the report alone. */
  found: boolean;
  passed: boolean;
}

export interface JourneysE2EReport {
  unit_scoped: JourneysE2EResultEntry[];
  project_scoped: JourneysE2EResultEntry[];
}

// @intent Journey-scoped e2e runner (US-15). Discovers journeys via JourneyValidator
// (reusing its existing public scoping options, same as `journeys validate`), resolves each
// one's e2e spec via resolveE2ESpecPath (AC-14.2), and executes it via the existing
// runTestScript/execFile pattern `thonnas test` already uses for scripts/test.<suite>.sh — no
// new execution mechanism, no new test-runner integration inside thonnas-cli itself; the
// script shells out to whatever the component actually uses. Unlike `test impacted`, this
// command calls a plain function (runTestScript), never constructs a second CommandBase-
// derived command instance, so Phase 3 L-9's Logger/OutputFormatter global-singleton-leak
// gotcha does not apply here — explicitly verified, not assumed, per this phase's own task note.
export class JourneysE2ECommand extends CommandBase {
  private readonly transactionId: string;
  private readonly e2eOpts: JourneysE2ECommandOptions;

  constructor(options: JourneysE2ECommandOptions = {}) {
    super(options);
    this.e2eOpts = options;
    this.transactionId = `test-e2e-${Date.now()}`;
  }

  getCommandName(): string {
    return 'test e2e';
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

    const projectRoot = this.e2eOpts.projectRoot ?? findThonnasProjectRoot(process.cwd());
    const validator = new JourneyValidator(projectRoot);
    let records = await validator.listJourneys({
      componentKey: this.e2eOpts.component,
      moduleKey: this.e2eOpts.module,
      libKey: this.e2eOpts.lib,
    });

    if (this.e2eOpts.only && this.e2eOpts.only.length > 0) {
      const wanted = new Set(this.e2eOpts.only);
      records = records.filter((r) => wanted.has(r.journey.id));
    }

    const report: JourneysE2EReport = { unit_scoped: [], project_scoped: [] };
    for (const record of records) {
      const entry = await this.runOne(record, projectRoot);
      if (record.unit.kind === 'project') {
        report.project_scoped.push(entry);
      } else {
        report.unit_scoped.push(entry);
      }
    }

    this.reportAndExit(report);
  }

  // @intent `found: false` never itself fails this command (AC-15.4) — a missing spec is
  // `journeys validate`'s `missing-e2e` finding's concern, a different command, a different
  // gate. This command only fails on a spec that actually ran and failed.
  private async runOne(record: JourneyRecord, projectRoot: string): Promise<JourneysE2EResultEntry> {
    const specPath = resolveE2ESpecPath(record.unit, record.journey.id);
    const found = await fs.pathExists(specPath);
    if (!found) {
      return { journeyId: record.journey.id, path: specPath, found: false, passed: false };
    }
    const buildUnit: BuildUnit = {
      path: record.unit.path,
      scriptPath: specPath,
      componentKey: record.unit.key,
    };
    const result = await runTestScript(buildUnit, projectRoot, undefined, {
      verbose: this.options.verbose,
    });
    return {
      journeyId: record.journey.id,
      path: specPath,
      found: true,
      passed: result.status === 'success',
    };
  }

  // @intent Print the report (text or JSON) then set the exit code (AC-15.4) — same
  // OutputFormatter.error-on-failure convention journeys/impact.ts and journeys/validate.ts
  // already use
  private reportAndExit(report: JourneysE2EReport): void {
    const allEntries = [...report.unit_scoped, ...report.project_scoped];
    const failedIds = allEntries.filter((e) => e.found && !e.passed).map((e) => e.journeyId);

    if (this.options.json) {
      console.log(JSON.stringify(report));
    } else {
      this.reportText(report);
    }

    if (failedIds.length > 0 && !this.e2eOpts.waive) {
      OutputFormatter.error(`Journey e2e run failed for: ${failedIds.join(', ')}`);
      process.exitCode = 1;
    } else {
      process.exitCode = 0;
    }
  }

  // @intent Format the e2e run for terminal output, unit-scoped results grouped apart from
  // project-scoped ones (AC-15.3)
  private reportText(report: JourneysE2EReport): void {
    const icon = (e: JourneysE2EResultEntry) => (!e.found ? '⚠️' : e.passed ? '✅' : '❌');

    if (report.unit_scoped.length === 0 && report.project_scoped.length === 0) {
      if (!this.options.quiet) {
        Logger.success('No journeys matched — nothing to run.');
      }
      return;
    }

    if (report.unit_scoped.length > 0) {
      Logger.info(`\n=== Unit-scoped (${report.unit_scoped.length}) ===`);
      for (const e of report.unit_scoped) {
        Logger.info(`  ${icon(e)} ${e.journeyId} [${e.path}]`);
      }
    }
    if (report.project_scoped.length > 0) {
      Logger.info(`\n=== Project-scoped (${report.project_scoped.length}) ===`);
      for (const e of report.project_scoped) {
        Logger.info(`  ${icon(e)} ${e.journeyId} [${e.path}]`);
      }
    }
  }
}

