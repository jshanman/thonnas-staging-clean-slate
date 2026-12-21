/**
 * Shared --json patch result serialization for install commands.
 */

import type { PatchApplicationResult } from './types/patch';

export interface PatchResultJsonRow {
  file_path: string;
  status: PatchApplicationResult['status'];
  method: NonNullable<PatchApplicationResult['method']>;
  ai_provider?: string;
  patch_merge_verify_attempts?: number;
  patch_merge_verify_source?: 'module' | 'component' | 'project';
  patch_merge_verify_timed_out?: true;
  ai_validated?: boolean;
  validation_issues?: string[];
}

/** @deprecated Legacy module-install shape; derived from patch_results for one release. */
export interface LegacyPatchMergeVerifyRow {
  file_path: string;
  patch_merge_verify_attempts?: number;
  patch_merge_verify_source?: 'module' | 'component' | 'project';
  patch_merge_verify_timed_out?: true;
}

// @intent Serialize patch rows with verify/AI metadata for --json (install + module install)
export function serializePatchResultsForJson(
  results: PatchApplicationResult[],
): PatchResultJsonRow[] {
  return results
    .filter(
      (result) =>
        result.method === 'ai-merge' ||
        (result.method === 'additive-context' && result.patchMergeVerifyAttempts !== undefined),
    )
    .map((result) => {
      const row: PatchResultJsonRow = {
        file_path: result.file_path,
        status: result.status,
        method: result.method!,
      };

      if (result.aiProvider) {
        row.ai_provider = result.aiProvider;
      }
      if (result.patchMergeVerifyAttempts !== undefined) {
        row.patch_merge_verify_attempts = result.patchMergeVerifyAttempts;
        row.patch_merge_verify_source = result.patchMergeVerifySource;
        if (result.patchMergeVerifyTimedOut) {
          row.patch_merge_verify_timed_out = true;
        }
      }
      if (result.aiValidated !== undefined) {
        row.ai_validated = result.aiValidated;
      }
      if (result.validationIssues && result.validationIssues.length > 0) {
        row.validation_issues = result.validationIssues;
      }

      return row;
    });
}

// @intent One-release backward-compat shim for module install JSON consumers
export function legacyPatchMergeVerifyFromResults(
  patchResults: PatchResultJsonRow[],
): LegacyPatchMergeVerifyRow[] {
  return patchResults
    .filter((row) => row.patch_merge_verify_attempts !== undefined)
    .map((row) => ({
      file_path: row.file_path,
      patch_merge_verify_attempts: row.patch_merge_verify_attempts,
      patch_merge_verify_source: row.patch_merge_verify_source,
      ...(row.patch_merge_verify_timed_out ? { patch_merge_verify_timed_out: true as const } : {}),
    }));
}

