/**
 * Journeys Validate Command — validate every reachable thonnas-journeys.json and cross-reference
 * code annotations against declared ids (US-5).
 */

import { CommandBase } from '../../lib/command-base';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { findThonnasProjectRoot } from '../../lib/thonnas-project-root';
import { JourneyValidator, JourneyFinding } from '../../lib/journeys/journey-validator';

export interface JourneysValidateCommandOptions extends GlobalOptions {
  waive?: boolean;
  component?: string;
  module?: string;
  lib?: string;
}

const CATEGORY_LABELS: Record<JourneyFinding['category'], string> = {
  schema: 'Schema violation',
  'dead-journey': 'Dead journey / missing use_case_id coverage',
  placement: 'Placement violation (AC-4.2)',
  'missing-e2e': 'Missing e2e coverage',
  // FEAT-001 P2 feature-member checks
  'feature-key-grammar': 'Feature key grammar violation (AC-14.1)',
  'step-feature-not-in-journey': 'Step feature not listed in its journey (AC-14.2)',
  'feature-default-conflict': 'Conflicting feature default_enabled across journeys (AC-14.3)',
  // FEAT-015 step-level use cases and domains
  'dead-step': 'Dead step / step use_case_id with no @usecase reference (AC-1.4)',
  'step-use-case-not-in-journey': 'Step use_case_id not listed in its journey (AC-1.3)',
  'duplicate-step-use-case': 'Duplicate use_case_id within a step (AC-1.5)',
  'use-case-domain-conflict': 'UseCase declared with conflicting domains (AC-5.2)',
  'domains-outside-project-scope': 'domains allow-list outside the project-scope file (AC-5.2)',
  'unknown-domain': 'UseCase domain not in the domains allow-list (AC-5.2)',
  'journey-use-case-unused-by-steps': 'Journey use_case_id referenced by no step (AC-1.3)',
};

// @intent Run JourneyValidator against the project and report findings (AC-5.1 through AC-5.5)
// @usecase JourneyValidation@1.0.0
export class JourneysValidateCommand extends CommandBase {
  private readonly transactionId: string;
  private readonly validateOpts: JourneysValidateCommandOptions;

  constructor(options: JourneysValidateCommandOptions = {}) {
    super(options);
    this.validateOpts = options;
    this.transactionId = `journeys-validate-${Date.now()}`;
  }

  getCommandName(): string {
    return 'journeys validate';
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

    const projectRoot = this.validateOpts.projectRoot ?? findThonnasProjectRoot(process.cwd());
    const validator = new JourneyValidator(projectRoot);
    const result = await validator.validate({
      componentKey: this.validateOpts.component,
      moduleKey: this.validateOpts.module,
      libKey: this.validateOpts.lib,
    });

    // @intent FEAT-015 — warnings are reported separately and never affect `ok` or the exit code; errors keep the
    // pre-existing `findings` shape (no `severity` key) so output without warnings is byte-identical
    const errors = result.findings.filter((f) => f.severity !== 'warning');
    const warnings = result.findings.filter((f) => f.severity === 'warning');

    if (this.options.json) {
      console.log(
        JSON.stringify({
          ok: result.valid,
          journeys_checked: result.journeys.length,
          findings: errors,
          ...(warnings.length > 0 && { warnings }),
        }),
      );
    } else {
      this.reportText(errors, warnings, result.journeys.length);
    }

    if (!result.valid && !this.validateOpts.waive) {
      process.exitCode = 1;
    }
  }

  // @intent Format findings for terminal output, grouped by violation category
  private reportText(findings: JourneyFinding[], warnings: JourneyFinding[], journeysChecked: number): void {
    const printGrouped = (list: JourneyFinding[], suffix = ''): void => {
      for (const category of Object.keys(CATEGORY_LABELS) as JourneyFinding['category'][]) {
        const categoryFindings = list.filter((f) => f.category === category);
        if (categoryFindings.length === 0) continue;
        Logger.info(`\n=== ${CATEGORY_LABELS[category]}${suffix} (${categoryFindings.length}) ===`);
        for (const finding of categoryFindings) {
          Logger.info(`  ${finding.message}${finding.file ? ` [${finding.file}]` : ''}`);
        }
      }
    };

    if (findings.length === 0) {
      if (!this.options.quiet) {
        printGrouped(warnings, ' [warning]');
        Logger.success(
          `Journeys validation passed (${journeysChecked} journey(s) checked)` +
            (warnings.length > 0 ? ` with ${warnings.length} warning(s)` : ''),
        );
      }
      return;
    }

    printGrouped(findings);
    printGrouped(warnings, ' [warning]');

    OutputFormatter.error(
      `Journeys validation found ${findings.length} finding(s) across ${journeysChecked} journey(s)` +
        (warnings.length > 0 ? ` (plus ${warnings.length} warning(s)).` : '.'),
    );
  }
}

