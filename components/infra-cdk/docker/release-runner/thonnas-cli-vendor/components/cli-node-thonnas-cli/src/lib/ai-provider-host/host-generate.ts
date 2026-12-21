/**
 * Host AI Provider — internal prompt execution facade
 *
 * One entry point for CLI-internal AI prompt use cases (`module_removal`,
 * `wiring_extraction`, and future callers) to run a system/user prompt through the
 * host runtime. Mirrors the `ai prompt` / `host-merge` composition (L-24/L-40):
 * resolve provider → `resolveModel(useCase)` → `assembleRulesContext` →
 * `loadAiProviderRuntime().prompt`. The result is mapped to a legacy-shaped
 * `{ content, provider, model }` so consumers can swap `provider.generate(...)` 1:1.
 *
 * Seam-injected and pure of `process.cwd()` so it is unit-testable offline against the
 * P3 mock lib (L-15/L-27).
 */

import { resolveModel, mergeUseCases, resolveCallTimeout } from './capability';
import { DEFAULT_AI_USE_CASES } from './default-use-cases';
import { assembleRulesContext } from './rules-context';
import { loadAiProviderRuntime } from './runtime-loader';
import { loadProviderSecretEnv, withProviderSecretEnv, wrapRuntimeWithSecretEnv } from './provider-secrets';
import {
  resolveHostProvider,
  type ResolveHostProviderSeams,
} from './host-provider';
import {
  loadProjectPreferences,
  resolveOperationAiPrefs,
  type AiOperationId,
} from './operation-prefs';
import type { AiCallDebugHooks, AiProviderRuntime } from './contract';
import { createHostAiDebugHooks, isAiDebugEnabled } from './ai-debug';

/** Thrown when a project has no resolvable host AI provider for an internal call. */
export class HostProviderUnavailableError extends Error {
  constructor(message?: string) {
    super(
      message ??
        'No AI provider is configured. Run `thonnas init --ai-provider-lib <key>` to bootstrap one.',
    );
    this.name = 'HostProviderUnavailableError';
  }
}

/** A CLI-internal prompt request (system/user, like the legacy AIGenerateRequest). */
export interface HostGenerateRequest {
  /** Use case driving model selection (e.g. 'module_removal', 'wiring_extraction'). */
  useCase?: string;
  system?: string;
  user: string;
  /** Explicit model override (highest precedence). */
  model?: string;
  /** Explicit strategy override (beats use case). */
  strategy?: string;
  temperature?: number;
}

export interface HostGenerateResult {
  content: string;
  provider: string;
  model: string;
}

export interface HostGenerateSeams extends ResolveHostProviderSeams {
  loadRuntime?: (
    libRoot: string,
    opts: { model?: string; debugHooks?: AiCallDebugHooks },
  ) => Promise<AiProviderRuntime>;
  assembleRules?: typeof assembleRulesContext;
  loadPrefs?: typeof loadProjectPreferences;
  debug?: boolean;
}

/**
 * Run a system/user prompt through the project's host AI provider.
 * @throws HostProviderUnavailableError when no provider resolves.
 * @throws Error when the resolved runtime supports merge only (no prompt()).
 */
// @intent Resolve provider+model+rules then invoke runtime.prompt; map to {content,...}
export async function hostGenerate(
  projectRoot: string,
  req: HostGenerateRequest,
  seams: HostGenerateSeams = {},
): Promise<HostGenerateResult> {
  const operation = req.useCase as AiOperationId | undefined;
  const resolved = await resolveHostProvider(projectRoot, {
    ...seams,
    operation,
  });
  if (!resolved) {
    throw new HostProviderUnavailableError();
  }

  const { providerKey, libRoot, manifest, capability } = resolved;

  const loadPrefs = seams.loadPrefs ?? loadProjectPreferences;
  const prefs = await loadPrefs(projectRoot);
  const opPrefs = resolveOperationAiPrefs(prefs, operation);
  const prefsModel = opPrefs?.model;

  // @intent FEAT-020: the key is exposed to the provider only while one of its calls runs
  const secretEnv = await loadProviderSecretEnv(projectRoot, providerKey, manifest, {
    authMethodId: prefs?.ai_provider_inputs?.[providerKey]?.auth_method,
  });

  const loadRuntime = seams.loadRuntime ?? loadAiProviderRuntime;
  const debugHooks = isAiDebugEnabled({ debug: seams.debug })
    ? createHostAiDebugHooks({ projectRoot, providerKey })
    : undefined;
  const runtime = wrapRuntimeWithSecretEnv(
    await withProviderSecretEnv(secretEnv, () =>
      loadRuntime(libRoot, {
        model: manifest.default_model,
        debugHooks,
      }),
    ),
    secretEnv,
  );
  if (typeof runtime.prompt !== 'function') {
    throw new Error(
      `AI provider "${providerKey}" does not support prompts (its runtime implements merge only).`,
    );
  }

  const resolvedModel = await resolveModel({
    capability,
    useCases: mergeUseCases(DEFAULT_AI_USE_CASES),
    useCase: req.useCase,
    strategy: req.strategy,
    model: req.model ?? prefsModel,
    defaultModel: manifest.default_model,
    isModelAvailable: (model) => runtime.isAvailable(model),
  });
  const { timeoutSecs } = resolveCallTimeout({
    capability,
    model: resolvedModel.model,
  });

  const assembleRules = seams.assembleRules ?? assembleRulesContext;
  const rules = await assembleRules(projectRoot, manifest.rules_format);

  const { text } = await runtime.prompt({
    projectRoot,
    prompt: req.user,
    system: req.system,
    model: resolvedModel.model,
    temperature: req.temperature ?? resolvedModel.temperature,
    timeoutSecs,
    rules,
    aiCallMeta: {
      useCase: req.useCase ?? 'ai_prompt',
      providerKey,
    },
  });

  return { content: text, provider: providerKey, model: resolvedModel.model };
}

