/**
 * Host AI Provider — declarative auth_methods for init
 *
 * Provider libs may declare auth_methods so the host prompts for API key vs
 * interactive CLI login without baking vendor knowledge into the CLI core.
 */

import { spawn as nodeSpawn, type ChildProcess } from 'child_process';
import type { AiAuthMethodSpec, AiProviderInputSpec, AiProviderManifest } from './manifest-types';
import { AiProviderInputError } from './init-inputs';

export const AUTH_METHOD_INPUT_NAME = 'auth_method';

/**
 * Built-in auth method (FEAT-020): the provider already works on this machine
 * (cloud identity, a pre-seeded token, an earlier CLI login). No key is asked for
 * and nothing is stored. Always accepted, whatever the lib declares.
 */
export const PREAUTHENTICATED_AUTH_METHOD_ID = 'preauthenticated';

export const PREAUTHENTICATED_AUTH_METHOD: AiAuthMethodSpec = {
  id: PREAUTHENTICATED_AUTH_METHOD_ID,
  label: 'Already signed in',
  description: 'Use the provider as it is on this machine; nothing is stored',
};

// @intent Pick the key method when its env var is already set, so nobody has to say so
export function inferAuthMethodIdFromEnv(
  manifest: AiProviderManifest,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  for (const method of manifest.auth_methods ?? []) {
    const inputName = method.input?.trim();
    if (!inputName) continue;
    const spec = manifest.inputs?.find((s) => s.name === inputName);
    if (spec?.env_alias && env[spec.env_alias]) return method.id;
  }
  return undefined;
}

export class AiAuthMethodError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiAuthMethodError';
  }
}

export interface ResolveAuthMethodOptions {
  methods: AiAuthMethodSpec[];
  /** Built-in methods offered next to the declared ones (not validated as lib input). */
  extraMethods?: AiAuthMethodSpec[];
  /** From --input JSON (auth_method key) or env. */
  preferredId?: string;
  ni?: boolean;
  promptSelect?: (methods: AiAuthMethodSpec[]) => Promise<string>;
}

export type SpawnLoginFn = (
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
) => Promise<number>;

export interface RunCliLoginOptions {
  method: AiAuthMethodSpec;
  projectRoot: string;
  env?: NodeJS.ProcessEnv;
  spawn?: SpawnLoginFn;
  log?: (message: string) => void;
}

// @intent Validate auth_methods entries from a provider manifest
export function validateAuthMethods(methods: AiAuthMethodSpec[] | undefined): void {
  if (!methods || methods.length === 0) return;
  const ids = new Set<string>();
  for (const method of methods) {
    if (!method.id?.trim()) {
      throw new AiAuthMethodError('auth_methods entry is missing id.');
    }
    if (!method.label?.trim()) {
      throw new AiAuthMethodError(`auth_methods "${method.id}" is missing label.`);
    }
    if (ids.has(method.id)) {
      throw new AiAuthMethodError(`Duplicate auth_methods id "${method.id}".`);
    }
    ids.add(method.id);
    const hasInput = Boolean(method.input?.trim());
    const hasLogin = Array.isArray(method.login_command) && method.login_command.length > 0;
    if (!hasInput && !hasLogin) {
      throw new AiAuthMethodError(
        `auth_methods "${method.id}" must set input and/or login_command.`,
      );
    }
    if (hasLogin && method.login_command!.some((part) => typeof part !== 'string' || !part)) {
      throw new AiAuthMethodError(
        `auth_methods "${method.id}" login_command must be a non-empty string array.`,
      );
    }
  }
}

// @intent Pick auth method from --input/env, interactive list, or fail under --ni
export async function resolveAuthMethod(
  options: ResolveAuthMethodOptions,
): Promise<AiAuthMethodSpec> {
  const { methods } = options;
  if (methods.length === 0) {
    throw new AiAuthMethodError('No auth_methods declared.');
  }
  validateAuthMethods(methods);
  const extra = (options.extraMethods ?? []).filter((e) => !methods.some((m) => m.id === e.id));
  const selectable = [...methods, ...extra];

  const preferred = options.preferredId?.trim();
  const preferredExtra = preferred ? extra.find((m) => m.id === preferred) : undefined;
  if (preferredExtra) {
    return preferredExtra;
  }

  if (methods.length === 1) {
    return methods[0];
  }

  if (preferred) {
    const match = methods.find((m) => m.id === preferred);
    if (!match) {
      const ids = selectable.map((m) => m.id).join(', ');
      throw new AiAuthMethodError(
        `Unknown auth_method "${preferred}". Available: ${ids}.`,
      );
    }
    return match;
  }

  if (options.ni) {
    throw new AiAuthMethodError(
      `auth_method is required under --ni when multiple auth_methods exist. ` +
        `Pass "${AUTH_METHOD_INPUT_NAME}" via --input or THONNAS_AI_AUTH_METHOD (one of: ${selectable.map((m) => m.id).join(', ')}), ` +
        `or set the provider's API key environment variable.`,
    );
  }

  if (!options.promptSelect) {
    throw new AiAuthMethodError('Interactive auth method selection requires a promptSelect function.');
  }

  const selectedId = (await options.promptSelect(selectable)).trim();
  const match = selectable.find((m) => m.id === selectedId);
  if (!match) {
    throw new AiAuthMethodError(`Selected auth_method "${selectedId}" is not declared.`);
  }
  return match;
}

