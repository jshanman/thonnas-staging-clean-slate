/**
 * Host AI Provider — capability / model resolver (Layers A–C)
 *
 * Resolves a CLI/lifecycle use case → ordered strategies → a concrete model +
 * temperature, honoring `source`/`cost` constraints and falling through to the
 * provider's `default_model`. Optional `isModelAvailable` lets a runtime skip
 * declared-but-not-pulled models (provider-agnostic; no CLI hardcoding of backends).
 *
 * Resolution order (used by `ai prompt`, P6): explicit model flag > strategy flag >
 * use case > `default_model`.
 *
 *  - Layer A: use case → ordered strategy names (`AiUseCasesConfig`)
 *  - Layer B: strategy name → ordered {model, temperature} steps (capability)
 *  - Layer C: first step whose model satisfies constraints (+ availability); else `default_model`
 */

import type { AiModelCost, AiModelSource, AiProviderCapability } from './capability-schema';
import type { AiUseCasesConfig } from './use-cases-schema';

/** Thrown when no model can be resolved and no `default_model` is available. */
export class ModelResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModelResolutionError';
  }
}

/** Optional constraints applied when selecting a model (e.g. prefer local for CI). */
export interface ModelConstraints {
  /** Require a specific source (e.g. 'local' for offline CI). */
  source?: AiModelSource;
  /** Maximum acceptable cost tier (inclusive). */
  maxCost?: AiModelCost;
}

export type ModelResolutionSource = 'flag' | 'strategy' | 'use-case' | 'default';

export interface ResolvedModel {
  model: string;
  temperature?: number;
  /** Which layer produced the model. */
  source: ModelResolutionSource;
  /** Strategy name that produced the model, when applicable. */
  strategy?: string;
}

/**
 * Optional provider-agnostic availability probe.
 * When provided, strategy/use-case steps whose models return false are skipped.
 * Explicit `--model` pins are not probed (caller overrides). Provider default is
 * returned as last resort even if the probe fails (generate will surface the error).
 */
export type IsModelAvailable = (model: string) => boolean | Promise<boolean>;

export interface ResolveModelArgs {
  capability: AiProviderCapability;
  useCases?: AiUseCasesConfig;
  /** Use case name to resolve when no explicit model/strategy flag is given. */
  useCase?: string;
  /** Explicit strategy name (flag) — beats use case, loses to explicit model. */
  strategy?: string;
  /** Explicit model (flag) — highest precedence. */
  model?: string;
  constraints?: ModelConstraints;
  /** Provider's `ai_provider.default_model` — ultimate fallthrough. */
  defaultModel?: string;
  /**
   * When set, skip strategy steps whose models are not available locally/remotely.
   * Keeps the CLI provider-agnostic: each runtime implements `isAvailable(model?)`.
   */
  isModelAvailable?: IsModelAvailable;
}

const COST_RANK: Record<AiModelCost, number> = { free: 0, low: 1, med: 2, high: 3 };

// @intent Rank a cost tier for <= comparisons
export function costRank(cost: AiModelCost): number {
  return COST_RANK[cost];
}

// @intent True when a model satisfies source + maxCost constraints
export function modelPassesConstraints(
  spec: { source: AiModelSource; cost: AiModelCost } | undefined,
  constraints?: ModelConstraints,
): boolean {
  if (!constraints) return true;
  if (!spec) return false;
  if (constraints.source && spec.source !== constraints.source) return false;
  if (constraints.maxCost && costRank(spec.cost) > costRank(constraints.maxCost)) return false;
  return true;
}

// @intent Pick the first strategy step whose model satisfies constraints (+ optional availability)
async function pickFromStrategy(
  capability: AiProviderCapability,
  strategyName: string,
  constraints?: ModelConstraints,
  isModelAvailable?: IsModelAvailable,
): Promise<{ model: string; temperature?: number } | undefined> {
  const steps = capability.providers.strategies[strategyName];
  if (!steps) return undefined;
  for (const step of steps) {
    const spec = capability.providers.models[step.model];
    if (!modelPassesConstraints(spec, constraints)) continue;
    if (isModelAvailable) {
      const available = await isModelAvailable(step.model);
      if (!available) continue;
    }
    return { model: step.model, temperature: step.temperature };
  }
  return undefined;
}

