import { CommandBase } from '../../lib/command-base';
import { GlobalOptions } from '../../lib/types';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { setDidEmitJson } from '../../lib/cli-output-options';
import { findThonnasProjectRoot } from '../../lib/thonnas-project-root';
import { parseRulesyncTargets, runAiRulesync } from '../../lib/ai-sync/rulesync-runner';

export interface AiSyncCommandOptions {
  target?: string;
  targets?: string;
  profile?: 'project' | 'publisher' | 'component' | 'module';
  keepTemp?: boolean;
  check?: boolean;
}

export class AiSyncCommand extends CommandBase {
  private readonly commandOptions: AiSyncCommandOptions;
  private readonly transactionId = `ai-sync-${Date.now()}`;

  constructor(options: GlobalOptions, commandOptions: AiSyncCommandOptions = {}) {
    super(options);
    this.commandOptions = commandOptions;
  }

  getCommandName(): string {
    return 'ai sync';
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

    const projectRoot = this.options.projectRoot ?? findThonnasProjectRoot(process.cwd());
    const targets = parseRulesyncTargets(this.commandOptions.targets ?? this.commandOptions.target);

    const result = await runAiRulesync({
      projectRoot,
      targets,
      profile: this.commandOptions.profile,
      keepTemp: this.commandOptions.keepTemp,
      dryRun: this.options.dryRun,
      check: this.commandOptions.check,
      quiet: this.options.quiet,
    });

    if (this.options.json) {
      setDidEmitJson();
      console.log(JSON.stringify({
        ok: true,
        projectRoot,
        targets: result.targets,
        sources: result.aggregation.sources.map((source) => ({
          kind: source.kind,
          name: source.name,
          path: source.path,
        })),
        warnings: result.aggregation.warnings,
        counts: {
          rules: result.rulesync.rulesCount,
          commands: result.rulesync.commandsCount,
          subagents: result.rulesync.subagentsCount,
          skills: result.rulesync.skillsCount,
        },
      }));
      return;
    }

    if (!this.options.quiet) {
      OutputFormatter.success('AI workflow files synced', {
        targets: result.targets.join(','),
        sources: result.aggregation.sources.length,
        warnings: result.aggregation.warnings.length,
      });
      if (result.aggregation.warnings.length > 0) {
        Logger.info('Run with --json for structured warning details.');
      }
    }
  }
}

