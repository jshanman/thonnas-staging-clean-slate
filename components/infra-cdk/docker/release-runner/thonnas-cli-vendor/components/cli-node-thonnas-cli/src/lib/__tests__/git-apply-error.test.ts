import { classifyGitApplyError, looksLikeUnifiedDiff } from '../git-apply-error';

const STALE_HUNK_PATCH = `--- a/components/api-nest/src/app.module.ts
+++ b/components/api-nest/src/app.module.ts
@@ -1,5 +1,6 @@
 import { AppService } from './app.service';
+import { UsersModule } from './modules/tm-user/users.module';
 import { ThonnasHealthModule } from './common/thonnas/health/thonnas-health.module';

 @Module({
@@ -5,6 +6,7 @@
     ThonnasHealthModule,
`;

describe('classifyGitApplyError', () => {
  it('treats Git <2.55 parse_fragment locators as context', () => {
    expect(
      classifyGitApplyError('error: corrupt patch at line 9', STALE_HUNK_PATCH),
    ).toBe('context');
  });

  it('treats Git 2.55 parse_fragment locators as context', () => {
    expect(
      classifyGitApplyError(
        'error: corrupt patch at /tmp/thonnas-patches/patch-123.diff:9',
        STALE_HUNK_PATCH,
      ),
    ).toBe('context');
  });

  it('treats Git 2.55 stdin locators as context', () => {
    expect(classifyGitApplyError('error: corrupt patch at <stdin>:4', STALE_HUNK_PATCH)).toBe(
      'context',
    );
  });

  it('treats Windows patch-path locators as context', () => {
    expect(
      classifyGitApplyError(
        'error: corrupt patch at C:\\Users\\x\\AppData\\Local\\Temp\\patch-uuid.diff:9',
        STALE_HUNK_PATCH,
      ),
    ).toBe('context');
  });

  it('treats unlabeled corrupt patch on a unified diff as context', () => {
    expect(classifyGitApplyError('error: corrupt patch', STALE_HUNK_PATCH)).toBe('context');
  });

  it('treats garbage input without unified headers as corrupt', () => {
    expect(classifyGitApplyError('error: corrupt patch\nunrecognized input')).toBe('corrupt');
    expect(classifyGitApplyError('fatal: unrecognized input')).toBe('corrupt');
  });

  it('classifies missing target files as path errors', () => {
    expect(classifyGitApplyError("error: can't find file to patch at input line 4")).toBe('path');
  });

  it('classifies apply-time search failures as context', () => {
    expect(classifyGitApplyError('error: patch failed: file.ts:1\nwhile searching for:')).toBe(
      'context',
    );
  });
});

describe('looksLikeUnifiedDiff', () => {
  it('detects --- / +++ / @@ headers', () => {
    expect(looksLikeUnifiedDiff(STALE_HUNK_PATCH)).toBe(true);
    expect(looksLikeUnifiedDiff('not a patch')).toBe(false);
    expect(looksLikeUnifiedDiff(undefined)).toBe(false);
  });
});

