/**
 * Host AI Provider — patch-merge composition (with post-merge verify retry loop)
 */

import * as path from 'path';
import * as fs from 'fs-extra';
import { loadAiProviderRuntime } from './runtime-loader';
import { loadProviderSecretEnv, withProviderSecretEnv, wrapRuntimeWithSecretEnv } from './provider-secrets';
import { resolveModel, mergeUseCases, resolveCallTimeout } from './capability';
import { type AiProviderCapability } from './capability-schema';
import { DEFAULT_AI_USE_CASES } from './default-use-cases';
import { assembleRulesContext } from './rules-context';
import {
  resolveHostProvider,
  type ResolveHostProviderSeams,
} from './host-provider';
import {
  loadProjectPreferences,
  resolveOperationAiPrefs,
} from './operation-prefs';
import type { AiProviderManifest } from './manifest-types';
import type { AiCallDebugHooks, AiProviderRuntime } from './contract';
import {
  resolvePatchMergeVerifyCommand,
  runPatchMergeVerify,
  resolvePatchMergeVerifyMaxRetries,
  resolvePatchMergeVerifyTimeoutSecs,
  formatVerifyFailureForMergePrompt,
  writeVerifyStagingFile,
  type PatchMergeVerifySource,
  type RunPatchMergeVerifyOptions,
  type PatchMergeVerifyResult,
} from '../patch-merge-verify';
import {
  runHostPatchValidation,
  type HostPatchValidationOutcome,
} from './host-patch-validation';
import type { AiRulesContext } from './contract';
import {
  formatAiMergeFailureLogLine,
  writeAiMergeFailureArtifacts,
} from './ai-merge-failure-log';
import { createHostAiDebugHooks, isAiDebugEnabled } from './ai-debug';
import { Logger } from '../logger';

const PATCH_MERGE_USE_CASE = 'patch_merge';

export interface PatchMergeResult {
  success: boolean;
  mergedContent?: string;
  error?: string;
  aiProvider?: string;
  confidence: number;
  validated?: boolean;
  validationIssues?: string[];
  tier3Confidence?: number;
  tier4Confidence?: number;
  verifyAttempts?: number;
  patchMergeVerifySource?: PatchMergeVerifySource;
  /** True when the last verify attempt timed out (install JSON). */
  patchMergeVerifyTimedOut?: boolean;
  model?: string;
  rawResponse?: string;
  debugArtifactPath?: string;
}

export interface HostMergePatchParams {
  filePath: string;
  patchContent: string;
  moduleName: string;
  componentName: string;
  customizations?: string[];
  intent?: string;
  verifyCommand?: string;
  /** Path to installing module thonnas-package.json (module verify takes precedence). */
  moduleManifestPath?: string;
  patchMergeVerifyMaxRetries?: number;
  patchMergeVerifyTimeoutSecs?: number;
  /** Skip Tier-4 AI validation after lint verify passes. */
  skipAiValidation?: boolean;
}

export interface HostPatchMergerSeams extends ResolveHostProviderSeams {
  loadRuntime?: (
    libRoot: string,
    opts: { model?: string; debugHooks?: AiCallDebugHooks },
  ) => Promise<AiProviderRuntime>;
  assembleRules?: typeof assembleRulesContext;
  resolveVerifyCommand?: (
    projectRoot: string,
    options: { componentName: string; moduleManifestPath?: string },
  ) => Promise<{ command: string; source: PatchMergeVerifySource } | undefined>;
  runVerify?: (
    template: string,
    mergedPaths: string[],
    projectRoot: string,
    options?: RunPatchMergeVerifyOptions,
  ) => Promise<PatchMergeVerifyResult>;
  writeStaging?: typeof writeVerifyStagingFile;
  runPatchValidation?: (
    params: Parameters<typeof runHostPatchValidation>[0],
    seams?: Parameters<typeof runHostPatchValidation>[1],
  ) => Promise<HostPatchValidationOutcome>;
}

export interface HostPatchMergerCreateOptions extends HostPatchMergerSeams {
  model?: string;
  loadPrefs?: typeof loadProjectPreferences;
  /** Enable in-flight AI debug trail (also honors --debug / THONNAS_DEBUG). */
  debug?: boolean;
}

