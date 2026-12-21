/**
 * Host AI Provider — init input resolver
 *
 * Resolves a provider lib's declarative `inputs[]` at `thonnas init` with the
 * precedence: environment variable (`env_alias`) → `--input` JSON value → declared
 * `default` → interactive prompt. Prompts are skipped under `--ni`. Values are
 * validated against the optional `validation` regex and split into secret /
 * non-secret buckets for separate persistence.
 *
 * Pure and provider-agnostic: the env map and prompt function are injected so the
 * resolver is fully unit-testable (Phase 2 learning L-7).
 */

import type { AiProviderInputSpec } from './manifest-types';

/** Thrown when a required input is missing or fails validation. */
export class AiProviderInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiProviderInputError';
  }
}

export interface ResolveAiProviderInputsOptions {
  /** Environment map (defaults to process.env). */
  env?: NodeJS.ProcessEnv;
  /** Pre-seeded values from `--input` JSON, keyed by input name. */
  inputFileValues?: Record<string, string>;
  /** Non-interactive: never prompt; fail if a required input is unresolved. */
  ni?: boolean;
  /** Interactive prompt (required only when a value must be prompted). */
  prompt?: (spec: AiProviderInputSpec) => Promise<string>;
}

export interface ResolvedAiProviderInputs {
  /** All resolved values keyed by input name. */
  values: Record<string, string>;
  /** Subset where the spec is marked secret. */
  secrets: Record<string, string>;
  /** Subset where the spec is not secret. */
  nonSecrets: Record<string, string>;
  /**
   * Names of inputs taken from the environment. A secret listed here is used for
   * this run but never persisted: the environment already holds it (FEAT-020).
   */
  envSupplied?: string[];
}

function validate(spec: AiProviderInputSpec, value: string): void {
  if (!spec.validation) return;
  let re: RegExp;
  try {
    re = new RegExp(spec.validation);
  } catch {
    throw new AiProviderInputError(
      `Input "${spec.name}" has an invalid validation pattern: ${spec.validation}`,
    );
  }
  if (!re.test(value)) {
    throw new AiProviderInputError(
      `Input "${spec.name}" value does not match required pattern ${spec.validation}.`,
    );
  }
}

// @intent Resolve provider inputs by precedence env > --input > default > prompt
export async function resolveAiProviderInputs(
  specs: AiProviderInputSpec[] | undefined,
  options: ResolveAiProviderInputsOptions = {},
): Promise<ResolvedAiProviderInputs> {
  const env = options.env ?? process.env;
  const inputFileValues = options.inputFileValues ?? {};
  const result: ResolvedAiProviderInputs = { values: {}, secrets: {}, nonSecrets: {}, envSupplied: [] };

  for (const spec of specs ?? []) {
    let value: string | undefined;

    if (spec.env_alias && typeof env[spec.env_alias] === 'string' && env[spec.env_alias] !== '') {
      value = env[spec.env_alias];
      result.envSupplied!.push(spec.name);
    } else if (typeof inputFileValues[spec.name] === 'string' && inputFileValues[spec.name] !== '') {
      value = inputFileValues[spec.name];
    } else if (typeof spec.default === 'string') {
      value = spec.default;
    } else if (!options.ni && options.prompt && spec.required !== false) {
      value = (await options.prompt(spec)).trim();
    }

    if (value === undefined || value === '') {
      const required = spec.required !== false;
      if (!required) continue;
      throw new AiProviderInputError(
        `Required input "${spec.name}" was not provided` +
          (spec.env_alias ? ` (set ${spec.env_alias}, ` : ' (') +
          `pass it via --input, or run interactively).`,
      );
    }

    validate(spec, value);

    result.values[spec.name] = value;
    if (spec.secret) {
      result.secrets[spec.name] = value;
    } else {
      result.nonSecrets[spec.name] = value;
    }
  }

  return result;
}

// @intent Add one resolved input after interactive auth retry during init
export function addResolvedAiProviderInput(
  resolved: ResolvedAiProviderInputs,
  spec: AiProviderInputSpec,
  value: string,
): ResolvedAiProviderInputs {
  validate(spec, value);
  return {
    // @intent A value typed during auth recovery replaces any env-supplied one
    envSupplied: (resolved.envSupplied ?? []).filter((name) => name !== spec.name),
    values: { ...resolved.values, [spec.name]: value },
    secrets: spec.secret
      ? { ...resolved.secrets, [spec.name]: value }
      : { ...resolved.secrets },
    nonSecrets: spec.secret
      ? { ...resolved.nonSecrets }
      : { ...resolved.nonSecrets, [spec.name]: value },
  };
}

export function findPromptableSecretInput(
  specs: AiProviderInputSpec[] | undefined,
  resolved: ResolvedAiProviderInputs,
): AiProviderInputSpec | undefined {
  return specs?.find((spec) => spec.secret && !resolved.values[spec.name]);
}

export function isAuthenticationRequiredError(message: string): boolean {
  return /Authentication required/i.test(message);
}

