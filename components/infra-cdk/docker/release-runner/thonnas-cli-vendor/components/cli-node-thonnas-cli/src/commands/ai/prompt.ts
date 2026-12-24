import { CommandBase } from '../../lib/command-base';
import { GlobalOptions } from '../../lib/types';
import { setDidEmitJson } from '../../lib/cli-output-options';
import { findThonnasProjectRoot } from '../../lib/thonnas-project-root';
import {
  hostGenerate,
  resolveOperationAiPrefs,
  loadProjectPreferences,
} from '../../lib/ai-provider-host';
import { resolvePromptText, readStdin } from './prompt-input';

export interface AiPromptCommandOptions {
  /** Inline positional prompt text. */
  text?: string;
  prompt?: string;
  inputFile?: string;
  provider?: string;
  model?: string;
  strategy?: string;
}

const AI_PROMPT_USE_CASE = 'ai_prompt';

export class AiPromptCommand extends CommandBase {
  private readonly commandOptions: AiPromptCommandOptions;
  private readonly transactionId = `ai-prompt-${Date.now()}`;

  constructor(options: GlobalOptions, commandOptions: AiPromptCommandOptions = {}) {
    super(options);
    this.commandOptions = commandOptions;
  }

  getCommandName(): string {
    return 'ai prompt';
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
      requiresAiReady: true,
    });

    const projectRoot = this.options.projectRoot ?? findThonnasProjectRoot(process.cwd());

    const promptText = await resolvePromptText({
      inline: this.commandOptions.text,
      prompt: this.commandOptions.prompt,
      inputFile: this.commandOptions.inputFile,
      readStdin,
    });

    const prefs = await loadProjectPreferences(projectRoot);
    const opPrefs = resolveOperationAiPrefs(prefs, AI_PROMPT_USE_CASE);

    const result = await hostGenerate(
      projectRoot,
      {
        useCase: AI_PROMPT_USE_CASE,
        user: promptText,
        model: this.commandOptions.model ?? opPrefs?.model,
        strategy: this.commandOptions.strategy,
      },
      {
        providerOverride: this.commandOptions.provider ?? opPrefs?.provider_lib,
      },
    );

    if (this.options.json) {
      setDidEmitJson();
      console.log(
        JSON.stringify({
          ok: true,
          provider: result.provider,
          model: result.model,
          response: result.content,
        }),
      );
      return;
    }

    console.log(result.content);
  }
}