export class HostPatchMerger {
  private runtimePromise?: Promise<AiProviderRuntime>;

  private constructor(
    private readonly projectRoot: string,
    private readonly providerKey: string,
    private readonly libRoot: string,
    private readonly manifest: AiProviderManifest,
    private readonly capability: AiProviderCapability,
    private readonly seams: HostPatchMergerCreateOptions,
  ) {}

  static async create(
    projectRoot: string,
    options: HostPatchMergerCreateOptions = {},
  ): Promise<HostPatchMerger | undefined> {
    const resolved = await resolveHostProvider(projectRoot, {
      ...options,
      operation: 'patch_merge',
    });
    if (!resolved) return undefined;

    return new HostPatchMerger(
      projectRoot,
      resolved.providerKey,
      resolved.libRoot,
      resolved.manifest,
      resolved.capability,
      options,
    );
  }

  private async resolveMergeModel(
    runtime?: AiProviderRuntime,
  ): Promise<{ model: string; temperature?: number }> {
    const loadPrefs = this.seams.loadPrefs ?? loadProjectPreferences;
    const prefs = await loadPrefs(this.projectRoot);
    const opPrefs = resolveOperationAiPrefs(prefs, 'patch_merge');
    const resolved = await resolveModel({
      capability: this.capability,
      useCases: mergeUseCases(DEFAULT_AI_USE_CASES),
      useCase: PATCH_MERGE_USE_CASE,
      model: this.seams.model ?? opPrefs?.model,
      defaultModel: this.manifest.default_model,
      isModelAvailable: runtime
        ? (model) => runtime.isAvailable(model)
        : undefined,
    });
    return { model: resolved.model, temperature: resolved.temperature };
  }

  private async getRuntime(): Promise<AiProviderRuntime> {
    if (!this.runtimePromise) {
      const loadRuntime = this.seams.loadRuntime ?? loadAiProviderRuntime;
      // Load with provider default; per-call model is passed on merge/prompt.
      const debugHooks = isAiDebugEnabled({ debug: this.seams.debug })
        ? createHostAiDebugHooks({
            projectRoot: this.projectRoot,
            providerKey: this.providerKey,
          })
        : undefined;
      // @intent FEAT-020: resolve the key once, expose it only while a provider call runs
      this.runtimePromise = (async () => {
        const loadPrefs = this.seams.loadPrefs ?? loadProjectPreferences;
        const prefs = await loadPrefs(this.projectRoot);
        const secretEnv = await loadProviderSecretEnv(
          this.projectRoot,
          this.providerKey,
          this.manifest,
          { authMethodId: prefs?.ai_provider_inputs?.[this.providerKey]?.auth_method },
        );
        const runtime = await withProviderSecretEnv(secretEnv, () =>
          loadRuntime(this.libRoot, {
            model: this.manifest.default_model,
            debugHooks,
          }),
        );
        return wrapRuntimeWithSecretEnv(runtime, secretEnv);
      })();
    }
    return this.runtimePromise;
  }

  get provider(): string {
    return this.providerKey;
  }

  async isAvailable(): Promise<boolean> {
    const runtime = await this.getRuntime();
    // Daemon/provider reachability (no model pin) — model fallthrough happens at resolve.
    return runtime.isAvailable();
  }

  // @intent Persist Tier-3 failure artifacts and return a structured merge failure
  private async failMergeWithArtifact(args: {
    filePath: string;
    model?: string;
    error: string;
    rawResponse?: string;
    requestText?: string;
    verifyAttempts: number;
    verifySource?: PatchMergeVerifySource;
    patchMergeVerifyTimedOut?: boolean;
  }): Promise<PatchMergeResult> {
    const error = args.error?.trim() ? args.error : 'Host AI merge failed';
    let debugArtifactPath: string | undefined;
    try {
      const artifacts = await writeAiMergeFailureArtifacts({
        projectRoot: this.projectRoot,
        filePath: args.filePath,
        useCase: 'patch_merge',
        model: args.model,
        error,
        rawResponse: args.rawResponse,
        requestText: args.requestText,
      });
      debugArtifactPath = artifacts.responsePath ?? artifacts.metaPath;
      Logger.error(
        formatAiMergeFailureLogLine(args.filePath, error, artifacts, args.model),
      );
    } catch (logErr) {
      Logger.error(formatAiMergeFailureLogLine(args.filePath, error, undefined, args.model));
      Logger.warn(
        `Could not write AI merge failure artifact: ${
          logErr instanceof Error ? logErr.message : String(logErr)
        }`,
      );
    }
    return {
      success: false,
      error,
      confidence: 0,
      aiProvider: this.providerKey,
      model: args.model,
      rawResponse: args.rawResponse,
      debugArtifactPath,
      verifyAttempts: args.verifyAttempts,
      patchMergeVerifySource: args.verifySource,
      patchMergeVerifyTimedOut: args.patchMergeVerifyTimedOut,
    };
  }

