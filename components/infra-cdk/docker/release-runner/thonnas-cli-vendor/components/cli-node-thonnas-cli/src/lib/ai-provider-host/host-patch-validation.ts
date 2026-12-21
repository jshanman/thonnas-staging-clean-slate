/**
 * Host AI Provider — Tier-4 patch_validation after lint verify passes.
 */

import { Logger } from '../logger';
import { resolveModel, mergeUseCases, resolveCallTimeout } from './capability';
import { DEFAULT_AI_USE_CASES } from './default-use-cases';
import type { AiProviderCapability } from './capability-schema';
import type { AiProviderManifest } from './manifest-types';
import type {
  AiProviderRuntime,
  AiValidateMergeRequest,
  AiValidateMergeResult,
  AiRulesContext,
} from './contract';
import { loadProjectPreferences, resolveOperationAiPrefs } from './operation-prefs';
import {
  formatAiMergeFailureLogLine,
  writeAiMergeFailureArtifacts,
} from './ai-merge-failure-log';

const PATCH_VALIDATION_USE_CASE = 'patch_validation';

export interface HostPatchValidationParams {
  projectRoot: string;
  filePath: string;
  originalContent: string;
  patchDiff: string;
  mergedContent: string;
  moduleName: string;
  componentName: string;
  customizations?: string[];
  intent?: string;
  providerKey: string;
  runtime: AiProviderRuntime;
  capability: AiProviderCapability;
  manifest: AiProviderManifest;
  rules: AiRulesContext;
  modelOverride?: string;
}

export interface HostPatchValidationOutcome {
  success: boolean;
  validated: boolean;
  mergedContent: string;
  tier3Confidence: number;
  tier4Confidence?: number;
  validationIssues?: string[];
  error?: string;
  model?: string;
  rawResponse?: string;
  debugArtifactPath?: string;
}

export interface HostPatchValidationSeams {
  loadPrefs?: typeof loadProjectPreferences;
}

// @intent Infer syntax hint from file extension for validation prompts
function inferFileType(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    ts: 'typescript',
    tsx: 'typescript',
    js: 'javascript',
    jsx: 'javascript',
    json: 'json',
    md: 'markdown',
    yml: 'yaml',
    yaml: 'yaml',
  };
  return map[ext] ?? (ext || 'text');
}

/** Exported for unit tests that assert validation prompt contract text. */
export const PATCH_VALIDATION_RULES =
  '## Validation rules (mandatory)\n' +
  '- Compare original content, patch, and merged content.\n' +
  '- Prefer repair over hard fail when you can produce a complete corrected file.\n' +
  '- `fail-fixable`: use when the merged file is wrong but you can produce full-file ' +
  '`correctedContent` that (1) preserves every substantive original line/block not ' +
  'deleted by an explicit `-` hunk in the patch, and (2) applies the patch\'s intended ' +
  '`+` changes.\n' +
  '- For stacked wiring files (import manifests, module registries): keep all ' +
  'pre-existing module imports/entries unless the patch deletes them; add only what ' +
  'the patch adds. Unauthorized original-line drops are repairable via `fail-fixable` ' +
  'when a full correction is known — do not hard-fail solely because a drop occurred.\n' +
  '- `fail-critical`: use only when you cannot safely produce such a full-file ' +
  'correction (ambiguous intent, conflicting customizations, insufficient context, or ' +
  'repair would invent content not justified by original + patch).\n' +
  '- Do not return `correctedContent` with `fail-critical`. If you have a full ' +
  'corrected file, status MUST be `fail-fixable`.\n' +
  '- Use `pass` only when the merge is safe to apply as-is.';

