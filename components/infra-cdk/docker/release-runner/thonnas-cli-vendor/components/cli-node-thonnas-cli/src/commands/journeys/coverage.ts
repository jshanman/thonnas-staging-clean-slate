/**
 * Journeys Coverage Command — report the share of code linked to a `@usecase` and to a journey (FEAT-015 US-4).
 *
 * Exit codes: 0 pass; 10 threshold breach or baseline regression (0 with --waive); 11 tool error (thrown ThonnasError,
 * mapped by the bin's handleCommandError).
 *
 * @usecase JourneyCoverage@1.0.0
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { CommandBase } from '../../lib/command-base';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { ThonnasError } from '../../lib/errors';
import { findThonnasProjectRoot } from '../../lib/thonnas-project-root';
import {
  computeJourneysCoverage,
  buildBaseline,
  rawFigures,
  readBaseline,
  CoverageReport,
  CoverageRow,
} from '../../lib/journeys/journeys-coverage';
import {
  loadCoverageConfig,
  effectiveThresholds,
  parsePercentOption,
  resolveExcludes,
  COVERAGE_BREACH_EXIT_CODE,
  COVERAGE_TOOL_ERROR_EXIT_CODE,
  DEFAULT_BASELINE_PATH,
} from '../../lib/journeys/coverage-config';

export interface JourneysCoverageCommandOptions extends GlobalOptions {
  component?: string;
  module?: string;
  lib?: string;
  includeLibs?: boolean;
  directOnly?: boolean;
  top?: string;
  thresholdUseCase?: string;
  thresholdJourney?: string;
  /** `--baseline [file]`: true = config baseline or the default path */
  baseline?: string | boolean;
  /** `--write-baseline [file]`: true = config baseline or the default path */
  writeBaseline?: string | boolean;
  waive?: boolean;
  config?: string;
}

const f1 = (n: number): string => n.toFixed(1);

// @intent Compute the coverage report for the project and print it (table or JSON); set the CI exit code
export class JourneysCoverageCommand extends CommandBase {
  private readonly transactionId: string;
  private readonly covOpts: JourneysCoverageCommandOptions;

  constructor(options: JourneysCoverageCommandOptions = {}) {
    super(options);
    this.covOpts = options;
    this.transactionId = `journeys-coverage-${Date.now()}`;
  }

  getCommandName(): string {
    return 'journeys coverage';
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

    const projectRoot = this.covOpts.projectRoot ?? findThonnasProjectRoot(process.cwd());
    const config = await loadCoverageConfig(projectRoot, this.covOpts.config);
    const thresholds = effectiveThresholds(config, {
      thresholdUseCase: parsePercentOption('--threshold-use-case', this.covOpts.thresholdUseCase),
      thresholdJourney: parsePercentOption('--threshold-journey', this.covOpts.thresholdJourney),
    });
    const top = this.covOpts.top === undefined ? 10 : Number(this.covOpts.top);
    if (this.covOpts.top !== undefined && !/^\d+$/.test(this.covOpts.top.trim())) {
      throw new ThonnasError(`--top must be a positive integer (got "${this.covOpts.top}")`, COVERAGE_TOOL_ERROR_EXIT_CODE);
    }
    if (!Number.isInteger(top) || top < 1) {
      throw new ThonnasError(`--top must be a positive integer (got "${this.covOpts.top}")`, COVERAGE_TOOL_ERROR_EXIT_CODE);
    }

    // @intent a baseline describes the whole project: refuse to write one from a scoped run
    if (this.covOpts.writeBaseline && (this.covOpts.component || this.covOpts.module || this.covOpts.lib)) {
      throw new ThonnasError('--write-baseline cannot be combined with --component/--module/--lib (write it from an unscoped run)', COVERAGE_TOOL_ERROR_EXIT_CODE);
    }
    const resolveBaselinePath = (value: string | boolean): string =>
      path.resolve(projectRoot, typeof value === 'string' ? value : (config.baseline ?? DEFAULT_BASELINE_PATH));
    // @intent --write-baseline takes precedence over --baseline: it records the current state and skips the comparison
    const baselineFile = this.covOpts.baseline && !this.covOpts.writeBaseline ? resolveBaselinePath(this.covOpts.baseline) : undefined;
    const baseline = baselineFile ? await readBaseline(baselineFile) : undefined;

    const report = await computeJourneysCoverage(projectRoot, {
      componentKey: this.covOpts.component,
      moduleKey: this.covOpts.module,
      libKey: this.covOpts.lib,
      includeLibs: this.covOpts.includeLibs,
      directOnly: this.covOpts.directOnly,
      top,
      excludes: resolveExcludes(config.exclude),
      thresholds,
      baseline,
      baselinePath: baselineFile ? path.relative(projectRoot, baselineFile).replace(/\\/g, '/') : undefined,
    });

    let writtenBaseline: string | undefined;
    if (this.covOpts.writeBaseline) {
      writtenBaseline = resolveBaselinePath(this.covOpts.writeBaseline);
      try {
        await fs.mkdirp(path.dirname(writtenBaseline));
        await fs.writeJson(writtenBaseline, buildBaseline(report, rawFigures(report)), { spaces: 2 });
      } catch (error) {
        throw new ThonnasError(`Cannot write baseline ${writtenBaseline}: ${(error as Error).message}`, COVERAGE_TOOL_ERROR_EXIT_CODE);
      }
    }

    const failing = report.breaches.length > 0 || (report.baseline?.regressions.length ?? 0) > 0;
    if (this.options.json) {
      console.log(JSON.stringify(report));
    } else {
      this.reportText(report, failing, writtenBaseline ? path.relative(projectRoot, writtenBaseline).replace(/\\/g, '/') : undefined);
    }

    if (failing && !this.covOpts.waive) {
      process.exitCode = COVERAGE_BREACH_EXIT_CODE;
    }
  }

