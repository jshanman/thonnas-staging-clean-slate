import * as path from 'path';
import * as fs from 'fs-extra';
import { CommandBase } from '../../lib/command-base';
import { GlobalOptions } from '../../lib/types';
import { setDidEmitJson } from '../../lib/cli-output-options';
import { findThonnasProjectRoot } from '../../lib/thonnas-project-root';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import {
  ensureAiInitProjectDirs,
  isAiReady,
  resolveInitProviderKey,
  runAiProviderBootstrap,
} from '../../lib/ai-provider-host';

export interface AiInitCommandOptions {
  aiProviderLib?: string;
  inputFile?: string;
  ni?: boolean;
  skipVerify?: boolean;
}

export class AiInitCommand extends CommandBase {
  private readonly commandOptions: AiInitCommandOptions;
  private readonly transactionId = `ai-init-${Date.now()}`;

  constructor(options: GlobalOptions, commandOptions: AiInitCommandOptions = {}) {
    super(options);
    this.commandOptions = commandOptions;
  }

  getCommandName(): string {
    return 'ai init';
  }

  getTransactionId(): string {
    return this.transactionId;
  }

  async execute(): Promise<void> {
    try {
      await this.runPreflightChecks({
        requiresGitRepo: false,
        requiresCleanGit: false,
        requiresLock: true,
        checkNodeVersion: true,
      });

      const projectRoot = this.options.projectRoot ?? findThonnasProjectRoot(process.cwd());
      const packageFile = path.join(projectRoot, 'thonnas-package.json');
      if (!(await fs.pathExists(packageFile))) {
        throw new Error(
          `Not a Thonnas project (missing thonnas-package.json).\n` +
            `Run 'thonnas init' first, or run this command from a project root.`,
        );
      }

      if (isAiReady(projectRoot) && !this.options.force) {
        throw new Error(
          'Project is already AI-ready (.thonnas/ai-ready.json exists).\n' +
            'Use --force to re-bootstrap the host AI provider.',
        );
      }

      const providerKey = await resolveInitProviderKey({
        aiProviderLib: this.commandOptions.aiProviderLib,
        inputFile: this.commandOptions.inputFile,
        ni: this.commandOptions.ni,
        yes: this.options.yes,
      });

      if (!providerKey) {
        throw new Error(
          'AI provider lib is required.\n' +
            'Pass --ai-provider-lib <key>, --input with "ai_provider_lib", or run interactively.',
        );
      }

      if (!this.options.quiet) {
        Logger.info('Bootstrapping host AI provider...\n');
      }

      await ensureAiInitProjectDirs(projectRoot);
      const result = await runAiProviderBootstrap({
        projectRoot,
        providerKey,
        inputFile: this.commandOptions.inputFile,
        ni: this.commandOptions.ni,
        quiet: this.options.quiet,
        json: this.options.json,
        yesInstallTools: this.options.yesInstallTools,
        skipVerify: this.commandOptions.skipVerify,
      });

      if (this.options.json) {
        setDidEmitJson();
        console.log(
          JSON.stringify({
            ok: true,
            projectRoot,
            provider: result.provider,
            version: result.version,
            model: result.model,
          }),
        );
        return;
      }

      OutputFormatter.success('AI provider ready', {
        provider: result.provider,
        version: result.version,
        model: result.model,
        ai_ready: path.join(projectRoot, '.thonnas', 'ai-ready.json'),
      });
    } finally {
      await this.cleanup();
    }
  }
}