// @intent Build Tier-4 validation prompt with inlined merged content
export function buildHostPatchValidationPrompt(req: {
  filePath: string;
  originalContent: string;
  patchDiff: string;
  mergedContent: string;
  customizations?: string[];
}): string {
  const fileType = inferFileType(req.filePath);
  const customizationBlock =
    req.customizations && req.customizations.length > 0
      ? `\n## User customizations to verify\n${req.customizations.map((c) => `- ${c}`).join('\n')}\n`
      : '';

  return `You are a code reviewer validating an AI-generated file merge.

## File
- Path: ${req.filePath}
- Type: ${fileType}

## Original content
\`\`\`${fileType}
${req.originalContent}
\`\`\`

## Patch applied
\`\`\`diff
${req.patchDiff}
\`\`\`

## Merged content (validate this)
\`\`\`${fileType}
${req.mergedContent}
\`\`\`
${customizationBlock}
${PATCH_VALIDATION_RULES}

## Task
Validate the merged file. Respond with JSON only:
{
  "status": "pass" | "fail-fixable" | "fail-critical",
  "confidence": 0.0 to 1.0,
  "report": "summary",
  "issues": ["issue one", "issue two"],
  "correctedContent": "optional full file when fail-fixable"
}`;
}

interface ParsedValidationJson {
  status?: string;
  confidence?: number;
  report?: string;
  issues?: Array<string | { message?: string }>;
  correctedContent?: string;
}

// @intent Parse validation JSON; remap fail-critical+correctedContent to auto-fix
export function parseHostValidationResponse(text: string): AiValidateMergeResult {
  let cleaned = text.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  }
  let parsed: ParsedValidationJson;
  try {
    parsed = JSON.parse(cleaned) as ParsedValidationJson;
  } catch {
    return { ok: false, confidence: 0, error: 'Validation response was not valid JSON' };
  }

  const confidence =
    typeof parsed.confidence === 'number' && !Number.isNaN(parsed.confidence)
      ? Math.max(0, Math.min(1, parsed.confidence))
      : 0.5;
  const issues = (parsed.issues ?? []).map((item) =>
    typeof item === 'string' ? item : item.message ?? 'validation issue',
  );
  const report = typeof parsed.report === 'string' ? parsed.report : '';
  const corrected =
    typeof parsed.correctedContent === 'string' && parsed.correctedContent.length > 0
      ? parsed.correctedContent
      : undefined;

  if (parsed.status === 'pass') {
    return { ok: true, confidence, issues: issues.length > 0 ? issues : undefined };
  }

  // Known full-file fix → auto-apply path (models often mis-label as fail-critical).
  if (
    (parsed.status === 'fail-fixable' || parsed.status === 'fail-critical') &&
    corrected !== undefined
  ) {
    if (parsed.status === 'fail-critical') {
      Logger.warn(
        'Tier-4 returned fail-critical with correctedContent; remapping to fail-fixable auto-apply.',
      );
    }
    return {
      ok: true,
      confidence,
      issues: issues.length > 0 ? issues : [report || 'Validation corrected merge'],
      correctedContent: corrected,
    };
  }

  return {
    ok: false,
    confidence,
    error: report || 'Tier-4 validation failed',
    issues: issues.length > 0 ? issues : undefined,
  };
}

interface InvokeValidationResult {
  result: AiValidateMergeResult;
  rawResponse?: string;
  promptText?: string;
}

async function invokeRuntimeValidation(
  runtime: AiProviderRuntime,
  req: AiValidateMergeRequest,
  rules: AiRulesContext,
  model: string,
  temperature?: number,
): Promise<InvokeValidationResult> {
  if (runtime.validateMerge) {
    return { result: await runtime.validateMerge(req) };
  }
  if (runtime.prompt) {
    const prompt = buildHostPatchValidationPrompt({
      filePath: req.filePath,
      originalContent: req.originalContent,
      patchDiff: req.patchDiff,
      mergedContent: req.mergedContent,
      customizations: req.customizations,
    });
    const { text } = await runtime.prompt({
      projectRoot: req.projectRoot,
      prompt,
      system: 'Respond with JSON only.',
      model,
      temperature,
      timeoutSecs: req.timeoutSecs,
      rules,
      aiCallMeta: req.aiCallMeta,
    });
    return {
      result: parseHostValidationResponse(text),
      rawResponse: text,
      promptText: prompt,
    };
  }
  Logger.warn(
    `AI provider runtime does not implement validateMerge or prompt; skipping Tier-4 validation.`,
  );
  return { result: { ok: true, confidence: 1 } };
}