// @intent Resolve use case → strategy → constrained/available model with default fallthrough
export async function resolveModel(args: ResolveModelArgs): Promise<ResolvedModel> {
  const {
    capability,
    useCases,
    useCase,
    strategy,
    model,
    constraints,
    defaultModel,
    isModelAvailable,
  } = args;

  // Layer 0: explicit model flag wins outright (direct pin, may be undeclared).
  if (model) {
    return { model, source: 'flag' };
  }

  // Explicit strategy flag.
  if (strategy) {
    const hit = await pickFromStrategy(capability, strategy, constraints, isModelAvailable);
    if (hit) return { ...hit, source: 'strategy', strategy };
  }

  // Use case → ordered strategies (Layers A→B→C).
  if (useCase && useCases) {
    const spec = useCases.use_cases[useCase];
    if (spec) {
      for (const strategyName of spec.ideal_model_strategy) {
        const hit = await pickFromStrategy(
          capability,
          strategyName,
          constraints,
          isModelAvailable,
        );
        if (hit) return { ...hit, source: 'use-case', strategy: strategyName };
      }
    }
  }

  // Fallthrough: provider default model (declared by the ai-provider lib, not the CLI).
  if (defaultModel) {
    return { model: defaultModel, temperature: undefined, source: 'default' };
  }

  throw new ModelResolutionError(
    `Could not resolve a model` +
      (useCase ? ` for use case "${useCase}"` : strategy ? ` for strategy "${strategy}"` : '') +
      ` and no default_model was provided` +
      (constraints ? ` (constraints: ${JSON.stringify(constraints)})` : '') +
      '.',
  );
}

// @intent Layer a project/prefs use-case override over the bundled defaults
export function mergeUseCases(
  base: AiUseCasesConfig,
  override?: AiUseCasesConfig,
): AiUseCasesConfig {
  if (!override) return base;
  return {
    use_cases: { ...base.use_cases, ...override.use_cases },
  };
}

/** CLI-wide ultimate fallback when capability omits call_timeout_secs. */
export const DEFAULT_AI_CALL_TIMEOUT_SECS = 180;

export type CallTimeoutSource = 'override' | 'model' | 'provider' | 'default';

export interface ResolvedCallTimeout {
  timeoutSecs: number;
  source: CallTimeoutSource;
}

export interface ResolveCallTimeoutArgs {
  capability?: AiProviderCapability;
  /** Resolved model id (for per-model override lookup). */
  model?: string;
  /**
   * Explicit override (CLI flag / env / prefs). Highest precedence when a
   * positive finite number.
   */
  overrideSecs?: number;
  /** Env map for THONNAS_CALL_TIMEOUT_SECS (defaults to process.env). */
  env?: Record<string, string | undefined>;
}

// @intent Resolve call timeout: override → model → provider → CLI default (180)
export function resolveCallTimeout(args: ResolveCallTimeoutArgs): ResolvedCallTimeout {
  const env = args.env ?? process.env;
  const fromEnvRaw = env.THONNAS_CALL_TIMEOUT_SECS;
  const fromEnv =
    fromEnvRaw !== undefined && fromEnvRaw !== ''
      ? Number(fromEnvRaw)
      : undefined;
  const override =
    typeof args.overrideSecs === 'number' && Number.isFinite(args.overrideSecs) && args.overrideSecs > 0
      ? Math.floor(args.overrideSecs)
      : typeof fromEnv === 'number' && Number.isFinite(fromEnv) && fromEnv > 0
        ? Math.floor(fromEnv)
        : undefined;
  if (override !== undefined) {
    return { timeoutSecs: Math.min(3600, override), source: 'override' };
  }

  const modelSpec =
    args.model && args.capability?.providers.models
      ? args.capability.providers.models[args.model]
      : undefined;
  if (
    typeof modelSpec?.call_timeout_secs === 'number' &&
    modelSpec.call_timeout_secs > 0
  ) {
    return {
      timeoutSecs: Math.min(3600, Math.floor(modelSpec.call_timeout_secs)),
      source: 'model',
    };
  }

  const providerDefault = args.capability?.providers.call_timeout_secs;
  if (typeof providerDefault === 'number' && providerDefault > 0) {
    return {
      timeoutSecs: Math.min(3600, Math.floor(providerDefault)),
      source: 'provider',
    };
  }

  return { timeoutSecs: DEFAULT_AI_CALL_TIMEOUT_SECS, source: 'default' };
}

// @intent Format a stable timeout error for merge/prompt failure paths
export function formatAiCallTimeoutError(args: {
  secs: number;
  model: string;
  provider?: string;
}): string {
  const provider = args.provider ? `, provider=${args.provider}` : '';
  return `AI call timed out after ${args.secs}s (model=${args.model}${provider})`;
}