  // @intent Tier-4 validation after lint verify; rollback on failure
  private async finalizeSuccessfulMerge(
    params: HostMergePatchParams,
    mergedContent: string,
    originalContent: string,
    verifyAttempts: number,
    rules: AiRulesContext,
    runtime: AiProviderRuntime,
    verifySource: PatchMergeVerifySource | undefined,
    patchMergeVerifyTimedOut: boolean | undefined,
    mergeModel: string,
  ): Promise<PatchMergeResult> {
    const tier3Confidence = 1;

    if (params.skipAiValidation) {
      return {
        success: true,
        mergedContent,
        confidence: tier3Confidence,
        aiProvider: this.providerKey,
        validated: false,
        tier3Confidence,
        verifyAttempts,
        patchMergeVerifySource: verifySource,
        patchMergeVerifyTimedOut,
      };
    }

    const runValidation = this.seams.runPatchValidation ?? runHostPatchValidation;
    const validation = await runValidation(
      {
        projectRoot: this.projectRoot,
        filePath: params.filePath,
        originalContent,
        patchDiff: params.patchContent,
        mergedContent,
        moduleName: params.moduleName,
        componentName: params.componentName,
        customizations: params.customizations,
        intent: params.intent,
        providerKey: this.providerKey,
        runtime,
        capability: this.capability,
        manifest: this.manifest,
        rules,
        // @intent Reuse the merge model pin so Tier-4 does not pick an uninstalled tag
        modelOverride: mergeModel,
      },
      { loadPrefs: this.seams.loadPrefs },
    );

    if (!validation.success) {
      return {
        success: false,
        error: validation.error?.trim()
          ? validation.error
          : 'Tier-4 validation failed',
        confidence: 0,
        aiProvider: this.providerKey,
        validated: false,
        tier3Confidence: validation.tier3Confidence,
        tier4Confidence: validation.tier4Confidence,
        validationIssues: validation.validationIssues,
        model: validation.model,
        rawResponse: validation.rawResponse,
        debugArtifactPath: validation.debugArtifactPath,
        verifyAttempts,
        patchMergeVerifySource: verifySource,
        patchMergeVerifyTimedOut,
      };
    }

    return {
      success: true,
      mergedContent: validation.mergedContent,
      confidence: validation.tier4Confidence ?? tier3Confidence,
      aiProvider: this.providerKey,
      validated: validation.validated,
      tier3Confidence: validation.tier3Confidence,
      tier4Confidence: validation.tier4Confidence,
      validationIssues: validation.validationIssues,
      verifyAttempts,
      patchMergeVerifySource: verifySource,
      patchMergeVerifyTimedOut,
    };
  }

