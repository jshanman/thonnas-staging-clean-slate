import * as fs from 'fs-extra';
import * as path from 'path';
import { execSync } from 'child_process';
import inquirer from 'inquirer';
import { CommandBase } from '../../lib/command-base';
import { Logger } from '../../lib/logger';
import { GlobalOptions } from '../../lib/types';
import { TransactionLog } from '../../lib/transaction-manager';

export type TransactionAction = 'list' | 'inspect' | 'recover';

/**
 * Provides utilities for inspecting and recovering failed transactions.
 */
export class TransactionRecoverCommand extends CommandBase {
  constructor(options: GlobalOptions) {
    super(options);
  }

  getCommandName(): string {
    return 'transaction:recover';
  }

  getTransactionId(): string {
    return `transaction-recover-${Date.now()}`;
  }

  /**
   * Entry point for CLI handler. The recover command never mutates files,
   * so we intentionally skip runWithTransaction and git preflight checks.
   */
  // @intent Route transaction sub-commands to specialized handlers
  async execute(action: TransactionAction, transactionId?: string): Promise<void> {
    switch (action) {
      case 'list':
        await this.listFailedTransactions();
        break;
      case 'inspect':
        if (!transactionId) {
          throw new Error('Transaction ID required for inspect command');
        }
        await this.inspectTransaction(transactionId);
        break;
      case 'recover':
        await this.recoverTransaction(transactionId);
        break;
      default:
        throw new Error(`Unsupported transaction action: ${action}`);
    }
  }

  private getTransactionsDir(): string {
    return path.join(process.cwd(), '.thonnas', 'transactions');
  }

  private async readTransactionLog(filePath: string): Promise<TransactionLog> {
    return fs.readJson(filePath);
  }

  private async listFailedTransactions(): Promise<void> {
    const dir = this.getTransactionsDir();
    if (!(await fs.pathExists(dir))) {
      Logger.info('No transactions found.');
      return;
    }

    const files = await fs.readdir(dir);
    const failed: Array<{ id: string; log: TransactionLog }> = [];

    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      const log = await this.readTransactionLog(path.join(dir, file));
      if (log.status === 'rolled_back') {
        failed.push({ id: log.transaction_id, log });
      }
    }

    if (failed.length === 0) {
      Logger.success('No failed transactions 🎉');
      return;
    }

