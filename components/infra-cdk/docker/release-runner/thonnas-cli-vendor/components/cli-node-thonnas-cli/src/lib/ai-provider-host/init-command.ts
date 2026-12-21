/**
 * Shared host AI init orchestration for `thonnas init` and `thonnas ai init`.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import inquirer from 'inquirer';
import { getLibsDir } from '../thonnas-paths';
import {
  bootstrapAiProvider,
  type BootstrapAiProviderResult,
} from './init-bootstrap';
import type { AiAuthMethodSpec, AiProviderInputSpec } from './manifest-types';
import {
  promptSelectableAiProvider,
  readAiProviderLibFromInput,
} from './init-prompt';
import { getSelectableAiProviders } from './selectable-providers';

export interface ResolveInitProviderKeyOptions {
  aiProviderLib?: string;
  inputFile?: string;
  ni?: boolean;
  yes?: boolean;
}

// @intent Resolve provider lib key the same way as project init
export async function resolveInitProviderKey(
  options: ResolveInitProviderKeyOptions,
): Promise<string | undefined> {
  if (options.aiProviderLib) {
    return options.aiProviderLib;
  }
  if (options.ni || options.yes) {
    return readAiProviderLibFromInput(options.inputFile);
  }
  if (!process.stdin.isTTY) {
    return undefined;
  }
  return promptSelectableAiProvider();
}

export interface RunAiProviderBootstrapOptions {
  projectRoot: string;
  providerKey: string;
  inputFile?: string;
  ni?: boolean;
  quiet?: boolean;
  json?: boolean;
  yesInstallTools?: boolean;
  skipVerify?: boolean;
}

// @intent Bootstrap one selectable provider lib (download, inputs, hook, sentinel)
export async function runAiProviderBootstrap(
  options: RunAiProviderBootstrapOptions,
): Promise<BootstrapAiProviderResult> {
  const selected = getSelectableAiProviders().find((p) => p.key === options.providerKey);
  if (!selected) {
    const available = getSelectableAiProviders().map((p) => p.key).join(', ');
    throw new Error(
      `Unknown AI provider lib "${options.providerKey}". Available: ${available || '(none)'}.`,
    );
  }

  return bootstrapAiProvider({
    projectRoot: options.projectRoot,
    selected,
    inputFile: options.inputFile,
    ni: options.ni,
    quiet: options.quiet,
    json: options.json,
    yesInstallTools: options.yesInstallTools,
    skipVerify: options.skipVerify,
    promptInput: async (spec: AiProviderInputSpec) => {
      const { value } = await inquirer.prompt<{ value: string }>([
        {
          type: spec.secret ? 'password' : 'input',
          name: 'value',
          message: spec.prompt,
          default: spec.default,
        },
      ]);
      return value;
    },
    promptAuthMethod: async (methods: AiAuthMethodSpec[]) => {
      const { id } = await inquirer.prompt<{ id: string }>([
        {
          type: 'list',
          name: 'id',
          message: 'How do you want to authenticate this AI provider?',
          choices: methods.map((m) => ({
            name: m.description ? `${m.label} — ${m.description}` : m.label,
            value: m.id,
          })),
        },
      ]);
      return id;
    },
    confirmShowPrerequisiteGuidance: async (summary: string) => {
      const { show } = await inquirer.prompt<{ show: boolean }>([
        {
          type: 'confirm',
          name: 'show',
          message: `${summary} Show install instructions?`,
          default: true,
        },
      ]);
      return show;
    },
    confirmRunPrerequisiteInstall: async () => {
      const { run } = await inquirer.prompt<{ run: boolean }>([
        {
          type: 'confirm',
          name: 'run',
          message: 'Run the official installer now?',
          default: false,
        },
      ]);
      return run;
    },
  });
}

// @intent Ensure minimal project dirs exist before AI lib install on existing projects
export async function ensureAiInitProjectDirs(projectRoot: string): Promise<void> {
  const thonnasDir = path.join(projectRoot, '.thonnas');
  await fs.ensureDir(thonnasDir);
  await fs.ensureDir(getLibsDir(projectRoot));
  await fs.ensureDir(path.join(projectRoot, 'project', 'preferences'));
}

