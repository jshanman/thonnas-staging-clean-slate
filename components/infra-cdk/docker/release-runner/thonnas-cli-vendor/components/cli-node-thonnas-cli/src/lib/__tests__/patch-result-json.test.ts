import {
  serializePatchResultsForJson,
  legacyPatchMergeVerifyFromResults,
} from '../patch-result-json';
import type { PatchApplicationResult } from '../types/patch';

describe('patch-result-json', () => {
  const aiMergeRow: PatchApplicationResult = {
    success: true,
    file_path: 'components/api-nest/src/app.module.ts',
    patch_file: 'patches/app.module.ts.patch',
    operation: 'modify',
    applied: true,
    status: 'success',
    method: 'ai-merge',
    aiProvider: 'ai-provider-ollama',
    patchMergeVerifyAttempts: 2,
    patchMergeVerifySource: 'module',
  };

  describe('serializePatchResultsForJson', () => {
    it('includes core fields for ai-merge rows', () => {
      const rows = serializePatchResultsForJson([aiMergeRow]);
      expect(rows).toEqual([
        {
          file_path: 'components/api-nest/src/app.module.ts',
          status: 'success',
          method: 'ai-merge',
          ai_provider: 'ai-provider-ollama',
          patch_merge_verify_attempts: 2,
          patch_merge_verify_source: 'module',
        },
      ]);
    });

    it('omits non-ai-merge methods', () => {
      const rows = serializePatchResultsForJson([
        aiMergeRow,
        {
          ...aiMergeRow,
          file_path: 'other.ts',
          method: 'git-apply',
        },
      ]);
      expect(rows).toHaveLength(1);
      expect(rows[0].file_path).toBe('components/api-nest/src/app.module.ts');
    });

    it('includes timed_out only when true', () => {
      const withTimeout = serializePatchResultsForJson([
        { ...aiMergeRow, patchMergeVerifyTimedOut: true },
      ]);
      expect(withTimeout[0].patch_merge_verify_timed_out).toBe(true);

      const withoutTimeout = serializePatchResultsForJson([aiMergeRow]);
      expect(withoutTimeout[0].patch_merge_verify_timed_out).toBeUndefined();
    });

    it('includes validation metadata when present', () => {
      const rows = serializePatchResultsForJson([
        {
          ...aiMergeRow,
          aiValidated: true,
          validationIssues: ['minor style note'],
        },
      ]);
      expect(rows[0].ai_validated).toBe(true);
      expect(rows[0].validation_issues).toEqual(['minor style note']);
    });

    it('includes additive-context rows when verify metadata is present', () => {
      const rows = serializePatchResultsForJson([
        {
          ...aiMergeRow,
          method: 'additive-context',
          aiProvider: undefined,
          patchMergeVerifyAttempts: 1,
          patchMergeVerifySource: 'component',
        },
      ]);
      expect(rows).toHaveLength(1);
      expect(rows[0].method).toBe('additive-context');
      expect(rows[0].patch_merge_verify_attempts).toBe(1);
    });

    it('omits additive-context without verify metadata', () => {
      const rows = serializePatchResultsForJson([
        {
          ...aiMergeRow,
          method: 'additive-context',
          patchMergeVerifyAttempts: undefined,
          patchMergeVerifySource: undefined,
        },
      ]);
      expect(rows).toHaveLength(0);
    });
  });

  describe('legacyPatchMergeVerifyFromResults', () => {
    it('derives legacy verify-only rows from patch_results', () => {
      const patchResults = serializePatchResultsForJson([
        aiMergeRow,
        {
          ...aiMergeRow,
          file_path: 'no-verify.ts',
          patchMergeVerifyAttempts: undefined,
          patchMergeVerifySource: undefined,
        },
      ]);
      const legacy = legacyPatchMergeVerifyFromResults(patchResults);
      expect(legacy).toEqual([
        {
          file_path: 'components/api-nest/src/app.module.ts',
          patch_merge_verify_attempts: 2,
          patch_merge_verify_source: 'module',
        },
      ]);
    });

    it('preserves timed_out in legacy shim', () => {
      const patchResults = serializePatchResultsForJson([
        { ...aiMergeRow, patchMergeVerifyTimedOut: true },
      ]);
      const legacy = legacyPatchMergeVerifyFromResults(patchResults);
      expect(legacy[0].patch_merge_verify_timed_out).toBe(true);
    });
  });

  it('install and module serializers produce identical rows for same input', () => {
    const input = [
      aiMergeRow,
      {
        ...aiMergeRow,
        file_path: 'components/api-nest/src/foo.ts',
        patchMergeVerifySource: 'project' as const,
        patchMergeVerifyAttempts: 1,
      },
    ];
    const once = serializePatchResultsForJson(input);
    const twice = serializePatchResultsForJson(input);
    expect(once).toEqual(twice);
  });
});

