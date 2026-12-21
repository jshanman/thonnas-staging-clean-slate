import {
  resolvePatchMergeVerifyTimeoutSecs,
  runPatchMergeVerify,
  formatVerifyFailureForMergePrompt,
  DEFAULT_TIMEOUT_SECS,
  VERIFY_TIMEOUT_EXIT_CODE,
} from '../patch-merge-verify';

describe('patch-merge-verify timeout', () => {
  describe('resolvePatchMergeVerifyTimeoutSecs', () => {
    it('prefers CLI flag over env and prefs', () => {
      expect(
        resolvePatchMergeVerifyTimeoutSecs({
          flag: 30,
          env: { THONNAS_PATCH_MERGE_VERIFY_TIMEOUT_SECS: '90' },
          prefs: { ai: { patch_merge_verify_timeout_secs: 60 } },
        }),
      ).toBe(30);
    });

    it('falls back to env then prefs then default 120', () => {
      expect(
        resolvePatchMergeVerifyTimeoutSecs({ env: { THONNAS_PATCH_MERGE_VERIFY_TIMEOUT_SECS: '45' } }),
      ).toBe(45);
      expect(
        resolvePatchMergeVerifyTimeoutSecs({ prefs: { ai: { patch_merge_verify_timeout_secs: 90 } } }),
      ).toBe(90);
      expect(resolvePatchMergeVerifyTimeoutSecs({})).toBe(DEFAULT_TIMEOUT_SECS);
    });

    it('clamps invalid values to at least 1 second', () => {
      expect(resolvePatchMergeVerifyTimeoutSecs({ flag: 0 })).toBe(1);
      expect(resolvePatchMergeVerifyTimeoutSecs({ flag: -5 })).toBe(1);
    });
  });

  describe('runPatchMergeVerify timeout seam', () => {
    it('passes timeoutSecs to spawn seam', async () => {
      let capturedTimeout: number | undefined;
      await runPatchMergeVerify('mock-cmd', ['a.ts'], '/proj', {
        timeoutSecs: 15,
        spawnCommand: async (_cmd, _cwd, timeoutSecs) => {
          capturedTimeout = timeoutSecs;
          return { ok: true, exitCode: 0, stdout: '', stderr: '', command: 'mock-cmd' };
        },
      });
      expect(capturedTimeout).toBe(15);
    });

    it('returns timedOut when spawn reports timeout', async () => {
      const result = await runPatchMergeVerify('slow-cmd', ['a.ts'], '/proj', {
        timeoutSecs: 1,
        spawnCommand: async () => ({
          ok: false,
          exitCode: VERIFY_TIMEOUT_EXIT_CODE,
          stdout: '',
          stderr: 'verify timed out after 1s',
          command: 'slow-cmd',
          timedOut: true,
        }),
      });
      expect(result.ok).toBe(false);
      expect(result.timedOut).toBe(true);
      expect(result.exitCode).toBe(VERIFY_TIMEOUT_EXIT_CODE);
    });
  });

  describe('formatVerifyFailureForMergePrompt', () => {
    it('includes timed out line when verify timed out', () => {
      const text = formatVerifyFailureForMergePrompt(
        {
          ok: false,
          exitCode: VERIFY_TIMEOUT_EXIT_CODE,
          stdout: '',
          stderr: 'verify timed out after 120s',
          command: 'eslint /x',
          timedOut: true,
        },
        2,
        3,
      );
      expect(text).toContain('Timed out: yes');
      expect(text).toContain('Verify failure (attempt 2/3)');
    });
  });
});

