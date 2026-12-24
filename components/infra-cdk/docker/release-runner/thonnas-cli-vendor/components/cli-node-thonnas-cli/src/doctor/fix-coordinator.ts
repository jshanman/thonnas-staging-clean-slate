/**
 * Fix Coordinator
 * 
 * Coordinates execution of fix commands for failed checks.
 * Distinguishes executable commands from informational fixes.
 */

import chalk from 'chalk';
import * as readline from 'readline';
import { CheckResult } from './types';
import { execWithTimeout } from './utils/concurrent';

export interface FixAttempt {
  check: CheckResult;
  executed: boolean;
  success?: boolean;
  error?: Error;
  reason?: string;
}

export interface FixCoordinatorOptions {
  /** If true, prompt user before executing each fix */
  interactive: boolean;
}

export class FixCoordinator {
  private readonly FIX_TIMEOUT_MS = 60000;

  /**
   * Attempt to fix failed checks
   */
  async attemptFixes(
    results: CheckResult[],
    options: FixCoordinatorOptions,
  ): Promise<FixAttempt[]> {
    const fixable = results.filter(r => r.status === 'fail' && r.fix);
    const attempts: FixAttempt[] = [];

    if (fixable.length === 0) {
      console.log(chalk.green('\nNo fixable issues found.'));
      return attempts;
    }

    console.log(chalk.bold(`\nFound ${fixable.length} fixable issue(s):\n`));

    for (const check of fixable) {
      const attempt = await this.attemptFix(check, options);
      attempts.push(attempt);
    }

    this.printSummary(attempts);
    return attempts;
  }

  /**
   * Attempt to fix a single check
   */
  private async attemptFix(
    check: CheckResult,
    options: FixCoordinatorOptions,
  ): Promise<FixAttempt> {
    const fixCmd = this.parseFixCommand(check.fix!);

    // Check if it's an executable command or just info
    if (!fixCmd) {
      console.log(`${chalk.blue('ℹ')}  ${chalk.bold(check.name)}: ${check.fix}`);
      return {
        check,
        executed: false,
        reason: 'Fix is informational only',
      };
    }

    console.log(`${chalk.yellow('🔧')} ${chalk.bold(check.name)}`);
    console.log(chalk.gray(`   Command: ${fixCmd}`));

    // Prompt for confirmation if interactive
    if (options.interactive) {
      const confirmed = await this.promptConfirm('   Execute this fix?');
      if (!confirmed) {
        console.log(chalk.gray('   Skipped by user.'));
        return {
          check,
          executed: false,
          reason: 'User declined',
        };
      }
    }

    // Execute the fix
    try {
      console.log(chalk.gray('   Executing...'));
      await execWithTimeout(fixCmd, this.FIX_TIMEOUT_MS);
      console.log(chalk.green('   ✓ Fix executed successfully'));
      return {
        check,
        executed: true,
        success: true,
      };
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.log(chalk.red(`   ✗ Fix failed: ${errorMessage}`));
      return {
        check,
        executed: true,
        success: false,
        error: error instanceof Error ? error : new Error(errorMessage),
      };
    }
  }

  /**
   * Parse fix string to extract executable command
   * Returns null if fix is informational only
   */
  private parseFixCommand(fix: string): string | null {
    // Check for common patterns indicating executable command
    const execPatterns = [
      /^(npm|yarn|pnpm)\s+/,
      /^(brew|apt|apt-get|dnf|yum|choco|scoop|winget)\s+/,
      /^(export|set|setx)\s+/,
      /^(echo|printf)\s+.*>>/,
      /^(curl|wget)\s+/,
      /^(docker|docker-compose)\s+/,
      /^(git)\s+/,
      /^(pip|pip3|python|python3)\s+/,
      /^(flutter|dart)\s+/,
      /^(go|cargo|rustup)\s+/,
    ];

    // Check if fix looks like a command
    if (execPatterns.some(p => p.test(fix))) {
      return fix;
    }

    // Check if fix contains "Run: " prefix
    const runMatch = fix.match(/^Run:\s*(.+)$/i);
    if (runMatch) {
      return runMatch[1];
    }

    // Check if fix contains "`command`" pattern (markdown code)
    const codeMatch = fix.match(/`([^`]+)`/);
    if (codeMatch && execPatterns.some(p => p.test(codeMatch[1]))) {
      return codeMatch[1];
    }

    // Otherwise, treat as informational
    return null;
  }

  /**
   * Prompt user for yes/no confirmation
   */
  private async promptConfirm(message: string): Promise<boolean> {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    return new Promise(resolve => {
      rl.question(`${message} [y/N] `, answer => {
        rl.close();
        resolve(
          answer.toLowerCase() === 'y' || answer.toLowerCase() === 'yes',
        );
      });
    });
  }

  /**
   * Print summary of fix attempts
   */
  private printSummary(attempts: FixAttempt[]): void {
    console.log();
    console.log('─'.repeat(50));

    const executed = attempts.filter(a => a.executed);
    const succeeded = executed.filter(a => a.success);
    const failed = executed.filter(a => !a.success);
    const skipped = attempts.filter(a => !a.executed);

    const parts = [];
    if (succeeded.length > 0) {
      parts.push(chalk.green(`${succeeded.length} succeeded`));
    }
    if (failed.length > 0) {
      parts.push(chalk.red(`${failed.length} failed`));
    }
    if (skipped.length > 0) {
      parts.push(chalk.gray(`${skipped.length} skipped`));
    }

    console.log(`Fix Summary: ${parts.join(', ')}`);

    if (succeeded.length > 0) {
      console.log();
      console.log(
        chalk.cyan("Re-run 'thonnas doctor' to verify fixes."),
      );
    }
  }
}

