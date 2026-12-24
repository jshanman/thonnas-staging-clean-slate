/**
 * Persist Tier-3 / Tier-4 AI merge failure artifacts for smoke diagnosis.
 *
 * Writes under `.thonnas/tmp/ai-merge-failures/` (gitignored via `.thonnas/tmp/`)
 * and returns paths suitable for Logger.error lines in smoke tees.
 */

import * as fs from 'fs-extra';
import * as path from 'path';

export type AiMergeFailureUseCase = 'patch_merge' | 'patch_validation';

export interface AiMergeFailureArtifactInput {
  projectRoot: string;
  filePath: string;
  useCase: AiMergeFailureUseCase;
  model?: string;
  error: string;
  rawResponse?: string;
  /** Optional assembled request / prompt text (may include local file content). */
  requestText?: string;
}

export interface AiMergeFailureArtifactPaths {
  dir: string;
  responsePath?: string;
  requestPath?: string;
  metaPath: string;
}

// @intent Build a filesystem-safe stem from a relative merge target path
function safePathStem(filePath: string): string {
  return filePath
    .replace(/\\/g, '/')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 120) || 'file';
}

// @intent Write raw Tier 3/4 response (+ meta) under .thonnas/tmp for smoke diagnosis
export async function writeAiMergeFailureArtifacts(
  input: AiMergeFailureArtifactInput,
): Promise<AiMergeFailureArtifactPaths> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const stem = `${stamp}_${input.useCase}_${safePathStem(input.filePath)}`;
  const dir = path.join(input.projectRoot, '.thonnas', 'tmp', 'ai-merge-failures');
  await fs.ensureDir(dir);

  const metaPath = path.join(dir, `${stem}.meta.txt`);
  const metaLines = [
    `useCase: ${input.useCase}`,
    `filePath: ${input.filePath}`,
    `model: ${input.model ?? '(unknown)'}`,
    `error: ${input.error || '(empty)'}`,
    `timestamp: ${new Date().toISOString()}`,
  ];
  await fs.writeFile(metaPath, metaLines.join('\n') + '\n', 'utf-8');

  let responsePath: string | undefined;
  if (input.rawResponse !== undefined && input.rawResponse.length > 0) {
    responsePath = path.join(dir, `${stem}.response.txt`);
    await fs.writeFile(responsePath, input.rawResponse, 'utf-8');
  }

  let requestPath: string | undefined;
  if (input.requestText !== undefined && input.requestText.length > 0) {
    requestPath = path.join(dir, `${stem}.request.txt`);
    await fs.writeFile(requestPath, input.requestText, 'utf-8');
  }

  return { dir, responsePath, requestPath, metaPath };
}

// @intent Format a one-line Logger.error hint pointing at failure artifacts
export function formatAiMergeFailureLogLine(
  filePath: string,
  error: string,
  artifacts?: AiMergeFailureArtifactPaths,
  model?: string,
): string {
  const err = error?.trim() ? error.trim() : '(no error message)';
  const modelPart = model ? ` model=${model}` : '';
  const pathPart = artifacts?.responsePath
    ? ` raw=${artifacts.responsePath}`
    : artifacts?.metaPath
      ? ` meta=${artifacts.metaPath}`
      : '';
  return `AI merge failed for ${filePath}:${modelPart} ${err}${pathPart}`;
}