    Logger.warn(`Found ${failed.length} failed transaction(s):`);
    failed.forEach(({ id, log }) => {
      Logger.warn(`  • ${id}`);
      Logger.warn(`    Command: ${log.command}`);
      Logger.warn(`    Started: ${log.started_at}`);
      Logger.warn(`    Error: ${log.rollback?.error}`);
      if (log.rollback?.stash_ref) {
        Logger.warn(`    Stash: ${log.rollback.stash_ref}`);
      }
    });
  }

  private async inspectTransaction(transactionId: string): Promise<void> {
    const log = await this.loadLogById(transactionId);
    Logger.info(`\nTransaction ${transactionId}`);
    Logger.info(`Status: ${log.status}`);
    Logger.info(`Command: ${log.command}`);
    Logger.info(`Started: ${log.started_at}`);
    if (log.completed_at) {
      Logger.info(`Completed: ${log.completed_at}`);
    }
    Logger.info(`Dry run: ${log.dry_run ? 'yes' : 'no'}`);
    Logger.info(`Git branch: ${log.git_state.branch || 'unknown'}`);
    Logger.info(`Initial commit: ${log.git_state.initial_commit || 'unknown'}`);
    Logger.info('\nOperations:');
    log.operations.forEach((op, index) => {
      Logger.info(`  [${index + 1}] ${op.step} (${op.type}) - ${op.status}`);
      if (op.files && op.files.length > 0) {
        Logger.info(`       Files: ${op.files.join(', ')}`);
      }
      if (op.error) {
        Logger.warn(`       Error: ${op.error}`);
      }
    });

    if (log.rollback) {
      Logger.warn('\nRollback details:');
      Logger.warn(`  Error: ${log.rollback.error}`);
      if (log.rollback.preserved_files?.length) {
        Logger.warn(`  Preserved files: ${log.rollback.preserved_files.join(', ')}`);
      }
      if (log.rollback.cli_overlap_files?.length) {
        Logger.warn(`  CLI overlap files (stash kept): ${log.rollback.cli_overlap_files.join(', ')}`);
      }
      if (log.rollback.stash_ref) {
        Logger.warn(`  Stash reference: ${log.rollback.stash_ref}`);
      }
      if (log.rollback.failures?.length) {
        Logger.warn(`  Restore failures: ${log.rollback.failures.join(', ')}`);
      }
    }
  }

  private async recoverTransaction(transactionId?: string): Promise<void> {
    let targetId = transactionId;
    const failed = await this.collectFailedTransactions();

    if (!targetId) {
      if (failed.length === 0) {
        Logger.info('No failed transactions to recover.');
        return;
      }

      const answer = await inquirer.prompt([
        {
          type: 'list',
          name: 'selection',
          message: 'Select a failed transaction to recover',
          choices: failed.map((item) => ({
            name: `${item.log.transaction_id} (${item.log.command})`,
            value: item.log.transaction_id,
          })),
        },
      ]);
      targetId = answer.selection as string;
    }

    const log = await this.loadLogById(targetId!);

    if (log.status !== 'rolled_back') {
      Logger.info(`Transaction ${targetId} is not marked as failed.`);
      return;
    }

    const actionAnswer = await inquirer.prompt([
      {
        type: 'list',
        name: 'action',
        message: `Recovery options for ${targetId}`,
        choices: [
          { name: 'Retry original command', value: 'retry' },
          { name: 'View related stash info', value: 'stash' },
          { name: 'Remove transaction log (cleanup)', value: 'cleanup' },
          { name: 'Cancel', value: 'cancel' },
        ],
      },
    ]);

    switch (actionAnswer.action) {
      case 'retry':
        Logger.info('\nTo retry, re-run the original command:');
        Logger.info(`  ${log.command}`);
        Logger.info('Ensure your working tree is clean before retrying.');
        break;
      case 'stash':
        this.showStashHint(targetId!, log.rollback?.stash_ref);
        break;
      case 'cleanup':
        await fs.remove(path.join(this.getTransactionsDir(), `${targetId}.json`));
        Logger.success(`Removed transaction log ${targetId}`);
        break;
      default:
        Logger.info('Recovery cancelled.');
    }
  }

  private async collectFailedTransactions(): Promise<Array<{ id: string; log: TransactionLog }>> {
    const dir = this.getTransactionsDir();
    if (!(await fs.pathExists(dir))) {
      return [];
    }

    const files = await fs.readdir(dir);
    const failed: Array<{ id: string; log: TransactionLog }> = [];

    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      const log = await this.readTransactionLog(path.join(dir, file));
      if (log.status === 'rolled_back') {
        failed.push({ id: log.transaction_id, log });
      }
    }

    return failed;
  }

  private async loadLogById(transactionId: string): Promise<TransactionLog> {
    const filePath = path.join(this.getTransactionsDir(), `${transactionId}.json`);
    if (!(await fs.pathExists(filePath))) {
      throw new Error(`Transaction log not found for ID ${transactionId}`);
    }
    return this.readTransactionLog(filePath);
  }

  private showStashHint(transactionId: string, stashRef?: string): void {
    Logger.info(`\nSearching for stash entries tagged with ${transactionId}...`);
    try {
      const output = execSync('git stash list', {
        cwd: process.cwd(),
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      const matches = output
        .split('\n')
        .filter((line) => line.includes(transactionId));

      if (matches.length === 0) {
        Logger.warn('No matching stash entry found. It may have been dropped already.');
      } else {
        Logger.info('Matching stash entries:');
        matches.forEach((line) => Logger.info(`  ${line}`));
        Logger.info('\nUse `git stash show -p <ref>` to inspect or `git stash apply <ref>` to restore.');
      }
    } catch (error) {
      Logger.warn(`Unable to inspect git stash: ${(error as Error).message}`);
    }

    if (stashRef) {
      Logger.info(`Recorded stash reference: ${stashRef}`);
    }
  }
}



