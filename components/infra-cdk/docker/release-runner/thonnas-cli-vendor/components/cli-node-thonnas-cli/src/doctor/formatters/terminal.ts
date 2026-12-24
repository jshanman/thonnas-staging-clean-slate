/**
 * Terminal Output Formatter for Doctor Command
 * 
 * Provides colorful, human-readable output with icons and grouping.
 */

import chalk from 'chalk';
import { DoctorResult, CheckResult, CheckStatus } from '../types';
import type { GlobalDoctorReport } from '../../lib/ai-sync/global-doctor';
import { DoctorFormatter } from './index';

export interface TerminalFormatterOptions {
  verbose?: boolean;
}

export class TerminalFormatter implements DoctorFormatter {
  private readonly ICONS: Record<CheckStatus, string> = {
    pass: chalk.green('✓'),
    fail: chalk.red('✗'),
    warning: chalk.yellow('⚠'),
    skip: chalk.gray('⊘'),
  };

  constructor(private options: TerminalFormatterOptions = {}) {}

  /**
   * Format and display the doctor result
   */
  format(result: DoctorResult): void {
    this.printHeader();
    this.printExclusions(result.excluded);
    
    if (result.checks.length === 0) {
      console.log(chalk.yellow('No checks to run. Install components to add doctor requirements.'));
      console.log();
    } else {
      this.printCheckGroups(result.checks);
    }
    
    if (result.global) this.printGlobal(result.global);

    this.printSummary(result.summary);
    this.printFixSuggestion(result);
  }

  private printHeader(): void {
    console.log();
    console.log(chalk.bold('Thonnas Doctor - Environment Health Check'));
    console.log('='.repeat(50));
    console.log();
  }

  private printExclusions(excluded: string[]): void {
    if (excluded.length > 0) {
      console.log(chalk.gray(`Excluded keywords: ${excluded.join(', ')}`));
      console.log();
    }
  }

  private printCheckGroups(checks: CheckResult[]): void {
    const groups = this.groupByType(checks);

    for (const [type, typeChecks] of Object.entries(groups)) {
      this.printGroup(type, typeChecks);
    }
  }

  private groupByType(checks: CheckResult[]): Record<string, CheckResult[]> {
    return checks.reduce((acc, check) => {
      const key = this.getGroupName(check.type);
      if (!acc[key]) acc[key] = [];
      acc[key].push(check);
      return acc;
    }, {} as Record<string, CheckResult[]>);
  }

  private getGroupName(type: string): string {
    switch (type) {
      case 'engine':
        return 'Engines';
      case 'service':
        return 'Services';
      case 'env':
        return 'Environment Variables';
      default:
        return 'Other';
    }
  }

  private printGroup(name: string, checks: CheckResult[]): void {
    // Determine group status: all pass, any fail, or warnings only
    const hasFail = checks.some(c => c.status === 'fail');
    const hasWarning = checks.some(c => c.status === 'warning');
    const allPass = checks.every(c => c.status === 'pass');

    let icon: string;
    let suffix = '';
    if (hasFail) {
      icon = this.ICONS.fail;
    } else if (hasWarning) {
      icon = this.ICONS.warning;
      suffix = chalk.gray(' (optional recommendations)');
    } else if (allPass) {
      icon = this.ICONS.pass;
    } else {
      icon = this.ICONS.skip;
    }

    console.log(`${icon} ${chalk.bold(name)}${suffix}`);

    for (const check of checks) {
      this.printCheck(check);
    }

    console.log();
  }

  private printCheck(check: CheckResult): void {
    const icon = this.ICONS[check.status];
    let line = `  ${icon} ${check.name}`;

    // Add version info for engines
    if (check.type === 'engine' && check.current) {
      line += `: ${check.current}`;
      if (check.required) {
        line += chalk.gray(` (required: ${check.required})`);
      }
    }

    // Add (optional) label for warnings
    if (check.status === 'warning') {
      line += chalk.gray(' (optional)');
    }

    // Add requiredBy in verbose mode
    if (this.options.verbose && check.requiredBy.length > 0) {
      line += chalk.gray(` [${check.requiredBy.join(', ')}]`);
    }

    console.log(line);

    // Add message if present
    if (check.message) {
      console.log(chalk.gray(`    ${check.message}`));
    }

    // Add fix suggestion for failed or warning checks
    if ((check.status === 'fail' || check.status === 'warning') && check.fix) {
      const prefix = check.status === 'warning' ? 'Recommended: ' : '';
      console.log(chalk.yellow(`    → ${prefix}${check.fix}`));
    }
  }

  // @intent The machine-wide section: findings are warnings, an unreadable manifest is a failure; a clean state is one line
  private printGlobal(report: GlobalDoctorReport): void {
    const problems = report.outputs.filter((output) => output.state !== 'ok');
    const libs = report.libs.length > 0 ? report.libs.map((lib) => `${lib.key}@${lib.version}`).join(', ') : 'none installed';
    const clean = !report.failed && problems.length === 0 && report.manifest.status !== 'incomplete' && report.warnings.length === 0;

    if (clean) {
      console.log(`${this.ICONS.pass} ${chalk.bold('Global (machine-wide)')}: ${libs}; all global outputs match`);
      console.log();
      return;
    }

    console.log(`${report.failed ? this.ICONS.fail : this.ICONS.warning} ${chalk.bold('Global (machine-wide)')}`);
    console.log(`  Libs: ${libs}`);
    const manifest = report.manifest;
    console.log(
      `  Manifest: ${manifest.status}${manifest.lastRun ? ` (last sync ${manifest.lastRun})` : ''}${manifest.reason ? ` - ${manifest.reason}` : ''}`,
    );
    for (const output of problems) {
      const lib = output.sourceLib ? chalk.gray(` [${output.sourceLib}]`) : '';
      console.log(`  ${this.ICONS.warning} ${output.path}: ${output.state}${lib}`);
    }
    if (!report.outOfDate.checked && report.outOfDate.reason) {
      console.log(chalk.gray(`  Out-of-date check skipped: ${report.outOfDate.reason}`));
    }
    for (const warning of report.warnings) console.log(chalk.yellow(`  ${warning}`));
    if (report.backups.length > 0) {
      console.log(chalk.gray(`  Backups: ${report.backups.map((b) => `${b.name} (${b.files})`).join(', ')}`));
    }
    for (const hint of report.hints) console.log(chalk.yellow(`    → ${hint}`));
    console.log();
  }

  private printSummary(summary: DoctorResult['summary']): void {
    console.log('─'.repeat(50));

    const parts: string[] = [];

    // Passed - green with checkmark
    parts.push(`${this.ICONS.pass} ${chalk.green(`${summary.passed} passed`)}`);

    // Failed - red with X
    parts.push(`${this.ICONS.fail} ${chalk.red(`${summary.failed} failed`)}`);

    // Warnings - yellow with warning icon (only if > 0)
    if (summary.warnings > 0) {
      parts.push(`${this.ICONS.warning} ${chalk.yellow(`${summary.warnings} warnings`)}`);
    }

    // Skipped - gray (only if > 0)
    if (summary.skipped > 0) {
      parts.push(`${this.ICONS.skip} ${chalk.gray(`${summary.skipped} skipped`)}`);
    }

    console.log(`Summary: ${parts.join(', ')}`);
  }

  private printFixSuggestion(result: DoctorResult): void {
    const fixable = result.checks.filter(c => c.status === 'fail' && c.fix);

    if (fixable.length > 0) {
      console.log();
      console.log(
        chalk.yellow("Run 'thonnas doctor --fix' to attempt automatic fixes."),
      );
    }
  }
}

