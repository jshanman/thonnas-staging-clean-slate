import { spawn } from 'node:child_process';
import { InfraCommandBase } from './base';
import { InfraApplyCommand } from './apply';
import { GlobalOptions } from '../../lib/types';
import { Logger } from '../../lib/logger';
import {
  collectInfraBootstrapEntries,
  unionApplyStrategies,
  type InfraBootstrapEntry,
} from '../../lib/infra-bootstrap';

export interface InfraBootstrapOptions extends GlobalOptions {
  env: string;
  component?: string;
  targetComponents?: string[];
  imageTag?: string;
  gitTag?: string;
  deploySlug?: string;
}

// @intent Run package infra.bootstrap commands then optional filtered apply
export class InfraBootstrapCommand extends InfraCommandBase {
  private readonly commandOptions: InfraBootstrapOptions;

  private readonly transactionId = `infra-bootstrap-${Date.now()}`;

  constructor(options: InfraBootstrapOptions) {
    super(options);
    this.commandOptions = options;
  }

  getCommandName(): string {
    return 'infra:bootstrap';
  }

  getTransactionId(): string {
    return this.transactionId;
  }

  async execute(): Promise<void> {
    const env = this.commandOptions.env;
    if (!env) {
      throw new Error('Missing required --env option');
    }

    const projectRoot = this.commandOptions.projectRoot ?? this.findRepoRoot(process.cwd());
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      requiresGitRepo: true,
      checkNodeVersion: true,
    });

    const entries = await collectInfraBootstrapEntries(projectRoot, env);
    if (entries.length === 0) {
      Logger.info(`[infra] No infra.bootstrap contributors for env "${env}"; skipping bootstrap commands and apply.`);
      return;
    }

    if (this.commandOptions.dryRun) {
      for (const entry of entries) {
        Logger.info(`[infra] bootstrap dry-run ${entry.priority} ${entry.packageDir}: ${entry.command}`);
      }
      const strategies = unionApplyStrategies(entries);
      Logger.info(
        strategies.length
          ? `[infra] bootstrap dry-run would apply strategies: ${strategies.join(',')}`
          : '[infra] bootstrap dry-run would skip filtered apply',
      );
      return;
    }

    for (const entry of entries) {
      await this.runBootstrapCommand(entry, env, projectRoot);
    }

    const strategies = unionApplyStrategies(entries);
    if (strategies.length === 0) {
      Logger.info(`[infra] infra.bootstrap applyStrategies empty for env "${env}"; skipping filtered apply.`);
      return;
    }

    Logger.info(`[infra] Filtered apply for env "${env}": ${strategies.join(',')}`);
    const apply = new InfraApplyCommand({
      ...this.commandOptions,
      env,
      strategies,
    });
    await apply.execute();
  }

  private async runBootstrapCommand(
    entry: InfraBootstrapEntry,
    env: string,
    projectRoot: string,
  ): Promise<void> {
    Logger.info(`[infra] bootstrap ${entry.priority} ${entry.packageDir}: ${entry.command}`);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(entry.command, {
        cwd: entry.packageDir,
        stdio: 'inherit',
        shell: true,
        env: {
          ...process.env,
          THONNAS_ENV: env,
          THONNAS_PROJECT_ROOT: projectRoot,
        },
      });
      child.on('error', (error) => reject(error));
      child.on('exit', (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject(
            new Error(
              `infra.bootstrap command exited with code ${code} in ${entry.packageDir}: ${entry.command}`,
            ),
          );
        }
      });
    });
  }
}