// @intent Prefer --input auth_method, then THONNAS_AI_AUTH_METHOD env
export function readPreferredAuthMethodId(
  inputFileValues: Record<string, string>,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const fromInput = inputFileValues[AUTH_METHOD_INPUT_NAME];
  if (typeof fromInput === 'string' && fromInput.trim()) return fromInput.trim();
  const fromEnv = env.THONNAS_AI_AUTH_METHOD;
  if (typeof fromEnv === 'string' && fromEnv.trim()) return fromEnv.trim();
  return undefined;
}

/**
 * Adjust input specs for the chosen auth method:
 * - Inputs referenced by other methods' `input` are omitted when not selected.
 * - The selected method's `input` is treated as required for this run.
 */
// @intent Filter and require inputs based on chosen auth_method
export function applyAuthMethodToInputSpecs(
  inputs: AiProviderInputSpec[] | undefined,
  methods: AiAuthMethodSpec[] | undefined,
  selected: AiAuthMethodSpec | undefined,
): AiProviderInputSpec[] {
  const list = inputs ?? [];
  if (!methods?.length || !selected) {
    return list;
  }

  const selectedInput = selected.input?.trim();
  const otherMethodInputs = new Set(
    methods
      .filter((m) => m.id !== selected.id)
      .map((m) => m.input?.trim())
      .filter((name): name is string => Boolean(name)),
  );

  return list
    .filter((spec) => {
      if (otherMethodInputs.has(spec.name) && spec.name !== selectedInput) {
        return false;
      }
      return true;
    })
    .map((spec) => {
      if (selectedInput && spec.name === selectedInput) {
        return { ...spec, required: true };
      }
      return spec;
    });
}

// @intent Default interactive login spawn with inherited stdio
export function defaultSpawnLogin(
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
): Promise<number> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = nodeSpawn(command, args, {
        cwd: options.cwd,
        env: options.env,
        stdio: 'inherit',
        shell: false,
      });
    } catch (error) {
      reject(error);
      return;
    }
    child.on('error', reject);
    child.on('close', (code) => resolve(code ?? 1));
  });
}

// @intent Run declared login_command interactively; reject under non-interactive misuse
export async function runCliLogin(options: RunCliLoginOptions): Promise<void> {
  const argv = options.method.login_command;
  if (!argv || argv.length === 0) {
    throw new AiAuthMethodError(
      `auth_methods "${options.method.id}" has no login_command.`,
    );
  }
  const [command, ...args] = argv;
  options.log?.(`Starting interactive login: ${argv.join(' ')}`);
  const spawnFn = options.spawn ?? defaultSpawnLogin;
  const code = await spawnFn(command, args, {
    cwd: options.projectRoot,
    env: options.env ?? process.env,
  });
  if (code !== 0) {
    throw new AiAuthMethodError(
      `Login command exited with code ${code}: ${argv.join(' ')}`,
    );
  }
  options.log?.('Interactive login finished.');
}

// @intent True when manifest declares selectable auth_methods
export function manifestHasAuthMethods(manifest: AiProviderManifest): boolean {
  return Array.isArray(manifest.auth_methods) && manifest.auth_methods.length > 0;
}

// @intent Surface missing api_key after auth_method=api_key as input error
export function assertApiKeyInputPresent(
  selected: AiAuthMethodSpec,
  resolvedValues: Record<string, string>,
): void {
  const inputName = selected.input?.trim();
  if (!inputName) return;
  if (!resolvedValues[inputName]) {
    throw new AiProviderInputError(
      `auth_method "${selected.id}" requires input "${inputName}".`,
    );
  }
}