  // @intent Merge patch, run optional verify command, retry with lint output in intent
  async mergePatch(params: HostMergePatchParams): Promise<PatchMergeResult> {
    const fullPath = path.join(this.projectRoot, params.filePath);
    const exists = this.seams.pathExists ?? ((p: string) => fs.pathExists(p));
    if (!(await exists(fullPath))) {
      return { success: false, error: `File does not exist: ${params.filePath}`, confidence: 0 };
    }

    const resolveVerify = this.seams.resolveVerifyCommand ?? resolvePatchMergeVerifyCommand;
    let verifyTemplate = params.verifyCommand;
    let verifySource: PatchMergeVerifySource | undefined;
    if (!verifyTemplate) {
      const resolved = await resolveVerify(this.projectRoot, {
        componentName: params.componentName,
        moduleManifestPath: params.moduleManifestPath,
      });
      verifyTemplate = resolved?.command;
      verifySource = resolved?.source;
    }

    const loadPrefs = this.seams.loadPrefs ?? loadProjectPreferences;
    const prefs = await loadPrefs(this.projectRoot);
    const maxRetries = resolvePatchMergeVerifyMaxRetries({
      flag: params.patchMergeVerifyMaxRetries,
      env: process.env,
      prefs,
    });
    const verifyTimeoutSecs = resolvePatchMergeVerifyTimeoutSecs({
      flag: params.patchMergeVerifyTimeoutSecs,
      env: process.env,
      prefs,
    });

    const runVerify = this.seams.runVerify ?? runPatchMergeVerify;
    const writeStaging = this.seams.writeStaging ?? writeVerifyStagingFile;

    let currentFileContent = await fs.readFile(fullPath, 'utf-8');
    const originalContent = currentFileContent;
    const assembleRules = this.seams.assembleRules ?? assembleRulesContext;
    const rules = await assembleRules(this.projectRoot, this.manifest.rules_format);
    const runtime = await this.getRuntime();
    const { model, temperature } = await this.resolveMergeModel(runtime);
    const { timeoutSecs } = resolveCallTimeout({
      capability: this.capability,
      model,
    });

    let verifyPromptSuffix = '';
    let verifyAttempts = 0;
    const maxAttempts = verifyTemplate ? maxRetries + 1 : 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const mergeIntent = [params.intent, verifyPromptSuffix].filter(Boolean).join('\n\n');

      try {
        const result = await runtime.merge({
          projectRoot: this.projectRoot,
          intent: mergeIntent || undefined,
          currentFileContent,
          patchDiff: params.patchContent,
          componentMetadata: {
            moduleName: params.moduleName,
            componentName: params.componentName,
            customizations: params.customizations ?? [],
          },
          model,
          temperature,
          timeoutSecs,
          rules,
          aiCallMeta: {
            useCase: PATCH_MERGE_USE_CASE,
            filePath: params.filePath,
            providerKey: this.providerKey,
          },
        });

        if (!result.ok) {
          return this.failMergeWithArtifact({
            filePath: params.filePath,
            model,
            error: result.error || 'Host AI merge failed',
            rawResponse: result.rawResponse,
            requestText: result.requestText,
            verifyAttempts,
            verifySource,
          });
        }

        const mergedContent = result.mergedContent;
        if (!verifyTemplate) {
          return this.finalizeSuccessfulMerge(
            params,
            mergedContent,
            originalContent,
            0,
            rules,
            runtime,
            undefined,
            undefined,
            model,
          );
        }

        const stagingPath = await writeStaging(this.projectRoot, params.filePath, mergedContent);
        const verifyResult = await runVerify(verifyTemplate, [stagingPath], this.projectRoot, {
          timeoutSecs: verifyTimeoutSecs,
        });
        verifyAttempts = attempt;

        if (verifyResult.ok) {
          return this.finalizeSuccessfulMerge(
            params,
            mergedContent,
            originalContent,
            verifyAttempts,
            rules,
            runtime,
            verifySource,
            false,
            model,
          );
        }

        if (attempt > maxRetries) {
          return {
            success: false,
            error: `verify-exhausted: ${verifyResult.stderr || verifyResult.stdout || 'verify failed'}`,
            confidence: 0,
            aiProvider: this.providerKey,
            model,
            verifyAttempts,
            patchMergeVerifySource: verifySource,
            patchMergeVerifyTimedOut: Boolean(verifyResult.timedOut),
          };
        }

        verifyPromptSuffix = formatVerifyFailureForMergePrompt(
          verifyResult,
          attempt,
          maxRetries + 1,
        );
        currentFileContent = mergedContent;
      } catch (error) {
        return this.failMergeWithArtifact({
          filePath: params.filePath,
          model,
          error: error instanceof Error ? error.message : String(error),
          verifyAttempts,
          verifySource,
        });
      }
    }

    return {
      success: false,
      error: 'verify-exhausted',
      confidence: 0,
      aiProvider: this.providerKey,
      model,
      verifyAttempts,
      patchMergeVerifySource: verifySource,
    };
  }
}

