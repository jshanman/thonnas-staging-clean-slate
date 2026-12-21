import { ThonnasError } from '../../lib/errors';
import { CommandBase } from '../../lib/command-base';
import { GlobalOptions } from '../../lib/types';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { setDidEmitJson } from '../../lib/cli-output-options';
import { tryFindThonnasProjectRoot } from '../../lib/thonnas-project-root';
import { parseRulesyncTargets } from '../../lib/ai-sync/rulesync-runner';
import { runAiSyncPasses, type AiSyncPassesResult } from '../../lib/ai-sync/ai-sync-passes';

export interface AiSyncCommandOptions {
  target?: string;
  targets?: string;
  profile?: 'project' | 'publisher' | 'component' | 'module';
  keepTemp?: boolean;
  check?: boolean;
  /** Run only the project pass (`--no-global`). */
  noGlobal?: boolean;
  /** Run only the global pass (`--global-only`). */
  globalOnly?: boolean;
}

const ZERO_COUNTS = { rules: 0, commands: 0, subagents: 0, skills: 0 };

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

    // @intent Outside any thonnas project there is no project pass (the CLI always injects a cwd fallback as projectRoot)
    const projectRoot = this.options.projectRoot ?? tryFindThonnasProjectRoot(process.cwd());
    const targets = parseRulesyncTargets(this.commandOptions.targets ?? this.commandOptions.target);

    const passes = await runAiSyncPasses({
      projectRoot,
      noGlobal: this.commandOptions.noGlobal,
      globalOnly: this.commandOptions.globalOnly,
      targets,
      profile: this.commandOptions.profile,
      keepTemp: this.commandOptions.keepTemp,
      dryRun: this.options.dryRun,
      check: this.commandOptions.check,
      quiet: this.options.quiet,
      json: this.options.json,
      yes: this.options.yes,
    });

    // Only the project pass failed and the global pass did nothing: surface the original error as before
    if (passes.project.status === 'failed' && passes.project.cause && passes.global.status === 'skipped') {
      throw passes.project.cause;
    }
    const projectCause = passes.project.cause;
    if (passes.failed || passes.checkFailed) {
      process.exitCode = projectCause instanceof ThonnasError && passes.global.status !== 'failed' ? projectCause.exitCode : 1;
    }

    if (this.options.json) {
      setDidEmitJson();
      console.log(JSON.stringify(this.toJson(passes)));
      return;
    }

    this.printText(passes);
  }

  // @intent Keep every existing field for the project pass and add the global pass separately (AC-3.6)
  private toJson(passes: AiSyncPassesResult): Record<string, unknown> {
    const project = passes.project.result;
    const global = passes.global.result;
    const errors: Array<{ pass: string; error: string }> = [];
    if (passes.project.status === 'failed') errors.push({ pass: 'project', error: passes.project.error ?? 'failed' });
    if (passes.global.status === 'failed') errors.push({ pass: 'global', error: passes.global.error ?? 'failed' });
    const outcome = (pass: { status: string; reason?: string; error?: string }) => ({
      status: pass.status,
      ...(pass.reason ? { reason: pass.reason } : {}),
      ...(pass.error ? { error: pass.error } : {}),
    });

    return {
      ok: !passes.failed && !passes.checkFailed,
      projectRoot: project ? passes.projectRoot : null,
      targets: project?.targets ?? [],
      sources: project
        ? project.aggregation.sources.map((source) => ({ kind: source.kind, name: source.name, path: source.path }))
        : [],
      warnings: passes.warnings,
      counts: project
        ? {
            rules: project.rulesync.rulesCount,
            commands: project.rulesync.commandsCount,
            subagents: project.rulesync.subagentsCount,
            skills: project.rulesync.skillsCount,
          }
        : ZERO_COUNTS,
      ...(global
        ? {
            global: {
              status: global.status,
              targets: global.targets,
              features: global.features,
              files: global.files.map((file) => ({
                relative: file.relative,
                feature: file.feature,
                tool: file.tool,
                action: file.action,
                ...(file.sourceLib ? { sourceLib: file.sourceLib } : {}),
              })),
              backups: global.backups,
              cleaned: global.cleaned,
              keptEdited: global.keptEdited,
              wouldClean: global.wouldClean,
              warnings: global.warnings,
              excludedLibs: global.excludedLibs,
              ...(global.hasDiff === undefined ? {} : { hasDiff: global.hasDiff }),
            },
          }
        : {}),
      passes: { project: outcome(passes.project), global: outcome(passes.global) },
      ...(errors.length > 0 ? { errors } : {}),
      ...(passes.checkFailed ? { checkFailed: true } : {}),
    };
  }

  private printText(passes: AiSyncPassesResult): void {
    const project = passes.project.result;
    const global = passes.global.result;

    // Warnings (ignored preferences, skipped libs) matter even when the progress lines are quiet
    if (this.options.quiet) {
      for (const warning of passes.warnings) Logger.warn(warning);
      if (global && global.keptEdited.length > 0) {
        Logger.warn(`Left ${global.keptEdited.length} output(s) of removed libs in place because you edited them.`);
      }
    }
    if (!this.options.quiet) {
      if (project) {
        OutputFormatter.success('AI workflow files synced', {
          targets: project.targets.join(','),
          sources: project.aggregation.sources.length,
          warnings: project.aggregation.warnings.length,
        });
        if (project.aggregation.warnings.length > 0) {
          Logger.info('Run with --json for structured warning details.');
        }
      }
      if (global) {
        const count = (action: string) => global.files.filter((file) => file.action === action).length;
        const label = global.status === 'dry-run' ? 'plan (dry-run)' : global.status === 'checked' ? 'check' : 'sync';
        Logger.info(
          `Global AI ${label} for ${global.targets.join(', ')}: ${count('create') + count('update')} file(s) ${global.status === 'dry-run' ? 'would be written' : 'written'}, ` +
            `${count('unchanged')} unchanged, ${global.backups.length} backed up${global.status === 'dry-run' ? ' (would be)' : ''}, ` +
            `${global.status === 'dry-run' ? global.wouldClean.length : global.cleaned.length} cleaned${global.status === 'dry-run' ? ' (would be)' : ''}.`,
        );
        if (global.keptEdited.length > 0) {
          Logger.info(`Left ${global.keptEdited.length} output(s) of removed libs in place because you edited them.`);
        }
        if (passes.checkFailed) Logger.warn('Global AI output is out of date; run `thonnas ai sync`.');
      }
      for (const notice of passes.notices) Logger.info(notice);
    }

    if (passes.project.status === 'failed') Logger.error(`AI sync (project pass) failed: ${passes.project.error}`);
    if (passes.global.status === 'failed') Logger.error(`AI sync (global pass) failed: ${passes.global.error}`);
  }
}