// @intent Run Tier-4 patch_validation; rollback on critical failure
export async function runHostPatchValidation(
  params: HostPatchValidationParams,
  seams: HostPatchValidationSeams = {},
): Promise<HostPatchValidationOutcome> {
  const tier3Confidence = 1;
  const loadPrefs = seams.loadPrefs ?? loadProjectPreferences;
  const prefs = await loadPrefs(params.projectRoot);
  const opPrefs = resolveOperationAiPrefs(prefs, PATCH_VALIDATION_USE_CASE);
  const resolved = await resolveModel({
    capability: params.capability,
    useCases: mergeUseCases(DEFAULT_AI_USE_CASES),
    useCase: PATCH_VALIDATION_USE_CASE,
    model: params.modelOverride ?? opPrefs?.model,
    defaultModel: params.manifest.default_model,
    isModelAvailable: (model) => params.runtime.isAvailable(model),
  });
  const { timeoutSecs } = resolveCallTimeout({
    capability: params.capability,
    model: resolved.model,
  });

  const validateReq: AiValidateMergeRequest = {
    projectRoot: params.projectRoot,
    filePath: params.filePath,
    originalContent: params.originalContent,
    patchDiff: params.patchDiff,
    mergedContent: params.mergedContent,
    componentMetadata: {
      moduleName: params.moduleName,
      componentName: params.componentName,
    },
    intent: params.intent,
    customizations: params.customizations,
    model: resolved.model,
    temperature: resolved.temperature,
    timeoutSecs,
    rules: params.rules,
    aiCallMeta: {
      useCase: PATCH_VALIDATION_USE_CASE,
      filePath: params.filePath,
      providerKey: params.providerKey,
    },
  };

  let invoked: InvokeValidationResult;
  try {
    invoked = await invokeRuntimeValidation(
      params.runtime,
      validateReq,
      params.rules,
      resolved.model,
      resolved.temperature,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      validated: false,
      mergedContent: params.mergedContent,
      tier3Confidence,
      error: message,
      model: resolved.model,
    };
  }
  const { result, rawResponse, promptText } = invoked;

  if (!result.ok) {
    const error = result.error?.trim() ? result.error : 'Tier-4 validation failed';
    let debugArtifactPath: string | undefined;
    try {
      const artifacts = await writeAiMergeFailureArtifacts({
        projectRoot: params.projectRoot,
        filePath: params.filePath,
        useCase: 'patch_validation',
        model: resolved.model,
        error,
        rawResponse,
        requestText: promptText,
      });
      debugArtifactPath = artifacts.responsePath ?? artifacts.metaPath;
      Logger.error(
        formatAiMergeFailureLogLine(params.filePath, error, artifacts, resolved.model),
      );
    } catch (logErr) {
      Logger.error(
        formatAiMergeFailureLogLine(params.filePath, error, undefined, resolved.model),
      );
      Logger.warn(
        `Could not write AI merge failure artifact: ${
          logErr instanceof Error ? logErr.message : String(logErr)
        }`,
      );
    }
    return {
      success: false,
      validated: false,
      mergedContent: params.mergedContent,
      tier3Confidence,
      tier4Confidence: result.confidence,
      validationIssues: result.issues,
      error,
      model: resolved.model,
      rawResponse,
      debugArtifactPath,
    };
  }

  const mergedContent = result.correctedContent ?? params.mergedContent;
  return {
    success: true,
    validated: true,
    mergedContent,
    tier3Confidence,
    tier4Confidence: result.confidence,
    validationIssues: result.issues,
    model: resolved.model,
  };
}