  // @intent Human-readable output: project line, per-unit table, domains, top uncovered files, unparsed files, failures
  private reportText(report: CoverageReport, failing: boolean, writtenBaseline?: string): void {
    const quiet = this.options.quiet === true;
    const out = (line: string): void => {
      if (!quiet) Logger.info(line);
    };
    const s = report.summary;
    out(`\nJourneys coverage (item = indexed declaration or file-level item${report.mode.direct_only ? '; direct tags only' : ''})`);
    out(`Project-wide: use-case ${f1(s.use_case_pct)}% (${s.use_case_linked}/${s.items}), journey ${f1(s.journey_pct)}% (${s.journey_linked}/${s.items}); lines ${f1(s.lines.use_case_pct)}% / ${f1(s.lines.journey_pct)}%`);

    const rows: CoverageRow[] = report.units;
    if (rows.length > 0) {
      const keyW = Math.max(4, ...rows.map((r) => r.key.length));
      out(`\n${'UNIT'.padEnd(keyW)}  ${'KIND'.padEnd(8)}  ITEMS  USE-CASE%  JOURNEY%  LINES-UC%  LINES-J%`);
      for (const r of rows) {
        out(`${r.key.padEnd(keyW)}  ${r.kind.padEnd(8)}  ${String(r.items).padStart(5)}  ${f1(r.use_case_pct).padStart(9)}  ${f1(r.journey_pct).padStart(8)}  ${f1(r.lines.use_case_pct).padStart(9)}  ${f1(r.lines.journey_pct).padStart(8)}`);
      }
    }
    const domains = Object.entries(s.domains);
    if (domains.length > 0) {
      out('\nDomains (tagged items; journey-linked share):');
      for (const [name, d] of domains) {
        out(d.journey_pct === undefined ? `  ${name}: ${d.items} item(s)` : `  ${name}: ${d.items} item(s), ${f1(d.journey_pct)}% journey-linked`);
      }
    }
    if (s.uncovered_files.length > 0) {
      out('\nTop files with code not linked to a use case:');
      for (const u of s.uncovered_files) out(`  ${u.file}  (${u.items} item(s), ${u.lines} line(s))`);
    }
    const unparsed = rows.flatMap((r) => r.unparsed_files);
    if (unparsed.length > 0) out(`\nFile-level only (language not parsed): ${unparsed.join(', ')}`);
    for (const note of report.baseline?.notes ?? []) out(`Note: ${note}`);
    if (writtenBaseline) out(`\nBaseline written: ${writtenBaseline}`);

    if (failing) {
      for (const b of report.breaches) OutputFormatter.error(`Threshold breach [${b.scope}] ${b.metric}: ${b.actual.toFixed(2)}% < ${b.required}%`);
      for (const r of report.baseline?.regressions ?? []) OutputFormatter.error(`Regression [${r.scope}] ${r.metric}: ${f1(r.actual)}% < baseline ${f1(r.baseline)}%`);
    } else if (!quiet) {
      Logger.success('Journeys coverage check passed');
    }
  }
}

