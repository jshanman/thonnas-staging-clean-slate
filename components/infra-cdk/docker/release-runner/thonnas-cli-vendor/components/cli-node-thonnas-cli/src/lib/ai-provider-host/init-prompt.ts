/**
 * Host AI Provider — interactive init provider selection
 */

import inquirer from 'inquirer';
import { getSelectableAiProviders } from './selectable-providers';

export class AiProviderSelectionRequiredError extends Error {
  constructor() {
    super('AI provider selection is required to complete `thonnas init`.');
    this.name = 'AiProviderSelectionRequiredError';
  }
}

export interface PromptSelectableAiProviderDeps {
  prompt?: typeof inquirer.prompt;
}

// @intent Present required single-select list from getSelectableAiProviders()
export async function promptSelectableAiProvider(
  deps: PromptSelectableAiProviderDeps = {},
): Promise<string> {
  const providers = getSelectableAiProviders();
  if (providers.length === 0) {
    throw new Error('No AI providers are available for selection.');
  }

  const promptFn = deps.prompt ?? inquirer.prompt;
  const { key } = await promptFn<{ key: string }>([
    {
      type: 'list',
      name: 'key',
      message: 'Select an AI provider (required — powers install merges and prompts):',
      choices: providers.map((p) => ({ name: `${p.display_name} (${p.key})`, value: p.key })),
    },
  ]);

  if (!key) {
    throw new AiProviderSelectionRequiredError();
  }
  return key;
}

// @intent Read ai_provider_lib from init --input JSON (top-level key)
export async function readAiProviderLibFromInput(
  inputFile: string | undefined,
): Promise<string | undefined> {
  if (!inputFile) return undefined;
  const fs = await import('fs-extra');
  if (!(await fs.pathExists(inputFile))) return undefined;
  const parsed = (await fs.readJson(inputFile)) as Record<string, unknown>;
  const value = parsed.ai_provider_lib;
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

