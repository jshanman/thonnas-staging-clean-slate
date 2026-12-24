/**
 * Host AI Provider — CLI ↔ lib runtime contract
 *
 * The authoritative boundary the CLI calls and every ai-provider lib implements.
 * A lib's `runtime_entry` module default-exports an `AiProviderRuntimeFactory`.
 *
 * This contract is owned by the CLI (not by any lib) so a third party can add a
 * backend by conforming to it with zero CLI code changes.
 */

import type { AiRulesFormat } from './manifest-types';

/**
 * Resolved project AI-rules context the CLI hands to the lib before invocation.
 * For native formats the lib reads on-disk files (cwd = projectRoot); for
 * `prompt-prefix` the CLI supplies aggregated `rulesText`.
 */
export interface AiRulesContext {
  projectRoot: string;
  rulesFormat: AiRulesFormat;
  /** Resolved on-disk artifacts (e.g. AGENTS.md, .cursor/rules). */
  rulesPaths: string[];
  /** Aggregated rules text, populated for `prompt-prefix`. */
  rulesText?: string;
}

/** Context passed to a lib's init hook during `thonnas init`. */
export interface AiInitHookContext {
  projectRoot: string;
  /** Resolved inputs (env > --input > prompt). */
  inputs: Record<string, string>;
  quiet: boolean;
  json: boolean;
}

/** Optional metadata for debug/timeout labeling. */
export interface AiCallMeta {
  useCase?: string;
  filePath?: string;
  providerKey?: string;
}

/** Duck-typed debug hooks matching ai-provider-core (passed through factory opts). */
export interface AiCallDebugHooks {
  onStart?: (info: {
    model: string;
    timeoutSecs?: number;
    projectRoot: string;
    meta?: AiCallMeta;
  }) => void | Promise<void>;
  onRequest?: (info: {
    model: string;
    timeoutSecs?: number;
    projectRoot: string;
    system: string;
    user: string;
    meta?: AiCallMeta;
  }) => void | Promise<void>;
  onEnd?: (info: {
    model: string;
    timeoutSecs?: number;
    projectRoot: string;
    latencyMs: number;
    response: string;
    meta?: AiCallMeta;
  }) => void | Promise<void>;
  onError?: (info: {
    model: string;
    timeoutSecs?: number;
    projectRoot: string;
    latencyMs: number;
    error: string;
    rawResponse?: string;
    meta?: AiCallMeta;
  }) => void | Promise<void>;
}

/** A request to merge a patch into the current file content. */
export interface AiMergeRequest {
  projectRoot: string;
  /** patches/intent.md content, when available. */
  intent?: string;
  /** Path to the module wiring guide, when available. */
  wiringGuidePath?: string;
  currentFileContent: string;
  patchDiff: string;
  componentMetadata: Record<string, unknown>;
  model: string;
  temperature?: number;
  /** Call timeout in seconds (from thonnas-ai.json / override). */
  timeoutSecs?: number;
  rules: AiRulesContext;
  aiCallMeta?: AiCallMeta;
}

/** Result of a merge: either the full merged file, or a structured error. */
export type AiMergeResult =
  | { ok: true; mergedContent: string }
  | { ok: false; error: string; code?: string; rawResponse?: string; requestText?: string };

/** Request to validate a merged file (Tier-4 patch_validation). */
export interface AiValidateMergeRequest {
  projectRoot: string;
  filePath: string;
  originalContent: string;
  patchDiff: string;
  mergedContent: string;
  componentMetadata: Record<string, unknown>;
  intent?: string;
  customizations?: string[];
  model: string;
  temperature?: number;
  timeoutSecs?: number;
  rules: AiRulesContext;
  aiCallMeta?: AiCallMeta;
}

/** Result of Tier-4 validation. */
export type AiValidateMergeResult =
  | { ok: true; confidence: number; issues?: string[]; correctedContent?: string }
  | { ok: false; confidence: number; error: string; issues?: string[] };

/** A free-form prompt request (used by `thonnas ai prompt`). */
export interface AiPromptRequest {
  projectRoot: string;
  prompt: string;
  system?: string;
  model: string;
  temperature?: number;
  timeoutSecs?: number;
  rules: AiRulesContext;
  aiCallMeta?: AiCallMeta;
}

/**
 * The runtime a provider lib exposes. `prompt` is optional; the `ai prompt`
 * command errors clearly when a lib that only supports merge is invoked.
 */
export interface AiProviderRuntime {
  defaultModel: string;
  isAvailable(model?: string): Promise<boolean>;
  merge(req: AiMergeRequest): Promise<AiMergeResult>;
  /** Optional Tier-4 merge quality review (patch_validation use case). */
  validateMerge?(req: AiValidateMergeRequest): Promise<AiValidateMergeResult>;
  prompt?(req: AiPromptRequest): Promise<{ text: string }>;
}

/** Default export shape of a lib `runtime_entry` module. */
export type AiProviderRuntimeFactory = (opts: {
  model?: string;
  debugHooks?: AiCallDebugHooks;
}) => AiProviderRuntime | Promise<AiProviderRuntime>;

